package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// Unlocked folders (PROTOCOL.md 4.8): the member gives the server the keys of the files in a folder, so it can send them
// ready to play. One rule holds after every change: the server has a file's key if and only if the file is in an
// unlocked folder (one marked open, or anywhere below one).

// ErrInsideOpen: a folder below an unlocked one cannot be locked by itself.
var ErrInsideOpen = errors.New("the folder is inside an unlocked one")

// KeysNeededError lists the files that would be in an unlocked folder without the server having their keys.
type KeysNeededError struct{ Missing []string }

func (e *KeysNeededError) Error() string { return "keys needed" }

// Keys are file keys by file id, as sent by the browser.
type Keys map[string][]byte

// openCTE lists every unlocked folder of the member (two arguments: the member, twice).
const openCTE = `WITH RECURSIVE op(id) AS (
	SELECT id FROM folders WHERE user_id = ? AND open = 1
	UNION
	SELECT f.id FROM folders f JOIN op ON f.parent = op.id WHERE f.user_id = ?
)`

// settleOpen makes the rule true again inside tx, with the given rev: keys of files that are no longer in an unlocked
// folder are erased; files that now are get theirs from keys. KeysNeededError when one is missing.
func settleOpen(ctx context.Context, tx *sql.Tx, userID, rev int64, keys Keys) error {
	if _, err := tx.ExecContext(ctx, openCTE+` UPDATE files SET open_key = NULL, rev = ?
		WHERE user_id = ? AND open_key IS NOT NULL AND folder NOT IN (SELECT id FROM op)`, userID, userID, rev, userID); err != nil {
		return fmt.Errorf("erase keys: %w", err)
	}
	bare, err := queryIDs(ctx, tx, openCTE+` SELECT id FROM files WHERE user_id = ? AND state = 'ready' AND open_key IS NULL
		AND folder IN (SELECT id FROM op)`, userID, userID, userID)
	if err != nil {
		return err
	}
	var missing []string
	for _, id := range bare {
		k, ok := keys[id]
		if !ok {
			missing = append(missing, id)
			continue
		}
		if len(missing) > 0 {
			continue
		}
		if _, err := tx.ExecContext(ctx, `UPDATE files SET open_key = ?, rev = ? WHERE id = ? AND user_id = ?`, k, rev, id, userID); err != nil {
			return fmt.Errorf("keep key: %w", err)
		}
	}
	if len(missing) > 0 {
		return &KeysNeededError{Missing: missing}
	}
	return nil
}

// OpenFolder unlocks a live folder and everything in it. name is its name sealed again as an unlocked folder; keys must
// hold the key of every file in it (the bin included).
func (s *Store) OpenFolder(ctx context.Context, userID int64, id, name string, keys Keys) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		if err := requireLiveFolder(ctx, tx, userID, id); err != nil {
			return err
		}
		rev, err := BumpRev(ctx, tx, userID)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE folders SET open = 1, name = ?, rev = ? WHERE id = ? AND user_id = ?`, name, rev, id, userID); err != nil {
			return fmt.Errorf("open folder: %w", err)
		}
		return settleOpen(ctx, tx, userID, rev, keys)
	})
}

// LockFolder locks a folder and everything in it again: the server erases the keys it had. name is its name sealed as a
// locked folder.
func (s *Store) LockFolder(ctx context.Context, userID int64, id, name string) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		if err := requireLiveFolder(ctx, tx, userID, id); err != nil {
			return err
		}
		var above int
		if err := tx.QueryRowContext(ctx, openCTE+` SELECT COUNT(*) FROM folders WHERE id = ? AND parent IN (SELECT id FROM op)`, userID, userID, id).Scan(&above); err != nil {
			return fmt.Errorf("check folder above: %w", err)
		}
		if above > 0 {
			return ErrInsideOpen
		}
		rev, err := BumpRev(ctx, tx, userID)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, subtreeCTE(false)+` UPDATE folders SET open = 0, rev = ? WHERE user_id = ? AND open = 1 AND id IN (SELECT id FROM sub)`,
			id, userID, userID, rev, userID); err != nil {
			return fmt.Errorf("lock folder: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `UPDATE folders SET name = ?, rev = ? WHERE id = ? AND user_id = ?`, name, rev, id, userID); err != nil {
			return fmt.Errorf("lock folder name: %w", err)
		}
		return settleOpen(ctx, tx, userID, rev, nil)
	})
}

// OpenKey is the key of a file in an unlocked folder; ErrNotFound for any other file.
func (s *Store) OpenKey(ctx context.Context, userID int64, id string) ([]byte, error) {
	var k []byte
	err := s.db.QueryRowContext(ctx, `SELECT open_key FROM files WHERE id = ? AND user_id = ? AND state = 'ready' AND open_key IS NOT NULL`, id, userID).Scan(&k)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("read key: %w", err)
	}
	return k, nil
}

// lightTries is how often the server tries to make the light copy of one file.
const lightTries = 3

// NextToLighten is a song or video of an unlocked folder, of at least minSize plain bytes, whose light copy the server
// should make now; songs first (they take seconds). ErrNotFound when there is none.
func (s *Store) NextToLighten(ctx context.Context, minSize int64) (*File, error) {
	return scanFile(s.db.QueryRowContext(ctx, `SELECT `+fileCols+` FROM files WHERE open_key IS NOT NULL AND state = 'ready' AND deleted_at IS NULL
		AND kind IN ('music','video') AND light_id IS NULL AND light_tries < ? AND size_plain >= ?
		AND NOT EXISTS (SELECT 1 FROM lights l WHERE l.file_id = files.id AND l.updated_at > ?)
		ORDER BY light_tries, kind = 'video', created_at LIMIT 1`, lightTries, minSize, NowMs()-lightBusyFor.Milliseconds()))
}

// LightFailed counts an attempt that failed because of the file.
func (s *Store) LightFailed(ctx context.Context, fileID string) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE files SET light_tries = light_tries + 1 WHERE id = ?`, fileID); err != nil {
		return fmt.Errorf("count light attempt: %w", err)
	}
	return nil
}
