package server

import (
	"bytes"
	"crypto/rand"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"vault/internal/config"
	"vault/internal/store"
)

func testKey() []byte { return bytes.Repeat([]byte{7}, 32) }

func TestBackupEncryptionRoundTrip(t *testing.T) {
	key := testKey()
	for _, n := range []int{0, 1, backupSegment - 1, backupSegment, backupSegment + 1, 3*backupSegment + 17} {
		data := make([]byte, n)
		_, _ = rand.Read(data)
		var enc, dec bytes.Buffer
		if err := EncryptBackup(bytes.NewReader(data), &enc, key); err != nil {
			t.Fatalf("%d: %v", n, err)
		}
		if n >= 16 && bytes.Contains(enc.Bytes(), data[:min(n, 64)]) { // 16+ random bytes can not appear by chance
			t.Fatalf("%d: plaintext visible in the copy", n)
		}
		if err := DecryptBackup(bytes.NewReader(enc.Bytes()), &dec, key); err != nil || !bytes.Equal(dec.Bytes(), data) {
			t.Fatalf("%d: round trip failed: %v", n, err)
		}
	}
}

func TestBackupTamperingIsAlwaysNoticed(t *testing.T) {
	key := testKey()
	data := make([]byte, 3*backupSegment/2)
	_, _ = rand.Read(data)
	var enc bytes.Buffer
	if err := EncryptBackup(bytes.NewReader(data), &enc, key); err != nil {
		t.Fatal(err)
	}
	good := enc.Bytes()
	open := func(b []byte, k []byte) error { return DecryptBackup(bytes.NewReader(b), &bytes.Buffer{}, k) }
	if err := open(good, key); err != nil {
		t.Fatal(err)
	}
	wrong := bytes.Repeat([]byte{8}, 32)
	if open(good, wrong) == nil {
		t.Fatal("wrong key accepted")
	}
	flip := func(at int) []byte { b := bytes.Clone(good); b[at] ^= 1; return b }
	for _, at := range []int{0, 9, 13, 20, len(good) / 2, len(good) - 1} {
		if open(flip(at), key) == nil {
			t.Fatalf("flipped byte %d accepted", at)
		}
	}
	// cut at the end of the first segment, so only complete segments remain
	firstEnd := len(backupMagic) + 4 + 5 + backupSegment + 16
	if open(good[:firstEnd], key) == nil {
		t.Fatal("copy cut at a segment boundary accepted")
	}
	if open(good[:len(good)-1], key) == nil {
		t.Fatal("copy missing its last byte accepted")
	}
	if open(append(bytes.Clone(good), 0), key) == nil {
		t.Fatal("trailing data accepted")
	}
	if open(nil, key) == nil || open([]byte("not a backup at all"), key) == nil {
		t.Fatal("garbage accepted")
	}
	if err := EncryptBackup(bytes.NewReader(data), &bytes.Buffer{}, []byte("short")); err == nil {
		t.Fatal("a short key was accepted")
	}
}

func TestParseBackupKey(t *testing.T) {
	hexKey := "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
	if k, err := ParseBackupKey(hexKey + "\n"); err != nil || len(k) != 32 || k[31] != 0x1f {
		t.Fatalf("hex: %v %v", k, err)
	}
	if k, err := ParseBackupKey("AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="); err != nil || len(k) != 32 {
		t.Fatalf("base64: %v", err)
	}
	for _, bad := range []string{"", "abc", hexKey[:60]} {
		if _, err := ParseBackupKey(bad); err == nil {
			t.Fatalf("%q accepted", bad)
		}
	}
}

func TestBackupDueTable(t *testing.T) {
	at := func(day, hour int) time.Time { return time.Date(2026, 12, day, hour, 30, 0, 0, time.Local) }
	cases := []struct {
		name     string
		now      time.Time
		last     time.Time
		haveLast bool
		want     bool
	}{
		{"never made, before 3", at(9, 2), time.Time{}, false, false},
		{"never made, after 3", at(9, 3), time.Time{}, false, true},
		{"made today", at(9, 10), at(9, 3), true, false},
		{"made yesterday, early today", at(9, 1), at(8, 3), true, false},
		{"made yesterday, after 3", at(9, 3), at(8, 3), true, true},
		{"missed three days (server was down)", at(12, 15), at(9, 3), true, true},
	}
	for _, c := range cases {
		if got := backupDue(c.now, c.last, c.haveLast); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}

func backupWorld(t *testing.T) *world {
	return newWorld(t, 0, func(c *config.Config) { c.BackupKey = testKey() })
}

func TestNightlyBackupRoundTripAndRestore(t *testing.T) {
	w := backupWorld(t)
	w.marie.addFile("", 1000)
	srv := w.e.srv
	day := time.Date(2026, 12, 9, 3, 15, 0, 0, time.Local)
	w.clock.Set(time.Until(day))

	// before 03:00 nothing is made; the first check after it makes the copy; a second check the same day does not
	w.clock.Set(time.Until(time.Date(2026, 12, 9, 2, 0, 0, 0, time.Local)))
	if made, err := srv.BackupIfDue(ctx()); made || err != nil {
		t.Fatalf("before 3: %v %v", made, err)
	}
	w.clock.Set(time.Until(day))
	if made, err := srv.BackupIfDue(ctx()); !made || err != nil {
		t.Fatalf("after 3: %v %v", made, err)
	}
	if made, _ := srv.BackupIfDue(ctx()); made {
		t.Fatal("made a second copy the same day")
	}
	keys, _ := srv.backend.List(ctx(), "backups/")
	if len(keys) != 1 || keys[0] != "backups/2026-12-09.db.enc" {
		t.Fatalf("copies in storage: %v", keys)
	}
	// the stored copy is not a readable database
	rc, err := srv.backend.Get(ctx(), keys[0], 0, -1)
	if err != nil {
		t.Fatal(err)
	}
	var enc bytes.Buffer
	_, _ = enc.ReadFrom(rc)
	rc.Close()
	if bytes.Contains(enc.Bytes(), []byte("SQLite format 3")) || bytes.Contains(enc.Bytes(), []byte("marie")) {
		t.Fatal("the stored copy is readable")
	}
	// restore it to a data folder and open it as a database: the accounts and files are there
	encPath := filepath.Join(t.TempDir(), "copy.db.enc")
	if err := os.WriteFile(encPath, enc.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	out := filepath.Join(dir, "vault.db")
	if err := DecryptBackupFile(encPath, out, testKey()); err != nil {
		t.Fatalf("restore: %v", err)
	}
	if err := DecryptBackupFile(encPath, out, testKey()); err == nil {
		t.Fatal("restore over an existing file must refuse")
	}
	if err := DecryptBackupFile(encPath, filepath.Join(dir, "x.db"), bytes.Repeat([]byte{1}, 32)); err == nil {
		t.Fatal("restore with the wrong key must fail")
	}
	if _, err := os.Stat(filepath.Join(dir, "x.db")); !os.IsNotExist(err) {
		t.Fatal("a failed restore left a file behind")
	}
	restored, err := store.Open(dir)
	if err != nil {
		t.Fatalf("open restored database: %v", err)
	}
	defer restored.Close()
	u, err := restored.UserByName(ctx(), "marie")
	if err != nil || u.ID != w.marie.me.User.ID {
		t.Fatalf("restored user: %v %v", u, err)
	}
	if used, _, _, err := restored.Usage(ctx(), u.ID); err != nil || used != store.SizeCT(1000, 1) {
		t.Fatalf("restored usage: %d %v", used, err)
	}
	// the last backup time is recorded
	if _, ok, _ := w.e.st.Setting(ctx(), store.SettingLastBackup); !ok {
		t.Fatal("last backup not recorded")
	}
	// no temp files are left behind
	left, _ := filepath.Glob(filepath.Join(w.e.st.Dir(), "tmp", "backup-*"))
	if len(left) != 0 {
		t.Fatalf("temp files left: %v", left)
	}
}

func TestBackupKeepsTheNewestFourteen(t *testing.T) {
	w := backupWorld(t)
	srv := w.e.srv
	base := time.Date(2026, 12, 1, 4, 0, 0, 0, time.Local)
	for d := 0; d < 17; d++ {
		w.clock.Set(time.Until(base.AddDate(0, 0, d)))
		if made, err := srv.BackupIfDue(ctx()); !made || err != nil {
			t.Fatalf("day %d: %v %v", d, made, err)
		}
	}
	keys, _ := srv.backend.List(ctx(), "backups/")
	if len(keys) != 14 {
		t.Fatalf("copies kept: %d %v", len(keys), keys)
	}
	for _, k := range keys {
		var d int
		if _, err := fmt.Sscanf(k, "backups/2026-12-%02d.db.enc", &d); err != nil || d < 4 {
			t.Fatalf("an old copy was kept or a new one dropped: %s", k)
		}
	}
}

func TestBackupDisabledWithoutKey(t *testing.T) {
	w := newWorld(t, 0)
	if made, err := w.e.srv.BackupIfDue(ctx()); made || err != nil {
		t.Fatalf("no key: %v %v", made, err)
	}
	if err := w.e.srv.RunBackup(ctx()); err == nil {
		t.Fatal("RunBackup without a key must say so")
	}
}

// Every nightly copy has its own salt and so its own key: two copies of the same data share nothing, and the
// (key, nonce) pair of the first segment is never repeated across copies.
func TestEveryBackupGetsItsOwnKey(t *testing.T) {
	data := bytes.Repeat([]byte("the same database"), 1000)
	var a, b bytes.Buffer
	if err := EncryptBackup(bytes.NewReader(data), &a, testKey()); err != nil {
		t.Fatal(err)
	}
	if err := EncryptBackup(bytes.NewReader(data), &b, testKey()); err != nil {
		t.Fatal(err)
	}
	hdr := len(backupMagic) + backupSaltLen
	if bytes.Equal(a.Bytes()[len(backupMagic):hdr], b.Bytes()[len(backupMagic):hdr]) {
		t.Fatal("two copies drew the same salt")
	}
	if bytes.Equal(a.Bytes()[hdr:], b.Bytes()[hdr:]) {
		t.Fatal("two copies of the same data came out identical")
	}
	// A copy opened with a salt swapped in from another copy fails: the salt is part of the key.
	swapped := append([]byte{}, a.Bytes()...)
	copy(swapped[len(backupMagic):hdr], b.Bytes()[len(backupMagic):hdr])
	if err := DecryptBackup(bytes.NewReader(swapped), &bytes.Buffer{}, testKey()); err == nil {
		t.Fatal("a swapped salt must not open")
	}
}

// The first draft of the format (VAULTBK1, random 4-byte nonce prefix) was never released and is refused.
func TestOldBackupFormatIsRefused(t *testing.T) {
	old := append([]byte("VAULTBK1"), make([]byte, 4+5+16)...)
	if err := DecryptBackup(bytes.NewReader(old), &bytes.Buffer{}, testKey()); err == nil {
		t.Fatal("old format accepted")
	}
}
