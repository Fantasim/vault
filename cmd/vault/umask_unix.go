//go:build unix

package main

import "syscall"

// restrictUmask makes new files 0600 and new folders 0700 (SQLite creates vault.db, -wal and -shm with the process umask).
func restrictUmask() { syscall.Umask(0o077) }
