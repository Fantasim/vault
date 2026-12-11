package server

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"

	"vault/internal/storage"
	"vault/internal/store"
)

const mib = 1 << 20

func objectCount(t *testing.T, e *env) int {
	t.Helper()
	keys, err := e.srv.backend.List(ctx(), "v1/")
	if err != nil {
		t.Fatal(err)
	}
	return len(keys)
}

func TestUploadHappyPathMultiChunk(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	u := newSpec("", 5*mib) // two chunks: 4 MiB + 1 MiB
	code, got := m.start(u)
	if code != 201 || got["id"] != u.id {
		t.Fatalf("start: %d %v", code, got)
	}
	if code, _ := m.finish(u.id); code != 409 {
		t.Fatalf("finish with no chunks: %d", code)
	}
	if code := m.putChunk(u, 1); code != 204 { // out of order is fine
		t.Fatalf("chunk 1: %d", code)
	}
	code, inc := m.finish(u.id)
	if code != 409 || fmt.Sprint(inc["missing"]) != "[0]" {
		t.Fatalf("finish with chunk 0 missing: %d %v", code, inc)
	}
	if code := m.putChunk(u, 0); code != 204 {
		t.Fatalf("chunk 0: %d", code)
	}
	code, f := m.finish(u.id)
	if code != 200 || f["id"] != u.id || f["chunks"].(float64) != 2 || f["size"].(float64) != float64(store.SizeCT(5*mib, 2)) {
		t.Fatalf("finish: %d %v", code, f)
	}
	if code, _ := m.finish(u.id); code != 200 { // finishing twice is fine
		t.Fatalf("finish again: %d", code)
	}
	// the upload is listed in the index, not in the unfinished list
	_, _, files, _, _ := m.index(0)
	if len(files) != 1 || files[0]["thumb"] != false {
		t.Fatalf("index: %v", files)
	}
	_, b := m.do("GET", "/api/uploads", nil)
	if strings.TrimSpace(string(b)) != "[]" {
		t.Fatalf("unfinished uploads: %s", b)
	}
	if n := objectCount(t, w.e); n != 2 {
		t.Fatalf("objects in storage: %d", n)
	}
}

func TestUploadChunkValidation(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	u := newSpec("", 5*mib)
	m.start(u)
	path := func(i int) string { return fmt.Sprintf("/api/uploads/%s/chunks/%d", u.id, i) }

	good0 := u.chunkBytes(0)
	if code, _ := m.raw("PUT", path(0), good0[:len(good0)-1]); code != 400 {
		t.Fatalf("one byte short: %d", code)
	}
	if code, _ := m.raw("PUT", path(0), append(append([]byte{}, good0...), 0)); code != 400 {
		t.Fatalf("one byte long: %d", code)
	}
	if code, _ := m.raw("PUT", path(1), good0); code != 400 { // a full chunk where the short last one belongs
		t.Fatalf("wrong size for the last chunk: %d", code)
	}
	if code, _ := m.raw("PUT", path(2), good0); code != 400 {
		t.Fatalf("index past the end: %d", code)
	}
	if code, _ := m.raw("PUT", fmt.Sprintf("/api/uploads/%s/chunks/-1", u.id), good0); code != 404 {
		t.Fatalf("negative index: %d", code)
	}
	if code, _ := m.raw("PUT", fmt.Sprintf("/api/uploads/%s/chunks/0", fid()), good0); code != 404 {
		t.Fatalf("unknown upload: %d", code)
	}
	if code, _ := m.raw("PUT", path(0), nil); code != 400 {
		t.Fatalf("empty body: %d", code)
	}
	if n := objectCount(t, w.e); n != 0 {
		t.Fatalf("a refused chunk left %d objects in storage", n)
	}
	// a chunk sent twice replaces the first and queues the old object for deletion
	if code := m.putChunk(u, 0); code != 204 {
		t.Fatalf("good chunk: %d", code)
	}
	var pending int
	_ = w.e.st.DB().QueryRow(`SELECT COUNT(*) FROM pending_deletes`).Scan(&pending)
	if code := m.putChunk(u, 0); code != 204 {
		t.Fatalf("same chunk again: %d", code)
	}
	var after int
	_ = w.e.st.DB().QueryRow(`SELECT COUNT(*) FROM pending_deletes`).Scan(&after)
	if after != pending+1 {
		t.Fatalf("replaced chunk should queue one deletion: %d -> %d", pending, after)
	}
	// an empty file is one chunk holding only the 28 bytes of overhead
	e := newSpec("", 0)
	if code, _ := m.start(e); code != 201 {
		t.Fatal("start empty")
	}
	if code := m.putChunk(e, 0); code != 204 {
		t.Fatal("empty chunk")
	}
	if code, _ := m.finish(e.id); code != 200 {
		t.Fatal("finish empty")
	}
}

func TestUploadStartValidation(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	base := func() obj { return newSpec("", 100).body() }
	cases := map[string]func(obj){
		"bad id":          func(o obj) { o["id"] = "x" },
		"bad folder":      func(o obj) { o["folder"] = "x" },
		"negative size":   func(o obj) { o["size"] = -1 },
		"chunks mismatch": func(o obj) { o["chunks"] = 2 },
		"bad fp":          func(o obj) { o["fp"] = "no good" },
		"short fp":        func(o obj) { o["fp"] = "abc" },
		"bad src_fp":      func(o obj) { o["src_fp"] = "no good" },
		"bad key_wrap":    func(o obj) { o["key_wrap"] = "!" },
		"bad meta":        func(o obj) { o["meta"] = "" },
		"bad ext":         func(o obj) { o["ext"] = "TXT" },
		"long ext":        func(o obj) { o["ext"] = "abcdefghijk" },
		"bad kind":        func(o obj) { o["kind"] = "movie" },
	}
	for name, mut := range cases {
		o := base()
		mut(o)
		if code, _ := m.do("POST", "/api/uploads", o); code != 400 {
			t.Errorf("%s: status %d, want 400", name, code)
		}
	}
	// 20 GiB exactly is allowed (only a reservation is made), one byte more is too big
	big := newSpec("", 20<<30)
	if code, got := w.admin.start(big); code != 201 {
		t.Fatalf("20 GiB: %d %v", code, got)
	}
	over := newSpec("", 20<<30+1)
	code, got := w.admin.start(over)
	if code != 413 || got["error"] != "too_big" {
		t.Fatalf("over 20 GiB: %d %v", code, got)
	}
	// the admin cancels the 20 GiB upload and the reservation goes
	if code, _ := w.admin.do("DELETE", "/api/uploads/"+big.id, nil); code != 204 {
		t.Fatalf("delete upload: %d", code)
	}
	if used, _, _ := usage(t, w.admin); used != 0 {
		t.Fatalf("reservation not released: %d", used)
	}
	// a folder that is in the bin, or missing, is not a place to add to
	f := m.mkFolder("")
	m.do("POST", "/api/trash", obj{"files": []string{}, "folders": []string{f}})
	if code, _ := m.start(newSpec(f, 10)); code != 404 {
		t.Fatalf("folder in the bin: %d", code)
	}
	if code, _ := m.start(newSpec(fid(), 10)); code != 404 {
		t.Fatalf("missing folder: %d", code)
	}
	// reusing an id
	a := newSpec("", 10)
	m.start(a)
	b := newSpec("", 10)
	b.id = a.id
	if code, got := m.start(b); code != 409 || got["error"] != "exists" {
		t.Fatalf("id reuse: %d %v", code, got)
	}
}

func TestUploadResume(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	u := newSpec("", 5*mib)
	m.start(u)
	m.putChunk(u, 1)
	other := m.mkFolder("")

	// the browser comes back after a cut with a new id, the same content, maybe another folder
	u2 := u
	u2.id = fid()
	u2.folder = other
	code, got := m.start(u2)
	if code != 200 || got["resume"] != true || got["id"] != u.id || fmt.Sprint(got["have"]) != "[1]" {
		t.Fatalf("resume: %d %v", code, got)
	}
	if got["key_wrap"] == nil || got["meta"] == nil {
		t.Fatalf("resume must return the stored key and meta: %v", got)
	}
	// the same id again also resumes
	u3 := u
	u3.folder = other
	if code, got := m.start(u3); code != 200 || got["resume"] != true {
		t.Fatalf("same id: %d %v", code, got)
	}
	// finish what is missing under the original id; the file lands in the folder given last
	m.putChunk(u, 0)
	if code, _ := m.finish(u.id); code != 200 {
		t.Fatal("finish")
	}
	_, _, files, _, _ := m.index(0)
	if len(files) != 1 || files[0]["folder"] != other {
		t.Fatalf("resumed file: %v", files)
	}
	// the upload list shows unfinished ones with what they have
	v := newSpec("", 5*mib)
	m.start(v)
	m.putChunk(v, 0)
	_, b := m.do("GET", "/api/uploads", nil)
	var list []obj
	if err := jsonUnmarshal(b, &list); err != nil || len(list) != 1 || list[0]["id"] != v.id || fmt.Sprint(list[0]["have"]) != "[0]" ||
		list[0]["size"].(float64) != float64(5*mib) || list[0]["fp"] != v.fp {
		t.Fatalf("list: %s", b)
	}
}

func TestDuplicates(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	a := newSpec("", 100)
	a.srcFp = rnd(64) // a smaller copy of some original
	m.start(a)
	m.putChunk(a, 0)
	m.finish(a.id)

	// same fp again: duplicate, with the file's id, not in the bin, made smaller
	b := newSpec("", 100)
	b.fp = a.fp
	code, got := m.start(b)
	if code != 409 || got["error"] != "duplicate" || got["file"] != a.id || got["deleted"] != false || got["smaller"] != true {
		t.Fatalf("same fp: %d %v", code, got)
	}
	// the original (its fp is a's src_fp) is refused too
	c := newSpec("", 100)
	c.fp = a.srcFp
	if code, got := m.start(c); code != 409 || got["file"] != a.id {
		t.Fatalf("original of a smaller copy: %d %v", code, got)
	}
	// a new file whose src_fp is a's fp is refused (a is the original of this smaller copy)
	d := newSpec("", 100)
	d.srcFp = a.fp
	if code, _ := m.start(d); code != 409 {
		t.Fatalf("src_fp equal to an existing fp: %d", code)
	}
	// and two smaller copies of the same original
	e := newSpec("", 100)
	e.srcFp = a.srcFp
	if code, _ := m.start(e); code != 409 {
		t.Fatalf("same src_fp: %d", code)
	}
	// in the bin it is still a duplicate and says so
	m.do("POST", "/api/trash", obj{"files": []string{a.id}, "folders": []string{}})
	if code, got := m.start(b); code != 409 || got["deleted"] != true {
		t.Fatalf("duplicate in the bin: %d %v", code, got)
	}
	// after the bin is emptied it can be added again
	m.do("POST", "/api/bin/purge", obj{"all": true})
	if code, got := m.start(b); code != 201 {
		t.Fatalf("after purge: %d %v", code, got)
	}
	// another member can hold the same content: duplicates are per member
	g := newSpec("", 100)
	g.fp = b.fp
	if code, got := w.admin.start(g); code != 201 {
		t.Fatalf("other member, same content: %d %v", code, got)
	}
}

func TestQuotaAndServiceCap(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	w.e.setQuota(m, 2*mib)

	one := newSpec("", 1*mib)
	if code, _ := m.start(one); code != 201 {
		t.Fatal("first MiB")
	}
	// the reservation counts at once, before any chunk
	two := newSpec("", 1*mib)
	if code, _ := m.start(two); code != 507 {
		t.Fatalf("second MiB (28 bytes of overhead each): want 507 when it does not fit")
	}
	// but a smaller one fits
	small := newSpec("", 900*1024)
	if code, got := m.start(small); code != 201 {
		t.Fatalf("small: %d %v", code, got)
	}
	// the bin counts against the space
	m.putChunk(one, 0)
	m.finish(one.id)
	m.do("POST", "/api/trash", obj{"files": []string{one.id}, "folders": []string{}})
	three := newSpec("", 1*mib)
	code, got := m.start(three)
	if code != 507 || got["error"] != "quota_full" {
		t.Fatalf("with the bin full: %d %v", code, got)
	}
	// emptying the bin makes room
	m.do("POST", "/api/bin/purge", obj{"all": true})
	if code, _ := m.start(three); code != 201 {
		t.Fatal("after emptying the bin")
	}
	// the admin has no quota
	if code, _ := w.admin.start(newSpec("", 50*mib)); code != 201 {
		t.Fatal("admin upload")
	}

	// the service cap covers everyone, the admin included
	w.e.srv.cfg.MaxTotalBytes = 60 * mib
	code, got = w.admin.start(newSpec("", 20*mib))
	if code != 507 || got["error"] != "service_full" {
		t.Fatalf("service cap: %d %v", code, got)
	}
	if code, _ := w.admin.start(newSpec("", 2*mib)); code != 201 {
		t.Fatal("under the cap")
	}
}

func TestPausedMemberCanReadButNotAdd(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 100)
	folder := m.mkFolder("")
	if code, _ := w.admin.do("POST", fmt.Sprintf("/api/admin/users/%d/disabled", m.me.User.ID), obj{"disabled": true}); code != 204 {
		t.Fatal("pause")
	}
	code, got := m.start(newSpec("", 10))
	if code != 403 || got["error"] != "account_disabled" {
		t.Fatalf("paused upload: %d %v", code, got)
	}
	// everything else keeps working
	if code, _, _ := m.get("/api/index"); code != 200 {
		t.Fatal("index")
	}
	if code, _, _ := m.get(fmt.Sprintf("/api/files/%s/chunks/0", f.id)); code != 200 {
		t.Fatal("read")
	}
	if code, _ := m.do("POST", "/api/move", obj{"files": []string{f.id}, "folders": []string{}, "to": folder}); code != 204 {
		t.Fatal("move")
	}
	if code, _ := m.do("POST", "/api/folders", obj{"id": fid(), "parent": "", "name": rnd(40)}); code != 201 {
		t.Fatal("new folder is allowed")
	}
	if code, _ := m.do("POST", "/api/trash", obj{"files": []string{f.id}, "folders": []string{}}); code != 204 {
		t.Fatal("trash")
	}
	// resumed again
	w.admin.do("POST", fmt.Sprintf("/api/admin/users/%d/disabled", m.me.User.ID), obj{"disabled": false})
	if code, _ := m.start(newSpec("", 10)); code != 201 {
		t.Fatal("resumed member")
	}
}

// failingBackend lets a test break reads, writes or deletes of the real backend.
type failingBackend struct {
	storage.Backend
	failPut, failGet, failDel bool
}

var errBoom = errors.New("boom")

func (f *failingBackend) Put(ctx context.Context, key string, r io.Reader, size int64) error {
	if f.failPut {
		return errBoom
	}
	return f.Backend.Put(ctx, key, r, size)
}

func (f *failingBackend) Get(ctx context.Context, key string, off, length int64) (io.ReadCloser, error) {
	if f.failGet {
		return nil, errBoom
	}
	return f.Backend.Get(ctx, key, off, length)
}

func (f *failingBackend) Delete(ctx context.Context, key string) error {
	if f.failDel {
		return errBoom
	}
	return f.Backend.Delete(ctx, key)
}

func TestStorageDown(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	fb := &failingBackend{Backend: w.e.srv.backend}
	w.e.srv.backend = fb
	u := newSpec("", 100)
	m.start(u)
	fb.failPut = true
	code, b := m.raw("PUT", fmt.Sprintf("/api/uploads/%s/chunks/0", u.id), u.chunkBytes(0))
	if code != 503 || !bytes.Contains(b, []byte("storage_down")) {
		t.Fatalf("put with storage down: %d %s", code, b)
	}
	fb.failPut = false
	if code := m.putChunk(u, 0); code != 204 {
		t.Fatalf("put after recovery: %d", code)
	}
	m.finish(u.id)
	fb.failGet = true
	code, _, b = m.get(fmt.Sprintf("/api/files/%s/chunks/0", u.id))
	if code != 503 || !bytes.Contains(b, []byte("storage_down")) {
		t.Fatalf("get with storage down: %d %s", code, b)
	}
	fb.failGet = false
	// a missing object is a different, louder error
	chunk, _ := w.e.st.DB().Query(`SELECT okey FROM file_chunks LIMIT 1`)
	var okey string
	chunk.Next()
	_ = chunk.Scan(&okey)
	chunk.Close()
	_ = fb.Backend.Delete(ctx(), okey)
	code, _, b = m.get(fmt.Sprintf("/api/files/%s/chunks/0", u.id))
	if code != 502 || !bytes.Contains(b, []byte("storage_missing")) {
		t.Fatalf("get of a missing object: %d %s", code, b)
	}
}

func TestDrainDeletesRetriesWithBackoff(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 100)
	m.do("POST", "/api/trash", obj{"files": []string{f.id}, "folders": []string{}})
	m.do("POST", "/api/bin/purge", obj{"all": true})
	fb := &failingBackend{Backend: w.e.srv.backend, failDel: true}
	w.e.srv.backend = fb
	w.clock.Set(0)

	done, failed, err := w.e.srv.DrainDeletes(ctx())
	if err != nil || done != 0 || failed != 1 {
		t.Fatalf("first try: %d %d %v", done, failed, err)
	}
	// not due again straight away
	if done, failed, _ := w.e.srv.DrainDeletes(ctx()); done+failed != 0 {
		t.Fatalf("retried at once: %d %d", done, failed)
	}
	// later, with the backend back, it is deleted
	fb.failDel = false
	w.clock.Set(10 * time.Minute)
	done, failed, err = w.e.srv.DrainDeletes(ctx())
	if err != nil || done != 1 || failed != 0 {
		t.Fatalf("retry: %d %d %v", done, failed, err)
	}
	if n := objectCount(t, w.e); n != 0 {
		t.Fatalf("objects left: %d", n)
	}
}

func TestExpiredUploadsAreDeleted(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	old := newSpec("", 100)
	m.start(old)
	m.putChunk(old, 0)
	fresh := newSpec("", 100)
	m.start(fresh)
	if _, err := w.e.st.DB().Exec(`UPDATE files SET updated_at = ? WHERE id = ?`, store.NowMs()-8*24*3600*1000, old.id); err != nil {
		t.Fatal(err)
	}
	n, err := w.e.srv.ExpireUploads(ctx())
	if err != nil || n != 1 {
		t.Fatalf("expire: %d %v", n, err)
	}
	_, b := m.do("GET", "/api/uploads", nil)
	var list []obj
	_ = jsonUnmarshal(b, &list)
	if len(list) != 1 || list[0]["id"] != fresh.id {
		t.Fatalf("uploads left: %s", b)
	}
	if done, _, _ := w.e.srv.DrainDeletes(ctx()); done != 1 {
		t.Fatalf("the expired upload's object should be deleted: %d", done)
	}
	if n := objectCount(t, w.e); n != 0 {
		t.Fatalf("objects left: %d", n)
	}
}

func TestDeleteUploadAndForeignUpload(t *testing.T) {
	w := newWorld(t, 0)
	u := newSpec("", 100)
	w.marie.start(u)
	w.marie.putChunk(u, 0)
	if code, _ := w.admin.do("DELETE", "/api/uploads/"+u.id, nil); code != 404 {
		t.Fatalf("another member deleting my upload: %d", code)
	}
	if code, _ := w.marie.do("DELETE", "/api/uploads/"+u.id, nil); code != 204 {
		t.Fatalf("delete: %d", code)
	}
	if code, _ := w.marie.do("DELETE", "/api/uploads/"+u.id, nil); code != 404 {
		t.Fatalf("delete twice: %d", code)
	}
	if code := w.marie.putChunk(u, 0); code != 404 {
		t.Fatalf("chunk to a deleted upload: %d", code)
	}
}

// "Used" is what a member holds; bytes reserved by unfinished uploads show separately as "adding" (in me and in
// usage), still count for the quota check, and go away the moment the upload is cancelled.
func TestReservationShowsAsAddingNotUsed(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	m.addFile("", 5*mib) // a finished file
	_, _, _ = usage(t, m)
	want := store.SizeCT(5*mib, store.ChunkCount(5*mib))

	u := newSpec("", 9*mib)
	if code, got := m.start(u); code != 201 {
		t.Fatalf("start: %d %v", code, got)
	}
	reserved := store.SizeCT(9*mib, store.ChunkCount(9*mib))
	check := func(label string, used, adding int64) {
		t.Helper()
		code, _, b := m.get("/api/usage")
		if code != 200 {
			t.Fatalf("usage: %d", code)
		}
		var us struct {
			Used   int64 `json:"used"`
			Adding int64 `json:"adding"`
		}
		_ = jsonUnmarshal(b, &us)
		code, _, b = m.get("/api/me")
		var me struct {
			Used   int64 `json:"used"`
			Adding int64 `json:"adding"`
		}
		_ = jsonUnmarshal(b, &me)
		if code != 200 || us.Used != used || us.Adding != adding || me.Used != used || me.Adding != adding {
			t.Fatalf("%s: usage=%+v me=%+v, want used=%d adding=%d", label, us, me, used, adding)
		}
	}
	check("while reserved", want, reserved)
	if code, _ := m.do("DELETE", "/api/uploads/"+u.id, nil); code != 204 {
		t.Fatalf("cancel: %d", code)
	}
	check("after cancelling", want, 0)
}
