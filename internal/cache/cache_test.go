package cache

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"vault/internal/store"
)

func newCache(t *testing.T, limit int64) (*Cache, *store.Store, string) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	if limit > 0 {
		if err := st.SetSettingInt(bg(), store.SettingCacheBytes, limit); err != nil {
			t.Fatal(err)
		}
	}
	dir := t.TempDir()
	c, err := Open(dir, st)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Close() })
	return c, st, dir
}

func chunk(n int, fill byte) []byte { return bytes.Repeat([]byte{fill}, n) }

func has(c *Cache, k string) bool { return c.Has(k) }

func TestPutGetAndStats(t *testing.T) {
	c, _, _ := newCache(t, 1000)
	if err := c.Put("v1/aa/bb/one", chunk(100, 1)); err != nil {
		t.Fatal(err)
	}
	f, ok := c.Get("v1/aa/bb/one", true)
	if !ok {
		t.Fatal("miss after put")
	}
	b, _ := io.ReadAll(f)
	f.Close()
	if !bytes.Equal(b, chunk(100, 1)) {
		t.Fatal("content")
	}
	if _, ok := c.Get("v1/aa/bb/two", true); ok {
		t.Fatal("unexpected hit")
	}
	s := c.Stats()
	if s.Used != 100 || s.Pieces != 1 || s.Hits != 1 || s.Misses != 1 || s.Limit != 1000 || s.MaxFile != DefaultMaxFile {
		t.Fatalf("stats: %+v", s)
	}
}

func TestDownloadReadsAreNotCountedOrRefreshed(t *testing.T) {
	c, _, _ := newCache(t, 25)
	for _, k := range []string{"a", "b"} {
		if err := c.Put(k, chunk(10, 1)); err != nil {
			t.Fatal(err)
		}
	}
	// A download of "a" (touch = false) must not make it newer than "b".
	f, ok := c.Get("a", false)
	if !ok {
		t.Fatal("download read must be served from the cache")
	}
	f.Close()
	if _, ok := c.Get("zzz", false); ok {
		t.Fatal("miss")
	}
	if s := c.Stats(); s.Hits != 0 || s.Misses != 0 {
		t.Fatalf("downloads must not count: %+v", s)
	}
	if err := c.Put("c", chunk(10, 1)); err != nil { // forces one eviction: the oldest is still "a"
		t.Fatal(err)
	}
	if has(c, "a") || !has(c, "b") || !has(c, "c") {
		t.Fatalf("a download must not shield its chunk: a=%v b=%v c=%v", has(c, "a"), has(c, "b"), has(c, "c"))
	}
}

func TestEvictsLeastRecentlyUsed(t *testing.T) {
	c, _, _ := newCache(t, 30)
	for _, k := range []string{"a", "b", "c"} {
		if err := c.Put(k, chunk(10, 1)); err != nil {
			t.Fatal(err)
		}
	}
	f, _ := c.Get("a", true) // a becomes the newest; b is now the oldest
	f.Close()
	if err := c.Put("d", chunk(10, 2)); err != nil {
		t.Fatal(err)
	}
	if !has(c, "a") || has(c, "b") || !has(c, "c") || !has(c, "d") {
		t.Fatalf("order: a=%v b=%v c=%v d=%v", has(c, "a"), has(c, "b"), has(c, "c"), has(c, "d"))
	}
	s := c.Stats()
	if s.Used != 30 || s.Pieces != 3 || s.Evictions != 1 {
		t.Fatalf("stats: %+v", s)
	}
	// A bigger chunk evicts several.
	if err := c.Put("big", chunk(25, 3)); err != nil {
		t.Fatal(err)
	}
	if s := c.Stats(); s.Used > 30 || !has(c, "big") {
		t.Fatalf("after big: %+v", s)
	}
}

func TestChunkLargerThanTheLimitIsSkipped(t *testing.T) {
	c, _, _ := newCache(t, 50)
	if err := c.Put("huge", chunk(51, 1)); err != nil {
		t.Fatal(err)
	}
	if has(c, "huge") || c.Stats().Used != 0 {
		t.Fatal("a chunk over the limit must not be cached")
	}
}

func TestReplacingAKeyAdjustsUsedSpace(t *testing.T) {
	c, _, _ := newCache(t, 100)
	_ = c.Put("k", chunk(40, 1))
	_ = c.Put("k", chunk(10, 2))
	s := c.Stats()
	if s.Used != 10 || s.Pieces != 1 {
		t.Fatalf("stats: %+v", s)
	}
}

func TestResizeDownEvictsOldestAndPersists(t *testing.T) {
	c, st, _ := newCache(t, 100)
	for i, k := range []string{"a", "b", "c", "d"} {
		if err := c.Put(k, chunk(20, byte(i))); err != nil {
			t.Fatal(err)
		}
	}
	f, _ := c.Get("a", true)
	f.Close()
	if err := c.Resize(40); err != nil { // keeps the two newest: d and a
		t.Fatal(err)
	}
	if !has(c, "a") || has(c, "b") || has(c, "c") || !has(c, "d") {
		t.Fatalf("resize kept: a=%v b=%v c=%v d=%v", has(c, "a"), has(c, "b"), has(c, "c"), has(c, "d"))
	}
	if s := c.Stats(); s.Limit != 40 || s.Used != 40 {
		t.Fatalf("stats: %+v", s)
	}
	if n, _ := st.SettingInt(bg(), store.SettingCacheBytes, 0); n != 40 {
		t.Fatalf("the new size must be stored: %d", n)
	}
	if err := c.Resize(1000); err != nil { // going up evicts nothing
		t.Fatal(err)
	}
	if c.Stats().Pieces != 2 {
		t.Fatal("growing must not evict")
	}
	if err := c.SetMaxFile(7); err != nil || c.Allowed(8) || !c.Allowed(7) {
		t.Fatalf("max file: %v", err)
	}
	if n, _ := st.SettingInt(bg(), store.SettingCacheMaxFile, 0); n != 7 {
		t.Fatal("max file not stored")
	}
}

func TestPurgeAndClear(t *testing.T) {
	c, _, dir := newCache(t, 100)
	_ = c.Put("v1/aa/bb/x", chunk(10, 1))
	_ = c.Put("v1/aa/bb/y", chunk(10, 1))
	_ = c.Put("v1/aa/bb/z", chunk(10, 1))
	if err := c.Purge("v1/aa/bb/x", "v1/aa/bb/unknown"); err != nil {
		t.Fatal(err)
	}
	if has(c, "v1/aa/bb/x") || c.Stats().Used != 20 || c.Stats().Pieces != 2 {
		t.Fatalf("purge: %+v", c.Stats())
	}
	if err := c.Clear(); err != nil {
		t.Fatal(err)
	}
	if s := c.Stats(); s.Used != 0 || s.Pieces != 0 || has(c, "v1/aa/bb/y") {
		t.Fatalf("clear: %+v", s)
	}
	if err := c.Put("v1/aa/bb/after", chunk(10, 1)); err != nil { // still works after Clear
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "obj", "v1", "aa", "bb", "after")); err != nil {
		t.Fatal(err)
	}
}

func TestBadKeys(t *testing.T) {
	c, _, _ := newCache(t, 100)
	for _, k := range []string{"", "../x", "/abs", "a/../b", "A", "a b"} {
		if err := c.Put(k, chunk(1, 1)); !errors.Is(err, ErrBadKey) {
			t.Errorf("put %q: %v", k, err)
		}
		if _, ok := c.Get(k, true); ok {
			t.Errorf("get %q", k)
		}
	}
}

func TestReconcileAfterACrash(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	_ = st.SetSettingInt(bg(), store.SettingCacheBytes, 1000)
	dir := t.TempDir()
	c, _ := Open(dir, st)
	_ = c.Put("good", chunk(10, 1))
	_ = c.Put("gone", chunk(10, 2))
	_ = c.Put("short", chunk(10, 3))
	_ = c.Close()

	// Simulated crash leftovers: a file the index lost, an index row whose file is missing, a truncated file,
	// a half-written temp file.
	_ = os.Remove(filepath.Join(dir, "obj", "gone"))
	_ = os.WriteFile(filepath.Join(dir, "obj", "short"), chunk(4, 3), 0o600)
	_ = os.WriteFile(filepath.Join(dir, "obj", "orphan"), chunk(50, 9), 0o600)
	_ = os.MkdirAll(filepath.Join(dir, "tmp"), 0o700)
	_ = os.WriteFile(filepath.Join(dir, "tmp", "put-123"), chunk(5, 1), 0o600)

	c2, err := Open(dir, st)
	if err != nil {
		t.Fatal(err)
	}
	defer c2.Close()
	if !has(c2, "good") || has(c2, "gone") || has(c2, "short") || has(c2, "orphan") {
		t.Fatalf("reconcile: good=%v gone=%v short=%v orphan=%v", has(c2, "good"), has(c2, "gone"), has(c2, "short"), has(c2, "orphan"))
	}
	if s := c2.Stats(); s.Used != 10 || s.Pieces != 1 {
		t.Fatalf("counters: %+v", s)
	}
	if _, err := os.Stat(filepath.Join(dir, "tmp", "put-123")); err == nil {
		t.Fatal("temp files must be cleared")
	}
	var n int
	_ = st.DB().QueryRow(`SELECT COUNT(*) FROM cache_pieces`).Scan(&n)
	if n != 1 {
		t.Fatalf("index rows: %d", n)
	}
}

func TestLastUseSurvivesARestart(t *testing.T) {
	st, _ := store.Open(t.TempDir())
	defer st.Close()
	_ = st.SetSettingInt(bg(), store.SettingCacheBytes, 30)
	dir := t.TempDir()
	c, _ := Open(dir, st)
	for _, k := range []string{"a", "b", "c"} {
		_ = c.Put(k, chunk(10, 1))
	}
	f, _ := c.Get("a", true) // a is newest; b the oldest
	f.Close()
	_ = c.Close() // flushes the last-use times
	c2, _ := Open(dir, st)
	defer c2.Close()
	_ = c2.Put("d", chunk(10, 1))
	if has(c2, "b") || !has(c2, "a") {
		t.Fatalf("after restart: a=%v b=%v", has(c2, "a"), has(c2, "b"))
	}
}

func TestConcurrentPutsStayWithinTheLimitAndConsistent(t *testing.T) {
	c, st, _ := newCache(t, 500)
	var wg sync.WaitGroup
	for g := 0; g < 16; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 40; i++ {
				k := fmt.Sprintf("k%d", (g*7+i)%50)
				if err := c.Put(k, chunk(10+i%5, byte(g))); err != nil {
					t.Errorf("put: %v", err)
					return
				}
				if f, ok := c.Get(fmt.Sprintf("k%d", i%50), true); ok {
					f.Close()
				}
			}
		}()
	}
	wg.Wait()
	s := c.Stats()
	if s.Used > 500 {
		t.Fatalf("over the limit: %+v", s)
	}
	var sum int64
	var n int
	_ = st.DB().QueryRow(`SELECT COALESCE(SUM(size),0), COUNT(*) FROM cache_pieces`).Scan(&sum, &n)
	if sum != s.Used || n != s.Pieces {
		t.Fatalf("counters %+v disagree with the index (%d bytes, %d rows)", s, sum, n)
	}
	var onDisk int64
	_ = filepath.WalkDir(filepath.Join(c.dir, "obj"), func(p string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			fi, _ := d.Info()
			onDisk += fi.Size()
		}
		return nil
	})
	if onDisk != s.Used {
		t.Fatalf("disk holds %d bytes, counter says %d", onDisk, s.Used)
	}
}

func TestDiskFreeAndMaxLimit(t *testing.T) {
	c, _, _ := newCache(t, 100)
	free, err := c.DiskFree()
	if err != nil || free <= 0 {
		t.Fatalf("free: %d %v", free, err)
	}
	m, err := c.MaxLimit()
	if err != nil || m <= 0 || m > free {
		t.Fatalf("max limit: %d %v", m, err)
	}
}

func TestReconcileWhileInUse(t *testing.T) {
	c, _, _ := newCache(t, 1000)
	if err := c.Put("a", make([]byte, 100)); err != nil {
		t.Fatal(err)
	}
	if err := c.Put("b", make([]byte, 50)); err != nil {
		t.Fatal(err)
	}
	// Drop a file behind the cache's back and leave an orphan: Reconcile heals both and keeps the counters right.
	p, _ := c.path("a")
	if err := os.Remove(p); err != nil {
		t.Fatal(err)
	}
	if err := c.Reconcile(bg()); err != nil {
		t.Fatal(err)
	}
	st := c.Stats()
	if st.Used != 50 || st.Pieces != 1 {
		t.Fatalf("after reconcile: used=%d pieces=%d, want 50 and 1", st.Used, st.Pieces)
	}
	if !c.Has("b") || c.Has("a") {
		t.Fatalf("after reconcile: has b=%v has a=%v", c.Has("b"), c.Has("a"))
	}
	if err := c.Reconcile(bg()); err != nil { // twice: counters must not drift
		t.Fatal(err)
	}
	if st := c.Stats(); st.Used != 50 || st.Pieces != 1 {
		t.Fatalf("second reconcile drifted: used=%d pieces=%d", st.Used, st.Pieces)
	}
}
