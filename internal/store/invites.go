package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// Invite is one invitation. Quota nil means "first account: admin, no limit".
type Invite struct {
	Code       string
	Quota      *int64
	Note       string
	CreatedBy  *int64
	CreatedAt  int64
	ExpiresAt  int64
	UsedBy     *int64
	UsedByName string
	UsedAt     *int64
	// InviterName is the admin who made the invite ("" for the operator's first-account invite). Set by InviteInfo.
	InviterName string
}

// CreateInvite makes a 7-day, single-use invitation for a member with the given space (at least MinQuota).
func (s *Store) CreateInvite(ctx context.Context, createdBy int64, quota int64, note string) (*Invite, error) {
	if quota < MinQuota {
		return nil, ErrQuotaSmall
	}
	return s.insertInvite(ctx, &createdBy, &quota, note)
}

// CreateFirstInvite makes the operator's invitation for the first account (the admin, no quota). It is refused
// when an account already exists: from then on invitations come from the admin page.
func (s *Store) CreateFirstInvite(ctx context.Context) (*Invite, error) {
	n, err := s.CountUsers(ctx)
	if err != nil {
		return nil, err
	}
	if n > 0 {
		return nil, ErrUsersExist
	}
	return s.insertInvite(ctx, nil, nil, "")
}

func (s *Store) insertInvite(ctx context.Context, createdBy, quota *int64, note string) (*Invite, error) {
	inv := &Invite{Code: inviteCode(), Quota: quota, Note: note, CreatedBy: createdBy, CreatedAt: NowMs()}
	inv.ExpiresAt = inv.CreatedAt + InviteTTL.Milliseconds()
	if _, err := s.db.ExecContext(ctx, `INSERT INTO invites (code, quota, note, created_by, created_at, expires_at) VALUES (?,?,?,?,?,?)`,
		inv.Code, quota, note, createdBy, inv.CreatedAt, inv.ExpiresAt); err != nil {
		return nil, fmt.Errorf("insert invite: %w", err)
	}
	return inv, nil
}

// InviteInfo returns an open invite (unused, not expired) and whether it is the first account's.
func (s *Store) InviteInfo(ctx context.Context, code string) (inv *Invite, first bool, err error) {
	code = normCode(code)
	var quota sql.NullInt64
	inv = &Invite{Code: code}
	err = s.db.QueryRowContext(ctx, `SELECT i.quota, i.note, i.created_at, i.expires_at, COALESCE(u.username, '')
		FROM invites i LEFT JOIN users u ON u.id = i.created_by WHERE i.code = ? AND i.used_at IS NULL AND i.expires_at > ?`,
		code, NowMs()).Scan(&quota, &inv.Note, &inv.CreatedAt, &inv.ExpiresAt, &inv.InviterName)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, ErrBadInvite
	}
	if err != nil {
		return nil, false, fmt.Errorf("invite info: %w", err)
	}
	inv.Quota = nullPtr(quota)
	n, err := s.CountUsers(ctx)
	if err != nil {
		return nil, false, err
	}
	first = n == 0
	// A nil-quota (first account) invite is only good for the first account.
	if inv.Quota == nil && !first {
		return nil, false, ErrBadInvite
	}
	return inv, first, nil
}

// ListInvites lists every invitation still kept, newest first (used ones show who joined).
func (s *Store) ListInvites(ctx context.Context) ([]Invite, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT i.code, i.quota, i.note, i.created_by, i.created_at, i.expires_at, i.used_by, COALESCE(u.username, ''), i.used_at
		FROM invites i LEFT JOIN users u ON u.id = i.used_by ORDER BY i.created_at DESC, i.rowid DESC`)
	if err != nil {
		return nil, fmt.Errorf("list invites: %w", err)
	}
	defer rows.Close()
	out := []Invite{}
	for rows.Next() {
		var inv Invite
		var quota, by, usedBy, usedAt sql.NullInt64
		if err := rows.Scan(&inv.Code, &quota, &inv.Note, &by, &inv.CreatedAt, &inv.ExpiresAt, &usedBy, &inv.UsedByName, &usedAt); err != nil {
			return nil, fmt.Errorf("scan invite: %w", err)
		}
		inv.Quota, inv.CreatedBy, inv.UsedBy, inv.UsedAt = nullPtr(quota), nullPtr(by), nullPtr(usedBy), nullPtr(usedAt)
		out = append(out, inv)
	}
	return out, rows.Err()
}

// CancelInvite deletes a waiting (unused) invitation. Used ones stay as a record.
func (s *Store) CancelInvite(ctx context.Context, code string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM invites WHERE code = ? AND used_at IS NULL`, normCode(code))
	if err != nil {
		return fmt.Errorf("cancel invite: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}
