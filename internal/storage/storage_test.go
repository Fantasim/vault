package storage

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"regexp"
	"sync"
	"testing"
	"time"
)

var bg = context.Background()

func TestCheckKey(t *testing.T) {
	good := []string{"v1/ab/cd/0123456789abcdef0123456789abcdef", "backups/2026-12-09.db.enc", "a", "x.y-z_1"}
	bad := []string{"", "/abs", "../x", "a/../b", "a//b", "A/b", "a b", "a/", ".hidden", "a/.b", "v1/ab/cd/é"}
	for _, k := range good {
		if err := CheckKey(k); err != nil {
			t.Errorf("%q should be fine: %v", k, err)
		}
	}
	for _, k := range bad {
		if err := CheckKey(k); !errors.Is(err, ErrBadKey) {
			t.Errorf("%q should be refused, got %v", k, err)
		}
	}
}

func TestNewKey(t *testing.T) {
	re := regexp.MustCompile(`^v1/([0-9a-f]{2})/([0-9a-f]{2})/([0-9a-f]{32})$`)
	seen := map[string]bool{}
	for i := 0; i < 50; i++ {
		k := NewKey()
		m := re.FindStringSubmatch(k)
		if m == nil || m[3][:2] != m[1] || m[3][2:4] != m[2] || CheckKey(k) != nil || seen[k] {
			t.Fatalf("bad key %q", k)
		}
		seen[k] = true
	}
}

func readAll(t *testing.T, b Backend, key string, off, length int64) []byte {
	t.Helper()
	rc, err := b.Get(bg, key, off, length)
	if err != nil {
		t.Fatalf("get %s [%d,+%d]: %v", key, off, length, err)
	}
	defer rc.Close()
	out, err := io.ReadAll(rc)
	if err != nil {
		t.Fatalf("read %s: %v", key, err)
	}
	return out
}

// backendSuite is the behaviour every Backend must have.
func backendSuite(t *testing.T, b Backend) {
	t.Helper()
	data := make([]byte, 300_000)
	_, _ = rand.Read(data)
	key := NewKey()

	if _, err := b.Stat(bg, key); !errors.Is(err, ErrNotFound) {
		t.Fatalf("stat missing: %v", err)
	}
	if _, err := b.Get(bg, key, 0, -1); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get missing: %v", err)
	}
	if err := b.Delete(bg, key); err != nil {
		t.Fatalf("delete missing must be fine: %v", err)
	}

	if err := b.Put(bg, key, bytes.NewReader(data), int64(len(data))); err != nil {
		t.Fatal(err)
	}
	if n, err := b.Stat(bg, key); err != nil || n != int64(len(data)) {
		t.Fatalf("stat: %d %v", n, err)
	}
	if got := readAll(t, b, key, 0, -1); !bytes.Equal(got, data) {
		t.Fatal("whole object differs")
	}
	// Ranges: middle, from offset to end, last bytes, past the end.
	for _, c := range []struct{ off, length int64 }{{1000, 5000}, {123_456, -1}, {int64(len(data)) - 10, 10}, {0, 1}, {int64(len(data)), 10}} {
		got := readAll(t, b, key, c.off, c.length)
		end := int64(len(data))
		if c.length >= 0 && c.off+c.length < end {
			end = c.off + c.length
		}
		want := data[min(c.off, int64(len(data))):end]
		if !bytes.Equal(got, want) {
			t.Fatalf("range [%d,+%d]: got %d bytes, want %d", c.off, c.length, len(got), len(want))
		}
	}

	// Replacing an object.
	if err := b.Put(bg, key, bytes.NewReader([]byte("new")), 3); err != nil {
		t.Fatal(err)
	}
	if got := readAll(t, b, key, 0, -1); string(got) != "new" {
		t.Fatalf("replace: %q", got)
	}

	// A write that is shorter or longer than announced is refused and leaves nothing behind.
	short := NewKey()
	if err := b.Put(bg, short, bytes.NewReader([]byte("abc")), 10); !errors.Is(err, ErrShortWrite) {
		t.Fatalf("short write: %v", err)
	}
	if err := b.Put(bg, short, bytes.NewReader([]byte("abcdefghijkl")), 10); !errors.Is(err, ErrShortWrite) {
		t.Fatalf("long write: %v", err)
	}
	if _, err := b.Stat(bg, short); !errors.Is(err, ErrNotFound) {
		t.Fatalf("a failed write must leave no object: %v", err)
	}
	// Unknown size.
	if err := b.Put(bg, short, bytes.NewReader([]byte("abc")), -1); err != nil {
		t.Fatal(err)
	}

	// Bad keys never reach the disk.
	for _, k := range []string{"../escape", "/abs", ""} {
		if err := b.Put(bg, k, bytes.NewReader(nil), 0); !errors.Is(err, ErrBadKey) {
			t.Fatalf("put %q: %v", k, err)
		}
		if _, err := b.Get(bg, k, 0, -1); !errors.Is(err, ErrBadKey) {
			t.Fatalf("get %q: %v", k, err)
		}
	}

	// Empty object.
	empty := NewKey()
	if err := b.Put(bg, empty, bytes.NewReader(nil), 0); err != nil {
		t.Fatal(err)
	}
	if n, err := b.Stat(bg, empty); err != nil || n != 0 {
		t.Fatalf("empty: %d %v", n, err)
	}

	// List with a prefix.
	for _, k := range []string{"backups/2026-12-01.db.enc", "backups/2026-12-02.db.enc"} {
		if err := b.Put(bg, k, bytes.NewReader([]byte("x")), 1); err != nil {
			t.Fatal(err)
		}
	}
	list, err := b.List(bg, "backups/")
	if err != nil || len(list) != 2 {
		t.Fatalf("list: %v %v", list, err)
	}

	// Delete.
	if err := b.Delete(bg, key); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Stat(bg, key); !errors.Is(err, ErrNotFound) {
		t.Fatalf("after delete: %v", err)
	}

	// Many writers at once.
	var wg sync.WaitGroup
	keys := make([]string, 24)
	for i := range keys {
		keys[i] = NewKey()
		wg.Add(1)
		go func() {
			defer wg.Done()
			body := bytes.Repeat([]byte{byte(i)}, 10_000+i)
			if err := b.Put(bg, keys[i], bytes.NewReader(body), int64(len(body))); err != nil {
				t.Errorf("concurrent put %d: %v", i, err)
			}
		}()
	}
	wg.Wait()
	for i, k := range keys {
		if got := readAll(t, b, k, 0, -1); len(got) != 10_000+i || got[0] != byte(i) {
			t.Fatalf("concurrent object %d wrong", i)
		}
	}

	// A cancelled context stops a write.
	ctx, cancel := context.WithCancel(bg)
	cancel()
	if err := b.Put(ctx, NewKey(), bytes.NewReader(data), int64(len(data))); err == nil {
		t.Fatal("a cancelled context must stop Put")
	}
}

func TestDirBackend(t *testing.T) {
	d, err := OpenDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	if d.Kind() != "dir" {
		t.Fatal("kind")
	}
	backendSuite(t, d)
	free, total, err := d.Free(bg)
	if err != nil || free <= 0 || total < free {
		t.Fatalf("free: %d %d %v", free, total, err)
	}
}

func TestDirPutIsAtomicNoTempLeftovers(t *testing.T) {
	root := t.TempDir()
	d, _ := OpenDir(root)
	key := NewKey()
	_ = d.Put(bg, key, bytes.NewReader([]byte("abc")), 99) // fails
	list, _ := d.List(bg, "")
	if len(list) != 0 {
		t.Fatalf("leftovers: %v", list)
	}
	// And no hidden temp files either.
	var found []string
	_ = walkNames(root, func(n string) { found = append(found, n) })
	for _, n := range found {
		if len(n) > 4 && n[:5] == ".tmp-" {
			t.Fatalf("temp file left: %s", n)
		}
	}
}

func TestOpenFactory(t *testing.T) {
	if _, err := Open(configFor("nonsense")); err == nil {
		t.Fatal("unknown scheme must fail")
	}
	b, err := Open(configFor("dir:" + t.TempDir()))
	if err != nil || b.Kind() != "dir" {
		t.Fatalf("dir: %v", err)
	}
	if _, err := Open(configFor("sftp://nohost")); err == nil {
		t.Fatal("sftp without user must fail")
	}
}

func TestParseSFTP(t *testing.T) {
	c, err := ParseSFTP("sftp://u123@u123.your-storagebox.de:23/vault", "/k", "/kh")
	if err != nil || c.Host != "u123.your-storagebox.de:23" || c.User != "u123" || c.Base != "/vault" || c.KeyFile != "/k" {
		t.Fatalf("%+v %v", c, err)
	}
	c, err = ParseSFTP("sftp://u@h", "/k", "/kh")
	if err != nil || c.Host != "h:22" || c.Base != "/" {
		t.Fatalf("defaults: %+v %v", c, err)
	}
	for _, bad := range []string{"sftp://h/x", "http://u@h", "u@h"} {
		if _, err := ParseSFTP(bad, "/k", "/kh"); err == nil {
			t.Errorf("%q must fail", bad)
		}
	}
	_ = fmt.Sprint
	_ = time.Now
}
