// Package config reads every setting from the environment, once, at startup.
package config

import (
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"
)

// Config holds the process settings.
type Config struct {
	Addr       string // HTTP listen address, e.g. 127.0.0.1:8091
	DataDir    string // folder holding vault.db, thumbs/ and cache/
	PublicHost string // e.g. files.arysociety.com, for the invite links the CLI prints
	DevMode    bool   // false = cookies are Secure, HSTS is sent
	Secret     string // HMAC key for the fake salts of unknown names (>= 32 chars)

	// TrustedProxy (VAULT_TRUSTED_PROXY=true) is for running behind the local nginx: the client address is then the LAST
	// entry of X-Forwarded-For, read only when the direct peer is loopback. nginx MUST append to the header with
	//     proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
	// (it then adds the address it saw to whatever the client sent, so the last entry is the real one). Without the
	// flag every client looks like 127.0.0.1 and one person's wrong passwords lock everyone out; with the flag on and
	// the server reachable directly, the header could be forged, so the server warns when it listens on a non-loopback address.
	TrustedProxy bool

	// CacheLocal (VAULT_CACHE_LOCAL=true) keeps the disk cache working even when files are stored in a folder on this
	// machine. Off by default, because a second copy on the same disk gains nothing; the tests turn it on.
	CacheLocal bool

	// WebDir (VAULT_WEB_DIR) serves the browser app from this folder instead of the copy built into the program. For
	// the end-to-end tests only (they swap the app mid-test to play a deploy), so it needs VAULT_DEV_MODE=true.
	WebDir string

	// Storage backend (PROTOCOL.md 5): "dir:/path" or "sftp://user@host:port/base".
	Storage        string
	SFTPKey        string // path of the SSH private key
	SFTPKnownHosts string // path of the known_hosts file; unknown hosts are refused

	MaxTotalBytes int64  // hard cap on everything stored (all members, uploads in progress included)
	BackupKey     []byte // 32 bytes: encrypts the nightly database copy; nil = no remote copy

	// FFmpeg (VAULT_FFMPEG) is the program that makes the light copies of songs and videos in unlocked folders
	// (PROTOCOL.md 4.8): a path, "off", or empty for the one installed, if any.
	FFmpeg string

	// Admin page cost figures (PROTOCOL.md 6.5).
	BoxKind       string  // e.g. BX21
	BoxTotalBytes int64   // size of the storage box
	BoxPriceMonth float64 // monthly price, excluding VAT
}

// Load reads and validates the environment.
func Load() (Config, error) {
	c := load()
	var errs []string
	if len(c.Secret) < 32 {
		errs = append(errs, "VAULT_SECRET must be at least 32 characters")
	}
	if c.MaxTotalBytes <= 0 {
		errs = append(errs, "VAULT_MAX_TOTAL_GB must be positive")
	}
	if c.BoxTotalBytes <= 0 {
		errs = append(errs, "VAULT_BOX_TOTAL_GB must be positive")
	}
	if c.WebDir != "" && !c.DevMode {
		errs = append(errs, "VAULT_WEB_DIR is for tests only and needs VAULT_DEV_MODE=true")
	}
	if c.BoxPriceMonth < 0 {
		errs = append(errs, "VAULT_BOX_PRICE_MONTH must not be negative")
	}
	if v := os.Getenv("VAULT_BACKUP_KEY"); v != "" {
		k, err := decodeKey(v)
		if err != nil {
			errs = append(errs, "VAULT_BACKUP_KEY: "+err.Error())
		}
		c.BackupKey = k
	}
	if err := c.validateStorage(); err != nil {
		errs = append(errs, err.Error())
	}
	if len(errs) > 0 {
		return c, errors.New(strings.Join(errs, "; "))
	}
	return c, nil
}

// LoadForCLI is like Load but only needs what the command-line tools use (no validation of secrets or storage).
func LoadForCLI() Config {
	return load()
}

func load() Config {
	c := Config{
		Addr:           env("VAULT_ADDR", "127.0.0.1:8091"),
		DataDir:        env("VAULT_DATA_DIR", "./data"),
		PublicHost:     env("VAULT_PUBLIC_HOST", "localhost:8091"),
		DevMode:        envBool("VAULT_DEV_MODE", false),
		Secret:         os.Getenv("VAULT_SECRET"),
		TrustedProxy:   envBool("VAULT_TRUSTED_PROXY", false),
		CacheLocal:     envBool("VAULT_CACHE_LOCAL", false),
		WebDir:         os.Getenv("VAULT_WEB_DIR"),
		Storage:        os.Getenv("VAULT_STORAGE"),
		SFTPKey:        os.Getenv("VAULT_SFTP_KEY"),
		SFTPKnownHosts: os.Getenv("VAULT_SFTP_KNOWN_HOSTS"),
		MaxTotalBytes:  int64(envFloat("VAULT_MAX_TOTAL_GB", 4500) * 1e9), // GB are decimal: 1 GB = 1e9 bytes
		BoxKind:        env("VAULT_BOX_KIND", "BX21"),
		BoxTotalBytes:  int64(envFloat("VAULT_BOX_TOTAL_GB", 5000) * 1e9),
		BoxPriceMonth:  envFloat("VAULT_BOX_PRICE_MONTH", 10.90),
	}
	switch v := os.Getenv("VAULT_FFMPEG"); v {
	case "":
		c.FFmpeg, _ = exec.LookPath("ffmpeg")
	case "off":
	default:
		c.FFmpeg = v
	}
	if c.Storage == "" {
		c.Storage = "dir:" + c.DataDir + "/files"
	}
	return c
}

// validateStorage checks VAULT_STORAGE and, for sftp, the key and known_hosts settings.
func (c Config) validateStorage() error {
	switch {
	case strings.HasPrefix(c.Storage, "dir:"):
		if strings.TrimPrefix(c.Storage, "dir:") == "" {
			return errors.New("VAULT_STORAGE: dir: needs a path")
		}
	case strings.HasPrefix(c.Storage, "sftp://"):
		u, err := url.Parse(c.Storage)
		if err != nil || u.Hostname() == "" || u.User == nil || u.User.Username() == "" {
			return errors.New("VAULT_STORAGE: sftp URL must look like sftp://user@host:port/base")
		}
		if c.SFTPKey == "" {
			return errors.New("VAULT_SFTP_KEY (path of the SSH private key) is required for sftp storage")
		}
		if c.SFTPKnownHosts == "" {
			return errors.New("VAULT_SFTP_KNOWN_HOSTS (path of the known_hosts file) is required for sftp storage")
		}
	default:
		return fmt.Errorf("VAULT_STORAGE %q must start with dir: or sftp://", c.Storage)
	}
	return nil
}

// decodeKey accepts 32 bytes as 64 hex characters or base64 (standard or URL, padded or not).
func decodeKey(v string) ([]byte, error) {
	v = strings.TrimSpace(v)
	if b, err := hex.DecodeString(v); err == nil && len(b) == 32 {
		return b, nil
	}
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
		if b, err := enc.DecodeString(v); err == nil && len(b) == 32 {
			return b, nil
		}
	}
	return nil, errors.New("must be 32 bytes, as 64 hex characters or base64 (make one with: openssl rand -hex 32)")
}

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func envBool(k string, d bool) bool {
	v := os.Getenv(k)
	if v == "" {
		return d
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		fmt.Fprintf(os.Stderr, "ignoring %s=%q: not a boolean\n", k, v)
		return d
	}
	return b
}

func envFloat(k string, d float64) float64 {
	v := os.Getenv(k)
	if v == "" {
		return d
	}
	f, err := strconv.ParseFloat(v, 64)
	if err != nil {
		fmt.Fprintf(os.Stderr, "ignoring %s=%q: not a number\n", k, v)
		return d
	}
	return f
}
