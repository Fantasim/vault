package storage

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"math/rand/v2"
	"net"
	"net/url"
	"os"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

// SFTPConfig says how to reach the Storage Box.
type SFTPConfig struct {
	Host       string // host:port (Hetzner Storage Boxes also take SFTP on port 23)
	User       string
	Base       string // folder on the box that holds everything ("/" or "/vault")
	KeyFile    string // SSH private key (no passphrase)
	KnownHosts string // known_hosts file; a host that is not in it is refused
	Conns      int    // size of the connection pool (default 3)

	retries int           // attempts per operation (default 4)
	backoff time.Duration // first wait between attempts (default 200 ms, doubling)
}

// ParseSFTP reads "sftp://user@host:port/base" together with the key and known_hosts paths.
func ParseSFTP(rawURL, keyFile, knownHosts string) (SFTPConfig, error) {
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme != "sftp" || u.Hostname() == "" || u.User == nil || u.User.Username() == "" {
		return SFTPConfig{}, errors.New("storage sftp: URL must look like sftp://user@host:port/base")
	}
	port := u.Port()
	if port == "" {
		port = "22"
	}
	base := path.Clean("/" + strings.TrimPrefix(u.Path, "/"))
	return SFTPConfig{Host: net.JoinHostPort(u.Hostname(), port), User: u.User.Username(), Base: base, KeyFile: keyFile, KnownHosts: knownHosts}, nil
}

// SFTP is a Backend on an SFTP server (the Hetzner Storage Box). It keeps a small pool of SSH connections, opens
// them lazily, drops one that fails and reconnects, and retries operations with a growing wait.
type SFTP struct {
	cfg    SFTPConfig
	ssh    *ssh.ClientConfig
	mu     sync.Mutex
	conns  []*sftpConn // idle or busy connections; nil entries are free slots
	next   int
	closed bool
	made   map[string]bool // directories already created this run
}

type sftpConn struct {
	ssh *ssh.Client
	cl  *sftp.Client
}

// OpenSFTP checks the key and known_hosts files and returns the backend. It does not connect yet: a Storage Box that
// is briefly down at start-up must not stop the service. Call Ping to check the connection.
func OpenSFTP(cfg SFTPConfig) (*SFTP, error) {
	if cfg.Conns <= 0 {
		cfg.Conns = 3
	}
	if cfg.retries <= 0 {
		cfg.retries = 4
	}
	if cfg.backoff <= 0 {
		cfg.backoff = 200 * time.Millisecond
	}
	if fi, err := os.Stat(cfg.KeyFile); err == nil {
		// A key anybody on the machine can read is a leaked key: refuse. Readable by the group is allowed (some
		// deployments share it with a backup user) but worth a warning.
		switch mode := fi.Mode().Perm(); {
		case mode&0o007 != 0:
			return nil, fmt.Errorf("storage sftp: SSH key %s is readable by everyone (mode %04o): run chmod 600 on it", cfg.KeyFile, mode)
		case mode&0o070 != 0:
			slog.Warn("storage sftp: SSH key is readable by its group; chmod 600 is safer", "file", cfg.KeyFile, "mode", fmt.Sprintf("%04o", mode))
		}
	}
	keyBytes, err := os.ReadFile(cfg.KeyFile)
	if err != nil {
		return nil, fmt.Errorf("storage sftp: read SSH key: %w", err)
	}
	signer, err := ssh.ParsePrivateKey(keyBytes)
	if err != nil {
		return nil, fmt.Errorf("storage sftp: parse SSH key (it must have no passphrase): %w", err)
	}
	hostCb, err := knownhosts.New(cfg.KnownHosts)
	if err != nil {
		return nil, fmt.Errorf("storage sftp: read known_hosts: %w", err)
	}
	algos, err := recordedHostKeyAlgorithms(cfg.KnownHosts, cfg.Host)
	if err != nil {
		return nil, fmt.Errorf("storage sftp: read known_hosts: %w", err)
	}
	return &SFTP{
		cfg: cfg,
		ssh: &ssh.ClientConfig{
			User:            cfg.User,
			Auth:            []ssh.AuthMethod{ssh.PublicKeys(signer)},
			HostKeyCallback: hostCb, // refuses unknown and changed host keys
			// Ask the box only for key types recorded for it. A Hetzner box offers ED25519, ECDSA and RSA; without this
			// the client asks for ECDSA first and refuses the box when only the others were recorded ("key mismatch").
			HostKeyAlgorithms: algos,
			Timeout:           15 * time.Second,
		},
		conns: make([]*sftpConn, cfg.Conns),
		made:  map[string]bool{},
	}, nil
}

// Kind is "sftp".
func (s *SFTP) Kind() string { return "sftp" }

// Ping connects and lists the base folder, to prove the settings work.
func (s *SFTP) Ping(ctx context.Context) error {
	return s.do(ctx, func(c *sftp.Client) error {
		if err := c.MkdirAll(s.cfg.Base); err != nil {
			return err
		}
		_, err := c.ReadDir(s.cfg.Base)
		return err
	})
}

func (s *SFTP) dial(ctx context.Context) (*sftpConn, error) {
	var d net.Dialer
	d.Timeout = s.ssh.Timeout
	nc, err := d.DialContext(ctx, "tcp", s.cfg.Host)
	if err != nil {
		return nil, dialError{fmt.Errorf("storage sftp: connect %s: %w", s.cfg.Host, err)}
	}
	cc, chans, reqs, err := ssh.NewClientConn(nc, s.cfg.Host, s.ssh)
	if err != nil {
		_ = nc.Close()
		return nil, dialError{fmt.Errorf("storage sftp: SSH to %s: %w", s.cfg.Host, err)}
	}
	client := ssh.NewClient(cc, chans, reqs)
	cl, err := sftp.NewClient(client, sftp.MaxPacket(1<<15), sftp.UseConcurrentWrites(true))
	if err != nil {
		_ = client.Close()
		return nil, dialError{fmt.Errorf("storage sftp: open SFTP: %w", err)}
	}
	return &sftpConn{ssh: client, cl: cl}, nil
}

// acquire picks a connection round-robin, opening it when its slot is empty.
func (s *SFTP) acquire(ctx context.Context) (*sftpConn, int, error) {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil, 0, errors.New("storage sftp: closed")
	}
	i := s.next % len(s.conns)
	s.next++
	c := s.conns[i]
	s.mu.Unlock()
	if c != nil {
		return c, i, nil
	}
	nc, err := s.dial(ctx)
	if err != nil {
		return nil, 0, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		_ = nc.cl.Close()
		_ = nc.ssh.Close()
		return nil, 0, errors.New("storage sftp: closed")
	}
	if s.conns[i] != nil { // someone else filled the slot meanwhile
		_ = nc.cl.Close()
		_ = nc.ssh.Close()
		return s.conns[i], i, nil
	}
	s.conns[i] = nc
	return nc, i, nil
}

// drop closes and forgets a connection that failed.
func (s *SFTP) drop(i int, c *sftpConn) {
	s.mu.Lock()
	if s.conns[i] == c {
		s.conns[i] = nil
	}
	s.mu.Unlock()
	_ = c.cl.Close()
	_ = c.ssh.Close()
}

// retryable says whether an error looks like a broken connection or a busy server (worth another try on a fresh
// connection), as opposed to "not found" or "permission denied", which would fail again.
func retryable(err error) bool {
	if err == nil || errors.Is(err, fs.ErrNotExist) || errors.Is(err, fs.ErrPermission) || errors.Is(err, ErrBadKey) ||
		errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) || errors.Is(err, ErrShortWrite) || errors.Is(err, errNoRetry) {
		return false
	}
	var ke *knownhosts.KeyError
	if errors.As(err, &ke) {
		return false // unknown or changed host key: never retry, never connect
	}
	var se *sftp.StatusError
	if errors.As(err, &se) {
		switch se.FxCode() {
		case sftp.ErrSSHFxNoSuchFile, sftp.ErrSSHFxPermissionDenied, sftp.ErrSSHFxOk, sftp.ErrSSHFxEOF:
			return false
		}
		return true
	}
	var ne net.Error
	return errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.As(err, &ne) ||
		strings.Contains(err.Error(), "connection") || strings.Contains(err.Error(), "closed") ||
		strings.Contains(err.Error(), "EOF") || strings.Contains(err.Error(), "broken pipe")
}

// do runs fn on a pooled connection; when the connection is broken it is dropped and fn runs again on a new one,
// waiting 200 ms, 400 ms, 800 ms... between attempts.
func (s *SFTP) do(ctx context.Context, fn func(c *sftp.Client) error) error {
	wait := s.cfg.backoff
	var last error
	for attempt := 0; attempt < s.cfg.retries; attempt++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		c, i, err := s.acquire(ctx)
		if err == nil {
			err = fn(c.cl)
			if err == nil {
				return nil
			}
			if retryable(err) {
				s.drop(i, c)
			}
		}
		last = err
		var ke *knownhosts.KeyError
		if errors.As(err, &ke) || (!retryable(err) && !isDialError(err)) {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait + time.Duration(rand.Int64N(int64(wait/2)+1))):
		}
		wait *= 2
	}
	return fmt.Errorf("storage sftp: giving up after %d tries: %w", s.cfg.retries, last)
}

// dialError marks a failure to connect (worth retrying: the box may be rebooting).
type dialError struct{ error }

func (d dialError) Unwrap() error { return d.error }

func isDialError(err error) bool {
	var d dialError
	return errors.As(err, &d)
}

// errNoRetry marks an error that another attempt cannot fix.
var errNoRetry = errors.New("not retried")

func (s *SFTP) full(key string) (string, error) {
	if err := CheckKey(key); err != nil {
		return "", err
	}
	return path.Join(s.cfg.Base, key), nil
}

func (s *SFTP) ensureDir(c *sftp.Client, dir string) error {
	s.mu.Lock()
	ok := s.made[dir]
	s.mu.Unlock()
	if ok {
		return nil
	}
	if err := c.MkdirAll(dir); err != nil {
		return err
	}
	s.mu.Lock()
	s.made[dir] = true
	s.mu.Unlock()
	return nil
}

// Put writes to a temporary name next to the target and renames it into place. A reader that can seek is rewound
// and the write retried after a connection failure; any other reader gets one attempt.
func (s *SFTP) Put(ctx context.Context, key string, r io.Reader, size int64) error {
	full, err := s.full(key)
	if err != nil {
		return err
	}
	seeker, canSeek := r.(io.Seeker)
	attempts := 0
	return s.do(ctx, func(c *sftp.Client) error {
		attempts++
		if attempts > 1 {
			if !canSeek {
				return fmt.Errorf("storage sftp: connection lost during write of %s (the data cannot be replayed): %w", key, errNoRetry)
			}
			if _, err := seeker.Seek(0, io.SeekStart); err != nil {
				return fmt.Errorf("storage sftp: rewind: %w", err)
			}
		}
		dir := path.Dir(full)
		if err := s.ensureDir(c, dir); err != nil {
			return err
		}
		tmp := full + ".tmp-" + fmt.Sprintf("%016x", rand.Uint64())
		f, err := c.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC)
		if err != nil {
			return err
		}
		var src io.Reader = &ctxReader{ctx: ctx, r: r}
		if size >= 0 {
			// The SFTP client only keeps several writes in flight when it can tell how much is coming (an
			// io.LimitedReader); otherwise it waits one round trip per 32 KiB. One byte more than expected still lets
			// the size check below notice a body that is too long.
			src = &io.LimitedReader{R: src, N: size + 1}
		}
		n, err := io.Copy(f, src)
		cerr := f.Close()
		if err == nil {
			err = cerr
		}
		if err == nil && size >= 0 && n != size {
			err = fmt.Errorf("%w: got %d bytes, expected %d", ErrShortWrite, n, size)
		}
		if err != nil {
			_ = c.Remove(tmp)
			return err
		}
		if err := c.PosixRename(tmp, full); err != nil {
			// Servers without the posix-rename extension: remove the old object, then rename.
			_ = c.Remove(full)
			if err2 := c.Rename(tmp, full); err2 != nil {
				_ = c.Remove(tmp)
				return err2
			}
		}
		return nil
	})
}

type sftpRange struct {
	io.Reader
	f *sftp.File
}

func (r sftpRange) Close() error { return r.f.Close() }

// Get opens a range of an object. Failures while opening are retried; once the data is flowing, a broken
// connection surfaces as a read error and the caller asks again.
func (s *SFTP) Get(ctx context.Context, key string, off, length int64) (io.ReadCloser, error) {
	full, err := s.full(key)
	if err != nil {
		return nil, err
	}
	var out io.ReadCloser
	err = s.do(ctx, func(c *sftp.Client) error {
		f, err := c.Open(full)
		if err != nil {
			return err
		}
		if off > 0 {
			if _, err := f.Seek(off, io.SeekStart); err != nil {
				_ = f.Close()
				return err
			}
		}
		var rd io.Reader = f
		if length >= 0 {
			rd = io.LimitReader(f, length)
		}
		out = sftpRange{Reader: &ctxReader{ctx: ctx, r: rd}, f: f}
		return nil
	})
	if err != nil {
		return nil, mapNotFound(err)
	}
	return out, nil
}

// Delete removes an object; a missing one is fine.
func (s *SFTP) Delete(ctx context.Context, key string) error {
	full, err := s.full(key)
	if err != nil {
		return err
	}
	err = s.do(ctx, func(c *sftp.Client) error { return c.Remove(full) })
	if err != nil && !errors.Is(mapNotFound(err), ErrNotFound) {
		return err
	}
	return nil
}

// Stat returns an object's size.
func (s *SFTP) Stat(ctx context.Context, key string) (int64, error) {
	full, err := s.full(key)
	if err != nil {
		return 0, err
	}
	var size int64
	err = s.do(ctx, func(c *sftp.Client) error {
		fi, err := c.Stat(full)
		if err != nil {
			return err
		}
		size = fi.Size()
		return nil
	})
	if err != nil {
		return 0, mapNotFound(err)
	}
	return size, nil
}

// List returns the keys below the base folder that start with prefix.
func (s *SFTP) List(ctx context.Context, prefix string) ([]string, error) {
	var out []string
	err := s.do(ctx, func(c *sftp.Client) error {
		out = out[:0]
		w := c.Walk(s.cfg.Base)
		for w.Step() {
			if err := w.Err(); err != nil {
				if errors.Is(err, fs.ErrNotExist) {
					return nil
				}
				return err
			}
			if w.Stat().IsDir() || strings.Contains(path.Base(w.Path()), ".tmp-") {
				continue
			}
			key := strings.TrimPrefix(strings.TrimPrefix(w.Path(), s.cfg.Base), "/")
			if strings.HasPrefix(key, prefix) {
				out = append(out, key)
			}
			if err := ctx.Err(); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return append([]string(nil), out...), nil
}

// Free asks the server for the box's space (the statvfs extension); servers without it give ErrNoFreeInfo.
func (s *SFTP) Free(ctx context.Context) (int64, int64, error) {
	var free, total int64
	err := s.do(ctx, func(c *sftp.Client) error {
		v, err := c.StatVFS(s.cfg.Base)
		if err != nil {
			return err
		}
		free, total = int64(v.FreeSpace()), int64(v.TotalSpace())
		return nil
	})
	if err != nil {
		return 0, 0, fmt.Errorf("%w: %v", ErrNoFreeInfo, err)
	}
	return free, total, nil
}

// Close closes every connection.
func (s *SFTP) Close() error {
	s.mu.Lock()
	s.closed = true
	conns := s.conns
	s.conns = make([]*sftpConn, len(conns))
	s.mu.Unlock()
	for _, c := range conns {
		if c != nil {
			_ = c.cl.Close()
			_ = c.ssh.Close()
		}
	}
	return nil
}

func mapNotFound(err error) error {
	if err == nil {
		return nil
	}
	var se *sftp.StatusError
	if errors.Is(err, fs.ErrNotExist) || (errors.As(err, &se) && se.FxCode() == sftp.ErrSSHFxNoSuchFile) {
		return ErrNotFound
	}
	return err
}

// recordedHostKeyAlgorithms lists the host key algorithms to ask for: those of the keys known_hosts records for
// hostport (plain or hashed entries; revoked and certificate-authority lines are skipped). An RSA key allows the
// SHA-2 signatures too. Empty when nothing is recorded: the client then asks for its defaults and the known_hosts
// check refuses the unknown host as before.
func recordedHostKeyAlgorithms(file, hostport string) ([]string, error) {
	data, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}
	want := knownhosts.Normalize(hostport)
	seen := map[string]bool{}
	var algos []string
	add := func(a ...string) {
		for _, x := range a {
			if !seen[x] {
				seen[x] = true
				algos = append(algos, x)
			}
		}
	}
	for len(data) > 0 {
		marker, hosts, pub, _, rest, err := ssh.ParseKnownHosts(data)
		if err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return nil, err
		}
		data = rest
		if marker != "" || !hostListed(hosts, want) {
			continue
		}
		if pub.Type() == ssh.KeyAlgoRSA {
			add(ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256, ssh.KeyAlgoRSA)
		} else {
			add(pub.Type())
		}
	}
	return algos, nil
}

// hostListed says whether a known_hosts host list names host (already normalized), in plain or hashed (|1|salt|hash) form.
func hostListed(hosts []string, host string) bool {
	for _, h := range hosts {
		if h == host {
			return true
		}
		if salt, sum, ok := hashedHost(h); ok {
			m := hmac.New(sha1.New, salt)
			m.Write([]byte(host))
			if hmac.Equal(m.Sum(nil), sum) {
				return true
			}
		}
	}
	return false
}

func hashedHost(h string) (salt, sum []byte, ok bool) {
	parts := strings.Split(h, "|")
	if len(parts) != 4 || parts[0] != "" || parts[1] != "1" {
		return nil, nil, false
	}
	salt, err1 := base64.StdEncoding.DecodeString(parts[2])
	sum, err2 := base64.StdEncoding.DecodeString(parts[3])
	if err1 != nil || err2 != nil || len(bytes.TrimSpace(sum)) == 0 {
		return nil, nil, false
	}
	return salt, sum, true
}
