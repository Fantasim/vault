package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
)

// Setting keys (the admin page changes some of them).
const (
	SettingCacheBytes   = "cache_bytes"    // disk cache size limit
	SettingCacheMaxFile = "cache_max_file" // files larger than this are never cached
	SettingLastBackup   = "last_backup"    // Unix ms of the last database copy sent to storage
)

// Setting returns a stored setting; ok is false when it was never set.
func (s *Store) Setting(ctx context.Context, key string) (value string, ok bool, err error) {
	err = s.db.QueryRowContext(ctx, `SELECT value FROM settings WHERE key = ?`, key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("read setting %s: %w", key, err)
	}
	return value, true, nil
}

// SetSetting stores a setting.
func (s *Store) SetSetting(ctx context.Context, key, value string) error {
	if _, err := s.db.ExecContext(ctx, `INSERT INTO settings (key, value) VALUES (?, ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value); err != nil {
		return fmt.Errorf("write setting %s: %w", key, err)
	}
	return nil
}

// SettingInt reads an integer setting, with a default when unset or not a number.
func (s *Store) SettingInt(ctx context.Context, key string, def int64) (int64, error) {
	v, ok, err := s.Setting(ctx, key)
	if err != nil || !ok {
		return def, err
	}
	n, perr := strconv.ParseInt(v, 10, 64)
	if perr != nil {
		return def, nil
	}
	return n, nil
}

// SetSettingInt stores an integer setting.
func (s *Store) SetSettingInt(ctx context.Context, key string, n int64) error {
	return s.SetSetting(ctx, key, strconv.FormatInt(n, 10))
}
