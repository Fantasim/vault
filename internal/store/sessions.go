package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
)

// Session is what the server needs to know about a signed-in request.
type Session struct {
	ID       int64
	UserID   int64
	Username string
	Admin    bool
	Disabled bool
	DeviceID int64  // the browser it was opened from (PROTOCOL.md 6.7); 0 until it is bound
	Label    string // "Chrome on Windows"
	IP       string // address the session was opened from
	Renewed  bool   // true when this lookup slid the expiry forward: the caller re-sends the cookie
}

// CreateSession stores a new session and returns the cookie token (shown once; only its hash is stored).
func (s *Store) CreateSession(ctx context.Context, userID int64, label, ip string) (string, error) {
	token, _, err := insertSession(ctx, s.db, userID, label, ip)
	return token, err
}

// execer is what a session insert needs: the database itself or a transaction.
type execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// insertSession is CreateSession on a given handle (a device-link claim opens its session in the claim's transaction).
// It returns the cookie token and the new session's id.
func insertSession(ctx context.Context, ex execer, userID int64, label, ip string) (string, int64, error) {
	token := RandToken(32)
	now := NowMs()
	res, err := ex.ExecContext(ctx, `INSERT INTO sessions (user_id, token_hash, label, ip, created_at, last_seen, expires_at) VALUES (?,?,?,?,?,?,?)`,
		userID, tokenHash(token), label, ip, now, now, now+SessionTTL.Milliseconds())
	if err != nil {
		return "", 0, fmt.Errorf("insert session: %w", err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return "", 0, fmt.Errorf("new session id: %w", err)
	}
	if _, err := ex.ExecContext(ctx, `UPDATE users SET last_seen = ? WHERE id = ?`, now, userID); err != nil {
		return "", 0, fmt.Errorf("touch user: %w", err)
	}
	return token, id, nil
}

func tokenHash(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

// SessionByToken resolves a cookie token. A used session slides forward: its expiry is pushed to SessionTTL from
// now (at most once a minute, so reads stay cheap). It returns ErrNotFound for unknown and expired tokens.
func (s *Store) SessionByToken(ctx context.Context, token string) (*Session, error) {
	var ss Session
	var expires, lastSeen int64
	var admin int
	var disabled sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT s.id, s.user_id, u.username, u.admin, u.disabled_at, s.label, s.ip, s.expires_at, s.last_seen, s.device_id
		FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, tokenHash(token)).
		Scan(&ss.ID, &ss.UserID, &ss.Username, &admin, &disabled, &ss.Label, &ss.IP, &expires, &lastSeen, &ss.DeviceID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("read session: %w", err)
	}
	now := NowMs()
	if expires < now {
		_ = s.DeleteSession(ctx, ss.UserID, ss.ID)
		return nil, ErrNotFound
	}
	ss.Admin, ss.Disabled = admin != 0, disabled.Valid
	if lastSeen < now-60_000 {
		if _, err := s.db.ExecContext(ctx, `UPDATE sessions SET last_seen = ?, expires_at = ? WHERE id = ?`, now, now+SessionTTL.Milliseconds(), ss.ID); err != nil {
			return nil, fmt.Errorf("touch session: %w", err)
		}
		if _, err := s.db.ExecContext(ctx, `UPDATE users SET last_seen = ? WHERE id = ?`, now, ss.UserID); err != nil {
			return nil, fmt.Errorf("touch user: %w", err)
		}
		if ss.DeviceID != 0 {
			if _, err := s.db.ExecContext(ctx, `UPDATE devices SET last_seen = ? WHERE id = ?`, now, ss.DeviceID); err != nil {
				return nil, fmt.Errorf("touch device: %w", err)
			}
		}
		ss.Renewed = true
	}
	return &ss, nil
}

// DeleteSession removes one session of a user.
func (s *Store) DeleteSession(ctx context.Context, userID, id int64) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM sessions WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// PurgeExpired removes dead sessions, long-expired unused invites, expired device links and forgotten lockout
// counters.
func (s *Store) PurgeExpired(ctx context.Context) error {
	now := NowMs()
	for _, q := range []struct {
		sql string
		arg int64
	}{
		{`DELETE FROM sessions WHERE expires_at < ?`, now},
		{`DELETE FROM invites WHERE used_at IS NULL AND expires_at < ?`, now - inviteKeep.Milliseconds()},
		{`DELETE FROM device_links WHERE expires_at < ?`, now},
	} {
		if _, err := s.db.ExecContext(ctx, q.sql, q.arg); err != nil {
			return fmt.Errorf("purge: %w", err)
		}
	}
	return purgeFailures(ctx, s.db)
}
