package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// User is a row of the users table. Secrets are hashed or wrapped by the browser; the server holds none in clear.
type User struct {
	ID         int64
	Username   string
	KdfSalt    string
	KdfIter    int
	AuthSalt   []byte
	AuthHash   []byte
	WrapMaster string
	Admin      bool
	Quota      *int64 // bytes of stored data; nil = no limit
	DisabledAt *int64 // set = paused: can read, cannot add
	InvitedBy  *int64
	CreatedAt  int64
	LastSeen   int64
	Rev        int64
}

// Disabled says whether the account is paused.
func (u *User) Disabled() bool { return u.DisabledAt != nil }

// NewProof builds (salt, SHA-256(salt||proof)) for a client-supplied proof.
func NewProof(proof []byte) (salt, hash []byte) {
	salt = make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		panic("crypto/rand failed: " + err.Error())
	}
	return salt, hashProof(salt, proof)
}

func hashProof(salt, proof []byte) []byte {
	h := sha256.New()
	h.Write(salt)
	h.Write(proof)
	return h.Sum(nil)
}

// CheckProof compares a proof with the stored hash in constant time.
func CheckProof(salt, hash, proof []byte) bool {
	return subtle.ConstantTimeCompare(hashProof(salt, proof), hash) == 1
}

const userCols = `id, username, kdf_salt, kdf_iter, auth_salt, auth_hash, wrap_master, admin, quota, disabled_at, invited_by, created_at, last_seen, rev`

func scanUser(r interface{ Scan(...any) error }) (*User, error) {
	var u User
	var admin int
	var quota, disabled, invited sql.NullInt64
	err := r.Scan(&u.ID, &u.Username, &u.KdfSalt, &u.KdfIter, &u.AuthSalt, &u.AuthHash, &u.WrapMaster,
		&admin, &quota, &disabled, &invited, &u.CreatedAt, &u.LastSeen, &u.Rev)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("scan user: %w", err)
	}
	u.Admin = admin != 0
	u.Quota, u.DisabledAt, u.InvitedBy = nullPtr(quota), nullPtr(disabled), nullPtr(invited)
	return &u, nil
}

func nullPtr(n sql.NullInt64) *int64 {
	if !n.Valid {
		return nil
	}
	v := n.Int64
	return &v
}

// UserByName finds a user by (already lower-cased) username.
func (s *Store) UserByName(ctx context.Context, name string) (*User, error) {
	return scanUser(s.db.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE username = ?`, name))
}

// UserByID finds a user by id.
func (s *Store) UserByID(ctx context.Context, id int64) (*User, error) {
	return scanUser(s.db.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE id = ?`, id))
}

// ListUsers lists every account, oldest first.
func (s *Store) ListUsers(ctx context.Context) ([]*User, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+userCols+` FROM users ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("list users: %w", err)
	}
	defer rows.Close()
	var out []*User
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// CountUsers is the number of accounts (0 = the first account is still to be made).
func (s *Store) CountUsers(ctx context.Context) (int, error) {
	var n int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&n); err != nil {
		return 0, fmt.Errorf("count users: %w", err)
	}
	return n, nil
}

// CreateUser consumes the invite and creates the account in one transaction. The very first account becomes the
// admin with no quota (its invite comes from `vault invite` and has a nil quota); every other account takes the
// invite's quota. A nil-quota invite used by anyone but the first account is refused (ErrBadInvite), so a spare
// operator code can never mint a second admin.
func (s *Store) CreateUser(ctx context.Context, u *User, inviteCode string) error {
	inviteCode = normCode(inviteCode)
	return withTx(ctx, s.db, func(tx *sql.Tx) error {
		var createdBy, quota, usedAt sql.NullInt64
		var expires int64
		err := tx.QueryRowContext(ctx, `SELECT created_by, quota, expires_at, used_at FROM invites WHERE code = ?`, inviteCode).
			Scan(&createdBy, &quota, &expires, &usedAt)
		if errors.Is(err, sql.ErrNoRows) || (err == nil && (usedAt.Valid || expires < NowMs())) {
			return ErrBadInvite
		}
		if err != nil {
			return fmt.Errorf("read invite: %w", err)
		}
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&n); err != nil {
			return fmt.Errorf("count users: %w", err)
		}
		first := n == 0
		if !first && !quota.Valid {
			return ErrBadInvite
		}
		u.Admin = first
		u.Quota = nil
		if !first {
			q := quota.Int64
			u.Quota = &q
		}
		u.InvitedBy = nullPtr(createdBy)
		u.CreatedAt = NowMs()
		u.LastSeen = u.CreatedAt
		res, err := tx.ExecContext(ctx, `INSERT INTO users (username, kdf_salt, kdf_iter, auth_salt, auth_hash, wrap_master, admin, quota, invited_by, created_at, last_seen)
			VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
			u.Username, u.KdfSalt, u.KdfIter, u.AuthSalt, u.AuthHash, u.WrapMaster, boolInt(u.Admin), u.Quota, u.InvitedBy, u.CreatedAt, u.LastSeen)
		if err != nil {
			if strings.Contains(err.Error(), "UNIQUE") {
				return ErrNameTaken
			}
			return fmt.Errorf("insert user: %w", err)
		}
		u.ID, _ = res.LastInsertId()
		if _, err := tx.ExecContext(ctx, `UPDATE invites SET used_by = ?, used_at = ? WHERE code = ?`, u.ID, NowMs(), inviteCode); err != nil {
			return fmt.Errorf("use invite: %w", err)
		}
		return nil
	})
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// ChangePassword stores the material of a new password, ends every other session of the user and every open
// device link (PROTOCOL.md 3.1: a link made by someone who knew the old password must not outlive it).
func (s *Store) ChangePassword(ctx context.Context, userID, keepSession int64, kdfSalt string, kdfIter int, authSalt, authHash []byte, wrapMaster string) error {
	return withTx(ctx, s.db, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE users SET kdf_salt = ?, kdf_iter = ?, auth_salt = ?, auth_hash = ?, wrap_master = ? WHERE id = ?`,
			kdfSalt, kdfIter, authSalt, authHash, wrapMaster, userID); err != nil {
			return fmt.Errorf("update password: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id = ? AND id <> ?`, userID, keepSession); err != nil {
			return fmt.Errorf("end other sessions: %w", err)
		}
		if err := cancelDeviceLink(ctx, tx, userID); err != nil {
			return err
		}
		return nil
	})
}

// SetQuota raises a member's space. A quota is never lowered (ErrQuotaLower), never below MinQuota (ErrQuotaSmall),
// and the admin has none (ErrIsAdmin).
func (s *Store) SetQuota(ctx context.Context, userID, quota int64) error {
	if quota < MinQuota {
		return ErrQuotaSmall
	}
	return withTx(ctx, s.db, func(tx *sql.Tx) error {
		var admin int
		var cur sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT admin, quota FROM users WHERE id = ?`, userID).Scan(&admin, &cur)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("read quota: %w", err)
		}
		if admin != 0 || !cur.Valid {
			return ErrIsAdmin
		}
		if quota < cur.Int64 {
			return ErrQuotaLower
		}
		if _, err := tx.ExecContext(ctx, `UPDATE users SET quota = ? WHERE id = ?`, quota, userID); err != nil {
			return fmt.Errorf("write quota: %w", err)
		}
		return nil
	})
}

// SetDisabled pauses or resumes an account. The admin cannot be paused.
func (s *Store) SetDisabled(ctx context.Context, userID int64, disabled bool) error {
	return withTx(ctx, s.db, func(tx *sql.Tx) error {
		var admin int
		err := tx.QueryRowContext(ctx, `SELECT admin FROM users WHERE id = ?`, userID).Scan(&admin)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("read user: %w", err)
		}
		if admin != 0 {
			return ErrIsAdmin
		}
		var at any
		if disabled {
			at = NowMs()
		}
		if _, err := tx.ExecContext(ctx, `UPDATE users SET disabled_at = ? WHERE id = ?`, at, userID); err != nil {
			return fmt.Errorf("write disabled: %w", err)
		}
		return nil
	})
}

// Usage returns what a member holds: used = finished files (the bin included, it still counts until it is gone),
// bin = the part of that in the bin, and adding = bytes reserved by uploads that are not finished yet. The quota
// check counts used + adding; what a member is shown as "used" is only used (a reservation that never received a
// chunk is not their data).
func (s *Store) Usage(ctx context.Context, userID int64) (used, bin, adding int64, err error) {
	err = s.db.QueryRowContext(ctx, `SELECT
			COALESCE(SUM(CASE WHEN state = 'ready' THEN size_ct ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN state = 'ready' AND deleted_at IS NOT NULL THEN size_ct ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN state = 'uploading' THEN size_ct ELSE 0 END), 0)
		FROM files WHERE user_id = ?`, userID).Scan(&used, &bin, &adding)
	if err != nil {
		return 0, 0, 0, fmt.Errorf("usage: %w", err)
	}
	return used, bin, adding, nil
}

// TotalStored is every stored byte of every member (for the service-wide cap).
func (s *Store) TotalStored(ctx context.Context) (int64, error) {
	var n int64
	if err := s.db.QueryRowContext(ctx, `SELECT COALESCE(SUM(size_ct), 0) FROM files`).Scan(&n); err != nil {
		return 0, fmt.Errorf("total stored: %w", err)
	}
	return n, nil
}

func normCode(code string) string { return strings.ToUpper(strings.TrimSpace(code)) }
