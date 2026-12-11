package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Signing in on another device with a QR code (PROTOCOL.md 3.1). The signed-in device sends the link's id, a proof
// (dl_auth) and the master key wrapped under a key that only travels inside the QR code; the server keeps a salted
// hash of the proof and the wrapped key, for 10 minutes, for one use.

// DeviceLinkTTL is how long a device link works.
const DeviceLinkTTL = 10 * time.Minute

// ErrBadDeviceLink means the link is unknown, used, cancelled or expired, or the proof is wrong. Callers must not
// tell these apart.
var ErrBadDeviceLink = errors.New("bad device link")

// DeviceLink is the state of a member's newest link (GET /api/me/device-link).
type DeviceLink struct {
	ID        string
	Open      bool // neither used, cancelled nor expired
	ExpiresAt int64
	UsedAt    *int64
}

// CreateDeviceLink stores a new link for the member and returns when it expires. It replaces the member's previous
// link, whatever its state. ErrExists: another member's link already has this id (never by chance: 128 random bits).
func (s *Store) CreateDeviceLink(ctx context.Context, userID int64, id string, auth []byte, wrap string) (int64, error) {
	salt, hash := NewProof(auth)
	now := NowMs()
	expires := now + DeviceLinkTTL.Milliseconds()
	err := withTx(ctx, s.db, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM device_links WHERE user_id = ?`, userID); err != nil {
			return fmt.Errorf("replace device link: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO device_links (id, user_id, auth_salt, auth_hash, wrap, created_at, expires_at) VALUES (?,?,?,?,?,?,?)`,
			id, userID, salt, hash, wrap, now, expires); err != nil {
			if strings.Contains(err.Error(), "UNIQUE") || strings.Contains(err.Error(), "PRIMARY KEY") {
				return ErrExists
			}
			return fmt.Errorf("insert device link: %w", err)
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return expires, nil
}

// DeviceLinkState is the member's newest link (ErrNotFound when there is none, or it was purged).
func (s *Store) DeviceLinkState(ctx context.Context, userID int64) (*DeviceLink, error) {
	var d DeviceLink
	var used, cancelled sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT id, expires_at, used_at, cancelled_at FROM device_links WHERE user_id = ?`, userID).
		Scan(&d.ID, &d.ExpiresAt, &used, &cancelled)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("read device link: %w", err)
	}
	d.UsedAt = nullPtr(used)
	d.Open = !used.Valid && !cancelled.Valid && d.ExpiresAt > NowMs()
	return &d, nil
}

// CancelDeviceLink ends the member's open link, if there is one, and forgets its wrapped key.
func (s *Store) CancelDeviceLink(ctx context.Context, userID int64) error {
	return cancelDeviceLink(ctx, s.db, userID)
}

func cancelDeviceLink(ctx context.Context, ex execer, userID int64) error {
	if _, err := ex.ExecContext(ctx, `UPDATE device_links SET cancelled_at = ?, wrap = '' WHERE user_id = ? AND used_at IS NULL AND cancelled_at IS NULL`,
		NowMs(), userID); err != nil {
		return fmt.Errorf("cancel device link: %w", err)
	}
	return nil
}

// Claimed is what a successful claim gives the new device: the account, the wrapped master key and a new session.
type Claimed struct {
	User      *User
	Wrap      string
	Token     string // the new session's cookie value
	SessionID int64
}

// noSalt and noHash stand in for a link that does not exist, so the proof is checked (and costs the same) either way.
var (
	noSalt = make([]byte, 16)
	noHash = make([]byte, 32)
)

// ClaimDeviceLink checks the proof and uses the link up, then opens a session for its account, all in one
// transaction: of two claims racing for one link exactly one wins. Every refusal is ErrBadDeviceLink, and every
// path checks the proof exactly once, so an unknown, used, cancelled or expired link answers like a wrong proof. A
// wrong proof does not use the link up (the member's own device can still claim it; dl_auth is 256 random bits).
// A paused account can be linked.
func (s *Store) ClaimDeviceLink(ctx context.Context, id string, auth []byte, label, ip string) (*Claimed, error) {
	var out Claimed
	err := withTx(ctx, s.db, func(tx *sql.Tx) error {
		var userID, expires int64
		var salt, hash []byte
		var used, cancelled sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT user_id, auth_salt, auth_hash, wrap, expires_at, used_at, cancelled_at FROM device_links WHERE id = ?`, id).
			Scan(&userID, &salt, &hash, &out.Wrap, &expires, &used, &cancelled)
		if errors.Is(err, sql.ErrNoRows) {
			CheckProof(noSalt, noHash, auth)
			return ErrBadDeviceLink
		}
		if err != nil {
			return fmt.Errorf("read device link: %w", err)
		}
		good := CheckProof(salt, hash, auth)
		now := NowMs()
		if !good || used.Valid || cancelled.Valid || expires <= now || out.Wrap == "" {
			return ErrBadDeviceLink
		}
		res, err := tx.ExecContext(ctx, `UPDATE device_links SET used_at = ?, wrap = '' WHERE id = ? AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > ?`,
			now, id, now)
		if err != nil {
			return fmt.Errorf("use device link: %w", err)
		}
		if n, err := res.RowsAffected(); err != nil || n != 1 {
			return ErrBadDeviceLink
		}
		u, err := scanUser(tx.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE id = ?`, userID))
		if err != nil {
			return fmt.Errorf("device link account: %w", err)
		}
		out.User = u
		out.Token, out.SessionID, err = insertSession(ctx, tx, userID, label, ip)
		return err
	})
	if err != nil {
		return nil, err
	}
	return &out, nil
}
