package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// StartIn is what the browser sends to begin an upload (PROTOCOL.md 6.3). SizePlain is in plain bytes.
type StartIn struct {
	ID        string
	Folder    string
	SizePlain int64
	Chunks    int
	Fp        string
	SrcFp     string // "" when the file was not made smaller
	KeyWrap   string
	Meta      string
	Ext       string
	Kind      string
}

// StartOut is the answer. When Resume is true an unfinished upload with the same fingerprint was found: the browser
// continues it (same id, the stored key and meta, the chunks listed in Have are already there).
type StartOut struct {
	ID      string
	Have    []int
	Resume  bool
	KeyWrap string
	Meta    string
}

// DuplicateError says which existing file has the same content.
type DuplicateError struct{ Dup }

func (e *DuplicateError) Error() string { return ErrDuplicate.Error() }
func (e *DuplicateError) Unwrap() error { return ErrDuplicate }

// StartUpload creates (or resumes) an unfinished upload. quota nil = no limit (the admin); maxTotal is the service
// cap over everything stored. The reservation is the stored size: it counts against the space from this moment on.
func (s *Store) StartUpload(ctx context.Context, userID int64, quota *int64, maxTotal int64, in StartIn) (*StartOut, error) {
	var out *StartOut
	err := s.WithTx(ctx, func(tx *sql.Tx) error {
		// Same id: only a retry of the same unfinished upload is allowed.
		var owner int64
		var fp, state string
		err := tx.QueryRowContext(ctx, `SELECT user_id, fp, state FROM files WHERE id = ?`, in.ID).Scan(&owner, &fp, &state)
		switch {
		case err == nil:
			if owner == userID && state == "uploading" && fp == in.Fp {
				out, err = resumeUpload(ctx, tx, userID, in.ID, in.Folder)
				return err
			}
			return ErrExists
		case !errors.Is(err, sql.ErrNoRows):
			return fmt.Errorf("check upload id: %w", err)
		}
		// Same content already unfinished: continue it.
		var existing string
		err = tx.QueryRowContext(ctx, `SELECT id FROM files WHERE user_id = ? AND fp = ? AND state = 'uploading'`, userID, in.Fp).Scan(&existing)
		switch {
		case err == nil:
			out, err = resumeUpload(ctx, tx, userID, existing, in.Folder)
			return err
		case !errors.Is(err, sql.ErrNoRows):
			return fmt.Errorf("check unfinished upload: %w", err)
		}
		// Same content already stored (live or in the bin), by fingerprint or as the original of a smaller copy.
		cand := []string{in.Fp}
		if in.SrcFp != "" {
			cand = append(cand, in.SrcFp)
		}
		args := append([]any{userID}, anyStrings(cand)...)
		args = append(args, anyStrings(cand)...)
		var id string
		var src sql.NullString
		var del sql.NullInt64
		err = tx.QueryRowContext(ctx, `SELECT id, src_fp, deleted_at FROM files WHERE user_id = ? AND state = 'ready'
			AND (fp IN (`+placeholders(len(cand))+`) OR src_fp IN (`+placeholders(len(cand))+`)) LIMIT 1`, args...).Scan(&id, &src, &del)
		if err == nil {
			return &DuplicateError{Dup{File: id, Deleted: del.Valid, Smaller: src.Valid}}
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("check duplicate: %w", err)
		}
		if in.Folder != "" {
			if err := requireLiveFolder(ctx, tx, userID, in.Folder); err != nil {
				return err
			}
		}
		sizeCT := SizeCT(in.SizePlain, in.Chunks)
		var used int64
		if err := tx.QueryRowContext(ctx, `SELECT COALESCE(SUM(size_ct), 0) FROM files WHERE user_id = ?`, userID).Scan(&used); err != nil {
			return fmt.Errorf("read usage: %w", err)
		}
		if quota != nil && used+sizeCT > *quota {
			return ErrQuotaFull
		}
		total, err := totalStored(ctx, tx)
		if err != nil {
			return err
		}
		if maxTotal > 0 && total+sizeCT > maxTotal {
			return ErrServiceFull
		}
		now := NowMs()
		var src2 any
		if in.SrcFp != "" {
			src2 = in.SrcFp
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO files (id, user_id, folder, size_plain, size_ct, chunks, meta, key_wrap, ext, kind, fp, src_fp, state, created_at, updated_at, rev)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'uploading',?,?,0)`,
			in.ID, userID, in.Folder, in.SizePlain, sizeCT, in.Chunks, in.Meta, in.KeyWrap, in.Ext, in.Kind, in.Fp, src2, now, now); err != nil {
			return fmt.Errorf("insert upload: %w", err)
		}
		out = &StartOut{ID: in.ID, Have: []int{}}
		return nil
	})
	return out, err
}

func resumeUpload(ctx context.Context, tx *sql.Tx, userID int64, id, folder string) (*StartOut, error) {
	if folder != "" {
		if err := requireLiveFolder(ctx, tx, userID, folder); err != nil {
			return nil, err
		}
	}
	var keyWrap, meta string
	if err := tx.QueryRowContext(ctx, `SELECT key_wrap, meta FROM files WHERE id = ? AND user_id = ?`, id, userID).Scan(&keyWrap, &meta); err != nil {
		return nil, fmt.Errorf("read upload: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE files SET folder = ?, updated_at = ? WHERE id = ? AND user_id = ?`, folder, NowMs(), id, userID); err != nil {
		return nil, fmt.Errorf("update upload: %w", err)
	}
	have, err := chunkIndexes(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	return &StartOut{ID: id, Have: have, Resume: true, KeyWrap: keyWrap, Meta: meta}, nil
}

func chunkIndexes(ctx context.Context, q interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, fileID string) ([]int, error) {
	rows, err := q.QueryContext(ctx, `SELECT idx FROM file_chunks WHERE file_id = ? ORDER BY idx`, fileID)
	if err != nil {
		return nil, fmt.Errorf("list chunks: %w", err)
	}
	defer rows.Close()
	have := []int{}
	for rows.Next() {
		var i int
		if err := rows.Scan(&i); err != nil {
			return nil, fmt.Errorf("scan chunk: %w", err)
		}
		have = append(have, i)
	}
	return have, rows.Err()
}

// UploadingFile returns an unfinished upload of the member (ErrNotFound for anything else).
func (s *Store) UploadingFile(ctx context.Context, userID int64, id string) (*File, error) {
	f, err := s.FileByID(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	if f.State != "uploading" {
		return nil, ErrNotFound
	}
	return f, nil
}

// AddChunk records that chunk idx of an unfinished upload is now stored under okey. A chunk sent again replaces the
// earlier one: its object is queued for deletion (by the table trigger). ErrNotFound when the upload is gone.
func (s *Store) AddChunk(ctx context.Context, userID int64, fileID string, idx int, okey string, size int64) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM files WHERE id = ? AND user_id = ? AND state = 'uploading'`, fileID, userID).Scan(&n); err != nil {
			return fmt.Errorf("check upload: %w", err)
		}
		if n == 0 {
			return ErrNotFound
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM file_chunks WHERE file_id = ? AND idx = ?`, fileID, idx); err != nil {
			return fmt.Errorf("drop old chunk: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO file_chunks (file_id, idx, okey, size) VALUES (?,?,?,?)`, fileID, idx, okey, size); err != nil {
			return fmt.Errorf("insert chunk: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `UPDATE files SET updated_at = ? WHERE id = ?`, NowMs(), fileID); err != nil {
			return fmt.Errorf("touch upload: %w", err)
		}
		return nil
	})
}

// QueueDelete queues a backend object for deletion (used when an object was written but could not be recorded).
func (s *Store) QueueDelete(ctx context.Context, okey string) error {
	if _, err := s.db.ExecContext(ctx, `INSERT OR IGNORE INTO pending_deletes (okey, created_at) VALUES (?, ?)`, okey, NowMs()); err != nil {
		return fmt.Errorf("queue delete: %w", err)
	}
	return nil
}

// IncompleteError lists the chunk indexes still missing.
type IncompleteError struct{ Missing []int }

func (e *IncompleteError) Error() string { return ErrIncomplete.Error() }
func (e *IncompleteError) Unwrap() error { return ErrIncomplete }

// FinishUpload makes an unfinished upload a ready file when every chunk is there and the stored size adds up.
// Finishing twice is fine (the second call returns the file).
//
// Into an unlocked folder the file's key is needed (KeysNeededError without it); elsewhere key is not kept.
func (s *Store) FinishUpload(ctx context.Context, userID int64, id string, key []byte) (*File, error) {
	var out *File
	err := s.WithTx(ctx, func(tx *sql.Tx) error {
		f, err := scanFile(tx.QueryRowContext(ctx, `SELECT `+fileCols+` FROM files WHERE id = ? AND user_id = ?`, id, userID))
		if err != nil {
			return err
		}
		if f.State == "ready" {
			out = f
			return nil
		}
		have, err := chunkIndexes(ctx, tx, id)
		if err != nil {
			return err
		}
		present := make(map[int]bool, len(have))
		for _, i := range have {
			present[i] = true
		}
		var missing []int
		for i := 0; i < f.Chunks; i++ {
			if !present[i] {
				missing = append(missing, i)
			}
		}
		if len(missing) > 0 {
			return &IncompleteError{Missing: missing}
		}
		var sum int64
		if err := tx.QueryRowContext(ctx, `SELECT COALESCE(SUM(size), 0) FROM file_chunks WHERE file_id = ?`, id).Scan(&sum); err != nil {
			return fmt.Errorf("sum chunks: %w", err)
		}
		if sum != f.SizeCT {
			return &IncompleteError{}
		}
		rev, err := BumpRev(ctx, tx, userID)
		if err != nil {
			return err
		}
		now := NowMs()
		if _, err := tx.ExecContext(ctx, `UPDATE files SET state = 'ready', rev = ?, updated_at = ? WHERE id = ?`, rev, now, id); err != nil {
			return fmt.Errorf("finish upload: %w", err)
		}
		keys := Keys{}
		if key != nil {
			keys[id] = key
		}
		if err := settleOpen(ctx, tx, userID, rev, keys); err != nil {
			return err
		}
		out, err = scanFile(tx.QueryRowContext(ctx, `SELECT `+fileCols+` FROM files WHERE id = ?`, id))
		return err
	})
	return out, err
}

// UploadRow is one unfinished upload as listed to its owner.
type UploadRow struct {
	File *File
	Have []int
}

// ListUploads lists the member's unfinished uploads, oldest first.
func (s *Store) ListUploads(ctx context.Context, userID int64) ([]UploadRow, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+fileCols+` FROM files WHERE user_id = ? AND state = 'uploading' ORDER BY created_at, id`, userID)
	if err != nil {
		return nil, fmt.Errorf("list uploads: %w", err)
	}
	var files []*File
	for rows.Next() {
		f, err := scanFile(rows)
		if err != nil {
			_ = rows.Close()
			return nil, err
		}
		files = append(files, f)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("close uploads: %w", err)
	}
	out := make([]UploadRow, 0, len(files))
	for _, f := range files {
		have, err := chunkIndexes(ctx, s.db, f.ID)
		if err != nil {
			return nil, err
		}
		out = append(out, UploadRow{File: f, Have: have})
	}
	return out, nil
}

// DeleteUpload cancels an unfinished upload: the row goes, its chunk objects are queued for deletion and the
// reserved space is free again.
func (s *Store) DeleteUpload(ctx context.Context, userID int64, id string) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM files WHERE id = ? AND user_id = ? AND state = 'uploading'`, id, userID).Scan(&n); err != nil {
			return fmt.Errorf("check upload: %w", err)
		}
		if n == 0 {
			return ErrNotFound
		}
		return dropUpload(ctx, tx, id)
	})
}

func dropUpload(ctx context.Context, tx *sql.Tx, id string) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM file_chunks WHERE file_id = ?`, id); err != nil {
		return fmt.Errorf("delete upload chunks: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM files WHERE id = ? AND state = 'uploading'`, id); err != nil {
		return fmt.Errorf("delete upload: %w", err)
	}
	return nil
}

// ExpireUploads deletes unfinished uploads untouched since before cutoff (Unix ms) and returns how many.
func (s *Store) ExpireUploads(ctx context.Context, cutoff int64) (int, error) {
	n := 0
	err := s.WithTx(ctx, func(tx *sql.Tx) error {
		ids, err := queryIDs(ctx, tx, `SELECT id FROM files WHERE state = 'uploading' AND updated_at < ?`, cutoff)
		if err != nil {
			return err
		}
		for _, id := range ids {
			if err := dropUpload(ctx, tx, id); err != nil {
				return err
			}
		}
		n = len(ids)
		return nil
	})
	return n, err
}

// Chunk is where one chunk of a file lives.
type Chunk struct {
	OKey string
	Size int64 // stored size
}

// ChunkOf returns the object of chunk idx of a ready file of the member (live or in the bin).
func (s *Store) ChunkOf(ctx context.Context, userID int64, fileID string, idx int) (*File, *Chunk, error) {
	f, err := s.FileByID(ctx, userID, fileID)
	if err != nil {
		return nil, nil, err
	}
	if f.State != "ready" || idx < 0 || idx >= f.Chunks {
		return nil, nil, ErrNotFound
	}
	var c Chunk
	err = s.db.QueryRowContext(ctx, `SELECT okey, size FROM file_chunks WHERE file_id = ? AND idx = ?`, fileID, idx).Scan(&c.OKey, &c.Size)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, ErrNotFound
	}
	if err != nil {
		return nil, nil, fmt.Errorf("read chunk: %w", err)
	}
	return f, &c, nil
}

// ---- download history ----

// Download is one entry of a file's download history.
type Download struct {
	ID        int64
	FileID    string
	UserID    int64
	SessionID int64
	At        int64
	LastAt    int64
	IP        string
	Device    string
	How       string // single, folder, page, link
	Sent      int64
	Size      int64
	Complete  bool
}

// CreateDownload starts a history entry (the table keeps only the newest 10 per file).
func (s *Store) CreateDownload(ctx context.Context, d *Download) error {
	res, err := s.db.ExecContext(ctx, `INSERT INTO downloads (file_id, user_id, session_id, at, last_at, ip, device, how, sent, size, complete)
		VALUES (?,?,?,?,?,?,?,?,?,?,?)`, d.FileID, d.UserID, d.SessionID, d.At, d.LastAt, d.IP, d.Device, d.How, d.Sent, d.Size, boolInt(d.Complete))
	if err != nil {
		return fmt.Errorf("insert download: %w", err)
	}
	d.ID, _ = res.LastInsertId()
	return nil
}

// UpdateDownload moves an entry forward. An entry already trimmed away is simply not found (no error).
func (s *Store) UpdateDownload(ctx context.Context, id, sent int64, complete bool, lastAt int64) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE downloads SET sent = ?, complete = ?, last_at = ? WHERE id = ?`, sent, boolInt(complete), lastAt, id); err != nil {
		return fmt.Errorf("update download: %w", err)
	}
	return nil
}

// Downloads lists a file's history, newest first. The file must be the member's (ErrNotFound otherwise).
func (s *Store) Downloads(ctx context.Context, userID int64, fileID string) ([]Download, error) {
	if _, err := s.FileByID(ctx, userID, fileID); err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id, session_id, at, last_at, ip, device, how, sent, size, complete FROM downloads
		WHERE file_id = ? AND user_id = ? ORDER BY at DESC, id DESC LIMIT 10`, fileID, userID)
	if err != nil {
		return nil, fmt.Errorf("list downloads: %w", err)
	}
	defer rows.Close()
	out := []Download{}
	for rows.Next() {
		d := Download{FileID: fileID, UserID: userID}
		var c int
		if err := rows.Scan(&d.ID, &d.SessionID, &d.At, &d.LastAt, &d.IP, &d.Device, &d.How, &d.Sent, &d.Size, &c); err != nil {
			return nil, fmt.Errorf("scan download: %w", err)
		}
		d.Complete = c != 0
		out = append(out, d)
	}
	return out, rows.Err()
}

// RecentDownloads lists the member's newest history entries across all their files (the same rows as Downloads, a
// file's own history is never longer than 10), newest first. Entries of purged files are gone with the file.
func (s *Store) RecentDownloads(ctx context.Context, userID int64, limit int) ([]Download, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, file_id, session_id, at, last_at, ip, device, how, sent, size, complete FROM downloads
		WHERE user_id = ? AND how <> 'page' ORDER BY at DESC, id DESC LIMIT ?`, userID, limit)
	if err != nil {
		return nil, fmt.Errorf("list recent downloads: %w", err)
	}
	defer rows.Close()
	out := []Download{}
	for rows.Next() {
		d := Download{UserID: userID}
		var c int
		if err := rows.Scan(&d.ID, &d.FileID, &d.SessionID, &d.At, &d.LastAt, &d.IP, &d.Device, &d.How, &d.Sent, &d.Size, &c); err != nil {
			return nil, fmt.Errorf("scan recent download: %w", err)
		}
		d.Complete = c != 0
		out = append(out, d)
	}
	return out, rows.Err()
}

// ---- deletion of backend objects ----

// PendingDelete is a backend object waiting to be deleted.
type PendingDelete struct {
	OKey  string
	Tries int
}

// DuePendingDeletes returns up to limit objects whose retry time has come.
func (s *Store) DuePendingDeletes(ctx context.Context, now int64, limit int) ([]PendingDelete, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT okey, tries FROM pending_deletes WHERE next_try <= ? ORDER BY next_try, okey LIMIT ?`, now, limit)
	if err != nil {
		return nil, fmt.Errorf("list pending deletes: %w", err)
	}
	defer rows.Close()
	var out []PendingDelete
	for rows.Next() {
		var p PendingDelete
		if err := rows.Scan(&p.OKey, &p.Tries); err != nil {
			return nil, fmt.Errorf("scan pending delete: %w", err)
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// DeleteDone forgets an object that is gone from the backend.
func (s *Store) DeleteDone(ctx context.Context, okey string) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM pending_deletes WHERE okey = ?`, okey); err != nil {
		return fmt.Errorf("finish delete: %w", err)
	}
	return nil
}

// DeleteFailed schedules the next attempt for an object that could not be deleted.
func (s *Store) DeleteFailed(ctx context.Context, okey string, nextTry int64) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE pending_deletes SET tries = tries + 1, next_try = ? WHERE okey = ?`, nextTry, okey); err != nil {
		return fmt.Errorf("reschedule delete: %w", err)
	}
	return nil
}

// ---- admin figures ----

// UserFigures is what one member holds.
type UserFigures struct {
	Used  int64 // every stored byte: ready files, uploads in progress, the bin
	Bin   int64
	Files int64 // ready files not in the bin
}

// AllFigures returns the figures of every member that has any file.
func (s *Store) AllFigures(ctx context.Context) (map[int64]UserFigures, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT user_id, COALESCE(SUM(size_ct),0),
		COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN size_ct ELSE 0 END),0),
		COALESCE(SUM(CASE WHEN state = 'ready' AND deleted_at IS NULL THEN 1 ELSE 0 END),0)
		FROM files GROUP BY user_id`)
	if err != nil {
		return nil, fmt.Errorf("figures: %w", err)
	}
	defer rows.Close()
	out := map[int64]UserFigures{}
	for rows.Next() {
		var id int64
		var f UserFigures
		if err := rows.Scan(&id, &f.Used, &f.Bin, &f.Files); err != nil {
			return nil, fmt.Errorf("scan figures: %w", err)
		}
		out[id] = f
	}
	return out, rows.Err()
}

// KindExt is one (kind, extension) group of a member's ready files.
type KindExt struct {
	UserID int64
	Kind   string
	Ext    string
	Files  int64
	Bytes  int64
}

// KindExtStats groups every member's ready files (bin included: they still use space) by kind and extension.
func (s *Store) KindExtStats(ctx context.Context) ([]KindExt, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT user_id, kind, ext, COUNT(*), COALESCE(SUM(size_ct),0) FROM files WHERE state = 'ready' GROUP BY user_id, kind, ext`)
	if err != nil {
		return nil, fmt.Errorf("kind stats: %w", err)
	}
	defer rows.Close()
	var out []KindExt
	for rows.Next() {
		var k KindExt
		if err := rows.Scan(&k.UserID, &k.Kind, &k.Ext, &k.Files, &k.Bytes); err != nil {
			return nil, fmt.Errorf("scan kind stats: %w", err)
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

// ServiceFigures are the totals for the admin overview.
type ServiceFigures struct {
	Members int64
	Paused  int64
	Files   int64 // ready files not in the bin
	Stored  int64 // every stored byte, light copies included
}

// Service returns the totals.
func (s *Store) Service(ctx context.Context) (ServiceFigures, error) {
	var f ServiceFigures
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(SUM(CASE WHEN disabled_at IS NOT NULL THEN 1 ELSE 0 END),0) FROM users`).Scan(&f.Members, &f.Paused); err != nil {
		return f, fmt.Errorf("count members: %w", err)
	}
	if err := s.db.QueryRowContext(ctx, `SELECT COALESCE(SUM(CASE WHEN state = 'ready' AND deleted_at IS NULL THEN 1 ELSE 0 END),0) FROM files`).Scan(&f.Files); err != nil {
		return f, fmt.Errorf("count files: %w", err)
	}
	var err error
	f.Stored, err = totalStored(ctx, s.db)
	return f, err
}
