// Package store is the only code that talks to SQLite. It holds accounts, sessions, invites, the folder and file
// index (locked names and keys only), upload state, settings, the cache index and the download history.
package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"embed"
	"encoding/base64"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	_ "modernc.org/sqlite" // pure Go driver, registers "sqlite"
)

// Sentinel errors the server maps to HTTP statuses.
var (
	ErrNotFound    = errors.New("not found")
	ErrNameTaken   = errors.New("name taken")
	ErrBadInvite   = errors.New("bad invite")
	ErrUsersExist  = errors.New("accounts already exist")
	ErrQuotaLower  = errors.New("a quota is never lowered")
	ErrQuotaSmall  = errors.New("quota below the minimum")
	ErrIsAdmin     = errors.New("not allowed for the admin")
	ErrExists      = errors.New("already exists")
	ErrCycle       = errors.New("a folder cannot go inside itself")
	ErrDuplicate   = errors.New("duplicate content")
	ErrQuotaFull   = errors.New("quota full")
	ErrServiceFull = errors.New("service full")
	ErrTooBig      = errors.New("file too big")
	ErrDisabled    = errors.New("account paused")
	ErrIncomplete  = errors.New("upload incomplete")
	ErrChanged     = errors.New("changed since it was read")
)

// Limits and lifetimes (PROTOCOL.md).
const (
	InviteTTL  = 7 * 24 * time.Hour
	SessionTTL = 30 * 24 * time.Hour // sliding: renewed on use
	BinTTL     = 12 * time.Hour
	UploadTTL  = 7 * 24 * time.Hour
	MinQuota   = 100_000_000 // 100 MB (decimal, like every size members and the admin see)
	MaxFile    = 20 << 30    // 20 GiB of plain bytes
	ChunkSize  = 4 << 20     // 4 MiB of plaintext per chunk
	ChunkOver  = 28          // iv (12) + tag (16) added to every chunk

	inviteKeep = 30 * 24 * time.Hour // unused expired invites stay visible to the admin this long
)

var b64 = base64.RawURLEncoding

//go:embed migrations/*.sql
var migrationsFS embed.FS

// Store wraps the database handle. Everything else in the repo goes through its methods.
type Store struct {
	db  *sql.DB
	dir string // the data folder
}

// Open opens (creating if needed) dir/vault.db and applies the migrations.
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	// MkdirAll leaves an existing folder as it was: close it to everyone but the service user (the database holds
	// wrapped keys and sign-in proof hashes).
	if err := os.Chmod(dir, 0o700); err != nil {
		return nil, fmt.Errorf("protect data dir: %w", err)
	}
	dsn := "file:" + filepath.Join(dir, "vault.db") +
		"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)&_pragma=secure_delete(1)&_txlock=immediate"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	db.SetMaxOpenConns(8)
	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("ping database: %w", err)
	}
	s := &Store{db: db, dir: dir}
	if err := s.migrate(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

// Close closes the database.
func (s *Store) Close() error { return s.db.Close() }

// Dir is the data folder.
func (s *Store) Dir() string { return s.dir }

// DB gives the raw handle to code that lives next to the store (the cache index uses it). Prefer store methods.
func (s *Store) DB() *sql.DB { return s.db }

func (s *Store) migrate() error {
	if _, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)`); err != nil {
		return fmt.Errorf("create migrations table: %w", err)
	}
	entries, err := fs.ReadDir(migrationsFS, "migrations")
	if err != nil {
		return fmt.Errorf("read migrations: %w", err)
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, e.Name())
	}
	sort.Strings(names)
	for _, name := range names {
		var n int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM schema_migrations WHERE name = ?`, name).Scan(&n); err != nil {
			return fmt.Errorf("check migration %s: %w", name, err)
		}
		if n > 0 {
			continue
		}
		body, err := migrationsFS.ReadFile("migrations/" + name)
		if err != nil {
			return fmt.Errorf("read migration %s: %w", name, err)
		}
		tx, err := s.db.Begin()
		if err != nil {
			return fmt.Errorf("begin migration %s: %w", name, err)
		}
		if _, err := tx.Exec(string(body)); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("apply migration %s: %w", name, err)
		}
		if _, err := tx.Exec(`INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`, name, NowMs()); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("record migration %s: %w", name, err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("commit migration %s: %w", name, err)
		}
	}
	return nil
}

// NowMs is the current time in Unix milliseconds (tests may not replace it; they set rows directly).
func NowMs() int64 { return time.Now().UnixMilli() }

// RandToken returns n random bytes as b64u.
func RandToken(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic("crypto/rand failed: " + err.Error()) // the OS entropy source is gone; nothing safe to do
	}
	return b64.EncodeToString(b)
}

// RandHex returns n random bytes as lower-case hex (object keys).
func RandHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic("crypto/rand failed: " + err.Error())
	}
	const hexd = "0123456789abcdef"
	out := make([]byte, 0, 2*n)
	for _, x := range b {
		out = append(out, hexd[x>>4], hexd[x&15])
	}
	return string(out)
}

// inviteCodeChars is how many characters an invite code has (grouped by four with dashes). 12 characters of a
// 30-letter alphabet are about 59 bits: not guessable even with no lockout at all.
const inviteCodeChars = 12

// inviteCode returns a readable one-time code like K4M2-9XQD-7TWB (no 0/O/1/I/L/U). Characters are drawn by
// rejection sampling, so every letter is equally likely (no modulo bias).
func inviteCode() string {
	const alphabet = "23456789ABCDEFGHJKMNPQRSTVWXYZ"
	// Bytes below limit map evenly onto the alphabet; the few above it are thrown away and redrawn.
	const limit = 256 - 256%len(alphabet) // 240
	var sb strings.Builder
	buf := make([]byte, 32)
	n := 0
	for n < inviteCodeChars {
		if _, err := rand.Read(buf); err != nil {
			panic("crypto/rand failed: " + err.Error())
		}
		for _, x := range buf {
			if int(x) >= limit {
				continue
			}
			if n > 0 && n%4 == 0 {
				sb.WriteByte('-')
			}
			sb.WriteByte(alphabet[int(x)%len(alphabet)])
			n++
			if n == inviteCodeChars {
				break
			}
		}
	}
	return sb.String()
}

// WithTx runs fn in a transaction (immediate, so writers queue instead of failing). It commits when fn returns nil.
func (s *Store) WithTx(ctx context.Context, fn func(tx *sql.Tx) error) error {
	return withTx(ctx, s.db, fn)
}

func withTx(ctx context.Context, db *sql.DB, fn func(tx *sql.Tx) error) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin: %w", err)
	}
	if err := fn(tx); err != nil {
		_ = tx.Rollback()
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit: %w", err)
	}
	return nil
}

// BumpRev advances the member's change counter and returns the new value. Every change to a folder or file row
// stores this value in the row's rev, so the browser can ask for "what changed after N".
func BumpRev(ctx context.Context, tx *sql.Tx, userID int64) (int64, error) {
	var rev int64
	err := tx.QueryRowContext(ctx, `UPDATE users SET rev = rev + 1 WHERE id = ? RETURNING rev`, userID).Scan(&rev)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, fmt.Errorf("bump rev: %w", err)
	}
	return rev, nil
}

// Backup writes a consistent copy of the database (ciphertext only) to path, which must not exist yet.
func (s *Store) Backup(ctx context.Context, path string) error {
	q := "VACUUM INTO '" + strings.ReplaceAll(path, "'", "''") + "'"
	if _, err := s.db.ExecContext(ctx, q); err != nil {
		return fmt.Errorf("backup to %s: %w", path, err)
	}
	return nil
}

// DBSize is the size of the database file in bytes (the admin page shows it).
func (s *Store) DBSize() int64 {
	var n int64
	for _, suffix := range []string{"", "-wal"} {
		if fi, err := os.Stat(filepath.Join(s.dir, "vault.db"+suffix)); err == nil {
			n += fi.Size()
		}
	}
	return n
}
