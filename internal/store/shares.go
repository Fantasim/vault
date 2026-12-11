package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Sharing a file or a folder by link (PROTOCOL.md 4.6, 6.6). The member's browser sends the share's id, a proof
// derived from the link's secret (and the password, when there is one), the title and the link's key sealed for
// itself, and one row per shared file holding that file's key and details sealed under the link's key. The server
// keeps a salted hash of the proof and never sees the secret, the password or a name.
//
// Every read through a share is checked here in one statement (shareReadCheck): the share stands (not stopped, not
// run out), the file has a row in it, the file is ready and not in the bin, and for a folder share the file still lies
// under the shared folder with no folder in between in the bin. Rows are only the browser's tidying; this check is
// what decides.

// Limits (PROTOCOL.md 6.6).
const (
	ShareMaxItems    = 20_000               // rows in one share
	ShareMaxStanding = 200                  // shares of one member that still stand
	ShareMaxAhead    = 365 * 24 * time.Hour // the farthest end date
	ShareKeepEnded   = 30 * 24 * time.Hour  // stopped and run-out shares stay listed this long, then go
	shareBatch       = 500                  // items per call
	shareMaxDepth    = 4096                 // folder levels walked at most (a cycle cannot exist; this is a guard)
	shareKindFile    = "file"
	shareKindFolder  = "folder"
)

// Errors of the share routes. The server maps them to statuses; callers must not tell ErrBadShare cases apart.
var (
	ErrBadShare  = errors.New("unknown, stopped or expired share")
	ErrTooMany   = errors.New("too many")
	ErrInvalid   = errors.New("not allowed in this share")
	ErrEnded     = errors.New("share stopped or run out")
	ErrNotShared = errors.New("file not readable through this share")
)

// ShareItem is one shared file as the browser sends it.
type ShareItem struct {
	File    string
	KeyWrap string // key_wrap_s
	Meta    string // meta_s
}

// NewShare is what POST /api/shares carries.
type NewShare struct {
	ID        string
	UserID    int64
	Kind      string // "file" or "folder"
	Root      string
	Auth      []byte // s_auth (only its salted hash is kept)
	Salt      *string
	Title     string
	OwnerWrap string
	ExpiresAt *int64
	Items     []ShareItem
}

// ShareOpen is one successful open of a share.
type ShareOpen struct {
	At     int64
	Device string
	IP     string
}

// Share is a row of the shares table with its figures.
type Share struct {
	ID        string
	UserID    int64
	Kind      string
	Root      string
	Salt      *string
	Title     string
	OwnerWrap string
	CreatedAt int64
	ExpiresAt *int64
	StoppedAt *int64
	Files     int64 // rows it has (or had, once it ended)
	Opens     int64
	Sent      int64
	LastOpen  *ShareOpen

	authSalt, authHash []byte
}

// Live says whether the share still stands at now (Unix ms): not stopped and not run out. A share whose end date
// equals now has run out.
func (sh *Share) Live(now int64) bool {
	return sh.StoppedAt == nil && (sh.ExpiresAt == nil || *sh.ExpiresAt > now)
}

// CheckProof compares a visitor's s_auth with the stored hash, in constant time.
func (sh *Share) CheckProof(auth []byte) bool { return CheckProof(sh.authSalt, sh.authHash, auth) }

// CheckNoShareProof costs what CheckProof costs, for answers about a share that does not exist.
func CheckNoShareProof(auth []byte) { CheckProof(noSalt, noHash, auth) }

const shareCols = `s.id, s.user_id, s.kind, s.root, s.auth_salt, s.auth_hash, s.pw_salt, s.title, s.owner_wrap, s.created_at,
	s.expires_at, s.stopped_at, s.opens, s.sent,
	CASE WHEN s.ended_files IS NOT NULL THEN s.ended_files ELSE (SELECT COUNT(*) FROM share_items i WHERE i.share_id = s.id) END,
	(SELECT o.at FROM share_opens o WHERE o.share_id = s.id ORDER BY o.at DESC, o.id DESC LIMIT 1),
	(SELECT o.device FROM share_opens o WHERE o.share_id = s.id ORDER BY o.at DESC, o.id DESC LIMIT 1),
	(SELECT o.ip FROM share_opens o WHERE o.share_id = s.id ORDER BY o.at DESC, o.id DESC LIMIT 1)`

func scanShare(r interface{ Scan(...any) error }) (*Share, error) {
	var sh Share
	var salt sql.NullString
	var exp, stop, lastAt sql.NullInt64
	var lastDev, lastIP sql.NullString
	err := r.Scan(&sh.ID, &sh.UserID, &sh.Kind, &sh.Root, &sh.authSalt, &sh.authHash, &salt, &sh.Title, &sh.OwnerWrap,
		&sh.CreatedAt, &exp, &stop, &sh.Opens, &sh.Sent, &sh.Files, &lastAt, &lastDev, &lastIP)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("scan share: %w", err)
	}
	if salt.Valid {
		v := salt.String
		sh.Salt = &v
	}
	sh.ExpiresAt, sh.StoppedAt = nullPtr(exp), nullPtr(stop)
	if lastAt.Valid {
		sh.LastOpen = &ShareOpen{At: lastAt.Int64, Device: lastDev.String, IP: lastIP.String}
	}
	return &sh, nil
}

// standingCond is the SQL condition of a share that still stands at the time given as its one argument.
const standingCond = `s.stopped_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > ?)`

// CreateShare stores a new share and its first rows, all in one transaction. ErrExists: the id is taken (by anyone).
// ErrTooMany: the member already has ShareMaxStanding shares that stand, or the rows are too many. ErrInvalid: the
// shared item is not the member's live item of that kind, or a row names a file that is not the member's, not
// ready, in the bin or not under the shared item.
func (s *Store) CreateShare(ctx context.Context, in NewShare, now int64) (*Share, error) {
	if len(in.Items) > shareBatch {
		return nil, ErrInvalid
	}
	salt, hash := NewProof(in.Auth)
	err := s.WithTx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM shares WHERE id = ?`, in.ID).Scan(&n); err != nil {
			return fmt.Errorf("check share id: %w", err)
		}
		if n > 0 {
			return ErrExists
		}
		if err := requireShareRoot(ctx, tx, in.UserID, in.Kind, in.Root); err != nil {
			return err
		}
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM shares s WHERE s.user_id = ? AND `+standingCond, in.UserID, now).Scan(&n); err != nil {
			return fmt.Errorf("count shares: %w", err)
		}
		if n >= ShareMaxStanding {
			return ErrTooMany
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO shares (id, user_id, kind, root, auth_salt, auth_hash, pw_salt, title, owner_wrap, created_at, expires_at)
			VALUES (?,?,?,?,?,?,?,?,?,?,?)`, in.ID, in.UserID, in.Kind, in.Root, salt, hash, in.Salt, in.Title, in.OwnerWrap, now, in.ExpiresAt); err != nil {
			return fmt.Errorf("insert share: %w", err)
		}
		return putShareItems(ctx, tx, in.UserID, in.ID, in.Kind, in.Root, in.Items, nil)
	})
	if err != nil {
		return nil, err
	}
	sh, _, _, err := s.ShareOf(ctx, in.UserID, in.ID)
	return sh, err
}

// requireShareRoot checks that the shared item is the member's: a ready file that is not in the bin, or a folder that
// is not in the bin.
func requireShareRoot(ctx context.Context, tx *sql.Tx, userID int64, kind, root string) error {
	var q string
	switch kind {
	case shareKindFile:
		q = `SELECT COUNT(*) FROM files WHERE id = ? AND user_id = ? AND state = 'ready' AND deleted_at IS NULL`
	case shareKindFolder:
		q = `SELECT COUNT(*) FROM folders WHERE id = ? AND user_id = ? AND deleted_at IS NULL`
	default:
		return ErrInvalid
	}
	var n int
	if err := tx.QueryRowContext(ctx, q, root, userID).Scan(&n); err != nil {
		return fmt.Errorf("check shared item: %w", err)
	}
	if n == 0 {
		return ErrInvalid
	}
	return nil
}

// liveSubtree is the shared folder and every folder below it, through folders that are not in the bin (one argument
// set: root, user, user). UNION (not UNION ALL), so even a cycle in the tree would end.
const liveSubtree = `sub(id) AS (
	SELECT id FROM folders WHERE id = ? AND user_id = ? AND deleted_at IS NULL
	UNION
	SELECT f.id FROM folders f JOIN sub ON f.parent = sub.id WHERE f.user_id = ? AND f.deleted_at IS NULL
)`

// putShareItems checks and writes rows (a row that exists is replaced: a renamed or moved file gets fresh details)
// and removes others, then checks the share's size. Called inside the transaction that holds the share.
func putShareItems(ctx context.Context, tx *sql.Tx, userID int64, shareID, kind, root string, add []ShareItem, remove []string) error {
	if len(add) > shareBatch || len(remove) > shareBatch {
		return ErrInvalid
	}
	if len(add) > 0 {
		ids := make([]string, 0, len(add))
		seen := make(map[string]bool, len(add))
		for _, it := range add {
			if seen[it.File] {
				return ErrInvalid
			}
			seen[it.File] = true
			ids = append(ids, it.File)
		}
		var n int
		var err error
		args := anyStrings(ids)
		switch kind {
		case shareKindFile:
			// A file share holds one row: the shared file.
			if len(ids) != 1 || ids[0] != root {
				return ErrInvalid
			}
			err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM files WHERE id = ? AND user_id = ? AND state = 'ready' AND deleted_at IS NULL`,
				root, userID).Scan(&n)
		case shareKindFolder:
			err = tx.QueryRowContext(ctx, `WITH RECURSIVE `+liveSubtree+` SELECT COUNT(*) FROM files
				WHERE user_id = ? AND state = 'ready' AND deleted_at IS NULL AND folder IN (SELECT id FROM sub) AND id IN (`+placeholders(len(ids))+`)`,
				append([]any{root, userID, userID, userID}, args...)...).Scan(&n)
		default:
			return ErrInvalid
		}
		if err != nil {
			return fmt.Errorf("check shared files: %w", err)
		}
		if n != len(ids) {
			return ErrInvalid
		}
		for _, it := range add {
			if _, err := tx.ExecContext(ctx, `INSERT INTO share_items (share_id, file_id, key_wrap, meta) VALUES (?,?,?,?)
				ON CONFLICT(share_id, file_id) DO UPDATE SET key_wrap = excluded.key_wrap, meta = excluded.meta`,
				shareID, it.File, it.KeyWrap, it.Meta); err != nil {
				return fmt.Errorf("write share row: %w", err)
			}
		}
	}
	if len(remove) > 0 {
		if _, err := tx.ExecContext(ctx, `DELETE FROM share_items WHERE share_id = ? AND file_id IN (`+placeholders(len(remove))+`)`,
			append([]any{shareID}, anyStrings(remove)...)...); err != nil {
			return fmt.Errorf("remove share rows: %w", err)
		}
	}
	var total int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM share_items WHERE share_id = ?`, shareID).Scan(&total); err != nil {
		return fmt.Errorf("count share rows: %w", err)
	}
	if total > ShareMaxItems {
		return ErrTooMany
	}
	return nil
}

// Shares lists the member's shares, newest first: those that stand and those that ended less than 30 days ago.
func (s *Store) Shares(ctx context.Context, userID, now int64) ([]*Share, error) {
	cutoff := now - ShareKeepEnded.Milliseconds()
	rows, err := s.db.QueryContext(ctx, `SELECT `+shareCols+` FROM shares s WHERE s.user_id = ?
		AND (s.stopped_at IS NULL OR s.stopped_at >= ?) AND (s.expires_at IS NULL OR s.expires_at >= ?)
		ORDER BY s.created_at DESC, s.id`, userID, cutoff, cutoff)
	if err != nil {
		return nil, fmt.Errorf("list shares: %w", err)
	}
	defer rows.Close()
	out := []*Share{}
	for rows.Next() {
		sh, err := scanShare(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, sh)
	}
	return out, rows.Err()
}

// ShareOf returns one of the member's shares with its file ids and its last 10 opens (ErrNotFound when it is not
// theirs).
func (s *Store) ShareOf(ctx context.Context, userID int64, id string) (*Share, []string, []ShareOpen, error) {
	sh, err := scanShare(s.db.QueryRowContext(ctx, `SELECT `+shareCols+` FROM shares s WHERE s.id = ? AND s.user_id = ?`, id, userID))
	if err != nil {
		return nil, nil, nil, err
	}
	items, err := s.queryStrings(ctx, `SELECT file_id FROM share_items WHERE share_id = ? ORDER BY file_id`, id)
	if err != nil {
		return nil, nil, nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT at, device, ip FROM share_opens WHERE share_id = ? ORDER BY at DESC, id DESC LIMIT 10`, id)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("list share opens: %w", err)
	}
	defer rows.Close()
	opens := []ShareOpen{}
	for rows.Next() {
		var o ShareOpen
		if err := rows.Scan(&o.At, &o.Device, &o.IP); err != nil {
			return nil, nil, nil, fmt.Errorf("scan share open: %w", err)
		}
		opens = append(opens, o)
	}
	return sh, items, opens, rows.Err()
}

func (s *Store) queryStrings(ctx context.Context, q string, args ...any) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, fmt.Errorf("query: %w", err)
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var v string
		if err := rows.Scan(&v); err != nil {
			return nil, fmt.Errorf("scan: %w", err)
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// UpdateShare adds (or replaces) and removes rows of one of the member's shares, and replaces its title when one is
// given. ErrNotFound: not theirs. ErrEnded: stopped or run out. ErrInvalid, ErrTooMany: as CreateShare.
func (s *Store) UpdateShare(ctx context.Context, userID int64, id string, add []ShareItem, remove []string, title *string, now int64) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		var kind, root string
		var exp, stop sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT kind, root, expires_at, stopped_at FROM shares WHERE id = ? AND user_id = ?`, id, userID).
			Scan(&kind, &root, &exp, &stop)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("read share: %w", err)
		}
		if stop.Valid || (exp.Valid && exp.Int64 <= now) {
			return ErrEnded
		}
		if title != nil {
			if _, err := tx.ExecContext(ctx, `UPDATE shares SET title = ? WHERE id = ?`, *title, id); err != nil {
				return fmt.Errorf("update share title: %w", err)
			}
		}
		return putShareItems(ctx, tx, userID, id, kind, root, add, remove)
	})
}

// StopShare stops one of the member's shares for good, at once, and forgets its rows (the keys sealed under the
// link's key). Stopping a share that already ended changes nothing. ErrNotFound: not theirs.
func (s *Store) StopShare(ctx context.Context, userID int64, id string, now int64) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM shares WHERE id = ? AND user_id = ?`, id, userID).Scan(&n); err != nil {
			return fmt.Errorf("read share: %w", err)
		}
		if n == 0 {
			return ErrNotFound
		}
		if _, err := tx.ExecContext(ctx, `UPDATE shares SET stopped_at = ? WHERE id = ? AND stopped_at IS NULL`, now, id); err != nil {
			return fmt.Errorf("stop share: %w", err)
		}
		return forgetShareRows(ctx, tx, `id = ?`, id)
	})
}

// forgetShareRows records how many rows each matching share has (once) and deletes those rows. where is a condition
// on the shares table.
func forgetShareRows(ctx context.Context, tx *sql.Tx, where string, args ...any) error {
	if _, err := tx.ExecContext(ctx, `UPDATE shares SET ended_files = (SELECT COUNT(*) FROM share_items i WHERE i.share_id = shares.id)
		WHERE ended_files IS NULL AND `+where, args...); err != nil {
		return fmt.Errorf("count share rows: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM share_items WHERE share_id IN (SELECT id FROM shares WHERE `+where+`)`, args...); err != nil {
		return fmt.Errorf("forget share rows: %w", err)
	}
	return nil
}

// stopSharesOf stops the member's shares of items that were just deleted for good (inside the purge's transaction):
// nothing is left to share, and they no longer count as standing.
func stopSharesOf(ctx context.Context, tx *sql.Tx, userID int64, ids []string, now int64) error {
	for i := 0; i < len(ids); i += batch {
		part := ids[i:min(i+batch, len(ids))]
		args := append([]any{userID}, anyStrings(part)...)
		where := `user_id = ? AND root IN (` + placeholders(len(part)) + `)`
		if _, err := tx.ExecContext(ctx, `UPDATE shares SET stopped_at = ? WHERE stopped_at IS NULL AND `+where, append([]any{now}, args...)...); err != nil {
			return fmt.Errorf("stop shares of purged items: %w", err)
		}
		if err := forgetShareRows(ctx, tx, where, args...); err != nil {
			return err
		}
	}
	return nil
}

// EndShares is the share job: it forgets the rows of shares that ran out, and deletes shares that ended more than 30
// days ago (their opens go with them). It returns how many shares were deleted.
func (s *Store) EndShares(ctx context.Context, now int64) (int64, error) {
	var deleted int64
	err := s.WithTx(ctx, func(tx *sql.Tx) error {
		if err := forgetShareRows(ctx, tx, `stopped_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ?`, now); err != nil {
			return err
		}
		cutoff := now - ShareKeepEnded.Milliseconds()
		res, err := tx.ExecContext(ctx, `DELETE FROM shares WHERE (stopped_at IS NOT NULL AND stopped_at < ?)
			OR (expires_at IS NOT NULL AND expires_at < ?)`, cutoff, cutoff)
		if err != nil {
			return fmt.Errorf("delete ended shares: %w", err)
		}
		deleted, _ = res.RowsAffected()
		return nil
	})
	return deleted, err
}

// ---- the visitor's side ----

// ShareByID returns a share by id, whoever owns it and whatever its state (ErrNotFound when there is none). The
// caller decides with Live and answers every refusal alike.
func (s *Store) ShareByID(ctx context.Context, id string) (*Share, error) {
	return scanShare(s.db.QueryRowContext(ctx, `SELECT `+shareCols+` FROM shares s WHERE s.id = ?`, id))
}

// OpenItem is one file a visitor may read, as the open call lists it.
type OpenItem struct {
	File    string
	SizeCT  int64
	Chunks  int
	Ext     string
	Kind    string
	Thumb   bool
	KeyWrap string // key_wrap_s
	Meta    string // meta_s
}

// ShareItems lists the files a visitor of a standing share may read now: the rows whose file passes the checks of
// every read (ready, not in the bin, and for a folder share under the shared folder through folders not in the bin).
// Rows the member's browser has not tidied yet are left out.
func (s *Store) ShareItems(ctx context.Context, sh *Share) ([]OpenItem, error) {
	var rows *sql.Rows
	var err error
	const cols = `f.id, f.size_ct, f.chunks, f.ext, f.kind, f.thumb, i.key_wrap, i.meta FROM share_items i JOIN files f ON f.id = i.file_id`
	switch sh.Kind {
	case shareKindFile:
		rows, err = s.db.QueryContext(ctx, `SELECT `+cols+` WHERE i.share_id = ? AND f.id = ? AND f.user_id = ?
			AND f.state = 'ready' AND f.deleted_at IS NULL`, sh.ID, sh.Root, sh.UserID)
	case shareKindFolder:
		rows, err = s.db.QueryContext(ctx, `WITH RECURSIVE `+liveSubtree+` SELECT `+cols+` WHERE i.share_id = ? AND f.user_id = ?
			AND f.state = 'ready' AND f.deleted_at IS NULL AND f.folder IN (SELECT id FROM sub) ORDER BY f.id`,
			sh.Root, sh.UserID, sh.UserID, sh.ID, sh.UserID)
	default:
		return nil, fmt.Errorf("share kind %q", sh.Kind)
	}
	if err != nil {
		return nil, fmt.Errorf("list share items: %w", err)
	}
	defer rows.Close()
	out := []OpenItem{}
	for rows.Next() {
		var it OpenItem
		var thumb int
		if err := rows.Scan(&it.File, &it.SizeCT, &it.Chunks, &it.Ext, &it.Kind, &thumb, &it.KeyWrap, &it.Meta); err != nil {
			return nil, fmt.Errorf("scan share item: %w", err)
		}
		it.Thumb = thumb != 0
		out = append(out, it)
	}
	return out, rows.Err()
}

// RecordShareOpen counts a successful open and keeps it in the share's last 10.
func (s *Store) RecordShareOpen(ctx context.Context, id string, o ShareOpen) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE shares SET opens = opens + 1 WHERE id = ?`, id); err != nil {
			return fmt.Errorf("count share open: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO share_opens (share_id, at, device, ip) VALUES (?,?,?,?)`, id, o.At, o.Device, o.IP); err != nil {
			return fmt.Errorf("record share open: %w", err)
		}
		return nil
	})
}

// AddShareSent adds bytes served through a share.
func (s *Store) AddShareSent(ctx context.Context, id string, n int64) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE shares SET sent = sent + ? WHERE id = ?`, n, id); err != nil {
		return fmt.Errorf("count share bytes: %w", err)
	}
	return nil
}

// shareReadCheck is the one statement behind every read through a share (PROTOCOL.md 4.6). Arguments: share id,
// file id, now, max depth. It yields the file's row only when
//   - the share exists, is not stopped and has not run out (expires_at > now: at the exact millisecond it has);
//   - the file has a row in the share, belongs to the share's member, is ready and is not in the bin;
//   - for a file share, the file is the shared file; for a folder share, walking up from the file's folder through
//     folders of the same member that are not in the bin reaches the shared folder (so a file moved out, a folder in
//     between in the bin, or the shared folder itself in the bin or deleted, all stop the read).
//
// The walk only goes up from one file (a handful of primary-key lookups), stops at the shared folder, and uses UNION
// with a depth guard, so a damaged tree cannot make it loop.
const shareReadCheck = `WITH RECURSIVE
hit AS (
	SELECT s.kind AS skind, s.root AS root, s.user_id AS uid, f.id AS fid, f.folder AS ffolder
	FROM shares s
	JOIN share_items i ON i.share_id = s.id
	JOIN files f ON f.id = i.file_id
	WHERE s.id = ? AND i.file_id = ? AND s.stopped_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > ?)
		AND f.user_id = s.user_id AND f.state = 'ready' AND f.deleted_at IS NULL
),
up(id, parent, depth) AS (
	SELECT fo.id, fo.parent, 0 FROM hit JOIN folders fo ON fo.id = hit.ffolder
		WHERE hit.skind = 'folder' AND fo.user_id = hit.uid AND fo.deleted_at IS NULL
	UNION
	SELECT fo.id, fo.parent, up.depth + 1 FROM up JOIN hit JOIN folders fo ON fo.id = up.parent
		WHERE up.id <> hit.root AND fo.user_id = hit.uid AND fo.deleted_at IS NULL AND up.depth < ?
)`

const shareReadOK = `((hit.skind = 'file' AND hit.fid = hit.root) OR (hit.skind = 'folder' AND EXISTS (SELECT 1 FROM up WHERE up.id = hit.root)))`

// SharedFile returns a file a visitor may read through the share at now. ErrNotShared when the checks fail; the
// caller then asks ShareStands to tell "the share no longer works" from "this file is not in it any more".
func (s *Store) SharedFile(ctx context.Context, shareID, fileID string, now int64) (*File, error) {
	f, err := scanFile(s.db.QueryRowContext(ctx, shareReadCheck+` SELECT `+prefixed("f.", fileCols)+` FROM hit JOIN files f ON f.id = hit.fid WHERE `+shareReadOK,
		shareID, fileID, now, shareMaxDepth))
	if errors.Is(err, ErrNotFound) {
		return nil, ErrNotShared
	}
	return f, err
}

// SharedChunk is SharedFile and the place of chunk idx, in the same statement.
func (s *Store) SharedChunk(ctx context.Context, shareID, fileID string, idx int, now int64) (*File, *Chunk, error) {
	row := s.db.QueryRowContext(ctx, shareReadCheck+` SELECT `+prefixed("f.", fileCols)+`, c.okey, c.size
		FROM hit JOIN files f ON f.id = hit.fid JOIN file_chunks c ON c.file_id = f.id AND c.idx = ?
		WHERE `+shareReadOK+` AND ? < f.chunks`, shareID, fileID, now, shareMaxDepth, idx, idx)
	var c Chunk
	f, err := scanFile(scanWith{row, []any{&c.OKey, &c.Size}})
	if errors.Is(err, ErrNotFound) {
		return nil, nil, ErrNotShared
	}
	if err != nil {
		return nil, nil, err
	}
	return f, &c, nil
}

// ShareStands says whether a share exists and still stands at now.
func (s *Store) ShareStands(ctx context.Context, id string, now int64) (bool, error) {
	var n int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM shares s WHERE s.id = ? AND `+standingCond, id, now).Scan(&n); err != nil {
		return false, fmt.Errorf("read share: %w", err)
	}
	return n > 0, nil
}

// scanWith scans a row into a file's columns followed by extra destinations.
type scanWith struct {
	row   *sql.Row
	extra []any
}

func (w scanWith) Scan(dest ...any) error { return w.row.Scan(append(dest, w.extra...)...) }

// prefixed puts a table alias before every column of a column list.
func prefixed(alias, cols string) string {
	parts := strings.Split(cols, ",")
	for i, p := range parts {
		parts[i] = alias + strings.TrimSpace(p)
	}
	return strings.Join(parts, ", ")
}
