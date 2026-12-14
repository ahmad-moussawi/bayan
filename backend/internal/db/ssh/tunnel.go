package ssh

import (
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"
	"time"

	gossh "golang.org/x/crypto/ssh"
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
	Passphrase         string `json:"-"`
	HostKeyFingerprint string `json:"hostKeyFingerprint,omitempty"`
}

// Tunnel wraps an established SSH client connection that forwards TCP sockets.
type Tunnel struct {
	client *gossh.Client
}

// BuildAuthMethods constructs SSH authentication methods from private key and/or password.
func BuildAuthMethods(cfg Config) ([]gossh.AuthMethod, error) {
	var methods []gossh.AuthMethod

	if keyText := strings.TrimSpace(cfg.PrivateKey); keyText != "" {
		var (
			signer gossh.Signer
			err    error
		)
		if cfg.Passphrase != "" {
			signer, err = gossh.ParsePrivateKeyWithPassphrase([]byte(keyText), []byte(cfg.Passphrase))
		} else {
			signer, err = gossh.ParsePrivateKey([]byte(keyText))
		}
		if err != nil {
			return nil, fmt.Errorf("ssh: parse private key: %w", err)
		}
		methods = append(methods, gossh.PublicKeys(signer))
	}

	if cfg.Password != "" {
		methods = append(methods, gossh.Password(cfg.Password))
	}

	if len(methods) == 0 {
		return nil, errors.New("ssh: password or private key is required")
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

	authMethods, err := BuildAuthMethods(cfg)
	if err != nil {
		return nil, err
	}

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
	return t.client.DialContext(ctx, "tcp", addr)
}

// Close closes the underlying SSH client connection.
func (t *Tunnel) Close() error {
	if t == nil || t.client == nil {
		return nil
	}
	return t.client.Close()
}
