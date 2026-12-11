package server

import (
	"bufio"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"vault/internal/store"
)

// The nightly database copy (PROTOCOL.md 5). The database holds every file's wrapped key: without it no file can be
// opened, so a copy is kept next to the files, encrypted with VAULT_BACKUP_KEY (it holds only locked material, but
// the copy is locked again anyway). Format, so that a truncated or edited copy is always noticed:
//
//	"VAULTBK2" | 16 random bytes (salt) | segments...
//	key      = HKDF-SHA-256(VAULT_BACKUP_KEY, salt, "vault/v1/backup"): every backup gets its own key, so the same
//	           (key, nonce) pair can never be used twice, however many nightly copies there are
//	segment  = flag (1 byte: 1 = last) | length (4 bytes, big endian) | AES-256-GCM(1 MiB of data at most)
//	nonce    = 4 zero bytes | segment number (8 bytes, big endian)
//	AAD      = "VAULTBK2" | segment number (8 bytes) | flag
//
// The first version of the format (VAULTBK1, random 4-byte nonce prefix under the long-lived key) was dropped before
// any release: copies in that format are refused.
const (
	backupMagic   = "VAULTBK2"
	backupSaltLen = 16
	backupInfo    = "vault/v1/backup"
	backupSegment = 1 << 20
	backupKeep    = 14
	backupPrefix  = "backups/"
)

var errBackupFormat = errors.New("backup: not a Vault backup, or damaged")

func backupAEAD(key, salt []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, errors.New("backup key must be 32 bytes")
	}
	dk, err := hkdf.Key(sha256.New, key, salt, backupInfo, 32)
	if err != nil {
		return nil, fmt.Errorf("backup key derivation: %w", err)
	}
	blk, err := aes.NewCipher(dk)
	if err != nil {
		return nil, fmt.Errorf("backup cipher: %w", err)
	}
	return cipher.NewGCM(blk)
}

func backupNonce(n uint64) []byte {
	nonce := make([]byte, 12)
	binary.BigEndian.PutUint64(nonce[4:], n)
	return nonce
}

func backupAAD(n uint64, flag byte) []byte {
	aad := make([]byte, 0, len(backupMagic)+9)
	aad = append(aad, backupMagic...)
	aad = binary.BigEndian.AppendUint64(aad, n)
	return append(aad, flag)
}

// EncryptBackup seals r into w with key.
func EncryptBackup(r io.Reader, w io.Writer, key []byte) error {
	salt := make([]byte, backupSaltLen)
	if _, err := rand.Read(salt); err != nil {
		return fmt.Errorf("backup salt: %w", err)
	}
	aead, err := backupAEAD(key, salt)
	if err != nil {
		return err
	}
	if _, err := w.Write(append([]byte(backupMagic), salt...)); err != nil {
		return fmt.Errorf("write backup header: %w", err)
	}
	br := bufio.NewReaderSize(r, backupSegment+1)
	buf := make([]byte, backupSegment)
	for n := uint64(0); ; n++ {
		got, err := io.ReadFull(br, buf)
		if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
			return fmt.Errorf("read database copy: %w", err)
		}
		flag := byte(0)
		if _, perr := br.Peek(1); perr != nil { // nothing follows: this is the last segment (possibly empty)
			flag = 1
		}
		ct := aead.Seal(nil, backupNonce(n), buf[:got], backupAAD(n, flag))
		hdr := binary.BigEndian.AppendUint32([]byte{flag}, uint32(len(ct)))
		if _, err := w.Write(append(hdr, ct...)); err != nil {
			return fmt.Errorf("write backup: %w", err)
		}
		if flag == 1 {
			return nil
		}
	}
}

// DecryptBackup opens a copy made by EncryptBackup. A wrong key, an edit, a missing end: all are errors.
func DecryptBackup(r io.Reader, w io.Writer, key []byte) error {
	br := bufio.NewReader(r)
	head := make([]byte, len(backupMagic)+backupSaltLen)
	if _, err := io.ReadFull(br, head); err != nil || string(head[:len(backupMagic)]) != backupMagic {
		return errBackupFormat
	}
	aead, err := backupAEAD(key, head[len(backupMagic):])
	if err != nil {
		return err
	}
	for n := uint64(0); ; n++ {
		hdr := make([]byte, 5)
		if _, err := io.ReadFull(br, hdr); err != nil {
			return errBackupFormat // ended before the last segment
		}
		flag, size := hdr[0], binary.BigEndian.Uint32(hdr[1:])
		if flag > 1 || size < uint32(aead.Overhead()) || size > backupSegment+uint32(aead.Overhead()) {
			return errBackupFormat
		}
		ct := make([]byte, size)
		if _, err := io.ReadFull(br, ct); err != nil {
			return errBackupFormat
		}
		pt, err := aead.Open(nil, backupNonce(n), ct, backupAAD(n, flag))
		if err != nil {
			return fmt.Errorf("%w (wrong key?)", errBackupFormat)
		}
		if _, err := w.Write(pt); err != nil {
			return fmt.Errorf("write restored database: %w", err)
		}
		if flag == 1 {
			if _, err := br.Peek(1); err == nil {
				return errBackupFormat // data after the last segment
			}
			return nil
		}
	}
}

// DecryptBackupFile restores an encrypted copy to a database file (it must not exist yet).
func DecryptBackupFile(in, out string, key []byte) error {
	src, err := os.Open(in)
	if err != nil {
		return fmt.Errorf("open %s: %w", in, err)
	}
	defer src.Close()
	dst, err := os.OpenFile(out, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return fmt.Errorf("create %s: %w", out, err)
	}
	if err := DecryptBackup(src, dst, key); err != nil {
		_ = dst.Close()
		_ = os.Remove(out)
		return err
	}
	return dst.Close()
}

// ParseBackupKey reads VAULT_BACKUP_KEY: 32 bytes as 64 hex characters or base64.
func ParseBackupKey(v string) ([]byte, error) {
	v = strings.TrimSpace(v)
	if b, err := hex.DecodeString(v); err == nil && len(b) == 32 {
		return b, nil
	}
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
		if b, err := enc.DecodeString(v); err == nil && len(b) == 32 {
			return b, nil
		}
	}
	return nil, errors.New("the backup key must be 32 bytes, as 64 hex characters or base64")
}

// backupDue says whether a copy should be made now: once a day, from 03:00 on (server time), and as soon as possible
// after a day was missed because the server was down.
func backupDue(now time.Time, last time.Time, haveLast bool) bool {
	if now.Hour() < 3 {
		return false
	}
	if !haveLast {
		return true
	}
	ly, lm, ld := last.In(now.Location()).Date()
	ny, nm, nd := now.Date()
	return ly != ny || lm != nm || ld != nd
}

// BackupIfDue makes the nightly copy when it is time. It reports whether one was made.
func (s *Server) BackupIfDue(ctx context.Context) (bool, error) {
	if len(s.cfg.BackupKey) != 32 || s.backend == nil {
		return false, nil
	}
	var last time.Time
	have := false
	if v, ok, err := s.st.Setting(ctx, store.SettingLastBackup); err != nil {
		return false, err
	} else if ok {
		if ms, perr := strconv.ParseInt(v, 10, 64); perr == nil {
			last, have = time.UnixMilli(ms), true
		}
	}
	if !backupDue(s.now(), last, have) {
		return false, nil
	}
	return true, s.RunBackup(ctx)
}

// RunBackup copies the database to the backend now, encrypted, and keeps the 14 newest copies.
func (s *Server) RunBackup(ctx context.Context) error {
	if len(s.cfg.BackupKey) != 32 {
		return errors.New("no backup key (VAULT_BACKUP_KEY)")
	}
	tmpDir := filepath.Join(s.st.Dir(), "tmp")
	if err := os.MkdirAll(tmpDir, 0o700); err != nil {
		return fmt.Errorf("backup temp folder: %w", err)
	}
	plain := filepath.Join(tmpDir, "backup-"+store.RandHex(6)+".db")
	enc := plain + ".enc"
	defer os.Remove(plain)
	defer os.Remove(enc)
	if err := s.st.Backup(ctx, plain); err != nil {
		return err
	}
	if err := encryptFile(plain, enc, s.cfg.BackupKey); err != nil {
		return err
	}
	f, err := os.Open(enc)
	if err != nil {
		return fmt.Errorf("open encrypted copy: %w", err)
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil {
		return fmt.Errorf("stat encrypted copy: %w", err)
	}
	name := backupPrefix + s.now().Format("2006-01-02") + ".db.enc"
	if err := s.backend.Put(ctx, name, f, fi.Size()); err != nil {
		return fmt.Errorf("send backup to storage: %w", err)
	}
	if err := s.pruneBackups(ctx); err != nil {
		s.log.Error("prune backups", "err", err) // the copy itself is safe; old ones stay a little longer
	}
	if err := s.st.SetSettingInt(ctx, store.SettingLastBackup, s.now().UnixMilli()); err != nil {
		return err
	}
	s.log.Info("database copy sent to storage", "name", name, "bytes", fi.Size())
	return nil
}

func encryptFile(in, out string, key []byte) error {
	src, err := os.Open(in)
	if err != nil {
		return fmt.Errorf("open database copy: %w", err)
	}
	defer src.Close()
	dst, err := os.OpenFile(out, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return fmt.Errorf("create encrypted copy: %w", err)
	}
	if err := EncryptBackup(src, dst, key); err != nil {
		_ = dst.Close()
		return err
	}
	return dst.Close()
}

func (s *Server) pruneBackups(ctx context.Context) error {
	keys, err := s.backend.List(ctx, backupPrefix)
	if err != nil {
		return err
	}
	sort.Sort(sort.Reverse(sort.StringSlice(keys))) // dates sort as text
	for i := backupKeep; i < len(keys); i++ {
		if err := s.backend.Delete(ctx, keys[i]); err != nil {
			return err
		}
	}
	return nil
}
