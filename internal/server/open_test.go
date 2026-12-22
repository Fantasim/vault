package server

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"testing"

	"vault/internal/store"
)

var b64 = base64.RawURLEncoding

func sealPiece(t *testing.T, key, plain []byte, aad string) []byte {
	t.Helper()
	block, err := aes.NewCipher(key)
	if err != nil {
		t.Fatal(err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	iv := make([]byte, 12)
	_, _ = rand.Read(iv)
	return gcm.Seal(iv, iv, plain, []byte(aad))
}

type lockedFile struct {
	id    string
	key   []byte
	plain []byte
}

// addLocked adds a really locked file, the way the browser does; finish gets the key when asked for it.
func (a *account) addLocked(t *testing.T, folder, ext, kind string, size int) lockedFile {
	t.Helper()
	plain := make([]byte, size)
	_, _ = rand.Read(plain)
	return a.addLockedBytes(t, folder, ext, kind, plain)
}

func (a *account) addLockedBytes(t *testing.T, folder, ext, kind string, plain []byte) lockedFile {
	t.Helper()
	size := len(plain)
	f := lockedFile{key: make([]byte, 32), plain: plain}
	_, _ = rand.Read(f.key)
	u := newSpec(folder, int64(size))
	u.ext, u.kind, f.id = ext, kind, u.id
	if code, m := a.start(u); code != 201 {
		t.Fatalf("start: %d %v", code, m)
	}
	n := store.ChunkCount(int64(size))
	for i := 0; i < n; i++ {
		part := f.plain[i*store.ChunkSize : min((i+1)*store.ChunkSize, size)]
		body := sealPiece(t, f.key, part, fmt.Sprintf("vault/v1/chunk|%s|%d|%d", f.id, i, n))
		if code, b := a.raw("PUT", fmt.Sprintf("/api/uploads/%s/chunks/%d", f.id, i), body); code != 204 {
			t.Fatalf("chunk: %d %s", code, b)
		}
	}
	code, m := a.finish(f.id)
	if code == 409 && m["error"] == "keys_needed" {
		var b []byte
		code, b = a.do("POST", "/api/uploads/"+f.id+"/finish", obj{"open_key": b64.EncodeToString(f.key)})
		m = decode(t, b)
	}
	if code != 200 {
		t.Fatalf("finish: %d %v", code, m)
	}
	return f
}

func keysOf(files ...lockedFile) obj {
	out := obj{}
	for _, f := range files {
		out[f.id] = b64.EncodeToString(f.key)
	}
	return out
}

func (a *account) unlock(folder string, files ...lockedFile) (int, obj) {
	code, b := a.do("POST", "/api/folders/"+folder+"/unlock", obj{"auth": a.auth, "name": rnd(48), "keys": keysOf(files...)})
	if len(b) == 0 {
		return code, nil
	}
	return code, decode(a.e.t, b)
}

// holds says which files the server has the key of.
func holds(t *testing.T, w *world, files ...lockedFile) string {
	t.Helper()
	s := ""
	for _, f := range files {
		k, err := w.e.st.OpenKey(t.Context(), w.marie.me.User.ID, f.id)
		switch {
		case err == nil && bytes.Equal(k, f.key):
			s += "1"
		case err != nil:
			s += "0"
		default:
			t.Fatal("wrong key")
		}
	}
	return s
}

func TestUnlockPlaysAndLockErases(t *testing.T) {
	w := newWorld(t, 0)
	top := w.marie.mkFolder("")
	sub := w.marie.mkFolder(top)
	song := w.marie.addLocked(t, sub, "mp3", "music", store.ChunkSize+5000)
	doc := w.marie.addLocked(t, top, "pdf", "pdf", 3000)
	other := w.marie.addLocked(t, "", "mp3", "music", 3000)
	plain := "/api/files/" + song.id + "/plain"
	if code, _, _ := w.marie.get(plain); code != 404 {
		t.Fatalf("a locked song must not play: %d", code)
	}

	// a wrong password, then a key left out
	if code, _ := w.marie.do("POST", "/api/folders/"+top+"/unlock", obj{"auth": rnd(32), "name": rnd(48), "keys": keysOf(song, doc)}); code != 401 {
		t.Fatalf("wrong password: %d", code)
	}
	code, m := w.marie.unlock(top, song)
	if missing, _ := m["missing"].([]any); code != 409 || m["error"] != "keys_needed" || len(missing) != 1 || missing[0] != doc.id {
		t.Fatalf("missing key: %d %v", code, m)
	}
	if got := holds(t, w, song, doc, other); got != "000" {
		t.Fatalf("a refused unlock kept keys: %s", got)
	}

	rev, _, _, _, _ := w.marie.index(0)
	if code, m := w.marie.unlock(top, song, doc); code != 204 {
		t.Fatalf("unlock: %d %v", code, m)
	}
	if got := holds(t, w, song, doc, other); got != "110" {
		t.Fatalf("keys: %s", got)
	}
	_, folders, files, _, _ := w.marie.index(rev)
	if ids(folders)[top]["open"] != true || ids(files)[song.id]["open"] != true || ids(files)[doc.id]["open"] != true {
		t.Fatalf("index: %v %v", folders, files)
	}

	code, h, b := w.marie.get(plain)
	if code != 200 || !bytes.Equal(b, song.plain) || h.Get("Content-Type") != "audio/mpeg" || h.Get("Content-Disposition") != "attachment" {
		t.Fatalf("whole song: %d %d bytes %v", code, len(b), h)
	}
	// across the border of two pieces
	from := store.ChunkSize - 100
	code, h, b = w.marie.get(plain, "Range", fmt.Sprintf("bytes=%d-%d", from, from+199))
	if code != 206 || !bytes.Equal(b, song.plain[from:from+200]) || h.Get("Content-Range") == "" {
		t.Fatalf("range: %d %d bytes", code, len(b))
	}
	// only songs and videos, only for their owner, only signed in
	if code, _, _ := w.marie.get("/api/files/" + doc.id + "/plain"); code != 404 {
		t.Fatalf("a document is never sent unlocked: %d", code)
	}
	if code, _, _ := w.admin.get(plain); code != 404 {
		t.Fatalf("someone else: %d", code)
	}
	if code, _, _ := w.e.do(w.e.newClient(), "GET", plain, nil); code != 401 {
		t.Fatalf("signed out: %d", code)
	}
	// reading it this way is in the file's history like any other read
	if _, _, b := w.marie.get("/api/files/" + song.id + "/downloads"); !bytes.Contains(b, []byte(`"how":"page"`)) {
		t.Fatalf("history: %s", b)
	}

	if code, _ := w.marie.do("POST", "/api/folders/"+sub+"/lock", obj{"name": rnd(48)}); code != 409 {
		t.Fatalf("a folder inside an unlocked one: %d", code)
	}
	if code, _ := w.marie.do("POST", "/api/folders/"+top+"/lock", obj{"name": rnd(48)}); code != 204 {
		t.Fatalf("lock: %d", code)
	}
	if got := holds(t, w, song, doc, other); got != "000" {
		t.Fatalf("lock must erase the keys: %s", got)
	}
	if code, _, _ := w.marie.get(plain); code != 404 {
		t.Fatalf("after locking: %d", code)
	}
}

func TestUnlockedFolderKeepsItsRule(t *testing.T) {
	w := newWorld(t, 0)
	open := fid()
	if code, b := w.marie.do("POST", "/api/folders", obj{"id": open, "parent": "", "name": rnd(48), "open": true}); code != 201 || decode(t, b)["open"] != true {
		t.Fatalf("create: %d %s", code, b)
	}
	inside := w.marie.mkFolder(open)
	locked := w.marie.mkFolder("")
	a := w.marie.addLocked(t, inside, "mp3", "music", 1000) // finish asks for the key
	b := w.marie.addLocked(t, locked, "mp3", "music", 1000)
	if got := holds(t, w, a, b); got != "10" {
		t.Fatalf("added: %s", got)
	}

	// into the unlocked folder: the key and the password, or nothing moves
	move := func(body obj) (int, string) {
		code, r := w.marie.do("POST", "/api/move", body)
		if len(r) == 0 {
			return code, ""
		}
		e, _ := decode(t, r)["error"].(string)
		return code, e
	}
	if code, e := move(obj{"folders": []string{locked}, "to": open}); code != 409 || e != "keys_needed" {
		t.Fatalf("move without keys: %d %s", code, e)
	}
	if code, _ := move(obj{"folders": []string{locked}, "to": open, "keys": keysOf(b), "auth": rnd(32)}); code != 401 {
		t.Fatalf("move with a wrong password: %d", code)
	}
	if code, e := move(obj{"folders": []string{locked}, "to": open, "keys": keysOf(b), "auth": w.marie.auth}); code != 204 {
		t.Fatalf("move: %d %s", code, e)
	}
	if got := holds(t, w, a, b); got != "11" {
		t.Fatalf("moved in: %s", got)
	}
	// out again: locked at once, no question
	if code, _ := move(obj{"folders": []string{locked}, "to": ""}); code != 204 {
		t.Fatal("move out")
	}
	if got := holds(t, w, a, b); got != "10" {
		t.Fatalf("moved out: %s", got)
	}

	// a file deleted on its own whose unlocked folder then goes for good
	w.marie.do("POST", "/api/trash", obj{"files": []string{a.id}})
	w.marie.do("POST", "/api/trash", obj{"folders": []string{open}})
	if code, r := w.marie.do("POST", "/api/bin/purge", obj{"folders": []string{open}}); code != 204 {
		t.Fatalf("purge: %d %s", code, r)
	}
	if got := holds(t, w, a, b); got != "00" {
		t.Fatalf("after the folder is gone: %s", got)
	}
	if code, r := w.marie.do("POST", "/api/bin/restore", obj{"files": []string{a.id}}); code != 204 {
		t.Fatalf("restore: %d %s", code, r)
	}
}

func TestUnlockedLightCopyPlays(t *testing.T) {
	w := newWorld(t, 0)
	dir := w.marie.mkFolder("")
	song := w.marie.addLocked(t, dir, "mp3", "music", 100_000)
	light, plain := fid(), bytes.Repeat([]byte("light"), 8000)
	if code, e := w.marie.startLight(song.id, light, int64(len(plain))); code != 201 {
		t.Fatalf("start light: %d %s", code, e)
	}
	w.marie.putLight(song.id, light, 0, sealPiece(t, song.key, plain, "vault/v1/light|"+song.id+"|"+light+"|0|1"))
	if code, b := w.marie.do("POST", "/api/files/"+song.id+"/light/"+light+"/finish", nil); code != 200 {
		t.Fatalf("finish light: %d %s", code, b)
	}
	if code, m := w.marie.unlock(dir, song); code != 204 {
		t.Fatalf("unlock: %d %v", code, m)
	}
	code, h, b := w.marie.get("/api/files/"+song.id+"/light/"+light+"/plain", "Range", "bytes=5-9")
	if code != 206 || string(b) != "light" || h.Get("Content-Type") != "audio/mp4" {
		t.Fatalf("light: %d %q", code, b)
	}
}
