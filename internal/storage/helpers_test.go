package storage

import (
	"io/fs"
	"path/filepath"

	"vault/internal/config"
)

func configFor(storage string) config.Config { return config.Config{Storage: storage} }

func walkNames(root string, f func(name string)) error {
	return filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			f(d.Name())
		}
		return err
	})
}
