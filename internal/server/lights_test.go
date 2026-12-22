package server

import (
	"bytes"
	"fmt"
	"strings"
	"testing"
	"time"

	"vault/internal/config"
	"vault/internal/store"
)

func (a *account) addSong(plain int64) upSpec {
	a.e.t.Helper()
	u := newSpec("", plain)
	u.ext, u.kind = "mp3", "music"
	if code, m := a.start(u); code != 201 {
		a.e.t.Fatalf("start: %d %v", code, m)
	}
	for i := 0; i < store.ChunkCount(plain); i++ {
		if code := a.putChunk(u, i); code != 204 {
			a.e.t.Fatalf("chunk: %d", code)
		}
	}
	if code, m := a.finish(u.id); code != 200 {
		a.e.t.Fatalf("finish: %d %v", code, m)
	}
	return u
}

func (a *account) startLight(file, light string, size int64) (int, string) {
	a.e.t.Helper()
	code, b := a.do("POST", "/api/files/"+file+"/light", obj{"id": light, "size": size, "chunks": store.ChunkCount(size)})
	e, _ := decode(a.e.t, b)["error"].(string)
	return code, e
}

func (a *account) putLight(file, light string, i int, body []byte) int {
	code, _ := a.raw("PUT", fmt.Sprintf("/api/files/%s/light/%s/chunks/%d", file, light, i), body)
	return code
}

// addLight sends a whole light copy and returns its id and the bytes of each piece.
func (a *account) addLight(file string, size int64) (string, [][]byte) {
	a.e.t.Helper()
	id := fid()
	if code, e := a.startLight(file, id, size); code != 201 {
		a.e.t.Fatalf("start light: %d %s", code, e)
	}
	l := upSpec{id: id, plain: size}
	var parts [][]byte
	for i := 0; i < store.ChunkCount(size); i++ {
		parts = append(parts, l.chunkBytes(i))
		if code := a.putLight(file, id, i, parts[i]); code != 204 {
			a.e.t.Fatalf("light chunk %d: %d", i, code)
		}
	}
	if code, b := a.do("POST", "/api/files/"+file+"/light/"+id+"/finish", nil); code != 200 {
		a.e.t.Fatalf("finish light: %d %s", code, b)
	}
	return id, parts
}

func TestLightCopyRoundTrip(t *testing.T) {
	w := newWorld(t, 0)
	song := w.marie.addSong(8 << 20)
	rev, _, files, _, _ := w.marie.index(0)
	if _, has := ids(files)[song.id]["light"]; has {
		t.Fatal("a new file has no light copy")
	}
	_, _, before := w.marie.get("/api/usage")
	id, parts := w.marie.addLight(song.id, 5<<20)

	// the index names it, with a new rev
	_, _, files, _, _ = w.marie.index(rev)
	l, _ := ids(files)[song.id]["light"].(map[string]any)
	if l["id"] != id || l["size"] != float64(5<<20) {
		t.Fatalf("index light: %v", files)
	}
	// it is free for the member, and counts in what the service stores
	if _, _, after := w.marie.get("/api/usage"); !bytes.Equal(before, after) {
		t.Fatalf("usage changed: %s -> %s", before, after)
	}
	total, err := w.e.st.TotalStored(t.Context())
	if want := store.SizeCT(8<<20, 2) + store.SizeCT(5<<20, 2); err != nil || total != want {
		t.Fatalf("total %d, want %d (%v)", total, want, err)
	}
	for i, p := range parts {
		code, h, b := w.marie.get(fmt.Sprintf("/api/files/%s/light/%s/chunks/%d", song.id, id, i))
		if code != 200 || !bytes.Equal(b, p) || !strings.Contains(h.Get("Cache-Control"), "immutable") {
			t.Fatalf("read light %d: %d, %d bytes, %q", i, code, len(b), h.Get("Cache-Control"))
		}
	}
	// one is enough, and nobody else sees it
	if code, e := w.marie.startLight(song.id, fid(), 1<<20); code != 409 || e != "exists" {
		t.Fatalf("second light copy: %d %s", code, e)
	}
	if code := w.marie.putLight(song.id, id, 0, parts[0]); code != 404 {
		t.Fatalf("a finished light copy never changes: %d", code)
	}
	for _, p := range []string{"/chunks/0"} {
		if code, _, _ := w.admin.get("/api/files/" + song.id + "/light/" + id + p); code != 404 {
			t.Fatalf("another member: %d", code)
		}
	}
	if code, _, _ := w.marie.get("/api/files/" + song.id + "/light/" + fid() + "/chunks/0"); code != 404 {
		t.Fatalf("wrong light id: %d", code)
	}
	if code, _, _ := w.marie.get("/api/files/" + song.id + "/light/" + id + "/chunks/2"); code != 404 {
		t.Fatalf("piece out of range: %d", code)
	}
	// playing it is "opened" once, and never a download
	_, _, dl := w.marie.get("/api/files/" + song.id + "/downloads")
	if strings.TrimSpace(string(dl)) != "[]" {
		t.Fatalf("download history: %s", dl)
	}
	_, _, act := w.marie.get("/api/activity")
	if n := strings.Count(string(act), `"kind":"opened"`); n != 1 {
		t.Fatalf("opened lines: %d in %s", n, act)
	}
}

func TestLightCopyRefusals(t *testing.T) {
	w := newWorld(t, 0)
	song := w.marie.addSong(8 << 20)
	text := w.marie.addFile("", 8<<20)
	if code, e := w.marie.startLight(text.id, fid(), 1<<20); code != 400 || e != "no_light" {
		t.Fatalf("a text file: %d %s", code, e)
	}
	if code, e := w.marie.startLight(song.id, fid(), 6<<20+4); code != 400 || e != "no_light" {
		t.Fatalf("too big: %d %s", code, e)
	}
	if code, _ := w.admin.startLight(song.id, fid(), 1<<20); code != 404 {
		t.Fatalf("another member's song: %d", code)
	}
	id := fid()
	if code, _ := w.marie.startLight(song.id, id, 1<<20); code != 201 {
		t.Fatalf("start: %d", code)
	}
	if code, e := w.marie.startLight(song.id, fid(), 1<<20); code != 409 || e != "busy" {
		t.Fatalf("two devices at once: %d %s", code, e)
	}
	l := upSpec{id: id, plain: 1 << 20}
	if code := w.marie.putLight(song.id, id, 0, l.chunkBytes(0)[1:]); code != 400 {
		t.Fatalf("short piece: %d", code)
	}
	if code := w.marie.putLight(song.id, id, 1, l.chunkBytes(0)); code != 400 {
		t.Fatalf("piece out of range: %d", code)
	}
	if code, b := w.marie.do("POST", "/api/files/"+song.id+"/light/"+id+"/finish", nil); code != 409 || decode(t, b)["error"] != "incomplete" {
		t.Fatalf("finish with nothing sent: %d %s", code, b)
	}
	if code, _, _ := w.marie.get("/api/files/" + song.id + "/light/" + id + "/chunks/0"); code != 404 {
		t.Fatalf("an unfinished one cannot be read: %d", code)
	}
	if code := w.marie.putLight(song.id, id, 0, l.chunkBytes(0)); code != 204 {
		t.Fatalf("piece: %d", code)
	}
	// abandoned for more than 10 minutes: another device takes over, and the old pieces go
	mustExec(t, w, `UPDATE lights SET updated_at = updated_at - ?`, (11 * time.Minute).Milliseconds())
	if code, _ := w.marie.startLight(song.id, fid(), 1<<20); code != 201 {
		t.Fatalf("take over: %d", code)
	}
	if n := queued(t, w); n != 1 {
		t.Fatalf("queued deletions: %d", n)
	}
	if code := w.marie.putLight(song.id, id, 0, l.chunkBytes(0)); code != 404 {
		t.Fatalf("the replaced attempt: %d", code)
	}
	// left alone for a day: gone
	mustExec(t, w, `UPDATE lights SET updated_at = updated_at - ?`, (25 * time.Hour).Milliseconds())
	if _, err := w.e.srv.ExpireUploads(t.Context()); err != nil {
		t.Fatal(err)
	}
	if code, _ := w.marie.startLight(song.id, fid(), 1<<20); code != 201 {
		t.Fatalf("after it expired: %d", code)
	}
	// a paused member adds nothing; a song in the bin gets nothing
	mustExec(t, w, `UPDATE lights SET updated_at = 0`)
	if code, b := w.marie.do("POST", "/api/trash", obj{"files": []string{song.id}, "folders": []string{}}); code != 204 {
		t.Fatalf("trash: %d %s", code, b)
	}
	if code, _ := w.marie.startLight(song.id, fid(), 1<<20); code != 404 {
		t.Fatalf("in the bin: %d", code)
	}
	mustExec(t, w, `UPDATE users SET disabled_at = 1 WHERE username = 'marie'`)
	if code, e := w.marie.startLight(song.id, fid(), 1<<20); code != 403 || e != "account_disabled" {
		t.Fatalf("paused: %d %s", code, e)
	}
}

func TestLightCopyGoesWithItsFile(t *testing.T) {
	w := newWorld(t, 0)
	song := w.marie.addSong(8 << 20)
	id, _ := w.marie.addLight(song.id, 5<<20)
	if code, b := w.marie.do("POST", "/api/trash", obj{"files": []string{song.id}, "folders": []string{}}); code != 204 {
		t.Fatalf("trash: %d %s", code, b)
	}
	if code, b := w.marie.do("POST", "/api/bin/purge", obj{"files": []string{song.id}, "folders": []string{}}); code != 204 {
		t.Fatalf("purge: %d %s", code, b)
	}
	if n := queued(t, w); n != 4 {
		t.Fatalf("queued deletions: %d, want the 2 pieces of the song and the 2 of its light copy", n)
	}
	if total, _ := w.e.st.TotalStored(t.Context()); total != 0 {
		t.Fatalf("still stored: %d", total)
	}
	if code, _, _ := w.marie.get("/api/files/" + song.id + "/light/" + id + "/chunks/0"); code != 404 {
		t.Fatalf("read after purge: %d", code)
	}
}

func TestLightCopyRespectsTheServiceCap(t *testing.T) {
	w := newWorld(t, 0, func(c *config.Config) { c.MaxTotalBytes = 9 << 20 })
	song := w.marie.addSong(8 << 20)
	if code, e := w.marie.startLight(song.id, fid(), 5<<20); code != 507 || e != "service_full" {
		t.Fatalf("over the cap: %d %s", code, e)
	}
}

func mustExec(t *testing.T, w *world, q string, args ...any) {
	t.Helper()
	if err := w.e.st.WithTx(t.Context(), func(tx *sqlTx) error { _, err := tx.Exec(q, args...); return err }); err != nil {
		t.Fatal(err)
	}
}

func queued(t *testing.T, w *world) (n int) {
	t.Helper()
	if err := w.e.st.WithTx(t.Context(), func(tx *sqlTx) error {
		return tx.QueryRow(`SELECT COUNT(*) FROM pending_deletes`).Scan(&n)
	}); err != nil {
		t.Fatal(err)
	}
	return n
}
