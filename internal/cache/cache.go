// Package cache is the disk cache of locked chunks on the VPS (docs/PROTOCOL.md section 5). It holds chunks already
// fetched from the storage backend, so opening the same file again (seeking in a video, a PDF, a ZIP listing) does
// not go back to the Storage Box. What it holds is ciphertext: a copy of the disk reveals nothing.
//
// Rules: only reads that open something in the page fill it (the caller decides: downloads never call Put); the
// least recently used chunk leaves first; its size is a setting the admin changes; a file purged from the service is
// purged from here at once. The index is the cache_pieces table in the main database; the chunks are plain files.
package cache

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"vault/internal/store"
)

// Defaults (PROTOCOL.md 5): 100 GB, files over 1 GB are never cached.
const (
	DefaultLimit   int64 = 100_000_000_000 // 100 GB, decimal like everything members and the admin see
	DefaultMaxFile int64 = 1_000_000_000
	flushEvery           = 5 * time.Second
)

// ErrBadKey is returned for an object key that is not a plain lower-case path.
var ErrBadKey = errors.New("cache: bad object key")

var keyRe = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]*(/[a-z0-9][a-z0-9._-]*)*$`)

// Stats is a snapshot for the admin page.
type Stats struct {
	Limit     int64 // size setting
	Used      int64 // bytes held
	Pieces    int   // chunks held
	Hits      int64 // reads to open something that found the chunk
	Misses    int64 // reads to open something that did not
	Evictions int64
	MaxFile   int64 // files larger than this are never cached
}

// Cache is safe for concurrent use.
type Cache struct {
	dir string
	st  *store.Store
	db  *sql.DB

	mu      sync.Mutex
	limit   int64
	maxFile int64
	used    int64
	pieces  int
	dirty   map[string]int64 // last-use times not yet written to the index
	lastTS  int64            // strictly increasing clock
	now     func() int64

	hits, misses, evictions atomic.Int64

	stop chan struct{}
	done chan struct{}
}

// Open prepares the cache in dir, reads its settings from the database, makes the index and the folder agree (a
// crash may have left either ahead of the other) and starts the background flush of last-use times.
func Open(dir string, st *store.Store) (*Cache, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("cache: create %s: %w", dir, err)
	}
	ctx := context.Background()
	limit, err := st.SettingInt(ctx, store.SettingCacheBytes, DefaultLimit)
	if err != nil {
		return nil, err
	}
	maxFile, err := st.SettingInt(ctx, store.SettingCacheMaxFile, DefaultMaxFile)
	if err != nil {
		return nil, err
	}
	c := &Cache{
		dir: dir, st: st, db: st.DB(), limit: limit, maxFile: maxFile,
		dirty: map[string]int64{}, now: store.NowMs,
		stop: make(chan struct{}), done: make(chan struct{}),
	}
	if err := c.reconcile(ctx); err != nil {
		return nil, err
	}
	go c.flushLoop()
	return c, nil
}

// Close writes the pending last-use times and stops the background work.
func (c *Cache) Close() error {
	select {
	case <-c.stop:
	default:
		close(c.stop)
	}
	<-c.done
	return c.Flush(context.Background())
}

func (c *Cache) flushLoop() {
	defer close(c.done)
	t := time.NewTicker(flushEvery)
	defer t.Stop()
	for {
		select {
		case <-c.stop:
			return
		case <-t.C:
			_ = c.Flush(context.Background())
		}
	}
}

func (c *Cache) path(okey string) (string, error) {
	if len(okey) > 200 || !keyRe.MatchString(okey) || strings.Contains(okey, "..") {
		return "", fmt.Errorf("%w: %q", ErrBadKey, okey)
	}
	return filepath.Join(c.dir, "obj", filepath.FromSlash(okey)), nil
}

// tick returns a strictly increasing timestamp so that "least recently used" is exact even within one millisecond.
// Callers hold c.mu.
func (c *Cache) tick() int64 {
	t := c.now()
	if t <= c.lastTS {
		t = c.lastTS + 1
	}
	c.lastTS = t
	return t
}

// Allowed says whether a file of this stored size may be cached at all (PROTOCOL.md: over maxFile it never is).
func (c *Cache) Allowed(sizeCT int64) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return sizeCT <= c.maxFile
}

// Get opens a cached chunk. When it is there the caller must Close the file. Pass touch = true for a read that opens
// something in the page: it counts as a hit or a miss and makes the chunk the most recently used. Pass false for a
// download: the chunk is served if present, but nothing is counted or refreshed (a download must not shape the cache).
func (c *Cache) Get(okey string, touch bool) (*os.File, bool) {
	p, err := c.path(okey)
	if err != nil {
		return nil, false
	}
	f, err := os.Open(p)
	if err != nil {
		if touch {
			c.misses.Add(1)
		}
		return nil, false
	}
	if touch {
		c.hits.Add(1)
		c.mu.Lock()
		c.dirty[okey] = c.tick()
		c.mu.Unlock()
	}
	return f, true
}

// Has reports whether the chunk is cached, without counting or refreshing it.
func (c *Cache) Has(okey string) bool {
	p, err := c.path(okey)
	if err != nil {
		return false
	}
	_, err = os.Stat(p)
	return err == nil
}

// Put stores a chunk as the most recently used, evicting the oldest ones to make room. A chunk larger than the whole
// limit is skipped (no error). The write is atomic: readers never see a partial file.
func (c *Cache) Put(okey string, data []byte) error {
	p, err := c.path(okey)
	if err != nil {
		return err
	}
	size := int64(len(data))
	c.mu.Lock()
	defer c.mu.Unlock()
	if size > c.limit || c.limit <= 0 {
		return nil
	}
	ctx := context.Background()
	old, err := c.pieceSize(ctx, okey)
	if err != nil {
		return err
	}
	// Making room may evict this very key (it was the oldest). Then the room made was short by its old size: make
	// room again for the whole piece, until what is counted as replaced is what is really there.
	for {
		if err := c.evictFor(ctx, size-old); err != nil {
			return err
		}
		now, err := c.pieceSize(ctx, okey)
		if err != nil {
			return err
		}
		if now == old {
			break
		}
		old = now
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return fmt.Errorf("cache: mkdir: %w", err)
	}
	tmp, err := os.CreateTemp(c.tmpDir(), "put-*")
	if err != nil {
		return fmt.Errorf("cache: temp file: %w", err)
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmp.Name())
		return fmt.Errorf("cache: write: %w", err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmp.Name())
		return fmt.Errorf("cache: close: %w", err)
	}
	if err := os.Rename(tmp.Name(), p); err != nil {
		_ = os.Remove(tmp.Name())
		return fmt.Errorf("cache: rename: %w", err)
	}
	ts := c.tick()
	if _, err := c.db.ExecContext(ctx, `INSERT INTO cache_pieces (okey, size, last_used) VALUES (?,?,?)
		ON CONFLICT(okey) DO UPDATE SET size = excluded.size, last_used = excluded.last_used`, okey, size, ts); err != nil {
		_ = os.Remove(p)
		return fmt.Errorf("cache: index: %w", err)
	}
	delete(c.dirty, okey)
	c.used += size - old
	if old == 0 {
		c.pieces++
	}
	return nil
}

func (c *Cache) tmpDir() string {
	d := filepath.Join(c.dir, "tmp")
	_ = os.MkdirAll(d, 0o700)
	return d
}

// pieceSize returns the indexed size of okey, 0 when absent. Callers hold c.mu.
func (c *Cache) pieceSize(ctx context.Context, okey string) (int64, error) {
	var n int64
	err := c.db.QueryRowContext(ctx, `SELECT size FROM cache_pieces WHERE okey = ?`, okey).Scan(&n)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	if err != nil {
		return 0, fmt.Errorf("cache: read index: %w", err)
	}
	return n, nil
}

// evictFor makes room for need more bytes by removing the least recently used chunks. Callers hold c.mu.
func (c *Cache) evictFor(ctx context.Context, need int64) error {
	if need < 0 {
		need = 0
	}
	if c.used+need <= c.limit {
		return nil
	}
	return c.evictDown(ctx, c.limit-need)
}

// evictDown removes oldest chunks until used <= target. Callers hold c.mu.
func (c *Cache) evictDown(ctx context.Context, target int64) error {
	if err := c.flushLocked(ctx); err != nil {
		return err
	}
	for c.used > target {
		rows, err := c.db.QueryContext(ctx, `SELECT okey, size FROM cache_pieces ORDER BY last_used ASC, okey ASC LIMIT 64`)
		if err != nil {
			return fmt.Errorf("cache: choose victims: %w", err)
		}
		type victim struct {
			okey string
			size int64
		}
		var vs []victim
		for rows.Next() {
			var v victim
			if err := rows.Scan(&v.okey, &v.size); err != nil {
				_ = rows.Close()
				return fmt.Errorf("cache: scan: %w", err)
			}
			vs = append(vs, v)
		}
		_ = rows.Close()
		if len(vs) == 0 {
			c.used, c.pieces = 0, 0 // index empty: whatever the counter said was wrong
			return nil
		}
		for _, v := range vs {
			if c.used <= target {
				break
			}
			if err := c.removeLocked(ctx, v.okey, v.size); err != nil {
				return err
			}
			c.evictions.Add(1)
		}
	}
	return nil
}

// removeLocked deletes one chunk's file and index row. Callers hold c.mu.
func (c *Cache) removeLocked(ctx context.Context, okey string, size int64) error {
	p, err := c.path(okey)
	if err == nil {
		if err := os.Remove(p); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return fmt.Errorf("cache: remove file: %w", err)
		}
	}
	res, err := c.db.ExecContext(ctx, `DELETE FROM cache_pieces WHERE okey = ?`, okey)
	if err != nil {
		return fmt.Errorf("cache: remove index: %w", err)
	}
	if n, _ := res.RowsAffected(); n > 0 {
		c.used -= size
		c.pieces--
	}
	delete(c.dirty, okey)
	return nil
}

// Purge removes chunks (a file was deleted for good). Unknown keys are ignored.
func (c *Cache) Purge(okeys ...string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	ctx := context.Background()
	for _, k := range okeys {
		size, err := c.pieceSize(ctx, k)
		if err != nil {
			return err
		}
		if size == 0 {
			if p, perr := c.path(k); perr == nil {
				_ = os.Remove(p) // a stray file the index does not know
			}
			continue
		}
		if err := c.removeLocked(ctx, k, size); err != nil {
			return err
		}
	}
	return nil
}

// Resize changes the size limit (kept in the settings table) and evicts the oldest chunks when it went down. The
// admin API refuses sizes outside 1 GB .. 80 % of the free disk before calling this.
func (c *Cache) Resize(limit int64) error {
	if limit < 0 {
		return fmt.Errorf("cache: negative limit")
	}
	ctx := context.Background()
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.st.SetSettingInt(ctx, store.SettingCacheBytes, limit); err != nil {
		return err
	}
	c.limit = limit
	return c.evictDown(ctx, limit)
}

// SetMaxFile changes the size above which a file is never cached.
func (c *Cache) SetMaxFile(n int64) error {
	if n < 0 {
		return fmt.Errorf("cache: negative max file size")
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.st.SetSettingInt(context.Background(), store.SettingCacheMaxFile, n); err != nil {
		return err
	}
	c.maxFile = n
	return nil
}

// Clear removes everything.
func (c *Cache) Clear() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	ctx := context.Background()
	if _, err := c.db.ExecContext(ctx, `DELETE FROM cache_pieces`); err != nil {
		return fmt.Errorf("cache: clear index: %w", err)
	}
	if err := os.RemoveAll(filepath.Join(c.dir, "obj")); err != nil {
		return fmt.Errorf("cache: clear files: %w", err)
	}
	c.used, c.pieces = 0, 0
	c.dirty = map[string]int64{}
	return nil
}

// Stats returns the counters (hits and misses are since the process started).
func (c *Cache) Stats() Stats {
	c.mu.Lock()
	defer c.mu.Unlock()
	return Stats{Limit: c.limit, Used: c.used, Pieces: c.pieces, Hits: c.hits.Load(), Misses: c.misses.Load(),
		Evictions: c.evictions.Load(), MaxFile: c.maxFile}
}

// Flush writes the pending last-use times to the index.
func (c *Cache) Flush(ctx context.Context) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.flushLocked(ctx)
}

func (c *Cache) flushLocked(ctx context.Context) error {
	if len(c.dirty) == 0 {
		return nil
	}
	err := c.st.WithTx(ctx, func(tx *sql.Tx) error {
		for k, ts := range c.dirty {
			if _, err := tx.ExecContext(ctx, `UPDATE cache_pieces SET last_used = ? WHERE okey = ? AND last_used < ?`, ts, k, ts); err != nil {
				return fmt.Errorf("cache: flush: %w", err)
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	c.dirty = map[string]int64{}
	return nil
}

// Reconcile makes the index and the folder agree while the cache is in use (the hourly job). It holds the lock, so no
// Put is half-way, writes the pending last-use times first, and rebuilds the counters from what it finds.
func (c *Cache) Reconcile(ctx context.Context) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.flushLocked(ctx); err != nil {
		return err
	}
	c.used, c.pieces = 0, 0
	return c.reconcile(ctx)
}

// reconcile makes the index and the folder agree after a crash: rows without a file or with the wrong size are
// dropped, files without a row are deleted, the temp folder is emptied, and the counters are rebuilt.
func (c *Cache) reconcile(ctx context.Context) error {
	_ = os.RemoveAll(filepath.Join(c.dir, "tmp"))
	rows, err := c.db.QueryContext(ctx, `SELECT okey, size FROM cache_pieces`)
	if err != nil {
		return fmt.Errorf("cache: read index: %w", err)
	}
	type row struct {
		okey string
		size int64
	}
	var all []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.okey, &r.size); err != nil {
			_ = rows.Close()
			return fmt.Errorf("cache: scan: %w", err)
		}
		all = append(all, r)
	}
	_ = rows.Close()
	known := map[string]bool{}
	for _, r := range all {
		p, perr := c.path(r.okey)
		fi, serr := os.Stat(p)
		if perr != nil || serr != nil || fi.Size() != r.size {
			if _, err := c.db.ExecContext(ctx, `DELETE FROM cache_pieces WHERE okey = ?`, r.okey); err != nil {
				return fmt.Errorf("cache: drop stale row: %w", err)
			}
			if perr == nil {
				_ = os.Remove(p)
			}
			continue
		}
		known[p] = true
		c.used += r.size
		c.pieces++
	}
	root := filepath.Join(c.dir, "obj")
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() && !known[p] {
			_ = os.Remove(p)
		}
		return nil
	})
	return nil
}

// DiskFree returns the free bytes of the file system the cache lives on.
func (c *Cache) DiskFree() (int64, error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(c.dir, &st); err != nil {
		return 0, fmt.Errorf("cache: statfs: %w", err)
	}
	return int64(st.Bavail) * int64(st.Bsize), nil
}

// MaxLimit is the largest size the admin may set: 80 % of the free disk (PROTOCOL.md 6.5).
func (c *Cache) MaxLimit() (int64, error) {
	free, err := c.DiskFree()
	if err != nil {
		return 0, err
	}
	return free / 10 * 8, nil
}
