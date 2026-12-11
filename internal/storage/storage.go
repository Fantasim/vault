// Package storage is where locked file chunks (and encrypted database copies) are kept: one Backend interface with
// two implementations, a plain folder ("dir", for development and tests) and the Hetzner Storage Box over SFTP.
package storage

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"

	"vault/internal/config"
)

// Errors a Backend returns.
var (
	// ErrNotFound: the object does not exist.
	ErrNotFound = errors.New("storage: object not found")
	// ErrNoFreeInfo: the backend cannot say how much space is left.
	ErrNoFreeInfo = errors.New("storage: free space unknown")
	// ErrBadKey: the key is not a valid object key.
	ErrBadKey = errors.New("storage: bad object key")
	// ErrShortWrite: fewer or more bytes arrived than announced.
	ErrShortWrite = errors.New("storage: size mismatch")
)

// Backend keeps objects (opaque byte strings) under keys. Keys are random (NewKey) so a provider cannot tell which
// objects belong to one file. All methods are safe for concurrent use.
type Backend interface {
	// Kind names the backend ("dir", "sftp") for the admin page.
	Kind() string
	// Put stores size bytes from r under key, atomically: readers never see a partial object. A negative size means
	// "unknown, take everything". Putting an existing key replaces it.
	Put(ctx context.Context, key string, r io.Reader, size int64) error
	// Get opens length bytes of the object from offset off (length < 0 = to the end). ErrNotFound if missing.
	Get(ctx context.Context, key string, off, length int64) (io.ReadCloser, error)
	// Delete removes the object. A missing object is not an error.
	Delete(ctx context.Context, key string) error
	// Stat returns the object's size, or ErrNotFound.
	Stat(ctx context.Context, key string) (int64, error)
	// List returns the keys that start with prefix (used for the database backups).
	List(ctx context.Context, prefix string) ([]string, error)
	// Free returns free and total bytes of the place the objects live in, or ErrNoFreeInfo.
	Free(ctx context.Context) (free, total int64, err error)
	// Close releases connections.
	Close() error
}

var keyRe = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]*(/[a-z0-9][a-z0-9._-]*)*$`)

// CheckKey refuses keys that could escape the storage root or are not plain lower-case names.
func CheckKey(key string) error {
	if len(key) == 0 || len(key) > 200 || !keyRe.MatchString(key) || strings.Contains(key, "..") {
		return fmt.Errorf("%w: %q", ErrBadKey, key)
	}
	return nil
}

// NewKey makes a fresh random object key: v1/ab/cd/<32 hex>. The two shard folders keep any directory small.
func NewKey() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("crypto/rand failed: " + err.Error())
	}
	h := hex.EncodeToString(b[:])
	return "v1/" + h[0:2] + "/" + h[2:4] + "/" + h
}

// Open builds the backend chosen by VAULT_STORAGE: "dir:/path" or "sftp://user@host:port/base".
func Open(cfg config.Config) (Backend, error) {
	switch {
	case strings.HasPrefix(cfg.Storage, "dir:"):
		return OpenDir(strings.TrimPrefix(cfg.Storage, "dir:"))
	case strings.HasPrefix(cfg.Storage, "sftp://"):
		sc, err := ParseSFTP(cfg.Storage, cfg.SFTPKey, cfg.SFTPKnownHosts)
		if err != nil {
			return nil, err
		}
		return OpenSFTP(sc)
	default:
		return nil, fmt.Errorf("storage: %q must start with dir: or sftp://", cfg.Storage)
	}
}
