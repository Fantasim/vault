package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"vault/internal/store"
)

// Sharing a file or a folder by link (PROTOCOL.md 4.6, 6.6). The "browser" here makes the same shapes the real one
// does (random bytes of the right sizes: the server cannot read any of it), and visitors are fresh clients with no
// cookie, each from its own address unless a test is about the address.

// sealedVal is a value sealed over pad64'd text: iv + blocks*64 + tag.
func sealedVal(blocks int) string { return rnd(28 + 64*blocks) }

type shareSpec struct {
	id, kind, root, auth string
	salt                 *string
	title, ownerWrap     string
	expires              *int64
	items                []obj
}

func newShare(kind, root string, files ...string) shareSpec {
	s := shareSpec{id: rnd(16), kind: kind, root: root, auth: rnd(32), title: sealedVal(1), ownerWrap: rnd(ownerWrapNoPw)}
	for _, f := range files {
		s.items = append(s.items, shareRow(f))
	}
	return s
}

func shareRow(file string) obj {
	return obj{"file": file, "key_wrap": rnd(shareWrapBytes), "meta": sealedVal(2)}
}

func (s shareSpec) withPassword() shareSpec {
	salt := rnd(16)
	s.salt, s.ownerWrap = &salt, rnd(ownerWrapPw)
	return s
}

func (s shareSpec) body() obj {
	b := obj{"id": s.id, "kind": s.kind, "root": s.root, "auth": s.auth, "title": s.title, "owner_wrap": s.ownerWrap, "items": s.items}
	if s.items == nil {
		b["items"] = []obj{}
	}
	if s.salt != nil {
		b["salt"] = *s.salt
	}
	if s.expires != nil {
		b["expires_at"] = *s.expires
	}
	return b
}

func (a *account) makeShare(s shareSpec) (int, obj) {
	a.e.t.Helper()
	code, b := a.do("POST", "/api/shares", s.body())
	return code, decode(a.e.t, b)
}

func (a *account) mustShare(s shareSpec) obj {
	a.e.t.Helper()
	code, m := a.makeShare(s)
	if code != 201 {
		a.e.t.Fatalf("create share: %d %v", code, m)
	}
	return m
}

func (a *account) shareState(id string) obj {
	a.e.t.Helper()
	code, _, b := a.get("/api/shares/" + id)
	if code != 200 {
		a.e.t.Fatalf("share %s: %d %s", id, code, b)
	}
	return decode(a.e.t, b)
}

// visitor is somebody with the link and no account (no cookie), from one address.
type visitor struct {
	e  *env
	c  *http.Client
	ip string
	ua string
}

func (e *env) visitor(ip string) *visitor {
	return &visitor{e: e, c: e.newClient(), ip: ip, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1"}
}

func (v *visitor) info(id string) (int, []byte) {
	code, _, b := v.e.do(v.c, "GET", "/api/s/"+id, nil, "X-Forwarded-For", v.ip, "User-Agent", v.ua)
	return code, b
}

func (v *visitor) open(id, auth string) (int, http.Header, []byte) {
	return v.e.do(v.c, "POST", "/api/s/"+id+"/open", obj{"auth": auth}, "X-Forwarded-For", v.ip, "User-Agent", v.ua)
}

type opened struct {
	Grant          string `json:"grant"`
	GrantExpiresAt int64  `json:"grant_expires_at"`
	Kind           string `json:"kind"`
	Title          string `json:"title"`
	ExpiresAt      *int64 `json:"expires_at"`
	Items          []obj  `json:"items"`
}

func (v *visitor) mustOpen(id, auth string) opened {
	v.e.t.Helper()
	code, _, b := v.open(id, auth)
	if code != 200 {
		v.e.t.Fatalf("open: %d %s", code, b)
	}
	var o opened
	if err := json.Unmarshal(b, &o); err != nil {
		v.e.t.Fatal(err)
	}
	return o
}

func (v *visitor) read(path, grant string, hdr ...string) (int, http.Header, []byte) {
	h := append([]string{"X-Forwarded-For", v.ip, "User-Agent", v.ua}, hdr...)
	if grant != "" {
		h = append(h, shareHeader, grant)
	}
	return v.e.do(v.c, "GET", path, nil, h...)
}

func shareChunk(id, file string, i int) string {
	return fmt.Sprintf("/api/s/%s/files/%s/chunks/%d", id, file, i)
}
func shareThumb(id, file string) string { return fmt.Sprintf("/api/s/%s/files/%s/thumb", id, file) }

const badShareBody = `{"error":"bad_share","message":"This link no longer works."}` + "\n"

func expectBadShare(t *testing.T, what string, code int, body []byte) {
	t.Helper()
	if code != 404 || string(body) != badShareBody {
		t.Fatalf("%s: %d %s, want the one bad_share answer", what, code, body)
	}
}

func expectRead(t *testing.T, what string, code int, body, want []byte) {
	t.Helper()
	if code != 200 || !bytes.Equal(body, want) {
		t.Fatalf("%s: %d (%d bytes), want the chunk", what, code, len(body))
	}
}

func expectNotShared(t *testing.T, what string, code int, body []byte) {
	t.Helper()
	if code != 404 || !strings.Contains(string(body), `"not_found"`) {
		t.Fatalf("%s: %d %s, want not_found", what, code, body)
	}
}

// ---- the happy paths ----

func TestShareAFileWithALink(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 5*mib) // two chunks
	if code, _ := m.raw("PUT", "/api/files/"+f.id+"/thumb", bytes.Repeat([]byte{9}, 64)); code != 204 {
		t.Fatal("thumb")
	}
	sp := newShare("file", f.id, f.id)
	exp := w.clock.Now().Add(7 * 24 * time.Hour).UnixMilli()
	sp.expires = &exp
	sh := m.mustShare(sp)
	if sh["id"] != sp.id || sh["kind"] != "file" || sh["root"] != f.id || sh["title"] != sp.title || sh["owner_wrap"] != sp.ownerWrap ||
		sh["has_password"] != false || sh["salt"] != nil || sh["expires_at"] != float64(exp) || sh["stopped_at"] != nil ||
		sh["files"] != float64(1) || sh["opens"] != float64(0) || sh["sent"] != float64(0) || sh["last_open"] != nil {
		t.Fatalf("created: %v", sh)
	}
	for _, k := range []string{"auth", "auth_hash", "auth_salt"} {
		if _, ok := sh[k]; ok {
			t.Fatalf("the share answer must not carry %s: %v", k, sh)
		}
	}

	v := w.e.visitor("198.51.100.10")
	code, b := v.info(sp.id)
	if code != 200 || string(b) != `{"kind":"file","has_password":false}`+"\n" {
		t.Fatalf("info: %d %s", code, b)
	}
	o := v.mustOpen(sp.id, sp.auth)
	if o.Kind != "file" || o.Title != sp.title || o.ExpiresAt == nil || *o.ExpiresAt != exp || len(o.Items) != 1 {
		t.Fatalf("open: %+v", o)
	}
	it := o.Items[0]
	if it["file"] != f.id || it["key_wrap"] != sp.items[0]["key_wrap"] || it["meta"] != sp.items[0]["meta"] ||
		it["size"] != float64(store.SizeCT(f.plain, 2)) || it["chunks"] != float64(2) || it["ext"] != "txt" || it["kind"] != "text" || it["thumb"] != true {
		t.Fatalf("item: %v", it)
	}
	now := w.clock.Now().UnixMilli()
	if o.GrantExpiresAt < now+59*60_000 || o.GrantExpiresAt > now+60*60_000+1000 {
		t.Fatalf("grant for an hour: %d (now %d)", o.GrantExpiresAt, now)
	}

	// The two reads: with the grant, never cached by the browser.
	for i := range 2 {
		code, h, body := v.read(shareChunk(sp.id, f.id, i), o.Grant)
		expectRead(t, fmt.Sprint("chunk ", i), code, body, f.chunkBytes(i))
		if h.Get("Cache-Control") != "no-store" || h.Get("Set-Cookie") != "" {
			t.Fatalf("headers: %v", h)
		}
	}
	code, h, body := v.read(shareThumb(sp.id, f.id), o.Grant)
	if code != 200 || !bytes.Equal(body, bytes.Repeat([]byte{9}, 64)) || h.Get("Cache-Control") != "no-store" {
		t.Fatalf("thumb: %d %v", code, h)
	}

	// The member sees it was opened, from where, and how much went out; the file's history has a "link" entry.
	st := m.shareState(sp.id)
	last, _ := st["last_open"].(obj)
	wantSent := float64(store.SizeCT(f.plain, 2) + 64)
	if st["opens"] != float64(1) || last == nil || last["device"] != "Safari on iPhone" || last["ip"] != "198.51.100.10" ||
		st["sent"] != wantSent || len(st["items"].([]any)) != 1 || len(st["opens_list"].([]any)) != 1 {
		t.Fatalf("state: %v", st)
	}
	hist := m.downloads(f.id)
	if len(hist) != 1 || hist[0]["how"] != "link" || hist[0]["complete"] != true || hist[0]["this_device"] != false ||
		hist[0]["device"] != "Safari on iPhone" || hist[0]["ip"] != "198.51.100.10" {
		t.Fatalf("history: %v", hist)
	}
	if rec := m.recentDownloads(""); len(rec) != 1 || rec[0]["how"] != "link" || rec[0]["file"] != f.id {
		t.Fatalf("recent: %v", rec)
	}
	// Listed for the member.
	code, _, lb := m.get("/api/shares")
	var list []obj
	_ = json.Unmarshal(lb, &list)
	if code != 200 || len(list) != 1 || list[0]["id"] != sp.id || list[0]["opens"] != float64(1) {
		t.Fatalf("list: %d %s", code, lb)
	}
}

func TestShareAFolderWithNestedFolders(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	top := m.mkFolder("")
	sub := m.mkFolder(top)
	deep := m.mkFolder(sub)
	a, b, c := m.addFile(top, 100), m.addFile(sub, 200), m.addFile(deep, 300)
	outside := m.addFile("", 50)
	sp := newShare("folder", top, a.id, b.id, c.id)
	if sh := m.mustShare(sp); sh["files"] != float64(3) {
		t.Fatalf("files: %v", sh)
	}
	v := w.e.visitor("198.51.100.11")
	o := v.mustOpen(sp.id, sp.auth)
	if len(o.Items) != 3 {
		t.Fatalf("items: %v", o.Items)
	}
	for _, f := range []upSpec{a, b, c} {
		code, _, body := v.read(shareChunk(sp.id, f.id, 0), o.Grant)
		expectRead(t, "file at depth", code, body, f.chunkBytes(0))
	}
	// A file of the same member that is not in the share, with a valid grant of this share: refused.
	code, _, body := v.read(shareChunk(sp.id, outside.id, 0), o.Grant)
	expectNotShared(t, "a file outside the share", code, body)
	// A chunk index that does not exist.
	code, _, body = v.read(shareChunk(sp.id, a.id, 1), o.Grant)
	expectNotShared(t, "a chunk past the end", code, body)
	if code, _, _ := v.read(fmt.Sprintf("/api/s/%s/files/%s/chunks/-1", sp.id, a.id), o.Grant); code != 404 {
		t.Fatalf("negative chunk: %d", code)
	}
}

func TestSharePasswordIsOnlyInTheProof(t *testing.T) {
	w := newWorld(t, 0)
	f := w.marie.addFile("", 10)
	sp := newShare("file", f.id, f.id).withPassword()
	sh := w.marie.mustShare(sp)
	if sh["has_password"] != true || sh["salt"] != *sp.salt {
		t.Fatalf("created: %v", sh)
	}
	v := w.e.visitor("198.51.100.12")
	code, b := v.info(sp.id)
	if code != 200 || string(b) != `{"kind":"file","has_password":true,"salt":"`+*sp.salt+`"}`+"\n" {
		t.Fatalf("info: %d %s", code, b)
	}
	// A wrong password gives a different proof: refused, with the tries left.
	code, _, b = v.open(sp.id, rnd(32))
	if code != 401 || !strings.Contains(string(b), `"bad_share_proof"`) || !strings.Contains(string(b), `"tries_left":4`) {
		t.Fatalf("wrong proof: %d %s", code, b)
	}
	v.mustOpen(sp.id, sp.auth)
	// The salt must come with an owner_wrap that holds sk || pw (64 bytes), and only then.
	sp2 := newShare("file", f.id, f.id)
	salt := rnd(16)
	sp2.salt = &salt // owner_wrap still the 32-byte size
	if code, m := w.marie.makeShare(sp2); code != 400 {
		t.Fatalf("salt with a short owner_wrap: %d %v", code, m)
	}
	sp3 := newShare("file", f.id, f.id)
	sp3.ownerWrap = rnd(ownerWrapPw) // no salt, long owner_wrap
	if code, m := w.marie.makeShare(sp3); code != 400 {
		t.Fatalf("owner_wrap with a password and no salt: %d %v", code, m)
	}
}

// ---- what every read checks ----

func TestShareReadsCheckTheShareAndTheFileEveryTime(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	top := m.mkFolder("")
	mid := m.mkFolder(top)
	elsewhere := m.mkFolder("")
	inTop, inMid := m.addFile(top, 100), m.addFile(mid, 100)
	moved, trashed, purged := m.addFile(mid, 100), m.addFile(top, 100), m.addFile(top, 100)
	sp := newShare("folder", top, inTop.id, inMid.id, moved.id, trashed.id, purged.id)
	m.mustShare(sp)
	v := w.e.visitor("198.51.100.13")
	o := v.mustOpen(sp.id, sp.auth)
	read := func(f upSpec) (int, []byte) {
		code, _, b := v.read(shareChunk(sp.id, f.id, 0), o.Grant)
		return code, b
	}
	for _, f := range []upSpec{inTop, inMid, moved, trashed, purged} {
		code, b := read(f)
		expectRead(t, "before", code, b, f.chunkBytes(0))
	}

	// Moving a file out ends its sharing at once, before the member's browser removed its row.
	m.do("POST", "/api/move", obj{"files": []string{moved.id}, "folders": []string{}, "to": elsewhere})
	code, b := read(moved)
	expectNotShared(t, "moved out", code, b)
	// Moving it back in brings it back (its row is still there).
	m.do("POST", "/api/move", obj{"files": []string{moved.id}, "folders": []string{}, "to": mid})
	code, b = read(moved)
	expectRead(t, "moved back", code, b, moved.chunkBytes(0))

	// A file in the bin: refused; restored: back.
	m.do("POST", "/api/trash", obj{"files": []string{trashed.id}, "folders": []string{}})
	code, b = read(trashed)
	expectNotShared(t, "in the bin", code, b)
	m.do("POST", "/api/bin/restore", obj{"files": []string{trashed.id}, "folders": []string{}})
	code, b = read(trashed)
	expectRead(t, "restored", code, b, trashed.chunkBytes(0))

	// Deleted for good: refused, and its row went with it.
	m.do("POST", "/api/trash", obj{"files": []string{purged.id}, "folders": []string{}})
	m.do("POST", "/api/bin/purge", obj{"files": []string{purged.id}, "folders": []string{}})
	code, b = read(purged)
	expectNotShared(t, "purged", code, b)
	if items := m.shareState(sp.id)["items"].([]any); len(items) != 4 {
		t.Fatalf("the purged file's row must go with it: %v", items)
	}

	// A folder in between in the bin: everything below it is refused, the rest still reads.
	m.do("POST", "/api/trash", obj{"files": []string{}, "folders": []string{mid}})
	code, b = read(inMid)
	expectNotShared(t, "folder in between in the bin", code, b)
	code, b = read(inTop)
	expectRead(t, "file above the trashed folder", code, b, inTop.chunkBytes(0))
	if o2 := v.mustOpen(sp.id, sp.auth); len(o2.Items) != 2 {
		t.Fatalf("open lists only what can be read: %v", o2.Items)
	}
	m.do("POST", "/api/bin/restore", obj{"files": []string{}, "folders": []string{mid}})
	code, b = read(inMid)
	expectRead(t, "folder restored", code, b, inMid.chunkBytes(0))

	// The shared folder itself in the bin: nothing reads (the share still stands), and restoring brings it all back.
	m.do("POST", "/api/trash", obj{"files": []string{}, "folders": []string{top}})
	code, b = read(inTop)
	expectNotShared(t, "shared folder in the bin", code, b)
	if o2 := v.mustOpen(sp.id, sp.auth); len(o2.Items) != 0 {
		t.Fatalf("open with the shared folder in the bin: %v", o2.Items)
	}
	m.do("POST", "/api/bin/restore", obj{"files": []string{}, "folders": []string{top}})
	code, b = read(inMid)
	expectRead(t, "shared folder restored", code, b, inMid.chunkBytes(0))

	// A folder moved out of the shared folder takes its files out of the share.
	m.do("POST", "/api/move", obj{"files": []string{}, "folders": []string{mid}, "to": elsewhere})
	code, b = read(inMid)
	expectNotShared(t, "its folder moved out", code, b)
	m.do("POST", "/api/move", obj{"files": []string{}, "folders": []string{mid}, "to": top})

	// Stopping ends every read at once, with the grant the visitor already holds.
	if code, _ := m.do("DELETE", "/api/shares/"+sp.id, nil); code != 204 {
		t.Fatal("stop")
	}
	code, b = read(inTop)
	expectBadShare(t, "stopped", code, b)
	code, _, b = v.read(shareThumb(sp.id, inTop.id), o.Grant)
	expectBadShare(t, "thumb of a stopped share", code, b)
}

func TestShareFileShareEndsWithItsFile(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	folder := m.mkFolder("")
	f := m.addFile(folder, 100)
	sp := newShare("file", f.id, f.id)
	m.mustShare(sp)
	v := w.e.visitor("198.51.100.14")
	o := v.mustOpen(sp.id, sp.auth)
	// A shared file can move anywhere: it is still the shared file.
	m.do("POST", "/api/move", obj{"files": []string{f.id}, "folders": []string{}, "to": ""})
	code, _, b := v.read(shareChunk(sp.id, f.id, 0), o.Grant)
	expectRead(t, "moved file share", code, b, f.chunkBytes(0))
	// Its folder in the bin takes it along: refused; restored: back.
	m.do("POST", "/api/move", obj{"files": []string{f.id}, "folders": []string{}, "to": folder})
	m.do("POST", "/api/trash", obj{"files": []string{}, "folders": []string{folder}})
	code, _, b = v.read(shareChunk(sp.id, f.id, 0), o.Grant)
	expectNotShared(t, "in the bin with its folder", code, b)
	m.do("POST", "/api/bin/restore", obj{"files": []string{}, "folders": []string{folder}})
	code, _, b = v.read(shareChunk(sp.id, f.id, 0), o.Grant)
	expectRead(t, "restored", code, b, f.chunkBytes(0))
	// Deleted for good: the share ends (stopped, no longer standing) and forgets its rows.
	m.do("POST", "/api/trash", obj{"files": []string{f.id}, "folders": []string{}})
	m.do("POST", "/api/bin/purge", obj{"all": true})
	code, _, b = v.read(shareChunk(sp.id, f.id, 0), o.Grant)
	expectBadShare(t, "purged shared file", code, b)
	st := m.shareState(sp.id)
	if st["stopped_at"] == nil || st["files"] != float64(1) || len(st["items"].([]any)) != 0 {
		t.Fatalf("a share of a purged file is stopped: %v", st)
	}
}

func TestShareRunsOutAtTheExactMillisecond(t *testing.T) {
	w := newWorld(t, 0)
	f := w.marie.addFile("", 100)
	sp := newShare("file", f.id, f.id)
	w.marie.mustShare(sp)
	v := w.e.visitor("198.51.100.15")
	o := v.mustOpen(sp.id, sp.auth) // a grant for an hour
	end := w.clock.Now().Add(10 * time.Minute).UnixMilli()
	if _, err := w.e.st.DB().Exec(`UPDATE shares SET expires_at = ? WHERE id = ?`, end, sp.id); err != nil {
		t.Fatal(err)
	}
	w.clock.At(end - 1)
	code, _, b := v.read(shareChunk(sp.id, f.id, 0), o.Grant)
	expectRead(t, "one millisecond before the end", code, b, f.chunkBytes(0))
	if code, _ := v.info(sp.id); code != 200 {
		t.Fatalf("info before the end: %d", code)
	}
	w.clock.At(end)
	code, _, b = v.read(shareChunk(sp.id, f.id, 0), o.Grant)
	expectBadShare(t, "at the end", code, b)
	code, _, b = v.read(shareThumb(sp.id, f.id), o.Grant)
	expectBadShare(t, "thumb at the end", code, b)
	code, b = v.info(sp.id)
	expectBadShare(t, "info at the end", code, b)
	code, _, b = v.open(sp.id, sp.auth)
	expectBadShare(t, "open at the end", code, b)
	// The member cannot add to it any more, and it is listed as ended.
	if code, b := w.marie.do("PUT", "/api/shares/"+sp.id+"/items", obj{"add": []obj{shareRow(f.id)}, "remove": []string{}}); code != 409 ||
		!strings.Contains(string(b), `"ended"`) {
		t.Fatalf("update after the end: %d %s", code, b)
	}
	w.clock.At(0)
}

func TestShareGrantIsOnlyForItsShareAndItsHour(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	paul := w.e.register("paul", w.e.memberInvite(1<<30))
	fa, fb := m.addFile("", 100), m.addFile("", 100)
	pf := paul.addFile("", 100)
	a, b := newShare("file", fa.id, fa.id), newShare("file", fb.id, fb.id)
	p := newShare("file", pf.id, pf.id)
	m.mustShare(a)
	m.mustShare(b)
	paul.mustShare(p)
	v := w.e.visitor("198.51.100.16")
	ga := v.mustOpen(a.id, a.auth).Grant
	gb := v.mustOpen(b.id, b.auth).Grant
	expectGrant := func(what string, code int, body []byte) {
		t.Helper()
		if code != 401 || !strings.Contains(string(body), `"bad_grant"`) {
			t.Fatalf("%s: %d %s", what, code, body)
		}
	}
	code, _, body := v.read(shareChunk(a.id, fa.id, 0), ga)
	expectRead(t, "own grant", code, body, fa.chunkBytes(0))
	// No grant, a forged one, one of another share (of the same member, and of another member).
	code, _, body = v.read(shareChunk(a.id, fa.id, 0), "")
	expectGrant(t.Name()+" none", code, body)
	code, _, body = v.read(shareChunk(a.id, fa.id, 0), rnd(grantSize))
	expectGrant("forged", code, body)
	code, _, body = v.read(shareChunk(a.id, fa.id, 0), gb)
	expectGrant("grant of share b on share a", code, body)
	code, _, body = v.read(shareThumb(a.id, fa.id), gb)
	expectGrant("grant of share b on a thumb of share a", code, body)
	// A file of share B through share A's address with A's grant: not in A.
	code, _, body = v.read(shareChunk(a.id, fb.id, 0), ga)
	expectNotShared(t, "a file of share b with a's grant", code, body)
	// Paul's file through marie's share: not in it either.
	code, _, body = v.read(shareChunk(a.id, pf.id, 0), ga)
	expectNotShared(t, "another member's file", code, body)
	// A grant whose time was changed no longer matches its signature; one made for another share id neither.
	raw, _ := b64u.DecodeString(ga)
	raw[7] ^= 1
	code, _, body = v.read(shareChunk(a.id, fa.id, 0), b64u.EncodeToString(raw))
	expectGrant("changed expiry", code, body)
	exp := w.clock.Now().Add(time.Hour).UnixMilli()
	code, _, body = v.read(shareChunk(a.id, fa.id, 0), w.e.srv.makeGrant(b.id, exp))
	expectGrant("signed for another id", code, body)
	// A grant signed with another server secret is worthless here.
	otherKey, err := grantKeyFrom(strings.Repeat("x", 40))
	if err != nil {
		t.Fatal(err)
	}
	other := &Server{grantKey: otherKey}
	code, _, body = v.read(shareChunk(a.id, fa.id, 0), other.makeGrant(a.id, exp))
	expectGrant("another secret", code, body)
	// Another spelling of a valid grant.
	code, _, body = v.read(shareChunk(a.id, fa.id, 0), ga+"=")
	expectGrant("padded", code, body)
	// After its hour (the share still stands), the grant is refused; a new open gives a new one.
	w.clock.Set(61 * time.Minute)
	code, _, body = v.read(shareChunk(a.id, fa.id, 0), ga)
	expectGrant("expired grant", code, body)
	g2 := v.mustOpen(a.id, a.auth).Grant
	code, _, body = v.read(shareChunk(a.id, fa.id, 0), g2)
	expectRead(t, "new grant", code, body, fa.chunkBytes(0))
	// A grant never outlives its share's end date.
	end := w.clock.Now().Add(5 * time.Minute).UnixMilli()
	_, _ = w.e.st.DB().Exec(`UPDATE shares SET expires_at = ? WHERE id = ?`, end, a.id)
	if o := v.mustOpen(a.id, a.auth); o.GrantExpiresAt != end {
		t.Fatalf("grant past the share's end: %d vs %d", o.GrantExpiresAt, end)
	}
}

func TestShareGrantFormat(t *testing.T) {
	key, err := grantKeyFrom(strings.Repeat("k", 40))
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{grantKey: key}
	g := s.makeGrant("AAAAAAAAAAAAAAAAAAAAAA", 1_700_000_000_123)
	raw, err := b64u.DecodeString(g)
	if err != nil || len(raw) != grantSize {
		t.Fatalf("grant: %q %v", g, err)
	}
	if !s.grantValid("AAAAAAAAAAAAAAAAAAAAAA", g, 1_700_000_000_122) || s.grantValid("AAAAAAAAAAAAAAAAAAAAAA", g, 1_700_000_000_123) {
		t.Fatal("a grant is valid until (not at) its expiry")
	}
	if s.grantValid("AAAAAAAAAAAAAAAAAAAAAB", g, 0) || s.grantValid("AAAAAAAAAAAAAAAAAAAAAA", "", 0) || s.grantValid("AAAAAAAAAAAAAAAAAAAAAA", "!!", 0) {
		t.Fatal("wrong share, empty or garbage grants")
	}
	// The key is HKDF of the secret, not the secret itself.
	if bytes.Equal(s.grantKey, []byte(strings.Repeat("k", 40))[:32]) || len(s.grantKey) != 32 {
		t.Fatal("grant key")
	}
}

// ---- refusals and brute force ----

func TestShareRefusalsAreAllAlike(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 100)
	stopped, expired := newShare("file", f.id, f.id), newShare("file", f.id, f.id)
	m.mustShare(stopped)
	m.mustShare(expired)
	m.do("DELETE", "/api/shares/"+stopped.id, nil)
	_, _ = w.e.st.DB().Exec(`UPDATE shares SET expires_at = ? WHERE id = ?`, w.clock.Now().UnixMilli()-1, expired.id)
	ip := 0
	next := func() *visitor { ip++; return w.e.visitor("192.0.2." + itoa(ip)) }
	cases := map[string]shareSpec{
		"unknown": {id: rnd(16), auth: rnd(32)},
		"stopped": stopped,
		"expired": expired,
	}
	for name, sp := range cases {
		code, b := next().info(sp.id)
		expectBadShare(t, name+" info", code, b)
		code, _, b = next().open(sp.id, sp.auth)
		expectBadShare(t, name+" open (right proof)", code, b)
		code, _, b = next().open(sp.id, rnd(32))
		expectBadShare(t, name+" open (wrong proof)", code, b)
	}
	for name, id := range map[string]string{"short id": rnd(8), "odd spelling": stopped.id[:21] + "B", "not base64": "**********************"} {
		code, b := next().info(id)
		expectBadShare(t, name+" info", code, b)
		code, _, b = next().open(id, rnd(32))
		expectBadShare(t, name+" open", code, b)
		code, _, b = next().read(shareChunk(id, f.id, 0), rnd(grantSize))
		expectBadShare(t, name+" read", code, b)
	}
	// Garbage proofs on a share that stands are wrong proofs (401), never a crash or a 400.
	live := newShare("file", f.id, f.id)
	m.mustShare(live)
	for _, body := range []obj{{"auth": "!!"}, {"auth": rnd(16)}, {}, {"proof": live.auth}} {
		code, _, b := w.e.do(w.e.newClient(), "POST", "/api/s/"+live.id+"/open", body, "X-Forwarded-For", "192.0.2.200")
		if code != 401 || !strings.Contains(string(b), "bad_share_proof") {
			t.Fatalf("%v: %d %s", body, code, b)
		}
	}
}

func TestShareProofGuessesLockTheAddressAndTheShare(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 100)
	sp := newShare("file", f.id, f.id).withPassword()
	m.mustShare(sp)
	// Five wrong passwords, each from another address: the share is locked for everyone, even the right proof, for
	// at most an hour, and the answer says how long.
	for i := range 5 {
		code, _, b := w.e.visitor("203.0.113."+itoa(10+i)).open(sp.id, rnd(32))
		want := fmt.Sprintf(`"tries_left":%d`, 4-i)
		if code != 401 || !strings.Contains(string(b), want) {
			t.Fatalf("guess %d: %d %s (want %s)", i, code, b, want)
		}
	}
	code, hdr, b := w.e.visitor("203.0.113.99").open(sp.id, sp.auth)
	if code != 429 || hdr.Get("Retry-After") == "" || !strings.Contains(string(b), `"slow_down"`) {
		t.Fatalf("locked share: %d %s", code, b)
	}
	if d, _ := w.e.st.LockedFor(ctx(), "share:"+sp.id); d <= 0 || d > time.Hour {
		t.Fatalf("share lock: %v", d)
	}
	// The lock is capped at an hour however many tries.
	for range 20 {
		_, _, _ = w.e.st.RecordFailure(ctx(), "share:"+sp.id, shareLockCap)
	}
	if d, _ := w.e.st.LockedFor(ctx(), "share:"+sp.id); d > time.Hour {
		t.Fatalf("share lock over an hour: %v", d)
	}
	// Another share of the same member is not locked.
	other := newShare("file", f.id, f.id)
	m.mustShare(other)
	w.e.visitor("203.0.113.98").mustOpen(other.id, other.auth)
	// Once free again, the right proof clears the share's counter.
	_ = w.e.st.ClearFailures(ctx(), "share:"+sp.id)
	for range 3 {
		w.e.visitor("203.0.113.97").open(sp.id, rnd(32))
	}
	w.e.visitor("203.0.113.96").mustOpen(sp.id, sp.auth)
	if code, _, b := w.e.visitor("203.0.113.95").open(sp.id, rnd(32)); !strings.Contains(string(b), `"tries_left":4`) {
		t.Fatalf("after a success the share counts from zero: %d %s", code, b)
	}

	// One address guessing across shares (and unknown ones) is locked, and that is the address sign-in uses.
	guesser := w.e.visitor("203.0.113.50")
	for range 5 {
		guesser.open(rnd(16), rnd(32))
	}
	code, _, b = guesser.open(other.id, other.auth)
	if code != 429 {
		t.Fatalf("locked address: %d %s", code, b)
	}
	if code, _, _ := w.e.do(w.e.newClient(), "POST", "/api/login", obj{"username": "marie", "auth": m.auth}, "X-Forwarded-For", "203.0.113.50"); code != 429 {
		t.Fatalf("sign-in from an address locked by share guesses: %d", code)
	}
	// IPv6: the /64 is one address.
	for i := range 5 {
		w.e.visitor("2001:db8:9:9::"+itoa(i+1)).open(rnd(16), rnd(32))
	}
	if code, _, _ := w.e.visitor("2001:db8:9:9::ffff").open(other.id, other.auth); code != 429 {
		t.Fatalf("the /64 must be locked: %d", code)
	}
	// Unknown shares never make a per-share counter (nobody can fill the table).
	var n int
	_ = w.e.st.DB().QueryRow(`SELECT COUNT(*) FROM auth_failures WHERE key LIKE 'share:%' AND key NOT IN (?, ?)`, "share:"+sp.id, "share:"+other.id).Scan(&n)
	if n != 0 {
		t.Fatalf("%d counters for unknown shares", n)
	}
	// Failed sign-ins count against an open from the same address too.
	for range 5 {
		w.e.do(w.e.newClient(), "POST", "/api/login", obj{"username": "nobody", "auth": rnd(32)}, "X-Forwarded-For", "203.0.113.60")
	}
	if code, _, _ := w.e.visitor("203.0.113.60").open(other.id, other.auth); code != 429 {
		t.Fatalf("open from an address locked by sign-in failures: %d", code)
	}
}

func TestSharePublicRoutesAreRateLimited(t *testing.T) {
	e := newEnv(t)
	limited := 0
	for range 40 {
		_, _, b := e.do(e.newClient(), "GET", "/api/s/"+rnd(16), nil, "X-Forwarded-For", "192.0.2.201")
		if strings.Contains(string(b), "Too many requests") {
			limited++
		}
	}
	if limited == 0 {
		t.Fatal("a burst of share lookups must hit their rate bucket")
	}
	// Reads have their own, larger bucket: a folder's thumbnails at once are fine.
	for i := range 200 {
		code, _, _ := e.do(e.newClient(), "GET", shareThumb(rnd(16), rnd(16)), nil, "X-Forwarded-For", "192.0.2.202")
		if code == 429 {
			t.Fatalf("read %d was rate limited", i)
		}
	}
}

// ---- the member's routes ----

func TestShareCreateValidates(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	paul := w.e.register("paul", w.e.memberInvite(1<<30))
	folder := m.mkFolder("")
	sub := m.mkFolder(folder)
	in, deep, out := m.addFile(folder, 10), m.addFile(sub, 10), m.addFile("", 10)
	binned := m.addFile(folder, 10)
	m.do("POST", "/api/trash", obj{"files": []string{binned.id}, "folders": []string{}})
	trashedFolder := m.mkFolder("")
	m.do("POST", "/api/trash", obj{"files": []string{}, "folders": []string{trashedFolder}})
	pending := newSpec(folder, 10)
	m.start(pending)
	pf := paul.addFile("", 10)
	now := w.clock.Now().UnixMilli()
	year := now + store.ShareMaxAhead.Milliseconds()

	mut := func(f func(s *shareSpec)) shareSpec {
		s := newShare("folder", folder, in.id, deep.id)
		f(&s)
		return s
	}
	cases := map[string]shareSpec{
		"short id":              mut(func(s *shareSpec) { s.id = rnd(8) }),
		"odd id spelling":       mut(func(s *shareSpec) { s.id = s.id[:21] + "B" }),
		"bad kind":              mut(func(s *shareSpec) { s.kind = "files" }),
		"bad root":              mut(func(s *shareSpec) { s.root = "x" }),
		"short auth":            mut(func(s *shareSpec) { s.auth = rnd(16) }),
		"short salt":            mut(func(s *shareSpec) { x := rnd(8); s.salt = &x; s.ownerWrap = rnd(ownerWrapPw) }),
		"title not sealed":      mut(func(s *shareSpec) { s.title = rnd(40) }),
		"title too long":        mut(func(s *shareSpec) { s.title = sealedVal(100) }),
		"owner_wrap size":       mut(func(s *shareSpec) { s.ownerWrap = rnd(61) }),
		"key wrap size":         mut(func(s *shareSpec) { s.items[0]["key_wrap"] = rnd(61) }),
		"meta not sealed":       mut(func(s *shareSpec) { s.items[0]["meta"] = rnd(100) }),
		"meta too long":         mut(func(s *shareSpec) { s.items[0]["meta"] = sealedVal(200) }),
		"bad file id":           mut(func(s *shareSpec) { s.items[0]["file"] = "nope" }),
		"same file twice":       mut(func(s *shareSpec) { s.items = append(s.items, shareRow(in.id)) }),
		"file outside":          mut(func(s *shareSpec) { s.items = append(s.items, shareRow(out.id)) }),
		"file in the bin":       mut(func(s *shareSpec) { s.items = append(s.items, shareRow(binned.id)) }),
		"unfinished file":       mut(func(s *shareSpec) { s.items = append(s.items, shareRow(pending.id)) }),
		"another member's file": mut(func(s *shareSpec) { s.items = append(s.items, shareRow(pf.id)) }),
		"unknown file":          mut(func(s *shareSpec) { s.items = append(s.items, shareRow(fid())) }),
		"folder in the bin":     mut(func(s *shareSpec) { s.root = trashedFolder; s.items = nil }),
		"another member's root": newShare("file", pf.id, pf.id),
		"file root in the bin":  newShare("file", binned.id, binned.id),
		"folder as a file":      newShare("file", folder),
		"file as a folder":      newShare("folder", in.id),
		"file share, other row": newShare("file", in.id, deep.id),
		"file share, two rows":  newShare("file", in.id, in.id, deep.id),
		"in the past":           mut(func(s *shareSpec) { e := now - 1; s.expires = &e }),
		"over a year":           mut(func(s *shareSpec) { e := year + 60_000; s.expires = &e }),
	}
	tooMany := newShare("folder", folder)
	for range 501 {
		tooMany.items = append(tooMany.items, shareRow(fid()))
	}
	cases["501 rows"] = tooMany
	for name, s := range cases {
		if code, b := m.makeShare(s); code != 400 {
			t.Errorf("%s: %d %v", name, code, b)
		}
	}
	var n int
	_ = w.e.st.DB().QueryRow(`SELECT COUNT(*) FROM shares`).Scan(&n)
	if n != 0 {
		t.Fatalf("refused shares left %d rows", n)
	}
	// Valid: a year ahead exactly, and an empty folder share.
	ok := newShare("folder", folder, in.id, deep.id)
	e := w.clock.Now().UnixMilli() + store.ShareMaxAhead.Milliseconds() - 1000
	ok.expires = &e
	m.mustShare(ok)
	m.mustShare(newShare("folder", sub))
	// The id is taken (also by another member's attempt).
	if code, b := paul.makeShare(newShare("file", pf.id, pf.id).withID(ok.id)); code != 409 || b["error"] != "exists" {
		t.Fatalf("taken id: %d %v", code, b)
	}
	// Not JSON / too big.
	code, b := m.raw("POST", "/api/shares", []byte("{"))
	if code != 415 && code != 400 {
		t.Fatalf("not JSON: %d %s", code, b)
	}
}

func (s shareSpec) withID(id string) shareSpec { s.id = id; return s }

func TestShareLimits(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 10)
	// 200 shares that stand: the 201st is refused; a stopped or run-out one frees a place.
	db := w.e.st.DB()
	uid := m.me.User.ID
	now := w.clock.Now().UnixMilli()
	for i := range store.ShareMaxStanding {
		if _, err := db.Exec(`INSERT INTO shares (id, user_id, kind, root, auth_salt, auth_hash, title, owner_wrap, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
			rnd(16), uid, "file", f.id, []byte{1}, []byte{1}, "t", "w", now+int64(i)); err != nil {
			t.Fatal(err)
		}
	}
	code, b := m.makeShare(newShare("file", f.id, f.id))
	if code != 409 || b["error"] != "too_many" {
		t.Fatalf("201st: %d %v", code, b)
	}
	_, _ = db.Exec(`UPDATE shares SET stopped_at = ? WHERE id IN (SELECT id FROM shares LIMIT 1)`, now)
	m.mustShare(newShare("file", f.id, f.id))
	if code, _ := m.makeShare(newShare("file", f.id, f.id)); code != 409 {
		t.Fatal("full again")
	}
	_, _ = db.Exec(`UPDATE shares SET expires_at = ? WHERE id IN (SELECT id FROM shares WHERE stopped_at IS NULL LIMIT 1)`, now-1)
	m.mustShare(newShare("file", f.id, f.id))
	// Another member is not affected.
	paul := w.e.register("paul", w.e.memberInvite(1<<30))
	pf := paul.addFile("", 10)
	paul.mustShare(newShare("file", pf.id, pf.id))

	// 20 000 rows in one share: one more is refused.
	folder := paul.mkFolder("")
	big := newShare("folder", folder)
	paul.mustShare(big)
	pid := paul.me.User.ID
	tx, _ := db.Begin()
	for i := range store.ShareMaxItems {
		id := fmt.Sprintf("f%021d", i)
		if _, err := tx.Exec(`INSERT INTO files (id, user_id, folder, size_plain, size_ct, chunks, meta, key_wrap, fp, state, created_at, updated_at, rev)
			VALUES (?,?,?,1,29,1,'m','k',?,'ready',0,0,0)`, id, pid, folder, "fp"+id); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(`INSERT INTO share_items (share_id, file_id, key_wrap, meta) VALUES (?,?,?,?)`, big.id, id, "k", "m"); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	extra := paul.addFile(folder, 10)
	code, rb := paul.do("PUT", "/api/shares/"+big.id+"/items", obj{"add": []obj{shareRow(extra.id)}, "remove": []string{}})
	if code != 409 || !strings.Contains(string(rb), "too_many") {
		t.Fatalf("20 001st row: %d %s", code, rb)
	}
	// Removing one makes room in the same call.
	code, rb = paul.do("PUT", "/api/shares/"+big.id+"/items", obj{"add": []obj{shareRow(extra.id)}, "remove": []string{fmt.Sprintf("f%021d", 0)}})
	if code != 204 {
		t.Fatalf("swap: %d %s", code, rb)
	}
	// A shared folder of 20 000 files opens (the visitor gets the whole list).
	o := w.e.visitor("198.51.100.30").mustOpen(big.id, big.auth)
	if len(o.Items) != store.ShareMaxItems {
		t.Fatalf("open of a big share: %d items", len(o.Items))
	}
}

func TestShareUpdateItems(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	folder := m.mkFolder("")
	a, b, c := m.addFile(folder, 10), m.addFile(folder, 10), m.addFile(folder, 10)
	out := m.addFile("", 10)
	sp := newShare("folder", folder, a.id)
	m.mustShare(sp)
	put := func(body obj) (int, []byte) { return m.do("PUT", "/api/shares/"+sp.id+"/items", body) }
	rowB, rowC := shareRow(b.id), shareRow(c.id)
	if code, body := put(obj{"add": []obj{rowB, rowC}, "remove": []string{}}); code != 204 {
		t.Fatalf("add: %d %s", code, body)
	}
	if items := m.shareState(sp.id)["items"].([]any); len(items) != 3 {
		t.Fatalf("items after add: %v", items)
	}
	// A renamed file gets a fresh row; removing a row; a new title.
	newMeta := sealedVal(3)
	title := sealedVal(2)
	if code, body := put(obj{"add": []obj{{"file": b.id, "key_wrap": rowB["key_wrap"], "meta": newMeta}}, "remove": []string{c.id, fid()}, "title": title}); code != 204 {
		t.Fatalf("replace/remove: %d %s", code, body)
	}
	st := m.shareState(sp.id)
	if len(st["items"].([]any)) != 2 || st["title"] != title {
		t.Fatalf("after update: %v", st)
	}
	o := w.e.visitor("198.51.100.20").mustOpen(sp.id, sp.auth)
	for _, it := range o.Items {
		if it["file"] == b.id && it["meta"] != newMeta {
			t.Fatalf("the visitor sees the fresh row: %v", it)
		}
	}
	if o.Title != title {
		t.Fatal("title")
	}
	// Same checks as at creation.
	for name, body := range map[string]obj{
		"outside":    {"add": []obj{shareRow(out.id)}, "remove": []string{}},
		"bad remove": {"add": []obj{}, "remove": []string{"x"}},
		"bad title":  {"add": []obj{}, "remove": []string{}, "title": rnd(40)},
		"bad wrap":   {"add": []obj{{"file": a.id, "key_wrap": rnd(10), "meta": sealedVal(1)}}, "remove": []string{}},
		"501 removes": {"add": []obj{}, "remove": func() []string {
			s := make([]string, 501)
			for i := range s {
				s[i] = fid()
			}
			return s
		}()},
	} {
		if code, body := put(body); code != 400 {
			t.Errorf("%s: %d %s", name, code, body)
		}
	}
	// Stopped: no more changes.
	m.do("DELETE", "/api/shares/"+sp.id, nil)
	if code, body := put(obj{"add": []obj{shareRow(c.id)}, "remove": []string{}}); code != 409 || !strings.Contains(string(body), `"ended"`) {
		t.Fatalf("after stop: %d %s", code, body)
	}
}

func TestShareStopForgetsTheRowsAtOnce(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	folder := m.mkFolder("")
	a, b := m.addFile(folder, 10), m.addFile(folder, 10)
	sp := newShare("folder", folder, a.id, b.id)
	m.mustShare(sp)
	v := w.e.visitor("198.51.100.21")
	o := v.mustOpen(sp.id, sp.auth)
	if code, _ := m.do("DELETE", "/api/shares/"+sp.id, nil); code != 204 {
		t.Fatal("stop")
	}
	var rows int
	_ = w.e.st.DB().QueryRow(`SELECT COUNT(*) FROM share_items WHERE share_id = ?`, sp.id).Scan(&rows)
	if rows != 0 {
		t.Fatalf("a stopped share keeps %d rows of keys", rows)
	}
	st := m.shareState(sp.id)
	if st["stopped_at"] == nil || st["files"] != float64(2) {
		t.Fatalf("stopped state: %v", st)
	}
	code, _, body := v.read(shareChunk(sp.id, a.id, 0), o.Grant)
	expectBadShare(t, "read after stop", code, body)
	code, body = v.info(sp.id)
	expectBadShare(t, "info after stop", code, body)
	// Stopping again is fine and changes nothing.
	stoppedAt := st["stopped_at"]
	w.clock.Set(time.Minute)
	if code, _ := m.do("DELETE", "/api/shares/"+sp.id, nil); code != 204 {
		t.Fatal("stop again")
	}
	if m.shareState(sp.id)["stopped_at"] != stoppedAt {
		t.Fatal("a second stop moved the time")
	}
}

func TestShareMembersSeeAndChangeOnlyTheirOwn(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	paul := w.e.register("paul", w.e.memberInvite(1<<30))
	folder := m.mkFolder("")
	f := m.addFile(folder, 10)
	pf := paul.addFile("", 10)
	sp := newShare("folder", folder, f.id)
	m.mustShare(sp)
	for _, c := range []struct {
		method, path string
		body         any
	}{
		{"GET", "/api/shares/" + sp.id, nil},
		{"PUT", "/api/shares/" + sp.id + "/items", obj{"add": []obj{shareRow(pf.id)}, "remove": []string{}}},
		{"PUT", "/api/shares/" + sp.id + "/items", obj{"add": []obj{}, "remove": []string{f.id}}},
		{"DELETE", "/api/shares/" + sp.id, nil},
	} {
		if code, b := paul.do(c.method, c.path, c.body); code != 404 {
			t.Errorf("paul %s %s: %d %s", c.method, c.path, code, b)
		}
	}
	if code, _, b := paul.get("/api/shares"); code != 200 || string(b) != "[]\n" {
		t.Fatalf("paul's list: %d %s", code, b)
	}
	// Paul cannot make a share of marie's folder or file either.
	if code, _ := paul.makeShare(newShare("folder", folder)); code != 400 {
		t.Fatal("paul shares marie's folder")
	}
	if code, _ := paul.makeShare(newShare("file", f.id, f.id)); code != 400 {
		t.Fatal("paul shares marie's file")
	}
	st := m.shareState(sp.id)
	if st["stopped_at"] != nil || len(st["items"].([]any)) != 1 {
		t.Fatalf("marie's share was changed: %v", st)
	}
	// Without a session, the member's routes say so.
	anon := w.e.newClient()
	for _, c := range []struct{ method, path string }{
		{"POST", "/api/shares"}, {"GET", "/api/shares"}, {"GET", "/api/shares/" + sp.id},
		{"PUT", "/api/shares/" + sp.id + "/items"}, {"DELETE", "/api/shares/" + sp.id},
	} {
		if code, _, b := w.e.do(anon, c.method, c.path, obj{}); code != 401 || !strings.Contains(string(b), "signed_out") {
			t.Errorf("signed out %s %s: %d %s", c.method, c.path, code, b)
		}
	}
}

func TestShareWorksForAPausedMember(t *testing.T) {
	w := newWorld(t, 0)
	f := w.marie.addFile("", 10)
	if err := w.e.st.SetDisabled(ctx(), w.marie.me.User.ID, true); err != nil {
		t.Fatal(err)
	}
	sp := newShare("file", f.id, f.id)
	w.marie.mustShare(sp)
	o := w.e.visitor("198.51.100.22").mustOpen(sp.id, sp.auth)
	code, _, b := w.e.visitor("198.51.100.22").read(shareChunk(sp.id, f.id, 0), o.Grant)
	expectRead(t, "paused member's share", code, b, f.chunkBytes(0))
}

func TestShareListKeepsEndedOnesForThirtyDays(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 10)
	standing, stopped, ran, old := newShare("file", f.id, f.id), newShare("file", f.id, f.id), newShare("file", f.id, f.id), newShare("file", f.id, f.id)
	for _, s := range []shareSpec{standing, stopped, ran, old} {
		m.mustShare(s)
	}
	db := w.e.st.DB()
	now := w.clock.Now().UnixMilli()
	m.do("DELETE", "/api/shares/"+stopped.id, nil)
	_, _ = db.Exec(`UPDATE shares SET expires_at = ? WHERE id = ?`, now-1000, ran.id)
	_, _ = db.Exec(`UPDATE shares SET stopped_at = ?, ended_files = 1 WHERE id = ?`, now-store.ShareKeepEnded.Milliseconds()-1000, old.id)
	listIDs := func() []string {
		_, _, b := m.get("/api/shares")
		var l []obj
		_ = json.Unmarshal(b, &l)
		var out []string
		for _, s := range l {
			out = append(out, s["id"].(string))
		}
		return out
	}
	if got := listIDs(); !sameSet(got, []string{standing.id, stopped.id, ran.id}) {
		t.Fatalf("list: %v", got)
	}
	// The job: the run-out share forgets its rows, the old one goes for good (its opens with it).
	w.e.visitor("198.51.100.23").mustOpen(standing.id, standing.auth)
	n, err := w.e.srv.EndShares(ctx())
	if err != nil || n != 1 {
		t.Fatalf("end shares: %d %v", n, err)
	}
	var rows, count int
	_ = db.QueryRow(`SELECT COUNT(*) FROM share_items WHERE share_id = ?`, ran.id).Scan(&rows)
	_ = db.QueryRow(`SELECT COUNT(*) FROM shares WHERE id = ?`, old.id).Scan(&count)
	if rows != 0 || count != 0 {
		t.Fatalf("after the job: %d rows of the run-out share, old share %d", rows, count)
	}
	if st := m.shareState(ran.id); st["files"] != float64(1) {
		t.Fatalf("a run-out share keeps its count: %v", st)
	}
	if st := m.shareState(standing.id); st["files"] != float64(1) || st["opens"] != float64(1) {
		t.Fatalf("the standing share is untouched: %v", st)
	}
	// 30 days later the stopped and run-out ones go too.
	w.clock.Set(store.ShareKeepEnded + time.Hour)
	if n, _ := w.e.srv.EndShares(ctx()); n != 2 {
		t.Fatalf("second run: %d", n)
	}
	if got := listIDs(); !sameSet(got, []string{standing.id}) {
		t.Fatalf("list a month later: %v", got)
	}
}

func TestShareDownloadHistoryIsOneEntryPerGrantAndFile(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 9*mib) // three chunks
	small := m.addFile("", 10)
	folder := m.mkFolder("")
	m.do("POST", "/api/move", obj{"files": []string{f.id, small.id}, "folders": []string{}, "to": folder})
	sp := newShare("folder", folder, f.id, small.id)
	m.mustShare(sp)
	v := w.e.visitor("198.51.100.24")
	g := v.mustOpen(sp.id, sp.auth).Grant
	// Opening one chunk of a big file in the page: no entry yet; the whole file: one entry.
	v.read(shareChunk(sp.id, f.id, 0), g)
	if h := m.downloads(f.id); len(h) != 0 {
		t.Fatalf("one chunk viewed: %v", h)
	}
	v.read(shareChunk(sp.id, f.id, 1), g)
	v.read(shareChunk(sp.id, f.id, 2), g)
	h := m.downloads(f.id)
	if len(h) != 1 || h[0]["how"] != "link" || h[0]["complete"] != true {
		t.Fatalf("whole file read: %v", h)
	}
	// Saving it with the same grant updates that entry, it does not add one.
	for i := range 3 {
		v.read(shareChunk(sp.id, f.id, i), g, "X-Vault-Intent", "download")
	}
	if h := m.downloads(f.id); len(h) != 1 {
		t.Fatalf("same grant, same file: %v", h)
	}
	// A one-chunk file shown in the page first (no entry), then saved: the save writes its entry at once.
	v.read(shareChunk(sp.id, small.id, 0), g)
	if h := m.downloads(small.id); len(h) != 0 {
		t.Fatalf("shown in the page only: %v", h)
	}
	v.read(shareChunk(sp.id, small.id, 0), g, "X-Vault-Intent", "download")
	if h := m.downloads(small.id); len(h) != 1 || h[0]["how"] != "link" || h[0]["complete"] != true {
		t.Fatalf("save: %v", h)
	}
	// A new grant (the next hour, or another visitor) is a new entry.
	g2 := w.e.visitor("198.51.100.25").mustOpen(sp.id, sp.auth).Grant
	w.e.visitor("198.51.100.25").read(shareChunk(sp.id, small.id, 0), g2, "X-Vault-Intent", "download")
	if h := m.downloads(small.id); len(h) != 2 || h[0]["ip"] != "198.51.100.25" {
		t.Fatalf("second grant: %v", h)
	}
	// The share counts every byte it sent.
	st := m.shareState(sp.id)
	want := 2*store.SizeCT(9*mib, 3) + 3*store.SizeCT(10, 1)
	if st["sent"] != float64(want) || st["opens"] != float64(2) {
		t.Fatalf("figures: sent %v (want %d), opens %v", st["sent"], want, st["opens"])
	}
}

func TestShareReadsUseTheCacheLikeAMember(t *testing.T) {
	w := newWorld(t, 0)
	c := w.e.srv.cache
	f := w.marie.addFile("", 9*mib)
	sp := newShare("file", f.id, f.id)
	w.marie.mustShare(sp)
	v := w.e.visitor("198.51.100.26")
	g := v.mustOpen(sp.id, sp.auth).Grant
	v.read(shareChunk(sp.id, f.id, 0), g)
	if st := c.Stats(); st.Pieces != 1 || st.Misses != 1 {
		t.Fatalf("opening fills the cache: %+v", st)
	}
	v.read(shareChunk(sp.id, f.id, 1), g, "X-Vault-Intent", "download")
	if st := c.Stats(); st.Pieces != 1 {
		t.Fatalf("saving does not: %+v", st)
	}
}

func TestSharePublicRoutesNeverTouchCookies(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 10)
	sp := newShare("file", f.id, f.id)
	m.mustShare(sp)
	// Asked by a browser that is signed in (as marie, or as paul): no cookie is set, and the session gives nothing.
	paul := w.e.register("paul", w.e.memberInvite(1<<30))
	for _, a := range []*account{m, paul} {
		for _, req := range []struct{ method, path string }{{"GET", "/api/s/" + sp.id}, {"POST", "/api/s/" + sp.id + "/open"}} {
			code, hdr, b := w.e.do(a.c, req.method, req.path, obj{"auth": sp.auth}, "X-Forwarded-For", "198.51.100.27")
			if code != 200 || len(hdr.Values("Set-Cookie")) != 0 {
				t.Fatalf("%s %s as %s: %d %v %s", req.method, req.path, a.name, code, hdr.Values("Set-Cookie"), b)
			}
		}
		// A member's session is no grant.
		code, hdr, b := w.e.do(a.c, "GET", shareChunk(sp.id, f.id, 0), nil)
		if code != 401 || len(hdr.Values("Set-Cookie")) != 0 || !strings.Contains(string(b), "bad_grant") {
			t.Fatalf("session as a grant (%s): %d %s", a.name, code, b)
		}
	}
	// The open needs the CSRF header like every POST.
	req, _ := http.NewRequest("POST", w.e.ts.URL+"/api/s/"+sp.id+"/open", strings.NewReader(`{"auth":"`+sp.auth+`"}`))
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 403 {
		t.Fatalf("open without X-Vault: %d", resp.StatusCode)
	}
	// No CORS: nothing allows another site to read an answer.
	code, hdr, _ := w.e.do(w.e.newClient(), "GET", "/api/s/"+sp.id, nil, "Origin", "https://evil.example")
	if code != 200 || hdr.Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("CORS: %v", hdr)
	}
}

func TestSharePageIsTheAppShell(t *testing.T) {
	e := newEnv(t)
	id := rnd(16)
	code, hdr, b := e.do(e.newClient(), "GET", "/s/"+id, nil)
	if code != 200 || !strings.Contains(string(b), "<title>Vault</title>") || hdr.Get("Cache-Control") != "no-cache" ||
		hdr.Get("Referrer-Policy") != "no-referrer" || len(hdr.Values("Set-Cookie")) != 0 || hdr.Get("Vary") == "Cookie" {
		t.Fatalf("/s/<id>: %d %v", code, hdr)
	}
}

func TestShareLogsHoldNoSecrets(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 10)
	sp := newShare("file", f.id, f.id).withPassword()
	m.mustShare(sp)
	v := w.e.visitor("198.51.100.28")
	v.info(sp.id)
	v.open(sp.id, rnd(32))
	o := v.mustOpen(sp.id, sp.auth)
	v.read(shareChunk(sp.id, f.id, 0), o.Grant)
	v.read(shareThumb(sp.id, f.id), o.Grant)
	v.read(shareChunk(sp.id, f.id, 0), rnd(grantSize))
	w.e.do(w.e.newClient(), "GET", "/s/"+sp.id, nil)
	m.do("PUT", "/api/shares/"+sp.id+"/items", obj{"add": []obj{shareRow(f.id)}, "remove": []string{}})
	m.get("/api/shares/" + sp.id)
	m.do("DELETE", "/api/shares/"+sp.id, nil)
	logs := w.e.logs.String()
	for _, leak := range []string{sp.id, sp.auth, *sp.salt, sp.title, sp.ownerWrap, sp.items[0]["key_wrap"].(string), sp.items[0]["meta"].(string), o.Grant} {
		if strings.Contains(logs, leak) {
			t.Fatalf("logs leak %q", leak)
		}
	}
	for _, want := range []string{"path=/api/s/…", "path=/s/…", `kind=share`, "path=/api/shares/…"} {
		if !strings.Contains(logs, want) {
			t.Fatalf("expected %q in the log:\n%s", want, logs)
		}
	}
	if logPath("/api/s/"+sp.id+"/open") != "/api/s/…" || logPath("/s/"+sp.id) != "/s/…" || logPath("/api/shares/"+sp.id+"/items") != "/api/shares/…" ||
		logPath("/api/shares") != "/api/shares" || logPath("/api/state") != "/api/state" {
		t.Fatal("logPath")
	}
}

func TestAdminRoutesShowNothingOfShares(t *testing.T) {
	w := newWorld(t, 0)
	f := w.marie.addFile("", 10)
	sp := newShare("file", f.id, f.id).withPassword()
	w.marie.mustShare(sp)
	w.e.visitor("198.51.100.29").mustOpen(sp.id, sp.auth)
	for _, p := range []string{"/api/admin/overview", "/api/admin/users", "/api/admin/invites", "/api/admin/cache"} {
		code, _, b := w.admin.get(p)
		if code != 200 {
			t.Fatalf("%s: %d", p, code)
		}
		for _, leak := range []string{sp.id, sp.title, sp.ownerWrap, *sp.salt, sp.items[0]["key_wrap"].(string), sp.items[0]["meta"].(string)} {
			if strings.Contains(string(b), leak) {
				t.Fatalf("%s shows a share's %q", p, leak)
			}
		}
	}
	// The admin cannot see a member's shares through the member routes either.
	if code, _, _ := w.admin.get("/api/shares/" + sp.id); code != 404 {
		t.Fatalf("admin reads marie's share: %d", code)
	}
}

// The store keeps its own rules (trashing a folder takes its files along, a stop forgets the rows, a file share only
// takes its own file), which would hide a gap in the read check. PROTOCOL.md 4.6 asks for the check "whatever rows
// exist": here the rows are put in states the routes never make, and every read must still be refused.
func TestShareReadCheckHoldsWhateverRowsExist(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	paul := w.e.register("paul", w.e.memberInvite(1<<30))
	db := w.e.st.DB()
	top := m.mkFolder("")
	mid := m.mkFolder(top)
	inMid, other := m.addFile(mid, 100), m.addFile("", 100)
	pf := paul.addFile("", 100)
	sp := newShare("folder", top, inMid.id)
	m.mustShare(sp)
	fs := newShare("file", inMid.id, inMid.id)
	m.mustShare(fs)
	v := w.e.visitor("198.51.100.40")
	g := v.mustOpen(sp.id, sp.auth).Grant
	gf := v.mustOpen(fs.id, fs.auth).Grant
	read := func(id, file, grant string) (int, []byte) {
		code, _, b := v.read(shareChunk(id, file, 0), grant)
		return code, b
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	code, b := read(sp.id, inMid.id, g)
	expectRead(t, "before", code, b, inMid.chunkBytes(0))

	// A folder in between in the bin while the file below it is not.
	exec(`UPDATE folders SET deleted_at = 1 WHERE id = ?`, mid)
	code, b = read(sp.id, inMid.id, g)
	expectNotShared(t, "folder in between in the bin, file not", code, b)
	exec(`UPDATE folders SET deleted_at = NULL WHERE id = ?`, mid)
	// The shared folder itself in the bin while what is below it is not.
	exec(`UPDATE folders SET deleted_at = 1 WHERE id = ?`, top)
	code, b = read(sp.id, inMid.id, g)
	expectNotShared(t, "shared folder in the bin, file not", code, b)
	if o := v.mustOpen(sp.id, sp.auth); len(o.Items) != 0 {
		t.Fatalf("open lists files under a shared folder in the bin: %v", o.Items)
	}
	exec(`UPDATE folders SET deleted_at = NULL WHERE id = ?`, top)
	// The shared folder gone altogether.
	exec(`UPDATE folders SET user_id = ? WHERE id = ?`, paul.me.User.ID, top)
	code, b = read(sp.id, inMid.id, g)
	expectNotShared(t, "shared folder of another member", code, b)
	exec(`UPDATE folders SET user_id = ? WHERE id = ?`, m.me.User.ID, top)

	// A row for a file that is not under the shared folder, one for another member's file, one for an unfinished file.
	pending := newSpec(mid, 10)
	m.start(pending)
	m.putChunk(pending, 0)
	for _, f := range []string{other.id, pf.id, pending.id} {
		exec(`INSERT INTO share_items (share_id, file_id, key_wrap, meta) VALUES (?,?,?,?)`, sp.id, f, "k", "m")
		code, b = read(sp.id, f, g)
		expectNotShared(t, "row the routes would refuse ("+f+")", code, b)
	}
	exec(`UPDATE files SET folder = ? WHERE id = ?`, mid, pf.id) // even placed in marie's folder
	code, b = read(sp.id, pf.id, g)
	expectNotShared(t, "another member's file in the shared folder", code, b)
	if o := v.mustOpen(sp.id, sp.auth); len(o.Items) != 1 {
		t.Fatalf("open lists rows the routes would refuse: %v", o.Items)
	}
	// A file share with a row for another file.
	exec(`INSERT INTO share_items (share_id, file_id, key_wrap, meta) VALUES (?,?,?,?)`, fs.id, other.id, "k", "m")
	code, b = read(fs.id, other.id, gf)
	expectNotShared(t, "file share, another file", code, b)
	if o := v.mustOpen(fs.id, fs.auth); len(o.Items) != 1 {
		t.Fatalf("file share lists another file: %v", o.Items)
	}

	// A stopped share whose rows are still there.
	exec(`UPDATE shares SET stopped_at = 1 WHERE id = ?`, sp.id)
	code, b = read(sp.id, inMid.id, g)
	expectBadShare(t, "stopped, rows kept", code, b)
	exec(`UPDATE shares SET stopped_at = NULL WHERE id = ?`, sp.id)
	// A share whose member is someone else than the file's (rows moved under another member's share).
	exec(`UPDATE shares SET user_id = ? WHERE id = ?`, paul.me.User.ID, sp.id)
	code, b = read(sp.id, inMid.id, g)
	expectNotShared(t, "share and file of different members", code, b)
	exec(`UPDATE shares SET user_id = ? WHERE id = ?`, m.me.User.ID, sp.id)

	// A cycle in the folder tree (Move refuses one; the walk must still end and refuse).
	a, c := m.mkFolder(""), m.mkFolder("")
	inA := m.addFile(a, 10)
	exec(`UPDATE folders SET parent = ? WHERE id = ?`, c, a)
	exec(`UPDATE folders SET parent = ? WHERE id = ?`, a, c)
	exec(`INSERT INTO share_items (share_id, file_id, key_wrap, meta) VALUES (?,?,?,?)`, sp.id, inA.id, "k", "m")
	done := make(chan struct{})
	go func() {
		code, b = read(sp.id, inA.id, g)
		close(done)
	}()
	select {
	case <-done:
		expectNotShared(t, "file in a folder cycle", code, b)
	case <-time.After(10 * time.Second):
		t.Fatal("the read check loops on a folder cycle")
	}
	// A very deep chain still reads (the depth guard is far above any real tree).
	parent := top
	for range 60 {
		parent = m.mkFolder(parent)
	}
	deep := m.addFile(parent, 10)
	m.do("PUT", "/api/shares/"+sp.id+"/items", obj{"add": []obj{shareRow(deep.id)}, "remove": []string{}})
	code, b = read(sp.id, deep.id, g)
	expectRead(t, "61 levels down", code, b, deep.chunkBytes(0))
	// Everything that was fine before still is.
	code, b = read(sp.id, inMid.id, g)
	expectRead(t, "after all that", code, b, inMid.chunkBytes(0))
}
