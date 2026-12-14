package ssh

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"net"
	"testing"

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
