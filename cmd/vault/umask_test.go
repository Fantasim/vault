//go:build unix

package main

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

func TestRestrictUmaskMakesPrivateFiles(t *testing.T) {
	old := syscall.Umask(0o022)
	defer syscall.Umask(old)
	restrictUmask()
	f := filepath.Join(t.TempDir(), "vault.db")
	if err := os.WriteFile(f, []byte("x"), 0o666); err != nil { // what SQLite asks for
		t.Fatal(err)
	}
	fi, _ := os.Stat(f)
	if fi.Mode().Perm() != 0o600 {
		t.Fatalf("new file mode %o, want 600", fi.Mode().Perm())
	}
}

func TestLoopbackAddr(t *testing.T) {
	for addr, want := range map[string]bool{"127.0.0.1:8091": true, "[::1]:8091": true, "localhost:8091": true,
		"0.0.0.0:8091": false, ":8091": false, "10.0.0.5:8091": false, "bad": false} {
		if got := loopbackAddr(addr); got != want {
			t.Errorf("%s: %v", addr, got)
		}
	}
}
