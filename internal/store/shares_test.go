package store

import (
	"database/sql"
	"path/filepath"
	"testing"

	_ "modernc.org/sqlite"
)

// A database made by the released version (migrations 0001 to 0003, with download history in it) takes 0004: the
// history keeps every row and its trimming, and accepts the new "link" entries.
func TestSharesMigrationKeepsTheDownloadHistory(t *testing.T) {
	dir := t.TempDir()
	db, err := sql.Open("sqlite", "file:"+filepath.Join(dir, "vault.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)`); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"0001_init.sql", "0002_files_support.sql", "0003_device_links.sql"} {
		body, err := migrationsFS.ReadFile("migrations/" + name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(string(body)); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if _, err := db.Exec(`INSERT INTO schema_migrations VALUES (?, 1)`, name); err != nil {
			t.Fatal(err)
		}
	}
	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	mustExec(`INSERT INTO users (id, username, kdf_salt, kdf_iter, auth_salt, auth_hash, wrap_master, created_at) VALUES (1,'marie','s',600000,x'00',x'00','w',0)`)
	mustExec(`INSERT INTO files (id, user_id, size_plain, size_ct, chunks, meta, key_wrap, fp, state, created_at, updated_at, rev) VALUES ('f1',1,1,29,1,'m','k','fp','ready',0,0,1)`)
	for i := range 4 {
		mustExec(`INSERT INTO downloads (file_id, user_id, session_id, at, last_at, ip, device, how, sent, size) VALUES ('f1',1,7,?,?,'1.2.3.4','Chrome on Windows','single',29,29)`, i, i)
	}
	if _, err := db.Exec(`INSERT INTO downloads (file_id, user_id, session_id, at, last_at, ip, device, how, sent, size) VALUES ('f1',1,0,9,9,'','','link',0,0)`); err == nil {
		t.Fatal("the old table must refuse 'link' (or this test proves nothing)")
	}
	db.Close()

	st, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	var n int
	_ = st.db.QueryRow(`SELECT COUNT(*) FROM downloads WHERE file_id = 'f1' AND how = 'single' AND session_id = 7`).Scan(&n)
	if n != 4 {
		t.Fatalf("history rows after the migration: %d", n)
	}
	d := &Download{FileID: "f1", UserID: 1, At: 100, LastAt: 100, IP: "5.6.7.8", Device: "Safari on iPhone", How: "link", Size: 29}
	if err := st.CreateDownload(ctx, d); err != nil {
		t.Fatalf("a link entry: %v", err)
	}
	for i := range 10 {
		_ = st.CreateDownload(ctx, &Download{FileID: "f1", UserID: 1, At: int64(200 + i), LastAt: 0, How: "page", Size: 29})
	}
	_ = st.db.QueryRow(`SELECT COUNT(*) FROM downloads WHERE file_id = 'f1'`).Scan(&n)
	if n != 10 {
		t.Fatalf("the newest 10 are kept: %d", n)
	}
	// Deleting the file still takes its history along.
	mustExec2 := func(q string) {
		if _, err := st.db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	mustExec2(`DELETE FROM files WHERE id = 'f1'`)
	_ = st.db.QueryRow(`SELECT COUNT(*) FROM downloads`).Scan(&n)
	if n != 0 {
		t.Fatalf("history of a deleted file: %d", n)
	}
	rows, err := st.db.Query(`PRAGMA foreign_key_check`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	if rows.Next() {
		t.Fatal("foreign keys broken after the migration")
	}
}

// Share opens keep the newest 10, and a share deleted takes its rows and opens along.
func TestShareRowsGoWithTheirShare(t *testing.T) {
	st := newStore(t)
	admin := firstAdmin(t, st)
	now := NowMs()
	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := st.db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	mustExec(`INSERT INTO files (id, user_id, size_plain, size_ct, chunks, meta, key_wrap, fp, state, created_at, updated_at, rev) VALUES ('f1',?,1,29,1,'m','k','fp','ready',0,0,1)`, admin.ID)
	sh, err := st.CreateShare(ctx, NewShare{ID: "s1", UserID: admin.ID, Kind: "file", Root: "f1", Auth: make([]byte, 32), Title: "t", OwnerWrap: "w",
		Items: []ShareItem{{File: "f1", KeyWrap: "k", Meta: "m"}}}, now)
	if err != nil || sh.Files != 1 {
		t.Fatalf("create: %+v %v", sh, err)
	}
	for i := range 14 {
		if err := st.RecordShareOpen(ctx, "s1", ShareOpen{At: now + int64(i), Device: "d", IP: "i"}); err != nil {
			t.Fatal(err)
		}
	}
	got, items, opens, err := st.ShareOf(ctx, admin.ID, "s1")
	if err != nil || got.Opens != 14 || len(opens) != 10 || opens[0].At != now+13 || len(items) != 1 || got.LastOpen == nil || got.LastOpen.At != now+13 {
		t.Fatalf("share: %+v %v %v %v", got, items, opens, err)
	}
	mustExec(`DELETE FROM shares WHERE id = 's1'`)
	var n int
	_ = st.db.QueryRow(`SELECT (SELECT COUNT(*) FROM share_items) + (SELECT COUNT(*) FROM share_opens)`).Scan(&n)
	if n != 0 {
		t.Fatalf("rows left after the share went: %d", n)
	}
	// A member's account rows going takes their shares along (no web route deletes an account; the operator may).
	_, err = st.CreateShare(ctx, NewShare{ID: "s2", UserID: admin.ID, Kind: "file", Root: "f1", Auth: make([]byte, 32), Title: "t", OwnerWrap: "w"}, now)
	if err != nil {
		t.Fatal(err)
	}
	mustExec(`DELETE FROM files WHERE user_id = ?`, admin.ID)
	mustExec(`DELETE FROM invites`)
	mustExec(`DELETE FROM users WHERE id = ?`, admin.ID)
	_ = st.db.QueryRow(`SELECT COUNT(*) FROM shares`).Scan(&n)
	if n != 0 {
		t.Fatalf("shares of a deleted account: %d", n)
	}
}
