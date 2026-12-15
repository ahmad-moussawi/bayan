package ssh

import (
	"bytes"
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	gossh "golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"
)

const defaultSSHPort = 22

// Config configures a pure-Go SSH tunnel for reaching private DB hosts.
type Config struct {
	Enabled            bool   `json:"enabled"`
	Host               string `json:"host"`
	Port               int    `json:"port"`
	User               string `json:"user"`
	Password           string `json:"-"`
	PrivateKey         string `json:"-"`
	PrivateKeyPath     string `json:"privateKeyPath,omitempty"`
	Passphrase         string `json:"-"`
	UseAgent           bool   `json:"useAgent,omitempty"`
	HostKeyFingerprint string `json:"hostKeyFingerprint,omitempty"`
}

// Tunnel wraps an established SSH client connection that forwards TCP sockets.
type Tunnel struct {
	client *gossh.Client
}

// ExpandPath expands leading "~", "~/", or "~\" segments against the user's home directory.
func ExpandPath(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if trimmed == "~" || strings.HasPrefix(trimmed, "~/") || strings.HasPrefix(trimmed, `~\`) {
		home, err := os.UserHomeDir()
		if err != nil || strings.TrimSpace(home) == "" {
			return "", fmt.Errorf("resolve home directory: %w", err)
		}
		if trimmed == "~" {
			return home, nil
		}
		rest := strings.TrimLeft(trimmed[2:], `/\`)
		if rest == "" {
			return home, nil
		}
		return filepath.Join(home, filepath.FromSlash(strings.ReplaceAll(rest, `\`, "/"))), nil
	}
	return filepath.Clean(trimmed), nil
}

func parsePEMSigner(pemBytes []byte, passphrase string) (gossh.Signer, error) {
	if passphrase != "" {
		return gossh.ParsePrivateKeyWithPassphrase(pemBytes, []byte(passphrase))
	}
	return gossh.ParsePrivateKey(pemBytes)
}

type deadlineSafeConn struct {
	net.Conn
}

func (c *deadlineSafeConn) SetDeadline(time.Time) error      { return nil }
func (c *deadlineSafeConn) SetReadDeadline(time.Time) error  { return nil }
func (c *deadlineSafeConn) SetWriteDeadline(time.Time) error { return nil }

func findAgentSignerForKey(targetPub gossh.PublicKey, keyFilePath string) (gossh.Signer, func(), bool) {
	sock := strings.TrimSpace(os.Getenv("SSH_AUTH_SOCK"))
	if sock == "" {
		return nil, nil, false
	}

	if targetPub == nil && strings.TrimSpace(keyFilePath) != "" {
		if pubBytes, err := os.ReadFile(keyFilePath + ".pub"); err == nil {
			if parsedPub, _, _, _, parseErr := gossh.ParseAuthorizedKey(pubBytes); parseErr == nil {
				targetPub = parsedPub
			}
		}
	}
	if targetPub == nil {
		return nil, nil, false
	}

	agentConn, err := net.DialTimeout("unix", sock, 2*time.Second)
	if err != nil {
		return nil, nil, false
	}
	ag := agent.NewClient(agentConn)
	signers, err := ag.Signers()
	if err != nil {
		_ = agentConn.Close()
		return nil, nil, false
	}

	targetBytes := targetPub.Marshal()
	for _, s := range signers {
		if bytes.Equal(s.PublicKey().Marshal(), targetBytes) {
			return s, func() { _ = agentConn.Close() }, true
		}
	}
	_ = agentConn.Close()
	return nil, nil, false
}

func buildAuthMethodsWithCleanup(cfg Config) ([]gossh.AuthMethod, func(), bool, error) {
	var (
		methods      []gossh.AuthMethod
		cleanups     []func()
		hasAgentConn bool
	)
	cleanup := func() {
		for i := len(cleanups) - 1; i >= 0; i-- {
			cleanups[i]()
		}
	}

	if keyText := strings.TrimSpace(cfg.PrivateKey); keyText != "" {
		signer, err := parsePEMSigner([]byte(keyText), cfg.Passphrase)
		if err != nil {
			return nil, cleanup, false, fmt.Errorf("ssh: parse private key: %w", err)
		}
		methods = append(methods, gossh.PublicKeys(signer))
	} else if keyPathRaw := strings.TrimSpace(cfg.PrivateKeyPath); keyPathRaw != "" {
		expanded, err := ExpandPath(keyPathRaw)
		if err != nil {
			return nil, cleanup, false, fmt.Errorf("ssh: expand private key path: %w", err)
		}
		info, err := os.Stat(expanded)
		if err != nil {
			return nil, cleanup, false, fmt.Errorf("ssh: stat private key file %q: %w", expanded, err)
		}
		if info.IsDir() {
			return nil, cleanup, false, fmt.Errorf("ssh: private key path %q is a directory", expanded)
		}
		keyBytes, err := os.ReadFile(expanded)
		if err != nil {
			return nil, cleanup, false, fmt.Errorf("ssh: read private key file %q: %w", expanded, err)
		}
		signer, err := parsePEMSigner(keyBytes, cfg.Passphrase)
		if err != nil {
			var passErr *gossh.PassphraseMissingError
			if cfg.Passphrase == "" && errors.As(err, &passErr) {
				if matchedSigner, agentCleanup, ok := findAgentSignerForKey(passErr.PublicKey, expanded); ok {
					cleanups = append(cleanups, agentCleanup)
					hasAgentConn = true
					methods = append(methods, gossh.PublicKeys(matchedSigner))
				} else {
					return nil, cleanup, false, fmt.Errorf("ssh: private key file %q is encrypted; enter its passphrase or unlock it in ssh-agent", keyPathRaw)
				}
			} else {
				return nil, cleanup, false, fmt.Errorf("ssh: parse private key file %q: %w", expanded, err)
			}
		} else {
			methods = append(methods, gossh.PublicKeys(signer))
		}
	}

	var agentErr error
	if cfg.UseAgent {
		sock := strings.TrimSpace(os.Getenv("SSH_AUTH_SOCK"))
		if sock == "" {
			agentErr = errors.New("ssh: SSH_AUTH_SOCK is not set")
		} else {
			agentConn, err := net.DialTimeout("unix", sock, 2*time.Second)
			if err != nil {
				agentErr = fmt.Errorf("ssh: connect to ssh-agent: %w", err)
			} else {
				cleanups = append(cleanups, func() { _ = agentConn.Close() })
				hasAgentConn = true
				ag := agent.NewClient(agentConn)
				methods = append(methods, gossh.PublicKeysCallback(ag.Signers))
			}
		}
	}

	if cfg.Password != "" {
		methods = append(methods, gossh.Password(cfg.Password))
	}

	if len(methods) == 0 {
		cleanup()
		if agentErr != nil {
			return nil, func() {}, false, agentErr
		}
		return nil, func() {}, false, errors.New("ssh: password, private key, key file, or ssh-agent is required")
	}
	return methods, cleanup, hasAgentConn, nil
}

// BuildAuthMethods constructs SSH authentication methods from private key, key file, ssh-agent, or password.
func BuildAuthMethods(cfg Config) ([]gossh.AuthMethod, error) {
	methods, cleanup, hasAgentConn, err := buildAuthMethodsWithCleanup(cfg)
	if err != nil {
		return nil, err
	}
	if !hasAgentConn {
		cleanup()
	}
	return methods, nil
}

// BuildHostKeyCallback verifies the remote host key against an optional SHA256 fingerprint.
func BuildHostKeyCallback(fingerprint string) gossh.HostKeyCallback {
	expected := strings.TrimSpace(fingerprint)
	if expected == "" {
		return gossh.InsecureIgnoreHostKey()
	}
	return func(_ string, _ net.Addr, key gossh.PublicKey) error {
		actual := gossh.FingerprintSHA256(key)
		if subtle.ConstantTimeCompare([]byte(actual), []byte(expected)) != 1 {
			return fmt.Errorf("ssh: host key fingerprint mismatch (got %s, expected %s)", actual, expected)
		}
		return nil
	}
}

// Open establishes an SSH tunnel connection respecting ctx deadline/cancellation.
func Open(ctx context.Context, cfg Config) (*Tunnel, error) {
	host := strings.TrimSpace(cfg.Host)
	user := strings.TrimSpace(cfg.User)
	if host == "" {
		return nil, errors.New("ssh: host is required")
	}
	if user == "" {
		return nil, errors.New("ssh: user is required")
	}

	port := cfg.Port
	if port <= 0 {
		port = defaultSSHPort
	}

	authMethods, cleanup, _, err := buildAuthMethodsWithCleanup(cfg)
	if err != nil {
		return nil, err
	}
	defer cleanup()

	sshCfg := &gossh.ClientConfig{
		User:            user,
		Auth:            authMethods,
		HostKeyCallback: BuildHostKeyCallback(cfg.HostKeyFingerprint),
		Timeout:         15 * time.Second,
	}

	addr := net.JoinHostPort(host, strconv.Itoa(port))
	var d net.Dialer
	rawConn, err := d.DialContext(ctx, "tcp", addr)
	if err != nil {
		return nil, fmt.Errorf("ssh: dial %s: %w", addr, err)
	}

	if deadline, ok := ctx.Deadline(); ok {
		_ = rawConn.SetDeadline(deadline)
	}

	c, chans, reqs, err := gossh.NewClientConn(rawConn, addr, sshCfg)
	if err != nil {
		_ = rawConn.Close()
		return nil, fmt.Errorf("ssh: handshake %s: %w", addr, err)
	}
	_ = rawConn.SetDeadline(time.Time{})

	return &Tunnel{
		client: gossh.NewClient(c, chans, reqs),
	}, nil
}

// DialContext opens a forwarded TCP connection through the SSH tunnel.
func (t *Tunnel) DialContext(ctx context.Context, addr string) (net.Conn, error) {
	conn, err := t.client.DialContext(ctx, "tcp", addr)
	if err != nil {
		return nil, err
	}
	return &deadlineSafeConn{Conn: conn}, nil
}

// Close closes the underlying SSH client connection.
func (t *Tunnel) Close() error {
	if t == nil || t.client == nil {
		return nil
	}
	return t.client.Close()
}
