package server

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"vault/internal/config"
	"vault/internal/store"
)

// ---- tiny helpers for the file API tests ----

type obj = map[string]any

func decode(t testing.TB, b []byte) obj {
	t.Helper()
	var m obj
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatalf("not JSON: %v: %s", err, b)
	}
	return m
}

func (a *account) get(path string, hdr ...string) (int, http.Header, []byte) {
	return a.e.do(a.c, "GET", path, nil, hdr...)
}

// raw sends a binary body (a chunk) the way the browser does.
func (a *account) raw(method, path string, body []byte, hdr ...string) (int, []byte) {
	a.e.t.Helper()
	req, _ := http.NewRequest(method, a.e.ts.URL+path, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("X-Vault", "1")
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	resp, err := a.c.Do(req)
	if err != nil {
		a.e.t.Fatal(err)
	}
	defer resp.Body.Close()
	out, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, out
}

// fid makes a 22-character id the way the browser does.
func fid() string { return rnd(16) }

func (a *account) mkFolder(parent string) string {
	a.e.t.Helper()
	id := fid()
	code, body := a.do("POST", "/api/folders", obj{"id": id, "parent": parent, "name": rnd(48)})
	if code != 201 {
		a.e.t.Fatalf("create folder: %d %s", code, body)
	}
	return id
}

// upSpec describes a file to upload. plain is its size in plain bytes.
type upSpec struct {
	id, folder, fp, srcFp, ext, kind string
	plain                            int64
}

func newSpec(folder string, plain int64) upSpec {
	return upSpec{id: fid(), folder: folder, fp: rnd(64), ext: "txt", kind: "text", plain: plain}
}

func (u upSpec) body() obj {
	m := obj{"id": u.id, "folder": u.folder, "size": u.plain, "chunks": store.ChunkCount(u.plain), "fp": u.fp,
		"key_wrap": rnd(60), "meta": rnd(96), "ext": u.ext, "kind": u.kind}
	if u.srcFp != "" {
		m["src_fp"] = u.srcFp
	}
	return m
}

func (a *account) start(u upSpec) (int, obj) {
	a.e.t.Helper()
	code, b := a.do("POST", "/api/uploads", u.body())
	return code, decode(a.e.t, b)
}

// chunkBytes makes a chunk of the exact stored size the server expects for chunk i of the spec.
func (u upSpec) chunkBytes(i int) []byte {
	n := store.ChunkSizeCT(u.plain, store.ChunkCount(u.plain), i)
	b := make([]byte, n)
	rand.New(rand.NewSource(int64(i) + int64(len(u.id)))).Read(b)
	return b
}

func (a *account) putChunk(u upSpec, i int) int {
	a.e.t.Helper()
	code, _ := a.raw("PUT", fmt.Sprintf("/api/uploads/%s/chunks/%d", u.id, i), u.chunkBytes(i))
	return code
}

func (a *account) finish(id string) (int, obj) {
	a.e.t.Helper()
	code, b := a.do("POST", "/api/uploads/"+id+"/finish", nil)
	return code, decode(a.e.t, b)
}

// addFile uploads a whole file (start, every chunk, finish) and returns its id.
func (a *account) addFile(folder string, plain int64) upSpec {
	a.e.t.Helper()
	u := newSpec(folder, plain)
	if code, m := a.start(u); code != 201 {
		a.e.t.Fatalf("start upload: %d %v", code, m)
	}
	for i := 0; i < store.ChunkCount(plain); i++ {
		if code := a.putChunk(u, i); code != 204 {
			a.e.t.Fatalf("chunk %d: %d", i, code)
		}
	}
	if code, m := a.finish(u.id); code != 200 {
		a.e.t.Fatalf("finish: %d %v", code, m)
	}
	return u
}

// index fetches the changes since rev.
func (a *account) index(since int64) (rev int64, folders, files []obj, removedF, removedD []string) {
	a.e.t.Helper()
	code, _, b := a.get(fmt.Sprintf("/api/index?since=%d", since))
	if code != 200 {
		a.e.t.Fatalf("index: %d %s", code, b)
	}
	var out struct {
		Rev     int64 `json:"rev"`
		Folders []obj `json:"folders"`
		Files   []obj `json:"files"`
		Removed struct {
			Folders []string `json:"folders"`
			Files   []string `json:"files"`
		} `json:"removed"`
	}
	if err := json.Unmarshal(b, &out); err != nil {
		a.e.t.Fatalf("index JSON: %v", err)
	}
	return out.Rev, out.Folders, out.Files, out.Removed.Folders, out.Removed.Files
}

func ids(rows []obj) map[string]obj {
	m := map[string]obj{}
	for _, r := range rows {
		m[r["id"].(string)] = r
	}
	return m
}

// world is a server with the first account (the admin, "louis") and one member ("marie", 10 MiB of space unless
// changed with space).
type world struct {
	e     *env
	admin *account
	marie *account
	clock *testClock
}

// testClock is the server's clock in tests: real time plus an offset the test sets. It is installed before the
// first request and only ever changed through its atomic offset, so handlers still finishing never race with it.
type testClock struct {
	off   atomic.Int64
	fixed atomic.Int64 // Unix ms the clock stands still at (0 = it runs)
}

func (c *testClock) Now() time.Time {
	if ms := c.fixed.Load(); ms != 0 {
		return time.UnixMilli(ms)
	}
	return time.Now().Add(time.Duration(c.off.Load()))
}

// At stops the clock at a Unix millisecond (0 lets it run again), for checks to the exact millisecond.
func (c *testClock) At(ms int64) { c.fixed.Store(ms) }

// Set moves the clock to real time plus d.
func (c *testClock) Set(d time.Duration) { c.off.Store(int64(d)) }

func newWorld(t testing.TB, space int64, mut ...func(*config.Config)) *world {
	t.Helper()
	e := newEnv(t, mut...)
	clock := &testClock{}
	e.srv.now = clock.Now
	admin := e.register("louis", e.firstInvite())
	if space == 0 {
		space = 1 << 30
	}
	marie := e.register("marie", e.memberInvite(space))
	return &world{e: e, admin: admin, marie: marie, clock: clock}
}

type sqlTx = sql.Tx

func jsonUnmarshal(b []byte, v any) error { return json.Unmarshal(b, v) }
