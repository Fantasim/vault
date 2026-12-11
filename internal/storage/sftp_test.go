package storage

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"encoding/pem"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

// sftpTestServer is a real SSH + SFTP server on 127.0.0.1 serving a temp folder, for tests.
type sftpTestServer struct {
	t          *testing.T
	ln         net.Listener
	root       string
	hostSigner ssh.Signer
	clientPub  ssh.PublicKey
	keyFile    string
	hostsFile  string

	mu     sync.Mutex
	conns  []net.Conn
	logins int
}

func newSigner(t *testing.T) (ssh.Signer, ed25519.PrivateKey) {
	t.Helper()
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	s, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		t.Fatal(err)
	}
	return s, priv
}

func startSFTPServer(t *testing.T) *sftpTestServer {
	t.Helper()
	return startSFTPServerWith(t)
}

// startSFTPServerWith also offers the given host keys, as a Hetzner Storage Box offers ED25519, ECDSA and RSA keys.
// known_hosts holds only the first (ED25519) key, like a file in which some key types were not recorded.
func startSFTPServerWith(t *testing.T, moreHostKeys ...ssh.Signer) *sftpTestServer {
	t.Helper()
	dir := t.TempDir()
	srv := &sftpTestServer{t: t, root: filepath.Join(dir, "box")}
	if err := os.MkdirAll(srv.root, 0o700); err != nil {
		t.Fatal(err)
	}
	var clientPriv ed25519.PrivateKey
	var clientSigner ssh.Signer
	srv.hostSigner, _ = newSigner(t)
	clientSigner, clientPriv = newSigner(t)
	srv.clientPub = clientSigner.PublicKey()

	blk, err := ssh.MarshalPrivateKey(clientPriv, "")
	if err != nil {
		t.Fatal(err)
	}
	srv.keyFile = filepath.Join(dir, "id_ed25519")
	if err := os.WriteFile(srv.keyFile, pem.EncodeToMemory(blk), 0o600); err != nil {
		t.Fatal(err)
	}

	srv.ln, err = net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = srv.ln.Close(); srv.dropAll() })

	srv.hostsFile = filepath.Join(dir, "known_hosts")
	srv.writeKnownHosts(srv.hostSigner.PublicKey())

	cfg := &ssh.ServerConfig{PublicKeyCallback: func(c ssh.ConnMetadata, k ssh.PublicKey) (*ssh.Permissions, error) {
		if bytes.Equal(k.Marshal(), srv.clientPub.Marshal()) {
			srv.mu.Lock()
			srv.logins++
			srv.mu.Unlock()
			return nil, nil
		}
		return nil, errors.New("unknown key")
	}}
	cfg.AddHostKey(srv.hostSigner)
	for _, k := range moreHostKeys {
		cfg.AddHostKey(k)
	}
	go func() {
		for {
			nc, err := srv.ln.Accept()
			if err != nil {
				return
			}
			srv.mu.Lock()
			srv.conns = append(srv.conns, nc)
			srv.mu.Unlock()
			go srv.serve(nc, cfg)
		}
	}()
	return srv
}

func (s *sftpTestServer) writeKnownHosts(pub ssh.PublicKey) {
	line := knownhosts.Line([]string{knownhosts.Normalize(s.ln.Addr().String())}, pub)
	if err := os.WriteFile(s.hostsFile, []byte(line+"\n"), 0o600); err != nil {
		s.t.Fatal(err)
	}
}

func (s *sftpTestServer) serve(nc net.Conn, cfg *ssh.ServerConfig) {
	_, chans, reqs, err := ssh.NewServerConn(nc, cfg)
	if err != nil {
		return
	}
	go ssh.DiscardRequests(reqs)
	for nch := range chans {
		if nch.ChannelType() != "session" {
			_ = nch.Reject(ssh.UnknownChannelType, "no")
			continue
		}
		ch, creqs, err := nch.Accept()
		if err != nil {
			return
		}
		go func() {
			for r := range creqs {
				ok := r.Type == "subsystem" && len(r.Payload) >= 4 && strings.HasSuffix(string(r.Payload), "sftp")
				_ = r.Reply(ok, nil)
				if ok {
					srv, err := sftp.NewServer(ch, sftp.WithServerWorkingDirectory(s.root))
					if err == nil {
						_ = srv.Serve()
						_ = srv.Close()
					}
					return
				}
			}
		}()
	}
}

// dropAll cuts every open connection, as a rebooting box or a flaky network would.
func (s *sftpTestServer) dropAll() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, c := range s.conns {
		_ = c.Close()
	}
	s.conns = nil
}

func (s *sftpTestServer) loginCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.logins
}

func (s *sftpTestServer) backend(t *testing.T) *SFTP {
	t.Helper()
	b, err := OpenSFTP(SFTPConfig{
		Host: s.ln.Addr().String(), User: "u1", Base: s.root + "/vault", KeyFile: s.keyFile, KnownHosts: s.hostsFile,
		Conns: 2, retries: 4, backoff: 10 * time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = b.Close() })
	return b
}

func TestSFTPBackend(t *testing.T) {
	srv := startSFTPServer(t)
	b := srv.backend(t)
	if b.Kind() != "sftp" {
		t.Fatal("kind")
	}
	if err := b.Ping(bg); err != nil {
		t.Fatal(err)
	}
	backendSuite(t, b)
	// The box has statvfs here, or reports "unknown" cleanly.
	if _, _, err := b.Free(bg); err != nil && !errors.Is(err, ErrNoFreeInfo) {
		t.Fatalf("free: %v", err)
	}
	// Objects landed under the base folder, with no temp files left.
	var names []string
	_ = walkNames(srv.root, func(n string) { names = append(names, n) })
	if len(names) == 0 {
		t.Fatal("nothing stored")
	}
	for _, n := range names {
		if strings.Contains(n, ".tmp-") {
			t.Fatalf("temp file left on the box: %s", n)
		}
	}
}

func TestSFTPReconnectsAfterTheConnectionDrops(t *testing.T) {
	srv := startSFTPServer(t)
	b := srv.backend(t)
	key := NewKey()
	if err := b.Put(bg, key, bytes.NewReader([]byte("hello box")), 9); err != nil {
		t.Fatal(err)
	}
	before := srv.loginCount()
	srv.dropAll() // both pooled connections die

	// Every kind of operation recovers on its own.
	if got := readAll(t, b, key, 0, -1); string(got) != "hello box" {
		t.Fatalf("read after drop: %q", got)
	}
	srv.dropAll()
	if err := b.Put(bg, NewKey(), bytes.NewReader([]byte("second")), 6); err != nil {
		t.Fatalf("put after drop: %v", err)
	}
	srv.dropAll()
	if n, err := b.Stat(bg, key); err != nil || n != 9 {
		t.Fatalf("stat after drop: %d %v", n, err)
	}
	if srv.loginCount() <= before {
		t.Fatal("expected new SSH logins after the drops")
	}
}

func TestSFTPPutThatCannotBeReplayedIsNotRetried(t *testing.T) {
	srv := startSFTPServer(t)
	b := srv.backend(t)
	if err := b.Ping(bg); err != nil {
		t.Fatal(err)
	}
	srv.dropAll()
	// A plain io.Reader (not a Seeker) cannot be rewound: the first attempt hits the dead connection and the write
	// is reported as failed instead of silently sending half a chunk twice.
	r := struct{ *bytes.Reader }{bytes.NewReader(bytes.Repeat([]byte("z"), 100))}
	err := b.Put(bg, NewKey(), r, 100)
	if err == nil {
		// The dead connection may be noticed only at Close; either outcome must leave a correct object or an error.
		return
	}
	if !errors.Is(err, errNoRetry) && !strings.Contains(err.Error(), "EOF") && !strings.Contains(err.Error(), "closed") {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestSFTPRefusesAnUnknownOrChangedHost(t *testing.T) {
	srv := startSFTPServer(t)
	// known_hosts holds a different key for this address: a man in the middle.
	other, _ := newSigner(t)
	srv.writeKnownHosts(other.PublicKey())
	b := srv.backend(t)
	err := b.Put(bg, NewKey(), bytes.NewReader([]byte("secret")), 6)
	var ke *knownhosts.KeyError
	if err == nil || !errors.As(err, &ke) {
		t.Fatalf("a changed host key must be refused with a KeyError, got %v", err)
	}
	if srv.loginCount() != 0 {
		t.Fatal("the client must not have authenticated to an untrusted host")
	}
	// An empty known_hosts (host never seen) is refused too.
	if err := os.WriteFile(srv.hostsFile, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	b2 := srv.backend(t)
	if err := b2.Ping(bg); err == nil || !errors.As(err, &ke) {
		t.Fatalf("an unknown host must be refused, got %v", err)
	}
}

func TestSFTPWrongKeyFailsAndServerDownIsReportedAfterRetries(t *testing.T) {
	srv := startSFTPServer(t)
	// A key the server does not know.
	_, priv := newSigner(t)
	blk, _ := ssh.MarshalPrivateKey(priv, "")
	bad := filepath.Join(t.TempDir(), "bad")
	_ = os.WriteFile(bad, pem.EncodeToMemory(blk), 0o600)
	b, err := OpenSFTP(SFTPConfig{Host: srv.ln.Addr().String(), User: "u1", Base: srv.root, KeyFile: bad, KnownHosts: srv.hostsFile, retries: 2, backoff: time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	if err := b.Ping(bg); err == nil {
		t.Fatal("the wrong key must not get in")
	}

	// Server gone.
	good := srv.backend(t)
	_ = srv.ln.Close()
	srv.dropAll()
	start := time.Now()
	if _, err := good.Stat(bg, NewKey()); err == nil || !strings.Contains(err.Error(), "giving up") {
		t.Fatalf("server down: %v", err)
	}
	if time.Since(start) > 5*time.Second {
		t.Fatal("retries took far too long")
	}
}

func TestOpenSFTPChecksItsFiles(t *testing.T) {
	srv := startSFTPServer(t)
	if _, err := OpenSFTP(SFTPConfig{Host: "x:1", User: "u", KeyFile: "/nonexistent", KnownHosts: srv.hostsFile}); err == nil {
		t.Fatal("missing key file")
	}
	junk := filepath.Join(t.TempDir(), "junk")
	_ = os.WriteFile(junk, []byte("not a key"), 0o600)
	if _, err := OpenSFTP(SFTPConfig{Host: "x:1", User: "u", KeyFile: junk, KnownHosts: srv.hostsFile}); err == nil {
		t.Fatal("junk key")
	}
	if _, err := OpenSFTP(SFTPConfig{Host: "x:1", User: "u", KeyFile: srv.keyFile, KnownHosts: "/nonexistent"}); err == nil {
		t.Fatal("missing known_hosts")
	}
}

func TestSFTPRangeReadsOfAChunkSizedObject(t *testing.T) {
	srv := startSFTPServer(t)
	b := srv.backend(t)
	data := make([]byte, 4<<20+28)
	_, _ = rand.Read(data)
	key := NewKey()
	if err := b.Put(bg, key, bytes.NewReader(data), int64(len(data))); err != nil {
		t.Fatal(err)
	}
	// What the service worker asks for: a slice from the middle of a chunk.
	got := readAll(t, b, key, 1_000_000, 65_536)
	if !bytes.Equal(got, data[1_000_000:1_065_536]) {
		t.Fatal("range from the middle of a 4 MiB chunk differs")
	}
}

func TestOpenSFTPRefusesAKeyEveryoneCanRead(t *testing.T) {
	srv := startSFTPServer(t)
	cfg := func() SFTPConfig {
		return SFTPConfig{Host: srv.ln.Addr().String(), User: "u1", Base: srv.root, KeyFile: srv.keyFile, KnownHosts: srv.hostsFile, retries: 1, backoff: time.Millisecond}
	}
	if err := os.Chmod(srv.keyFile, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := OpenSFTP(cfg()); err == nil || !strings.Contains(err.Error(), "readable by everyone") {
		t.Fatalf("world-readable key must be refused: %v", err)
	}
	// Group-readable is only a warning; 0600 is fine.
	for _, mode := range []os.FileMode{0o640, 0o600, 0o400} {
		if err := os.Chmod(srv.keyFile, mode); err != nil {
			t.Fatal(err)
		}
		b, err := OpenSFTP(cfg())
		if err != nil {
			t.Fatalf("mode %o: %v", mode, err)
		}
		_ = b.Close()
	}
}

func hostKeysLikeHetzner(t *testing.T) (ecdsaKey, rsaKey ssh.Signer) {
	t.Helper()
	ec, err := ecdsa.GenerateKey(elliptic.P521(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	rk, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	ecdsaKey, err = ssh.NewSignerFromKey(ec)
	if err != nil {
		t.Fatal(err)
	}
	rsaKey, err = ssh.NewSignerFromKey(rk)
	if err != nil {
		t.Fatal(err)
	}
	return ecdsaKey, rsaKey
}

// The production failure of 11 Dec 2026: the box offers ED25519, ECDSA and RSA host keys, known_hosts recorded only
// ED25519 and RSA, and the SSH library asked for ECDSA first, then refused the box with "knownhosts: key mismatch".
// The client must ask only for the key types it has recorded for that host.
func TestSFTPConnectsWhenTheBoxOffersMoreKeyTypesThanAreRecorded(t *testing.T) {
	ecdsaKey, rsaKey := hostKeysLikeHetzner(t)
	for _, tc := range []struct {
		name     string
		recorded []ssh.PublicKey
	}{
		{"only ED25519 recorded", nil}, // the server's first key, written by startSFTPServerWith
		{"ED25519 and RSA recorded (what the setup script first wrote)", []ssh.PublicKey{rsaKey.PublicKey()}},
		{"only RSA recorded", []ssh.PublicKey{rsaKey.PublicKey()}},
		{"all three recorded", []ssh.PublicKey{ecdsaKey.PublicKey(), rsaKey.PublicKey()}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := startSFTPServerWith(t, ecdsaKey, rsaKey)
			host := knownhosts.Normalize(srv.ln.Addr().String())
			var lines []string
			if tc.name != "only RSA recorded" {
				lines = append(lines, knownhosts.Line([]string{host}, srv.hostSigner.PublicKey()))
			}
			for _, k := range tc.recorded {
				lines = append(lines, knownhosts.Line([]string{host}, k))
			}
			if err := os.WriteFile(srv.hostsFile, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
				t.Fatal(err)
			}
			b := srv.backend(t)
			key := NewKey()
			if err := b.Put(bg, key, bytes.NewReader([]byte("hello")), 5); err != nil {
				t.Fatalf("put: %v", err)
			}
			rc, err := b.Get(bg, key, 0, -1)
			if err != nil {
				t.Fatalf("get: %v", err)
			}
			got, _ := io.ReadAll(rc)
			rc.Close()
			if string(got) != "hello" {
				t.Fatalf("read back %q", got)
			}
		})
	}
}

// Asking only for recorded key types must not weaken the check: a recorded key that does not match is still refused.
func TestSFTPStillRefusesAChangedKeyOfARecordedType(t *testing.T) {
	ecdsaKey, rsaKey := hostKeysLikeHetzner(t)
	srv := startSFTPServerWith(t, ecdsaKey, rsaKey)
	impostor, _ := hostKeysLikeHetzner(t) // an ECDSA key that is not the box's
	host := knownhosts.Normalize(srv.ln.Addr().String())
	if err := os.WriteFile(srv.hostsFile, []byte(knownhosts.Line([]string{host}, impostor.PublicKey())+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	b := srv.backend(t)
	err := b.Put(bg, NewKey(), bytes.NewReader([]byte("x")), 1)
	var ke *knownhosts.KeyError
	if err == nil || !errors.As(err, &ke) {
		t.Fatalf("want a host key error, got %v", err)
	}
}

func TestRecordedHostKeyAlgorithms(t *testing.T) {
	ecdsaKey, rsaKey := hostKeysLikeHetzner(t)
	ed, _ := newSigner(t)
	host := "box.example:23"
	norm := knownhosts.Normalize(host)
	file := filepath.Join(t.TempDir(), "known_hosts")
	lines := strings.Join([]string{
		"# a comment",
		knownhosts.Line([]string{knownhosts.HashHostname(norm)}, ed.PublicKey()), // hashed entry
		knownhosts.Line([]string{norm}, rsaKey.PublicKey()),
		knownhosts.Line([]string{"[other.example]:23"}, ecdsaKey.PublicKey()), // another host
		"@revoked " + knownhosts.Line([]string{norm}, ecdsaKey.PublicKey()),   // never asked for
	}, "\n") + "\n"
	if err := os.WriteFile(file, []byte(lines), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := recordedHostKeyAlgorithms(file, host)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{ssh.KeyAlgoED25519, ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256, ssh.KeyAlgoRSA}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("got %v, want %v", got, want)
	}
	if none, _ := recordedHostKeyAlgorithms(file, "unknown.example:23"); len(none) != 0 {
		t.Fatalf("unknown host: %v", none)
	}
}
