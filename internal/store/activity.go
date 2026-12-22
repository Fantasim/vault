package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Activity and devices (PROTOCOL.md 6.7).

const (
	// EventKeep is how long a line of activity is kept.
	EventKeep = 365 * 24 * time.Hour
	// DeviceCookieTTL is how long a browser keeps its device token.
	DeviceCookieTTL = 2 * 365 * 24 * time.Hour
	eventFold       = 10 * time.Minute // lines of one device and kind closer than this are one line
	eventMaxFiles   = 30
)

// Event kinds.
const (
	EvSignIn       = "signin"
	EvSignInFailed = "signin_failed"
	EvPassword     = "password"
	EvAdded        = "added"
	EvOpened       = "opened"
	EvDownloaded   = "downloaded"
	EvDeleted      = "deleted"
	EvRestored     = "restored"
	EvPurged       = "purged"
	EvUnlocked     = "unlocked"
	EvLocked       = "locked"
	EvShareMade    = "share_made"
	EvShareStopped = "share_stopped"
	EvShareOpened  = "share_opened"
)

// ErrSameDevice: a device cannot vouch for itself.
var ErrSameDevice = errors.New("same device")

// Device is a browser a member signed in from.
type Device struct {
	ID        int64
	UserID    int64
	Label     string
	IP        string
	FirstSeen int64
	LastSeen  int64
	Known     bool
	SignedIn  bool // holds a session that has not run out
}

// Event is one line of a member's activity.
type Event struct {
	ID       int64
	UserID   int64
	DeviceID int64 // 0: no session
	At       int64
	LastAt   int64
	Kind     string
	N        int
	Files    []string
	Device   string
	IP       string
	Known    bool // the device is known (false for device 0)
}

// ValidDeviceToken says whether a cookie value has the shape of a device token (RandToken(32)).
func ValidDeviceToken(t string) bool {
	if len(t) != 43 {
		return false
	}
	for _, c := range t {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

// BindDevice ties a new session to the device the browser says it is (token from its cookie, "" when it has none)
// and returns the token the browser must keep and the device's id. An unknown or missing token makes a new device;
// `known` marks a new device as known from the start (the one that made the account).
func (s *Store) BindDevice(ctx context.Context, userID, sessionID int64, token, label, ip string, known bool) (string, int64, error) {
	var id int64
	err := withTx(ctx, s.db, func(tx *sql.Tx) error {
		now := NowMs()
		if ValidDeviceToken(token) {
			err := tx.QueryRowContext(ctx, `SELECT id FROM devices WHERE user_id = ? AND token_hash = ?`, userID, tokenHash(token)).Scan(&id)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return fmt.Errorf("find device: %w", err)
			}
		} else {
			token = RandToken(32)
		}
		if id == 0 {
			var knownAt any
			if known {
				knownAt = now
			}
			res, err := tx.ExecContext(ctx, `INSERT INTO devices (user_id, token_hash, label, ip, created_at, last_seen, known_at) VALUES (?,?,?,?,?,?,?)`,
				userID, tokenHash(token), label, ip, now, now, knownAt)
			if err != nil {
				return fmt.Errorf("insert device: %w", err)
			}
			if id, err = res.LastInsertId(); err != nil {
				return fmt.Errorf("new device id: %w", err)
			}
		} else if _, err := tx.ExecContext(ctx, `UPDATE devices SET last_seen = ?, label = ? WHERE id = ?`, now, label, id); err != nil {
			return fmt.Errorf("touch device: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `UPDATE sessions SET device_id = ? WHERE id = ? AND user_id = ?`, id, sessionID, userID); err != nil {
			return fmt.Errorf("bind session: %w", err)
		}
		return nil
	})
	if err != nil {
		return "", 0, err
	}
	return token, id, nil
}

// AdoptDevice gives a device that has no cookie yet (a session older than devices) a fresh token and returns it.
func (s *Store) AdoptDevice(ctx context.Context, userID, deviceID int64) (string, error) {
	token := RandToken(32)
	res, err := s.db.ExecContext(ctx, `UPDATE devices SET token_hash = ? WHERE id = ? AND user_id = ?`, tokenHash(token), deviceID, userID)
	if err != nil {
		return "", fmt.Errorf("adopt device: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return "", ErrNotFound
	}
	return token, nil
}

// DeviceHasToken reports whether the token is the one stored for the device.
func (s *Store) DeviceHasToken(ctx context.Context, userID, deviceID int64, token string) (bool, error) {
	if !ValidDeviceToken(token) {
		return false, nil
	}
	var n int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM devices WHERE id = ? AND user_id = ? AND token_hash = ?`, deviceID, userID, tokenHash(token)).Scan(&n); err != nil {
		return false, fmt.Errorf("check device token: %w", err)
	}
	return n > 0, nil
}

// Devices lists a member's devices, the most recently seen first.
func (s *Store) Devices(ctx context.Context, userID int64) ([]Device, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT d.id, d.label, d.ip, d.created_at, d.last_seen, d.known_at IS NOT NULL,
		EXISTS (SELECT 1 FROM sessions s WHERE s.device_id = d.id AND s.user_id = d.user_id AND s.expires_at >= ?)
		FROM devices d WHERE d.user_id = ? ORDER BY d.last_seen DESC, d.id DESC`, NowMs(), userID)
	if err != nil {
		return nil, fmt.Errorf("list devices: %w", err)
	}
	defer rows.Close()
	var out []Device
	for rows.Next() {
		d := Device{UserID: userID}
		if err := rows.Scan(&d.ID, &d.Label, &d.IP, &d.FirstSeen, &d.LastSeen, &d.Known, &d.SignedIn); err != nil {
			return nil, fmt.Errorf("scan device: %w", err)
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// MarkDeviceKnown is "It was me", said from another device (`from`).
func (s *Store) MarkDeviceKnown(ctx context.Context, userID, id, from int64) error {
	if id == from {
		return ErrSameDevice
	}
	res, err := s.db.ExecContext(ctx, `UPDATE devices SET known_at = COALESCE(known_at, ?) WHERE id = ? AND user_id = ?`, NowMs(), id, userID)
	if err != nil {
		return fmt.Errorf("mark device known: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// SignOutDevice ends every session of a device.
func (s *Store) SignOutDevice(ctx context.Context, userID, id int64) error {
	var n int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM devices WHERE id = ? AND user_id = ?`, id, userID).Scan(&n); err != nil {
		return fmt.Errorf("find device: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	if _, err := s.db.ExecContext(ctx, `DELETE FROM sessions WHERE device_id = ? AND user_id = ?`, id, userID); err != nil {
		return fmt.Errorf("sign out device: %w", err)
	}
	return nil
}

// RecordEvent writes a line of activity, or folds it into the same device's last line of that kind when that one is
// less than 10 minutes old. e.Files holds the files of this one thing (usually one, or none).
func (s *Store) RecordEvent(ctx context.Context, e Event) error {
	if e.At == 0 {
		e.At = NowMs()
	}
	if e.N <= 0 {
		e.N = 1
	}
	return withTx(ctx, s.db, func(tx *sql.Tx) error {
		var id int64
		var files string
		err := tx.QueryRowContext(ctx, `SELECT id, files FROM events WHERE user_id = ? AND device_id = ? AND kind = ? AND ip = ? AND device = ?
			AND last_at >= ? ORDER BY id DESC LIMIT 1`, e.UserID, e.DeviceID, e.Kind, e.IP, e.Device, e.At-eventFold.Milliseconds()).Scan(&id, &files)
		if errors.Is(err, sql.ErrNoRows) {
			if len(e.Files) > eventMaxFiles {
				e.Files = e.Files[:eventMaxFiles]
			}
			_, err := tx.ExecContext(ctx, `INSERT INTO events (user_id, device_id, at, last_at, kind, n, files, device, ip) VALUES (?,?,?,?,?,?,?,?,?)`,
				e.UserID, e.DeviceID, e.At, e.At, e.Kind, e.N, strings.Join(e.Files, ","), e.Device, e.IP)
			if err != nil {
				return fmt.Errorf("insert event: %w", err)
			}
			return nil
		}
		if err != nil {
			return fmt.Errorf("find event: %w", err)
		}
		have := splitIDs(files)
		for _, f := range e.Files {
			if len(have) >= eventMaxFiles {
				break
			}
			have = append(have, f)
		}
		if _, err := tx.ExecContext(ctx, `UPDATE events SET n = n + ?, last_at = MAX(last_at, ?), files = ? WHERE id = ?`, e.N, e.At, strings.Join(have, ","), id); err != nil {
			return fmt.Errorf("fold event: %w", err)
		}
		return nil
	})
}

func splitIDs(v string) []string {
	if v == "" {
		return nil
	}
	return strings.Split(v, ",")
}

// Events lists a member's activity, newest first. from/to (Unix ms, 0 = open) bound `at`; before (0 = none) is the id
// of the last line already shown.
func (s *Store) Events(ctx context.Context, userID, from, to, before int64, limit int) ([]Event, error) {
	q := `SELECT e.id, e.device_id, e.at, e.last_at, e.kind, e.n, e.files, e.device, e.ip,
		COALESCE((SELECT d.known_at IS NOT NULL FROM devices d WHERE d.id = e.device_id AND d.user_id = e.user_id), 0)
		FROM events e WHERE e.user_id = ?`
	args := []any{userID}
	if from > 0 {
		q += ` AND e.at >= ?`
		args = append(args, from)
	}
	if to > 0 {
		q += ` AND e.at < ?`
		args = append(args, to)
	}
	if before > 0 {
		q += ` AND e.id < ?`
		args = append(args, before)
	}
	q += ` ORDER BY e.id DESC LIMIT ?`
	args = append(args, limit)
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, fmt.Errorf("list events: %w", err)
	}
	defer rows.Close()
	var out []Event
	for rows.Next() {
		e := Event{UserID: userID}
		var files string
		if err := rows.Scan(&e.ID, &e.DeviceID, &e.At, &e.LastAt, &e.Kind, &e.N, &files, &e.Device, &e.IP, &e.Known); err != nil {
			return nil, fmt.Errorf("scan event: %w", err)
		}
		e.Files = splitIDs(files)
		out = append(out, e)
	}
	return out, rows.Err()
}

// EventDay is what was done on one day.
type EventDay struct {
	Day   int64 // days since 1 Jan 1970 in the asked offset
	N     int   // things done
	Other int   // of which not from the asking device
	Alert int   // of which from a device that is not known (and not the asking one), or a wrong password
}

// EventDays counts a member's activity per day since `since` (Unix ms), with days cut at the offset tzMs.
func (s *Store) EventDays(ctx context.Context, userID, thisDevice, tzMs, since int64) ([]EventDay, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT (e.at + ?) / 86400000 AS day, SUM(e.n),
		SUM(CASE WHEN e.device_id <> ? THEN e.n ELSE 0 END),
		SUM(CASE WHEN e.kind = 'signin_failed' THEN e.n
		         WHEN e.device_id <> 0 AND e.device_id <> ? AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.id = e.device_id AND d.known_at IS NOT NULL) THEN e.n
		         ELSE 0 END)
		FROM events e WHERE e.user_id = ? AND e.at >= ? GROUP BY day ORDER BY day`, tzMs, thisDevice, thisDevice, userID, since)
	if err != nil {
		return nil, fmt.Errorf("count events: %w", err)
	}
	defer rows.Close()
	var out []EventDay
	for rows.Next() {
		var d EventDay
		if err := rows.Scan(&d.Day, &d.N, &d.Other, &d.Alert); err != nil {
			return nil, fmt.Errorf("scan day: %w", err)
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// FailedSignIns is the wrong passwords since the member last said they had seen them.
type FailedSignIns struct {
	N      int
	LastAt int64
	Device string
	IP     string
}

// FailedSince returns the wrong passwords on a member's account after their last "It was me" (nil when none).
func (s *Store) FailedSince(ctx context.Context, userID int64) (*FailedSignIns, error) {
	var f FailedSignIns
	var n sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT SUM(e.n) FROM events e JOIN users u ON u.id = e.user_id
		WHERE e.user_id = ? AND e.kind = 'signin_failed' AND e.last_at > u.activity_ack`, userID).Scan(&n)
	if err != nil {
		return nil, fmt.Errorf("count wrong passwords: %w", err)
	}
	if !n.Valid || n.Int64 == 0 {
		return nil, nil
	}
	f.N = int(n.Int64)
	err = s.db.QueryRowContext(ctx, `SELECT last_at, device, ip FROM events WHERE user_id = ? AND kind = 'signin_failed' ORDER BY last_at DESC, id DESC LIMIT 1`, userID).
		Scan(&f.LastAt, &f.Device, &f.IP)
	if err != nil {
		return nil, fmt.Errorf("last wrong password: %w", err)
	}
	return &f, nil
}

// AckActivity records that the member has seen the wrong passwords so far.
func (s *Store) AckActivity(ctx context.Context, userID int64) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE users SET activity_ack = ? WHERE id = ?`, NowMs(), userID); err != nil {
		return fmt.Errorf("ack activity: %w", err)
	}
	return nil
}

// PurgeActivity drops lines older than a year, and devices not seen for a year that hold no session.
func (s *Store) PurgeActivity(ctx context.Context) error {
	cut := NowMs() - EventKeep.Milliseconds()
	if _, err := s.db.ExecContext(ctx, `DELETE FROM events WHERE last_at < ?`, cut); err != nil {
		return fmt.Errorf("purge events: %w", err)
	}
	if _, err := s.db.ExecContext(ctx, `DELETE FROM devices WHERE last_seen < ? AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.device_id = devices.id)`, cut); err != nil {
		return fmt.Errorf("purge devices: %w", err)
	}
	return nil
}
