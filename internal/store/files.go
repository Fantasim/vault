package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
)

// Folder is a row of the folders table. Name is the locked (b64u ciphertext) name.
type Folder struct {
	ID        string
	Parent    string // "" = top level
	Name      string
	CreatedAt int64
	Rev       int64
	Open      bool // unlocked (PROTOCOL.md 4.8); so is everything below it
	DeletedAt *int64
	TrashRoot *string
}

// File is a row of the files table (ready files and unfinished uploads).
type File struct {
	ID        string
	UserID    int64
	Folder    string
	SizePlain int64
	SizeCT    int64 // stored bytes = SizePlain + ChunkOver * Chunks; what quotas count
	Chunks    int
	Meta      string
	KeyWrap   string
	Ext       string
	Kind      string
	Fp        string
	SrcFp     *string
	State     string // "uploading" or "ready"
	Thumb     bool
	Light     *LightRef // its finished light copy, if it has one
	Open      bool      // the server has its key: it is in an unlocked folder
	CreatedAt int64
	UpdatedAt int64
	Rev       int64
	DeletedAt *int64
	TrashRoot *string
}

// LightRef names the finished light copy of a file (PROTOCOL.md 4.7).
type LightRef struct {
	ID   string
	Size int64 // plain bytes
}

const fileCols = `id, user_id, folder, size_plain, size_ct, chunks, meta, key_wrap, ext, kind, fp, src_fp, state, thumb, created_at, updated_at, rev, deleted_at, trash_root, light_id, light_size, open_key IS NOT NULL`

func scanFile(r interface{ Scan(...any) error }) (*File, error) {
	var f File
	var src, trash, lightID sql.NullString
	var del, lightSize sql.NullInt64
	var thumb int
	err := r.Scan(&f.ID, &f.UserID, &f.Folder, &f.SizePlain, &f.SizeCT, &f.Chunks, &f.Meta, &f.KeyWrap, &f.Ext, &f.Kind,
		&f.Fp, &src, &f.State, &thumb, &f.CreatedAt, &f.UpdatedAt, &f.Rev, &del, &trash, &lightID, &lightSize, &f.Open)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("scan file: %w", err)
	}
	if lightID.Valid {
		f.Light = &LightRef{ID: lightID.String, Size: lightSize.Int64}
	}
	f.Thumb = thumb != 0
	f.DeletedAt = nullPtr(del)
	if src.Valid {
		v := src.String
		f.SrcFp = &v
	}
	if trash.Valid {
		v := trash.String
		f.TrashRoot = &v
	}
	return &f, nil
}

// ChunkCount is how many chunks a file of this many plain bytes has: max(1, ceil(size / ChunkSize)).
func ChunkCount(size int64) int {
	if size <= 0 {
		return 1
	}
	return int((size + ChunkSize - 1) / ChunkSize)
}

// SizeCT is the stored size of a file of size plain bytes cut in n chunks.
func SizeCT(size int64, n int) int64 { return size + int64(ChunkOver)*int64(n) }

// ChunkSizeCT is the exact stored size of chunk idx of a file (every chunk is full except the last).
func ChunkSizeCT(size int64, n, idx int) int64 {
	if idx < n-1 {
		return ChunkSize + ChunkOver
	}
	return size - int64(n-1)*ChunkSize + ChunkOver
}

// FileByID returns a file of the member (any state, in the bin or not).
func (s *Store) FileByID(ctx context.Context, userID int64, id string) (*File, error) {
	return scanFile(s.db.QueryRowContext(ctx, `SELECT `+fileCols+` FROM files WHERE id = ? AND user_id = ?`, id, userID))
}

// FolderByID returns a folder of the member (in the bin or not).
func (s *Store) FolderByID(ctx context.Context, userID int64, id string) (*Folder, error) {
	var f Folder
	var del sql.NullInt64
	var trash sql.NullString
	err := s.db.QueryRowContext(ctx, `SELECT id, parent, name, created_at, rev, open, deleted_at, trash_root FROM folders WHERE id = ? AND user_id = ?`, id, userID).
		Scan(&f.ID, &f.Parent, &f.Name, &f.CreatedAt, &f.Rev, &f.Open, &del, &trash)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("read folder: %w", err)
	}
	f.DeletedAt = nullPtr(del)
	if trash.Valid {
		v := trash.String
		f.TrashRoot = &v
	}
	return &f, nil
}

// UserRev is the member's current change counter.
func (s *Store) UserRev(ctx context.Context, userID int64) (int64, error) {
	var rev int64
	err := s.db.QueryRowContext(ctx, `SELECT rev FROM users WHERE id = ?`, userID).Scan(&rev)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, fmt.Errorf("read rev: %w", err)
	}
	return rev, nil
}

// ---- index ----

// EachFolderSince calls fn for every folder row changed after rev since, up to and including upTo (bin items too).
func (s *Store) EachFolderSince(ctx context.Context, userID, since, upTo int64, fn func(*Folder) error) error {
	lastRev, lastID := since, keysetStart
	for {
		page, err := s.folderPage(ctx, userID, lastRev, lastID, upTo)
		if err != nil {
			return err
		}
		for i := range page {
			if err := fn(&page[i]); err != nil {
				return err
			}
		}
		if len(page) < indexPage {
			return nil
		}
		last := page[len(page)-1]
		lastRev, lastID = last.Rev, last.ID
	}
}

// indexPage is how many rows one database read returns. The answer to a slow browser is written between pages, so no
// database connection is held while the network is slow.
const indexPage = 2000

// keysetStart sorts after every id (ids are base64url text, whose largest character is 'z' < '~'), so the first page
// starts right after rev `since`.
const keysetStart = "~"

func (s *Store) folderPage(ctx context.Context, userID, afterRev int64, afterID string, upTo int64) ([]Folder, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, parent, name, created_at, rev, open, deleted_at FROM folders
		WHERE user_id = ? AND (rev, id) > (?, ?) AND rev <= ? ORDER BY rev, id LIMIT ?`, userID, afterRev, afterID, upTo, indexPage)
	if err != nil {
		return nil, fmt.Errorf("index folders: %w", err)
	}
	defer rows.Close()
	var out []Folder
	for rows.Next() {
		var f Folder
		var del sql.NullInt64
		if err := rows.Scan(&f.ID, &f.Parent, &f.Name, &f.CreatedAt, &f.Rev, &f.Open, &del); err != nil {
			return nil, fmt.Errorf("scan folder: %w", err)
		}
		f.DeletedAt = nullPtr(del)
		out = append(out, f)
	}
	return out, rows.Err()
}

// EachFileSince calls fn for every ready file row changed after rev since, up to and including upTo (bin items too).
func (s *Store) EachFileSince(ctx context.Context, userID, since, upTo int64, fn func(*File) error) error {
	lastRev, lastID := since, keysetStart
	for {
		page, err := s.filePage(ctx, userID, lastRev, lastID, upTo)
		if err != nil {
			return err
		}
		for _, f := range page {
			if err := fn(f); err != nil {
				return err
			}
		}
		if len(page) < indexPage {
			return nil
		}
		last := page[len(page)-1]
		lastRev, lastID = last.Rev, last.ID
	}
}

func (s *Store) filePage(ctx context.Context, userID, afterRev int64, afterID string, upTo int64) ([]*File, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+fileCols+` FROM files
		WHERE user_id = ? AND state = 'ready' AND (rev, id) > (?, ?) AND rev <= ? ORDER BY rev, id LIMIT ?`,
		userID, afterRev, afterID, upTo, indexPage)
	if err != nil {
		return nil, fmt.Errorf("index files: %w", err)
	}
	defer rows.Close()
	var out []*File
	for rows.Next() {
		f, err := scanFile(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// EachTombstoneSince calls fn for every id purged after rev since, up to and including upTo.
func (s *Store) EachTombstoneSince(ctx context.Context, userID, since, upTo int64, fn func(kind, id string) error) error {
	lastRev, lastID := since, keysetStart
	for {
		type ts struct {
			kind, id string
			rev      int64
		}
		var page []ts
		rows, err := s.db.QueryContext(ctx, `SELECT kind, id, rev FROM tombstones WHERE user_id = ? AND (rev, id) > (?, ?) AND rev <= ?
			ORDER BY rev, id LIMIT ?`, userID, lastRev, lastID, upTo, indexPage)
		if err != nil {
			return fmt.Errorf("index tombstones: %w", err)
		}
		for rows.Next() {
			var t ts
			if err := rows.Scan(&t.kind, &t.id, &t.rev); err != nil {
				rows.Close()
				return fmt.Errorf("scan tombstone: %w", err)
			}
			page = append(page, t)
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return fmt.Errorf("index tombstones: %w", err)
		}
		for _, t := range page {
			if err := fn(t.kind, t.id); err != nil {
				return err
			}
		}
		if len(page) < indexPage {
			return nil
		}
		last := page[len(page)-1]
		lastRev, lastID = last.rev, last.id
	}
}

// Counts returns how many live files and folders the member has (the bin and unfinished uploads excluded).
func (s *Store) Counts(ctx context.Context, userID int64) (files, folders int64, err error) {
	if err = s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM files WHERE user_id = ? AND state = 'ready' AND deleted_at IS NULL`, userID).Scan(&files); err != nil {
		return 0, 0, fmt.Errorf("count files: %w", err)
	}
	if err = s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM folders WHERE user_id = ? AND deleted_at IS NULL`, userID).Scan(&folders); err != nil {
		return 0, 0, fmt.Errorf("count folders: %w", err)
	}
	return files, folders, nil
}

// ---- folders and files ----

// CreateFolder makes a folder under parent ("" = top level). ErrNotFound when parent is missing or in the bin,
// ErrExists when the id is taken. open = unlocked from the start (it is empty, so there is nothing to give keys for).
func (s *Store) CreateFolder(ctx context.Context, userID int64, id, parent, name string, open bool) (*Folder, error) {
	var out *Folder
	err := s.WithTx(ctx, func(tx *sql.Tx) error {
		if parent != "" {
			if err := requireLiveFolder(ctx, tx, userID, parent); err != nil {
				return err
			}
		}
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM folders WHERE id = ?`, id).Scan(&n); err != nil {
			return fmt.Errorf("check folder id: %w", err)
		}
		if n > 0 {
			return ErrExists
		}
		rev, err := BumpRev(ctx, tx, userID)
		if err != nil {
			return err
		}
		now := NowMs()
		if _, err := tx.ExecContext(ctx, `INSERT INTO folders (id, user_id, parent, name, created_at, rev, open) VALUES (?,?,?,?,?,?,?)`,
			id, userID, parent, name, now, rev, open); err != nil {
			return fmt.Errorf("insert folder: %w", err)
		}
		out = &Folder{ID: id, Parent: parent, Name: name, CreatedAt: now, Rev: rev, Open: open}
		return nil
	})
	return out, err
}

func requireLiveFolder(ctx context.Context, tx *sql.Tx, userID int64, id string) error {
	var n int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM folders WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, id, userID).Scan(&n); err != nil {
		return fmt.Errorf("check folder: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// RenameFolder replaces a folder's locked name.
func (s *Store) RenameFolder(ctx context.Context, userID int64, id, name string) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		if err := requireLiveFolder(ctx, tx, userID, id); err != nil {
			return err
		}
		rev, err := BumpRev(ctx, tx, userID)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE folders SET name = ?, rev = ? WHERE id = ? AND user_id = ?`, name, rev, id, userID); err != nil {
			return fmt.Errorf("rename folder: %w", err)
		}
		return nil
	})
}

// RenameFile replaces a ready, live file's locked meta (its name lives there). With ifRev (not 0) it does so only when
// the row still has that rev, else ErrChanged.
func (s *Store) RenameFile(ctx context.Context, userID int64, id, meta string, ifRev int64) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		var cur int64
		err := tx.QueryRowContext(ctx, `SELECT rev FROM files WHERE id = ? AND user_id = ? AND state = 'ready' AND deleted_at IS NULL`, id, userID).Scan(&cur)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("check file: %w", err)
		}
		if ifRev != 0 && cur != ifRev {
			return ErrChanged
		}
		rev, err := BumpRev(ctx, tx, userID)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE files SET meta = ?, rev = ? WHERE id = ? AND user_id = ?`, meta, rev, id, userID); err != nil {
			return fmt.Errorf("rename file: %w", err)
		}
		return nil
	})
}

// SetThumb marks a file as having a thumbnail. For a ready file the change is synced like any other (rev bump).
func (s *Store) SetThumb(ctx context.Context, userID int64, id string) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		var state string
		err := tx.QueryRowContext(ctx, `SELECT state FROM files WHERE id = ? AND user_id = ?`, id, userID).Scan(&state)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("read file: %w", err)
		}
		if state == "ready" {
			rev, err := BumpRev(ctx, tx, userID)
			if err != nil {
				return err
			}
			_, err = tx.ExecContext(ctx, `UPDATE files SET thumb = 1, rev = ? WHERE id = ? AND user_id = ?`, rev, id, userID)
			if err != nil {
				return fmt.Errorf("set thumb: %w", err)
			}
			return nil
		}
		if _, err := tx.ExecContext(ctx, `UPDATE files SET thumb = 1 WHERE id = ? AND user_id = ?`, id, userID); err != nil {
			return fmt.Errorf("set thumb: %w", err)
		}
		return nil
	})
}

// ---- helpers for batches ----

func placeholders(n int) string {
	if n <= 0 {
		return ""
	}
	return strings.TrimSuffix(strings.Repeat("?,", n), ",")
}

func anyStrings(ids []string) []any {
	out := make([]any, len(ids))
	for i, id := range ids {
		out[i] = id
	}
	return out
}

func uniq(ids []string) []string {
	seen := make(map[string]struct{}, len(ids))
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

const batch = 500

// countWhere counts rows of table whose id is in ids and which satisfy extra (a SQL condition on the row), for the
// member. Used to check "all of these exist, are mine and are in the right state" before changing anything.
func countWhere(ctx context.Context, tx *sql.Tx, table string, userID int64, ids []string, extra string) (int, error) {
	total := 0
	for i := 0; i < len(ids); i += batch {
		part := ids[i:min(i+batch, len(ids))]
		args := append([]any{userID}, anyStrings(part)...)
		q := `SELECT COUNT(*) FROM ` + table + ` WHERE user_id = ? AND id IN (` + placeholders(len(part)) + `)`
		if extra != "" {
			q += ` AND ` + extra
		}
		var n int
		if err := tx.QueryRowContext(ctx, q, args...).Scan(&n); err != nil {
			return 0, fmt.Errorf("check %s: %w", table, err)
		}
		total += n
	}
	return total, nil
}

// subtreeCTE is the folder and all folders below it (live ones only when liveOnly).
func subtreeCTE(liveOnly bool) string {
	cond := ""
	if liveOnly {
		cond = " AND f.deleted_at IS NULL"
	}
	return `WITH RECURSIVE sub(id) AS (
		SELECT id FROM folders WHERE id = ? AND user_id = ?
		UNION ALL
		SELECT f.id FROM folders f JOIN sub ON f.parent = sub.id WHERE f.user_id = ?` + cond + `
	)`
}

// ---- move ----

// Move puts files and folders in another folder ("" = top level). One transaction, one UPDATE per item: moving a
// folder changes only its own row. ErrNotFound when anything is not the member's live item or the target is not a
// live folder; ErrCycle when a folder would land inside itself or below itself. keys: for what lands in an unlocked folder.
func (s *Store) Move(ctx context.Context, userID int64, files, folders []string, to string, keys Keys) error {
	files, folders = uniq(files), uniq(folders)
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		if n, err := countWhere(ctx, tx, "files", userID, files, "state = 'ready' AND deleted_at IS NULL"); err != nil {
			return err
		} else if n != len(files) {
			return ErrNotFound
		}
		if n, err := countWhere(ctx, tx, "folders", userID, folders, "deleted_at IS NULL"); err != nil {
			return err
		} else if n != len(folders) {
			return ErrNotFound
		}
		if to != "" {
			if err := requireLiveFolder(ctx, tx, userID, to); err != nil {
				return err
			}
			if len(folders) > 0 {
				moved := map[string]bool{}
				for _, id := range folders {
					moved[id] = true
				}
				rows, err := tx.QueryContext(ctx, `WITH RECURSIVE anc(id, parent) AS (
					SELECT id, parent FROM folders WHERE id = ? AND user_id = ?
					UNION ALL
					SELECT f.id, f.parent FROM folders f JOIN anc ON f.id = anc.parent WHERE f.user_id = ?
				) SELECT id FROM anc`, to, userID, userID)
				if err != nil {
					return fmt.Errorf("walk ancestors: %w", err)
				}
				cycle := false
				for rows.Next() {
					var id string
					if err := rows.Scan(&id); err != nil {
						_ = rows.Close()
						return fmt.Errorf("scan ancestor: %w", err)
					}
					if moved[id] {
						cycle = true
					}
				}
				if err := rows.Close(); err != nil {
					return fmt.Errorf("close ancestors: %w", err)
				}
				if cycle {
					return ErrCycle
				}
			}
		}
		if len(files)+len(folders) == 0 {
			return nil
		}
		rev, err := BumpRev(ctx, tx, userID)
		if err != nil {
			return err
		}
		now := NowMs()
		for _, id := range files {
			if _, err := tx.ExecContext(ctx, `UPDATE files SET folder = ?, rev = ?, updated_at = ? WHERE id = ? AND user_id = ?`, to, rev, now, id, userID); err != nil {
				return fmt.Errorf("move file: %w", err)
			}
		}
		for _, id := range folders {
			if _, err := tx.ExecContext(ctx, `UPDATE folders SET parent = ?, rev = ? WHERE id = ? AND user_id = ?`, to, rev, id, userID); err != nil {
				return fmt.Errorf("move folder: %w", err)
			}
		}
		return settleOpen(ctx, tx, userID, rev, keys)
	})
}

// ---- trash, restore, purge ----

// Trash puts live files and folders in the bin. A folder takes everything below it along (the rows carry the
// folder's id as trash_root so restoring the folder brings them all back).
func (s *Store) Trash(ctx context.Context, userID int64, files, folders []string) error {
	files, folders = uniq(files), uniq(folders)
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		if n, err := countWhere(ctx, tx, "files", userID, files, "state = 'ready' AND deleted_at IS NULL"); err != nil {
			return err
		} else if n != len(files) {
			return ErrNotFound
		}
		if n, err := countWhere(ctx, tx, "folders", userID, folders, "deleted_at IS NULL"); err != nil {
			return err
		} else if n != len(folders) {
			return ErrNotFound
		}
		if len(files)+len(folders) == 0 {
			return nil
		}
		rev, err := BumpRev(ctx, tx, userID)
		if err != nil {
			return err
		}
		now := NowMs()
		for _, root := range folders {
			// Files first: the walk below the folder only follows live folders, so it must run before they are marked.
			if _, err := tx.ExecContext(ctx, subtreeCTE(true)+` UPDATE files SET deleted_at = ?, trash_root = ?, rev = ?
				WHERE user_id = ? AND deleted_at IS NULL AND folder IN (SELECT id FROM sub)`, root, userID, userID, now, root, rev, userID); err != nil {
				return fmt.Errorf("trash files in folder: %w", err)
			}
			if _, err := tx.ExecContext(ctx, subtreeCTE(true)+` UPDATE folders SET deleted_at = ?, trash_root = ?, rev = ?
				WHERE user_id = ? AND deleted_at IS NULL AND id IN (SELECT id FROM sub)`, root, userID, userID, now, root, rev, userID); err != nil {
				return fmt.Errorf("trash folders: %w", err)
			}
		}
		for _, id := range files {
			if _, err := tx.ExecContext(ctx, `UPDATE files SET deleted_at = ?, trash_root = ?, rev = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
				now, id, rev, id, userID); err != nil {
				return fmt.Errorf("trash file: %w", err)
			}
		}
		return nil
	})
}

// Restore takes items out of the bin. A folder brings back what its trashing took along. An item whose folder is
// gone (in the bin or purged) comes back at the top level.
func (s *Store) Restore(ctx context.Context, userID int64, files, folders []string) error {
	files, folders = uniq(files), uniq(folders)
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		if err := requireInBin(ctx, tx, userID, files, folders); err != nil {
			return err
		}
		if len(files)+len(folders) == 0 {
			return nil
		}
		rev, err := BumpRev(ctx, tx, userID)
		if err != nil {
			return err
		}
		for _, id := range folders {
			if _, err := tx.ExecContext(ctx, `UPDATE folders SET deleted_at = NULL, trash_root = NULL, rev = ? WHERE user_id = ? AND (id = ? OR trash_root = ?)`,
				rev, userID, id, id); err != nil {
				return fmt.Errorf("restore folder: %w", err)
			}
			if _, err := tx.ExecContext(ctx, `UPDATE files SET deleted_at = NULL, trash_root = NULL, rev = ? WHERE user_id = ? AND trash_root = ?`,
				rev, userID, id); err != nil {
				return fmt.Errorf("restore files of folder: %w", err)
			}
		}
		for _, id := range files {
			if _, err := tx.ExecContext(ctx, `UPDATE files SET deleted_at = NULL, trash_root = NULL, rev = ? WHERE id = ? AND user_id = ?`, rev, id, userID); err != nil {
				return fmt.Errorf("restore file: %w", err)
			}
		}
		// Whatever came back whose folder is not live goes to the top level.
		for _, id := range folders {
			if _, err := tx.ExecContext(ctx, `UPDATE folders SET parent = '', rev = ? WHERE id = ? AND user_id = ? AND parent <> ''
				AND NOT EXISTS (SELECT 1 FROM folders p WHERE p.id = folders.parent AND p.user_id = folders.user_id AND p.deleted_at IS NULL)`,
				rev, id, userID); err != nil {
				return fmt.Errorf("fix restored folder parent: %w", err)
			}
		}
		for _, id := range files {
			if _, err := tx.ExecContext(ctx, `UPDATE files SET folder = '', rev = ? WHERE id = ? AND user_id = ? AND folder <> ''
				AND NOT EXISTS (SELECT 1 FROM folders p WHERE p.id = files.folder AND p.user_id = files.user_id AND p.deleted_at IS NULL)`,
				rev, id, userID); err != nil {
				return fmt.Errorf("fix restored file folder: %w", err)
			}
		}
		return settleOpen(ctx, tx, userID, rev, nil)
	})
}

func requireInBin(ctx context.Context, tx *sql.Tx, userID int64, files, folders []string) error {
	if n, err := countWhere(ctx, tx, "files", userID, files, "deleted_at IS NOT NULL"); err != nil {
		return err
	} else if n != len(files) {
		return ErrNotFound
	}
	if n, err := countWhere(ctx, tx, "folders", userID, folders, "deleted_at IS NOT NULL"); err != nil {
		return err
	} else if n != len(folders) {
		return ErrNotFound
	}
	return nil
}

// PurgeResult says what a purge removed, so the caller can clean up what lives outside the database.
type PurgeResult struct {
	FileIDs   []string
	FolderIDs []string
	ThumbIDs  []string // files that had a thumbnail on disk
	OKeys     []string // chunk objects now queued for deletion in the backend (the cache must drop them too)
}

// PurgeBin deletes items in the bin for good: their rows go, tombstones are written, chunk objects are queued for
// deletion. all = every item in the bin. A folder takes the rows its trashing took along.
func (s *Store) PurgeBin(ctx context.Context, userID int64, files, folders []string, all bool) (*PurgeResult, error) {
	files, folders = uniq(files), uniq(folders)
	var res *PurgeResult
	err := s.WithTx(ctx, func(tx *sql.Tx) error {
		var fileIDs, folderIDs []string
		if all {
			var err error
			if fileIDs, err = queryIDs(ctx, tx, `SELECT id FROM files WHERE user_id = ? AND deleted_at IS NOT NULL`, userID); err != nil {
				return err
			}
			if folderIDs, err = queryIDs(ctx, tx, `SELECT id FROM folders WHERE user_id = ? AND deleted_at IS NOT NULL`, userID); err != nil {
				return err
			}
		} else {
			if err := requireInBin(ctx, tx, userID, files, folders); err != nil {
				return err
			}
			fileIDs, folderIDs = append([]string{}, files...), append([]string{}, folders...)
			for _, root := range folders {
				more, err := queryIDs(ctx, tx, `SELECT id FROM files WHERE user_id = ? AND trash_root = ?`, userID, root)
				if err != nil {
					return err
				}
				fileIDs = append(fileIDs, more...)
				moreF, err := queryIDs(ctx, tx, `SELECT id FROM folders WHERE user_id = ? AND trash_root = ?`, userID, root)
				if err != nil {
					return err
				}
				folderIDs = append(folderIDs, moreF...)
			}
			fileIDs, folderIDs = uniq(fileIDs), uniq(folderIDs)
		}
		var err error
		res, err = purgeRows(ctx, tx, userID, fileIDs, folderIDs)
		return err
	})
	return res, err
}

func queryIDs(ctx context.Context, tx *sql.Tx, q string, args ...any) ([]string, error) {
	rows, err := tx.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, fmt.Errorf("query ids: %w", err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("scan id: %w", err)
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// purgeRows removes the given rows of one member inside tx. Callers have already checked they belong to the member.
func purgeRows(ctx context.Context, tx *sql.Tx, userID int64, fileIDs, folderIDs []string) (*PurgeResult, error) {
	res := &PurgeResult{FileIDs: fileIDs, FolderIDs: folderIDs}
	if len(fileIDs)+len(folderIDs) == 0 {
		return res, nil
	}
	rev, err := BumpRev(ctx, tx, userID)
	if err != nil {
		return nil, err
	}
	// A shared file or folder deleted for good ends its shares (before the rows go, so they keep their count).
	if err := stopSharesOf(ctx, tx, userID, append(append([]string{}, fileIDs...), folderIDs...), NowMs()); err != nil {
		return nil, err
	}
	for i := 0; i < len(fileIDs); i += batch {
		part := fileIDs[i:min(i+batch, len(fileIDs))]
		ph, args := placeholders(len(part)), anyStrings(part)
		rows, err := tx.QueryContext(ctx, `SELECT okey FROM file_chunks WHERE file_id IN (`+ph+`) UNION ALL SELECT okey FROM light_chunks WHERE file_id IN (`+ph+`)`,
			append(append([]any{}, args...), args...)...)
		if err != nil {
			return nil, fmt.Errorf("list chunk objects: %w", err)
		}
		for rows.Next() {
			var k string
			if err := rows.Scan(&k); err != nil {
				_ = rows.Close()
				return nil, fmt.Errorf("scan chunk object: %w", err)
			}
			res.OKeys = append(res.OKeys, k)
		}
		if err := rows.Close(); err != nil {
			return nil, fmt.Errorf("close chunk objects: %w", err)
		}
		thumbs, err := queryIDs(ctx, tx, `SELECT id FROM files WHERE thumb = 1 AND id IN (`+ph+`)`, args...)
		if err != nil {
			return nil, err
		}
		res.ThumbIDs = append(res.ThumbIDs, thumbs...)
		// Deleting the chunk rows first fires the trigger that queues their objects for deletion.
		if _, err := tx.ExecContext(ctx, `DELETE FROM file_chunks WHERE file_id IN (`+ph+`)`, args...); err != nil {
			return nil, fmt.Errorf("delete chunk rows: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM light_chunks WHERE file_id IN (`+ph+`)`, args...); err != nil {
			return nil, fmt.Errorf("delete light chunk rows: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM files WHERE user_id = ? AND id IN (`+ph+`)`, append([]any{userID}, args...)...); err != nil {
			return nil, fmt.Errorf("delete files: %w", err)
		}
	}
	for i := 0; i < len(folderIDs); i += batch {
		part := folderIDs[i:min(i+batch, len(folderIDs))]
		if _, err := tx.ExecContext(ctx, `DELETE FROM folders WHERE user_id = ? AND id IN (`+placeholders(len(part))+`)`, append([]any{userID}, anyStrings(part)...)...); err != nil {
			return nil, fmt.Errorf("delete folders: %w", err)
		}
	}
	for _, id := range fileIDs {
		if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO tombstones (user_id, kind, id, rev) VALUES (?, 'file', ?, ?)`, userID, id, rev); err != nil {
			return nil, fmt.Errorf("tombstone file: %w", err)
		}
	}
	for _, id := range folderIDs {
		if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO tombstones (user_id, kind, id, rev) VALUES (?, 'folder', ?, ?)`, userID, id, rev); err != nil {
			return nil, fmt.Errorf("tombstone folder: %w", err)
		}
	}
	// A file deleted on its own before its unlocked folder went for good is not in one any more.
	if err := settleOpen(ctx, tx, userID, rev, nil); err != nil {
		return nil, err
	}
	return res, nil
}

// BinUsersBefore lists the members who have items in the bin since before cutoff (Unix ms).
func (s *Store) BinUsersBefore(ctx context.Context, cutoff int64) ([]int64, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT user_id FROM files WHERE deleted_at < ? UNION SELECT user_id FROM folders WHERE deleted_at < ?`, cutoff, cutoff)
	if err != nil {
		return nil, fmt.Errorf("bin users: %w", err)
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("scan user: %w", err)
		}
		out = append(out, id)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out, rows.Err()
}

// PurgeBinBefore deletes for good every item of the member put in the bin before cutoff (Unix ms).
func (s *Store) PurgeBinBefore(ctx context.Context, userID, cutoff int64) (*PurgeResult, error) {
	var res *PurgeResult
	err := s.WithTx(ctx, func(tx *sql.Tx) error {
		fileIDs, err := queryIDs(ctx, tx, `SELECT id FROM files WHERE user_id = ? AND deleted_at < ?`, userID, cutoff)
		if err != nil {
			return err
		}
		folderIDs, err := queryIDs(ctx, tx, `SELECT id FROM folders WHERE user_id = ? AND deleted_at < ?`, userID, cutoff)
		if err != nil {
			return err
		}
		res, err = purgeRows(ctx, tx, userID, fileIDs, folderIDs)
		return err
	})
	return res, err
}

// ---- duplicate check ----

// Dup describes an existing file that has the same content as a fingerprint.
type Dup struct {
	File    string
	Deleted bool
	Smaller bool // the existing file is a smaller copy of the original
}

// Check looks up fingerprints (an fp or an src_fp) among the member's ready files, the bin included.
func (s *Store) Check(ctx context.Context, userID int64, fps []string) (map[string]Dup, error) {
	out := map[string]Dup{}
	fps = uniq(fps)
	for i := 0; i < len(fps); i += batch {
		part := fps[i:min(i+batch, len(fps))]
		want := make(map[string]bool, len(part))
		for _, f := range part {
			want[f] = true
		}
		ph := placeholders(len(part))
		args := append([]any{userID}, anyStrings(part)...)
		args = append(args, anyStrings(part)...)
		rows, err := s.db.QueryContext(ctx, `SELECT id, fp, src_fp, deleted_at FROM files
			WHERE user_id = ? AND state = 'ready' AND (fp IN (`+ph+`) OR src_fp IN (`+ph+`))`, args...)
		if err != nil {
			return nil, fmt.Errorf("check fingerprints: %w", err)
		}
		for rows.Next() {
			var id, fp string
			var src sql.NullString
			var del sql.NullInt64
			if err := rows.Scan(&id, &fp, &src, &del); err != nil {
				_ = rows.Close()
				return nil, fmt.Errorf("scan duplicate: %w", err)
			}
			d := Dup{File: id, Deleted: del.Valid, Smaller: src.Valid}
			if want[fp] {
				if _, ok := out[fp]; !ok {
					out[fp] = d
				}
			}
			if src.Valid && want[src.String] {
				if _, ok := out[src.String]; !ok {
					out[src.String] = d
				}
			}
		}
		if err := rows.Close(); err != nil {
			return nil, fmt.Errorf("close duplicates: %w", err)
		}
	}
	return out, nil
}
