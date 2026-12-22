package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// Light copies (PROTOCOL.md 4.7, 6.8).

// LightTTL is how long an unfinished light copy may stay untouched before it is deleted.
const LightTTL = 24 * time.Hour

// lightBusyFor is how long an unfinished light copy that still receives chunks keeps another device from starting its own.
const lightBusyFor = 10 * time.Minute

var (
	// ErrLightBusy: another device is sending a light copy of this file right now.
	ErrLightBusy = errors.New("light copy under way")
	// ErrLightRefused: this file takes no light copy (not music or video), or the copy is not small enough.
	ErrLightRefused = errors.New("light copy refused")
)

// Light is an unfinished or finished light copy.
type Light struct {
	FileID    string
	ID        string
	SizePlain int64
	Chunks    int
	State     string
}

// StartLight begins a light copy of a ready file of the member that is not in the bin. An abandoned attempt is replaced
// (its chunks go). ErrExists when the file already has one.
func (s *Store) StartLight(ctx context.Context, userID, maxTotal int64, fileID, id string, size int64) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		f, err := scanFile(tx.QueryRowContext(ctx, `SELECT `+fileCols+` FROM files WHERE id = ? AND user_id = ?`, fileID, userID))
		if err != nil {
			return err
		}
		if f.State != "ready" || f.DeletedAt != nil {
			return ErrNotFound
		}
		// At most three quarters of the original: a light copy costs the member no space, so it must not be a way to keep more.
		if (f.Kind != "music" && f.Kind != "video") || size < 1 || size > f.SizePlain/4*3 {
			return ErrLightRefused
		}
		var oldID, state string
		var updated int64
		err = tx.QueryRowContext(ctx, `SELECT id, state, updated_at FROM lights WHERE file_id = ?`, fileID).Scan(&oldID, &state, &updated)
		now := NowMs()
		switch {
		case errors.Is(err, sql.ErrNoRows):
		case err != nil:
			return fmt.Errorf("check light copy: %w", err)
		case state == "ready":
			return ErrExists
		case oldID != id && updated > now-lightBusyFor.Milliseconds():
			return ErrLightBusy
		default:
			if err := dropLight(ctx, tx, fileID); err != nil {
				return err
			}
		}
		n := ChunkCount(size)
		sizeCT := SizeCT(size, n)
		if maxTotal > 0 {
			total, err := totalStored(ctx, tx)
			if err != nil {
				return err
			}
			if total+sizeCT > maxTotal {
				return ErrServiceFull
			}
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO lights (file_id, id, size_plain, size_ct, chunks, updated_at) VALUES (?,?,?,?,?,?)`,
			fileID, id, size, sizeCT, n, now); err != nil {
			return fmt.Errorf("insert light copy: %w", err)
		}
		return nil
	})
}

func dropLight(ctx context.Context, tx *sql.Tx, fileID string) error {
	// Deleting the chunk rows first fires the trigger that queues their objects for deletion.
	if _, err := tx.ExecContext(ctx, `DELETE FROM light_chunks WHERE file_id = ?`, fileID); err != nil {
		return fmt.Errorf("delete light chunks: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM lights WHERE file_id = ?`, fileID); err != nil {
		return fmt.Errorf("delete light copy: %w", err)
	}
	return nil
}

// lightRow reads the light copy id of a file of the member.
func lightRow(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, userID int64, fileID, id string) (*Light, error) {
	l := Light{FileID: fileID, ID: id}
	err := q.QueryRowContext(ctx, `SELECT l.size_plain, l.chunks, l.state FROM lights l JOIN files f ON f.id = l.file_id
		WHERE l.file_id = ? AND l.id = ? AND f.user_id = ?`, fileID, id, userID).Scan(&l.SizePlain, &l.Chunks, &l.State)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("read light copy: %w", err)
	}
	return &l, nil
}

// UploadingLight returns an unfinished light copy (ErrNotFound for anything else).
func (s *Store) UploadingLight(ctx context.Context, userID int64, fileID, id string) (*Light, error) {
	l, err := lightRow(ctx, s.db, userID, fileID, id)
	if err != nil {
		return nil, err
	}
	if l.State != "uploading" {
		return nil, ErrNotFound
	}
	return l, nil
}

// AddLightChunk records that chunk idx of an unfinished light copy is stored under okey (sent again: replaces it).
func (s *Store) AddLightChunk(ctx context.Context, userID int64, fileID, id string, idx int, okey string, size int64) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		l, err := lightRow(ctx, tx, userID, fileID, id)
		if err != nil {
			return err
		}
		if l.State != "uploading" {
			return ErrNotFound
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM light_chunks WHERE file_id = ? AND idx = ?`, fileID, idx); err != nil {
			return fmt.Errorf("drop old light chunk: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO light_chunks (file_id, idx, okey, size) VALUES (?,?,?,?)`, fileID, idx, okey, size); err != nil {
			return fmt.Errorf("insert light chunk: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `UPDATE lights SET updated_at = ? WHERE file_id = ?`, NowMs(), fileID); err != nil {
			return fmt.Errorf("touch light copy: %w", err)
		}
		return nil
	})
}

// FinishLight makes the light copy usable when every chunk is there: the file's row names it from now on. Finishing twice
// is fine.
func (s *Store) FinishLight(ctx context.Context, userID int64, fileID, id string) (*File, error) {
	var out *File
	err := s.WithTx(ctx, func(tx *sql.Tx) error {
		l, err := lightRow(ctx, tx, userID, fileID, id)
		if err != nil {
			return err
		}
		if l.State != "ready" {
			var n int
			var sum int64
			if err := tx.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(SUM(size), 0) FROM light_chunks WHERE file_id = ?`, fileID).Scan(&n, &sum); err != nil {
				return fmt.Errorf("sum light chunks: %w", err)
			}
			if n != l.Chunks || sum != SizeCT(l.SizePlain, l.Chunks) {
				return ErrIncomplete
			}
			rev, err := BumpRev(ctx, tx, userID)
			if err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE lights SET state = 'ready', updated_at = ? WHERE file_id = ?`, NowMs(), fileID); err != nil {
				return fmt.Errorf("finish light copy: %w", err)
			}
			if _, err := tx.ExecContext(ctx, `UPDATE files SET light_id = ?, light_size = ?, rev = ? WHERE id = ?`, id, l.SizePlain, rev, fileID); err != nil {
				return fmt.Errorf("mark light copy: %w", err)
			}
		}
		out, err = scanFile(tx.QueryRowContext(ctx, `SELECT `+fileCols+` FROM files WHERE id = ?`, fileID))
		return err
	})
	return out, err
}

// LightChunkOf returns the object of chunk idx of a finished light copy of the member's file (live or in the bin).
func (s *Store) LightChunkOf(ctx context.Context, userID int64, fileID, id string, idx int) (*File, *Chunk, error) {
	f, err := s.FileByID(ctx, userID, fileID)
	if err != nil {
		return nil, nil, err
	}
	if f.Light == nil || f.Light.ID != id {
		return nil, nil, ErrNotFound
	}
	var c Chunk
	err = s.db.QueryRowContext(ctx, `SELECT okey, size FROM light_chunks WHERE file_id = ? AND idx = ?`, fileID, idx).Scan(&c.OKey, &c.Size)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, ErrNotFound
	}
	if err != nil {
		return nil, nil, fmt.Errorf("read light chunk: %w", err)
	}
	return f, &c, nil
}

// ExpireLights deletes unfinished light copies untouched since before cutoff (Unix ms) and returns how many.
func (s *Store) ExpireLights(ctx context.Context, cutoff int64) (int, error) {
	n := 0
	err := s.WithTx(ctx, func(tx *sql.Tx) error {
		ids, err := queryIDs(ctx, tx, `SELECT file_id FROM lights WHERE state = 'uploading' AND updated_at < ?`, cutoff)
		if err != nil {
			return err
		}
		for _, id := range ids {
			if err := dropLight(ctx, tx, id); err != nil {
				return err
			}
		}
		n = len(ids)
		return nil
	})
	return n, err
}

// totalStored is every stored byte of every member, light copies included (for the service-wide cap).
func totalStored(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}) (int64, error) {
	var n int64
	if err := q.QueryRowContext(ctx, `SELECT (SELECT COALESCE(SUM(size_ct), 0) FROM files) + (SELECT COALESCE(SUM(size_ct), 0) FROM lights)`).Scan(&n); err != nil {
		return 0, fmt.Errorf("total stored: %w", err)
	}
	return n, nil
}
