package ssh

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	gossh "golang.org/x/crypto/ssh"
)

func TestBuildAuthMethods(t *testing.T) {
	if _, err := BuildAuthMethods(Config{}); err == nil {
		t.Fatal("expected error when neither password nor private key is set")
	}

	methods, err := BuildAuthMethods(Config{Password: "secret"})
	if err != nil || len(methods) != 1 {
		t.Fatalf("password auth failed: methods=%d err=%v", len(methods), err)
	}

	// Generate an in-memory ED25519 key in OpenSSH PEM format
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	block, err := gossh.MarshalPrivateKey(priv, "")
	if err != nil {
		t.Fatal(err)
	}
	pemBytes := pem.EncodeToMemory(block)

	keyMethods, err := BuildAuthMethods(Config{PrivateKey: string(pemBytes)})
	if err != nil || len(keyMethods) != 1 {
		t.Fatalf("private key auth failed: methods=%d err=%v", len(keyMethods), err)
	}
}

func TestBuildHostKeyCallback(t *testing.T) {
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	sshPub, err := gossh.NewPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	fp := gossh.FingerprintSHA256(sshPub)

	cbMatch := BuildHostKeyCallback(fp)
	if err := cbMatch("example:22", &net.TCPAddr{}, sshPub); err != nil {
		t.Errorf("matching fingerprint rejected: %v", err)
	}

	cbMismatch := BuildHostKeyCallback("SHA256:wrongfingerprint")
	if err := cbMismatch("example:22", &net.TCPAddr{}, sshPub); err == nil {
		t.Error("mismatched fingerprint should have been rejected")
	}
}

func TestPrivateKeyPathAndExpandPath(t *testing.T) {
	home, err := os.UserHomeDir()
	if err == nil && home != "" {
		got, expErr := ExpandPath("~/.ssh/id_ed25519")
		if expErr != nil {
			t.Fatalf("ExpandPath error: %v", expErr)
		}
		want := filepath.Join(home, ".ssh", "id_ed25519")
		if got != want {
			t.Errorf("ExpandPath = %q, want %q", got, want)
		}
	}

	tmpDir := t.TempDir()
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}

	plainBlock, err := gossh.MarshalPrivateKey(priv, "")
	if err != nil {
		t.Fatal(err)
	}
	plainPath := filepath.Join(tmpDir, "id_ed25519")
	if err := os.WriteFile(plainPath, pem.EncodeToMemory(plainBlock), 0o600); err != nil {
		t.Fatal(err)
	}

	methods, err := BuildAuthMethods(Config{PrivateKeyPath: plainPath})
	if err != nil || len(methods) != 1 {
		t.Fatalf("PrivateKeyPath auth failed: methods=%d err=%v", len(methods), err)
	}

	encBlock, err := gossh.MarshalPrivateKeyWithPassphrase(priv, "", []byte("pass-123"))
	if err != nil {
		t.Fatal(err)
	}
	encPath := filepath.Join(tmpDir, "id_ed25519_enc")
	if err := os.WriteFile(encPath, pem.EncodeToMemory(encBlock), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Setenv("SSH_AUTH_SOCK", "")
	if _, err := BuildAuthMethods(Config{PrivateKeyPath: encPath}); err == nil || !strings.Contains(err.Error(), "encrypted") {
		t.Errorf("expected encrypted key file message when no passphrase or ssh-agent, got %v", err)
	}

	encMethods, err := BuildAuthMethods(Config{PrivateKeyPath: encPath, Passphrase: "pass-123"})
	if err != nil || len(encMethods) != 1 {
		t.Fatalf("encrypted PrivateKeyPath auth failed: methods=%d err=%v", len(encMethods), err)
	}

	if _, err := BuildAuthMethods(Config{PrivateKeyPath: tmpDir}); err == nil || !strings.Contains(err.Error(), "directory") {
		t.Errorf("expected directory error, got %v", err)
	}

	t.Setenv("SSH_AUTH_SOCK", "")
	if _, err := BuildAuthMethods(Config{UseAgent: true}); err == nil {
		t.Error("expected error when UseAgent=true without SSH_AUTH_SOCK")
	}
}

func TestDiscoverLocalSSHAndParseConfig(t *testing.T) {
	homeDir := t.TempDir()
	sshDir := filepath.Join(homeDir, ".ssh")
	if err := os.MkdirAll(sshDir, 0o700); err != nil {
		t.Fatal(err)
	}

	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	block, err := gossh.MarshalPrivateKey(priv, "")
	if err != nil {
		t.Fatal(err)
	}

	_ = os.WriteFile(filepath.Join(sshDir, "id_ed25519"), pem.EncodeToMemory(block), 0o600)
	_ = os.WriteFile(filepath.Join(sshDir, "id_ed25519.pub"), []byte("ssh-ed25519 AAAA\n"), 0o644)
	_ = os.WriteFile(filepath.Join(sshDir, "known_hosts"), []byte("example.com ssh-ed25519 AAAA\n"), 0o644)
	_ = os.WriteFile(filepath.Join(sshDir, "notes.txt"), []byte("not a key\n"), 0o600)

	sshConfig := `
# Global defaults
Host *
  ServerAliveInterval 60

Host prod-bastion
  HostName 10.20.30.40
  Port=2222
  User deploy # inline comment
  IdentityFile "~/.ssh/id_ed25519"

Host staging
  HostName staging.example.com
  User ops
`
	_ = os.WriteFile(filepath.Join(sshDir, "config"), []byte(sshConfig), 0o600)
	t.Setenv("SSH_AUTH_SOCK", "/tmp/fake-agent.sock")

	info := DiscoverLocalSSH(homeDir)
	if !info.AgentAvailable {
		t.Error("expected AgentAvailable=true when SSH_AUTH_SOCK is set")
	}
	if len(info.Keys) != 1 || info.Keys[0].Name != "id_ed25519" || info.Keys[0].DisplayPath != "~/.ssh/id_ed25519" {
		t.Fatalf("unexpected Keys: %+v", info.Keys)
	}
	if len(info.Hosts) != 2 {
		t.Fatalf("expected 2 non-wildcard Hosts, got %+v", info.Hosts)
	}
	if info.Hosts[0].Alias != "prod-bastion" ||
		info.Hosts[0].HostName != "10.20.30.40" ||
		info.Hosts[0].Port != 2222 ||
		info.Hosts[0].User != "deploy" ||
		info.Hosts[0].IdentityFile != "~/.ssh/id_ed25519" {
		t.Errorf("unexpected first host: %+v", info.Hosts[0])
	}
	if info.Hosts[1].Alias != "staging" || info.Hosts[1].HostName != "staging.example.com" {
		t.Errorf("unexpected second host: %+v", info.Hosts[1])
	}
}

func TestSSHTunnelEndToEndAndDeadlineSafety(t *testing.T) {
	// 1. Start a local TCP echo server simulating the private DB host.
	backendLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer backendLn.Close()

	go func() {
		for {
			c, err := backendLn.Accept()
			if err != nil {
				return
			}
			go func(conn net.Conn) {
				defer conn.Close()
				_, _ = io.Copy(conn, conn)
			}(c)
		}
	}()

	// 2. Generate client ED25519 key on disk + server host key.
	clientPubRaw, clientPriv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	clientPub, err := gossh.NewPublicKey(clientPubRaw)
	if err != nil {
		t.Fatal(err)
	}
	clientBlock, err := gossh.MarshalPrivateKey(clientPriv, "")
	if err != nil {
		t.Fatal(err)
	}
	keyFile := filepath.Join(t.TempDir(), "id_ed25519")
	if err := os.WriteFile(keyFile, pem.EncodeToMemory(clientBlock), 0o600); err != nil {
		t.Fatal(err)
	}

	_, hostPriv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	hostSigner, err := gossh.NewSignerFromKey(hostPriv)
	if err != nil {
		t.Fatal(err)
	}

	// 3. Start an in-memory SSH bastion supporting direct-tcpip forwarding.
	sshLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer sshLn.Close()

	serverCfg := &gossh.ServerConfig{
		PublicKeyCallback: func(_ gossh.ConnMetadata, key gossh.PublicKey) (*gossh.Permissions, error) {
			if bytes.Equal(key.Marshal(), clientPub.Marshal()) {
				return &gossh.Permissions{}, nil
			}
			return nil, os.ErrPermission
		},
	}
	serverCfg.AddHostKey(hostSigner)

	go func() {
		for {
			tcpConn, err := sshLn.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				_, chans, reqs, err := gossh.NewServerConn(c, serverCfg)
				if err != nil {
					_ = c.Close()
					return
				}
				go gossh.DiscardRequests(reqs)
				for newChan := range chans {
					if newChan.ChannelType() != "direct-tcpip" {
						_ = newChan.Reject(gossh.UnknownChannelType, "unsupported")
						continue
					}
					var payload struct {
						DestAddr string
						DestPort uint32
						OrigAddr string
						OrigPort uint32
					}
					if err := gossh.Unmarshal(newChan.ExtraData(), &payload); err != nil {
						_ = newChan.Reject(gossh.ConnectionFailed, "bad payload")
						continue
					}
					targetConn, dialErr := net.Dial("tcp", net.JoinHostPort(payload.DestAddr, strconv.Itoa(int(payload.DestPort))))
					if dialErr != nil {
						_ = newChan.Reject(gossh.ConnectionFailed, dialErr.Error())
						continue
					}
					ch, chReqs, acceptErr := newChan.Accept()
					if acceptErr != nil {
						_ = targetConn.Close()
						continue
					}
					go gossh.DiscardRequests(chReqs)
					go func() {
						_, _ = io.Copy(ch, targetConn)
						_ = ch.Close()
					}()
					go func() {
						_, _ = io.Copy(targetConn, ch)
						_ = targetConn.Close()
					}()
				}
			}(tcpConn)
		}
	}()

	sshHost, sshPortStr, _ := net.SplitHostPort(sshLn.Addr().String())
	sshPort, _ := strconv.Atoi(sshPortStr)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	tunnel, err := Open(ctx, Config{
		Enabled:            true,
		Host:               sshHost,
		Port:               sshPort,
		User:               "deploy",
		PrivateKeyPath:     keyFile,
		HostKeyFingerprint: gossh.FingerprintSHA256(hostSigner.PublicKey()),
	})
	if err != nil {
		t.Fatalf("ssh.Open failed: %v", err)
	}
	defer tunnel.Close()

	fwdConn, err := tunnel.DialContext(ctx, backendLn.Addr().String())
	if err != nil {
		t.Fatalf("tunnel.DialContext failed: %v", err)
	}
	defer fwdConn.Close()

	// Verify deadline methods succeed (critical for go-sql-driver/mysql ReadTimeout/WriteTimeout).
	deadline := time.Now().Add(time.Second)
	if err := fwdConn.SetDeadline(deadline); err != nil {
		t.Fatalf("SetDeadline failed: %v", err)
	}
	if err := fwdConn.SetReadDeadline(deadline); err != nil {
		t.Fatalf("SetReadDeadline failed: %v", err)
	}
	if err := fwdConn.SetWriteDeadline(deadline); err != nil {
		t.Fatalf("SetWriteDeadline failed: %v", err)
	}

	const msg = "woodb-tunnel-ping"
	if _, err := io.WriteString(fwdConn, msg); err != nil {
		t.Fatalf("write through tunnel failed: %v", err)
	}
	buf := make([]byte, len(msg))
	if _, err := io.ReadFull(fwdConn, buf); err != nil {
		t.Fatalf("read through tunnel failed: %v", err)
	}
	if string(buf) != msg {
		t.Errorf("echo mismatch = %q, want %q", string(buf), msg)
	}
}
