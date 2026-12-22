package server

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"vault/internal/store"
)

func (e *env) setQuota(a *account, bytes int64) {
	e.t.Helper()
	if _, err := e.st.DB().Exec(`UPDATE users SET quota = ? WHERE id = ?`, bytes, a.me.User.ID); err != nil {
		e.t.Fatal(err)
	}
}

func TestFolderLifecycle(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	top := m.mkFolder("")
	sub := m.mkFolder(top)
	deep := m.mkFolder(sub)

	rev, folders, files, _, _ := m.index(0)
	if len(folders) != 3 || len(files) != 0 || rev < 3 {
		t.Fatalf("index after 3 folders: rev=%d folders=%d files=%d", rev, len(folders), len(files))
	}
	got := ids(folders)
	if got[sub]["parent"] != top || got[deep]["parent"] != sub || got[top]["parent"] != "" {
		t.Fatalf("parents wrong: %v", got)
	}

	// rename
	if code, b := m.do("PATCH", "/api/folders/"+sub, obj{"name": rnd(40)}); code != 204 {
		t.Fatalf("rename folder: %d %s", code, b)
	}
	// duplicates, bad input, missing parent
	if code, _ := m.do("POST", "/api/folders", obj{"id": top, "parent": "", "name": rnd(40)}); code != 409 {
		t.Fatalf("existing id: %d", code)
	}
	if code, _ := m.do("POST", "/api/folders", obj{"id": fid(), "parent": fid(), "name": rnd(40)}); code != 404 {
		t.Fatalf("missing parent: %d", code)
	}
	if code, _ := m.do("POST", "/api/folders", obj{"id": "short", "parent": "", "name": rnd(40)}); code != 400 {
		t.Fatalf("bad id: %d", code)
	}
	if code, _ := m.do("POST", "/api/folders", obj{"id": fid(), "parent": "", "name": "not base64!!"}); code != 400 {
		t.Fatalf("bad name: %d", code)
	}
}

func TestMoveAndCycle(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	a := m.mkFolder("")
	b := m.mkFolder(a)
	c := m.mkFolder(b)
	other := m.mkFolder("")
	f := m.addFile(a, 100)

	rev0, _, _, _, _ := m.index(0)

	// a folder into itself, and into its own descendant: refused
	for _, to := range []string{a, b, c} {
		if code, _ := m.do("POST", "/api/move", obj{"files": []string{}, "folders": []string{a}, "to": to}); code != 409 {
			t.Fatalf("move a into %s: %d, want 409", to, code)
		}
	}
	// nothing changed
	if rev, _, _, _, _ := m.index(0); rev != rev0 {
		t.Fatalf("a refused move bumped the revision")
	}
	// legal moves: folder b under other (changes only b's row), file to other, file back to top level
	if code, body := m.do("POST", "/api/move", obj{"files": []string{f.id}, "folders": []string{b}, "to": other}); code != 204 {
		t.Fatalf("move: %d %s", code, body)
	}
	rev1, folders, files, _, _ := m.index(rev0)
	if rev1 != rev0+1 {
		t.Fatalf("a move is one revision, got %d -> %d", rev0, rev1)
	}
	if len(folders) != 1 || folders[0]["id"] != b || folders[0]["parent"] != other {
		t.Fatalf("moving a folder must change only that folder's row: %v", folders)
	}
	if len(files) != 1 || files[0]["folder"] != other {
		t.Fatalf("file moved: %v", files)
	}
	// c is still below b, so moving other into c is a cycle now
	if code, _ := m.do("POST", "/api/move", obj{"files": []string{}, "folders": []string{other}, "to": c}); code != 409 {
		t.Fatalf("other into c: %d", code)
	}
	// to the top level is always fine
	if code, _ := m.do("POST", "/api/move", obj{"files": []string{f.id}, "folders": []string{}, "to": ""}); code != 204 {
		t.Fatalf("to top level: %d", code)
	}
	// missing item or target: 404 and nothing applied
	if code, _ := m.do("POST", "/api/move", obj{"files": []string{fid()}, "folders": []string{}, "to": ""}); code != 404 {
		t.Fatalf("missing file: %d", code)
	}
	if code, _ := m.do("POST", "/api/move", obj{"files": []string{f.id}, "folders": []string{}, "to": fid()}); code != 404 {
		t.Fatalf("missing target: %d", code)
	}
}

func TestTrashRestorePurge(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	parent := m.mkFolder("")
	child := m.mkFolder(parent)
	f1 := m.addFile(parent, 100)
	f2 := m.addFile(child, 200)
	loose := m.addFile("", 300)
	rev0, _, _, _, _ := m.index(0)

	// trash the parent folder: it takes the child folder and both files along
	if code, b := m.do("POST", "/api/trash", obj{"files": []string{}, "folders": []string{parent}}); code != 204 {
		t.Fatalf("trash: %d %s", code, b)
	}
	_, folders, files, _, _ := m.index(rev0)
	if len(folders) != 2 || len(files) != 2 {
		t.Fatalf("trash took %d folders, %d files, want 2 and 2", len(folders), len(files))
	}
	for _, r := range append(folders, files...) {
		if r["deleted_at"] == nil {
			t.Fatalf("row not marked deleted: %v", r)
		}
	}
	// a trashed folder cannot be moved into, or trashed again
	if code, _ := m.do("POST", "/api/trash", obj{"files": []string{f1.id}, "folders": []string{}}); code != 404 {
		t.Fatalf("trashing an item already in the bin: %d", code)
	}
	if code, _ := m.do("POST", "/api/folders", obj{"id": fid(), "parent": parent, "name": rnd(40)}); code != 404 {
		t.Fatalf("new folder in a trashed folder: %d", code)
	}
	// usage still counts the bin
	_, _, ub := usage(t, m)
	want := store.SizeCT(100, 1) + store.SizeCT(200, 1)
	if ub != want {
		t.Fatalf("bin bytes %d, want %d", ub, want)
	}

	// restore the parent: everything comes back
	revT, _, _, _, _ := m.index(0)
	if code, b := m.do("POST", "/api/bin/restore", obj{"files": []string{}, "folders": []string{parent}}); code != 204 {
		t.Fatalf("restore: %d %s", code, b)
	}
	_, folders, files, _, _ = m.index(revT)
	if len(folders) != 2 || len(files) != 2 {
		t.Fatalf("restore changed %d folders, %d files", len(folders), len(files))
	}
	for _, r := range append(folders, files...) {
		if r["deleted_at"] != nil {
			t.Fatalf("still deleted: %v", r)
		}
	}

	// trash a file alone, then its folder; the folder goes away for good; the file then restores to the top level
	if code, _ := m.do("POST", "/api/trash", obj{"files": []string{f2.id}, "folders": []string{}}); code != 204 {
		t.Fatal("trash f2")
	}
	if code, _ := m.do("POST", "/api/trash", obj{"files": []string{}, "folders": []string{child}}); code != 204 {
		t.Fatal("trash child")
	}
	if code, b := m.do("POST", "/api/bin/purge", obj{"files": []string{}, "folders": []string{child}}); code != 204 {
		t.Fatalf("purge child: %d %s", code, b)
	}
	if code, b := m.do("POST", "/api/bin/restore", obj{"files": []string{f2.id}, "folders": []string{}}); code != 204 {
		t.Fatalf("restore f2: %d %s", code, b)
	}
	_, _, files, _, _ = m.index(0)
	if row := ids(files)[f2.id]; row == nil || row["folder"] != "" || row["deleted_at"] != nil {
		t.Fatalf("f2 should be back at the top level: %v", row)
	}
	if code, _ := m.do("POST", "/api/bin/restore", obj{"files": []string{loose.id}, "folders": []string{}}); code != 404 {
		t.Fatalf("restoring a file that is not in the bin: %d", code)
	}

	// purge everything in the bin: tombstones appear, the rows and their objects go
	if code, _ := m.do("POST", "/api/trash", obj{"files": []string{loose.id, f1.id}, "folders": []string{}}); code != 204 {
		t.Fatal("trash two files")
	}
	revP, _, _, _, _ := m.index(0)
	if code, b := m.do("POST", "/api/bin/purge", obj{"all": true}); code != 204 {
		t.Fatalf("purge all: %d %s", code, b)
	}
	_, _, files, _, removedFiles := m.index(revP)
	if len(files) != 0 || !sameSet(removedFiles, []string{loose.id, f1.id}) {
		t.Fatalf("after purge: files=%d removed=%v", len(files), removedFiles)
	}
	if _, _, files, _, _ := m.index(0); len(files) != 1 { // only f2 is left
		t.Fatalf("files left: %d", len(files))
	}
	// the objects of purged files are queued for deletion, then really deleted by the job
	var queued int
	_ = w.e.st.DB().QueryRow(`SELECT COUNT(*) FROM pending_deletes`).Scan(&queued)
	if queued < 2 {
		t.Fatalf("pending deletes %d, want at least 2", queued)
	}
	done, failed, err := w.e.srv.DrainDeletes(ctx())
	if err != nil || done < 2 || failed != 0 {
		t.Fatalf("drain: done=%d failed=%d err=%v", done, failed, err)
	}
	_ = w.e.st.DB().QueryRow(`SELECT COUNT(*) FROM pending_deletes`).Scan(&queued)
	if queued != 0 {
		t.Fatalf("pending deletes left: %d", queued)
	}
}

func sameSet(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	m := map[string]int{}
	for _, x := range a {
		m[x]++
	}
	for _, x := range b {
		m[x]--
	}
	for _, v := range m {
		if v != 0 {
			return false
		}
	}
	return true
}

func usage(t *testing.T, a *account) (used, quota, bin int64) {
	t.Helper()
	code, _, b := a.get("/api/usage")
	if code != 200 {
		t.Fatalf("usage: %d %s", code, b)
	}
	var u struct {
		Used  int64  `json:"used"`
		Quota *int64 `json:"quota"`
		Bin   int64  `json:"bin"`
	}
	if err := jsonUnmarshal(b, &u); err != nil {
		t.Fatal(err)
	}
	q := int64(-1)
	if u.Quota != nil {
		q = *u.Quota
	}
	return u.Used, q, u.Bin
}

func TestBinPurgeAfterTwelveHours(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 500)
	keep := m.addFile("", 500)
	folder := m.mkFolder("")
	if code, _ := m.do("POST", "/api/trash", obj{"files": []string{f.id}, "folders": []string{folder}}); code != 204 {
		t.Fatal("trash")
	}
	srv := w.e.srv

	// 11 hours later: nothing happens
	w.clock.Set(11 * time.Hour)
	if n, err := srv.PurgeBin(ctx()); err != nil || n != 0 {
		t.Fatalf("early purge: %d %v", n, err)
	}
	// 13 hours later: the bin is emptied; the file that was never trashed stays
	w.clock.Set(13 * time.Hour)
	if n, err := srv.PurgeBin(ctx()); err != nil || n != 2 {
		t.Fatalf("purge: %d %v", n, err)
	}
	if n, err := srv.PurgeBin(ctx()); err != nil || n != 0 { // idempotent
		t.Fatalf("second purge: %d %v", n, err)
	}
	_, _, files, _, removed := m.index(0)
	if len(files) != 1 || files[0]["id"] != keep.id {
		t.Fatalf("files after purge: %v", files)
	}
	_ = removed
	if _, _, ub := usage(t, m); ub != 0 {
		t.Fatalf("bin bytes after purge: %d", ub)
	}
}

func TestRenameFile(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 10)
	newMeta := rnd(120)
	if code, b := m.do("PATCH", "/api/files/"+f.id, obj{"meta": newMeta}); code != 204 {
		t.Fatalf("rename: %d %s", code, b)
	}
	_, _, files, _, _ := m.index(0)
	if files[0]["meta"] != newMeta {
		t.Fatal("meta not updated")
	}
	// With the rev it was read at: refused once the row has moved on, so a background save never undoes a rename.
	rev := int64(files[0]["rev"].(float64))
	newer := rnd(120)
	if code, b := m.do("PATCH", "/api/files/"+f.id, obj{"meta": newer, "rev": rev}); code != 204 {
		t.Fatalf("rename at its rev: %d %s", code, b)
	}
	if code, _ := m.do("PATCH", "/api/files/"+f.id, obj{"meta": newMeta, "rev": rev}); code != 409 {
		t.Fatalf("rename at an old rev: %d", code)
	}
	if _, _, files, _, _ = m.index(0); files[0]["meta"] != newer {
		t.Fatal("a refused save changed the meta")
	}
	if code, _ := m.do("PATCH", "/api/files/"+f.id, obj{"meta": "***"}); code != 400 {
		t.Fatalf("bad meta: %d", code)
	}
	if code, _ := m.do("PATCH", "/api/files/"+fid(), obj{"meta": newMeta}); code != 404 {
		t.Fatalf("missing: %d", code)
	}
}

func TestIndexIncrementalAndTombstones(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 10)
	rev1, _, files, _, _ := m.index(0)
	if len(files) != 1 {
		t.Fatalf("first index files=%d", len(files))
	}
	// nothing new
	rev2, folders, files, rf, rd := m.index(rev1)
	if rev2 != rev1 || len(folders)+len(files)+len(rf)+len(rd) != 0 {
		t.Fatalf("empty delta expected: %d %d %d", rev2, len(folders), len(files))
	}
	g := m.mkFolder("")
	if code, _ := m.do("POST", "/api/trash", obj{"files": []string{f.id}, "folders": []string{}}); code != 204 {
		t.Fatal("trash")
	}
	rev3, folders, files, _, _ := m.index(rev1)
	if rev3 <= rev1 || len(folders) != 1 || folders[0]["id"] != g || len(files) != 1 || files[0]["deleted_at"] == nil {
		t.Fatalf("delta wrong: %d %v %v", rev3, folders, files)
	}
	if code, _ := m.do("POST", "/api/bin/purge", obj{"all": true}); code != 204 {
		t.Fatal("purge")
	}
	_, _, files, _, removed := m.index(rev3)
	if len(files) != 0 || len(removed) != 1 || removed[0] != f.id {
		t.Fatalf("tombstone: files=%d removed=%v", len(files), removed)
	}
	// since=0 never lists tombstones
	if _, _, _, rf, rd := m.index(0); len(rf)+len(rd) != 0 {
		t.Fatal("full index must not list tombstones")
	}
	if code, _, _ := m.get("/api/index?since=abc"); code != 400 {
		t.Fatalf("bad since: %d", code)
	}
}

func TestIndexTenThousandRows(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	// Insert straight into the database: 200 folders and 10 000 ready files, one revision each, in one transaction.
	uid := m.me.User.ID
	err := w.e.st.WithTx(ctx(), func(tx *sqlTx) error {
		var rev int64
		for i := 0; i < 200; i++ {
			rev++
			if _, err := tx.Exec(`INSERT INTO folders (id, user_id, parent, name, created_at, rev) VALUES (?,?,?,?,?,?)`,
				fmt.Sprintf("folder-%015d", i), uid, "", rnd(40), 1, rev); err != nil {
				return err
			}
		}
		for i := 0; i < 10000; i++ {
			rev++
			if _, err := tx.Exec(`INSERT INTO files (id, user_id, folder, size_plain, size_ct, chunks, meta, key_wrap, ext, kind, fp, state, created_at, updated_at, rev)
				VALUES (?,?,?,?,?,?,?,?,?,?,?,'ready',?,?,?)`,
				fmt.Sprintf("file-%017d", i), uid, "", 10, 38, 1, rnd(96), rnd(60), "txt", "text", fmt.Sprintf("fp%061d", i), 1, 1, rev); err != nil {
				return err
			}
		}
		_, err := tx.Exec(`UPDATE users SET rev = ? WHERE id = ?`, rev, uid)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	rev, folders, files, _, _ := m.index(0)
	t.Logf("full index of 10 000 files + 200 folders: %v", time.Since(start))
	if len(files) != 10000 || len(folders) != 200 || rev != 10200 {
		t.Fatalf("index: %d files, %d folders, rev %d", len(files), len(folders), rev)
	}
	// the last 500 changes only
	_, folders, files, _, _ = m.index(9700)
	if len(files) != 500 || len(folders) != 0 {
		t.Fatalf("delta: %d files, %d folders", len(files), len(folders))
	}
}

func TestCheckFingerprints(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	u := newSpec("", 10)
	u.srcFp = rnd(64)
	if code, _ := m.start(u); code != 201 {
		t.Fatal("start")
	}
	// an unfinished upload is not a duplicate for /api/check (it would be resumed)
	_, b := m.do("POST", "/api/check", obj{"fps": []string{u.fp, u.srcFp}})
	if d := decode(t, b)["dups"].(obj); len(d) != 0 {
		t.Fatalf("unfinished upload listed: %v", d)
	}
	m.putChunk(u, 0)
	if code, _ := m.finish(u.id); code != 200 {
		t.Fatal("finish")
	}
	other := rnd(64)
	_, b = m.do("POST", "/api/check", obj{"fps": []string{u.fp, u.srcFp, other}})
	d := decode(t, b)["dups"].(obj)
	if len(d) != 2 || d[other] != nil {
		t.Fatalf("dups: %v", d)
	}
	for _, k := range []string{u.fp, u.srcFp} {
		e := d[k].(obj)
		if e["file"] != u.id || e["deleted"] != false || e["smaller"] != true {
			t.Fatalf("dup %s: %v", k, e)
		}
	}
	// in the bin it still counts, and says so
	m.do("POST", "/api/trash", obj{"files": []string{u.id}, "folders": []string{}})
	_, b = m.do("POST", "/api/check", obj{"fps": []string{u.srcFp}})
	if e := decode(t, b)["dups"].(obj)[u.srcFp].(obj); e["deleted"] != true {
		t.Fatalf("bin dup: %v", e)
	}
	// limits and shape
	many := make([]string, 501)
	for i := range many {
		many[i] = rnd(64)
	}
	if code, _ := m.do("POST", "/api/check", obj{"fps": many}); code != 400 {
		t.Fatalf("501 fingerprints: %d", code)
	}
	if code, _ := m.do("POST", "/api/check", obj{"fps": []string{"bad!"}}); code != 400 {
		t.Fatalf("bad fingerprint: %d", code)
	}
}

func TestUsageAndHeaders(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	m.mkFolder("")
	m.addFile("", 1000)
	code, h, b := m.get("/api/usage")
	if code != 200 || !strings.Contains(h.Get("Cache-Control"), "no-store") {
		t.Fatalf("usage: %d %v", code, h)
	}
	u := decode(t, b)
	if u["used"].(float64) != float64(store.SizeCT(1000, 1)) || u["files"].(float64) != 1 || u["folders"].(float64) != 1 {
		t.Fatalf("usage body: %v", u)
	}
	// every file route needs a session
	anon := w.e.newClient()
	for _, p := range []string{"/api/index", "/api/usage", "/api/uploads"} {
		if code, _, _ := w.e.do(anon, "GET", p, nil); code != http.StatusUnauthorized {
			t.Fatalf("%s without a session: %d", p, code)
		}
	}
	if code, _, _ := w.e.do(anon, "POST", "/api/check", obj{"fps": []string{}}); code != http.StatusUnauthorized {
		t.Fatalf("check without a session: %d", code)
	}
}
