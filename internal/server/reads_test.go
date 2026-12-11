package server

import (
	"bytes"
	"fmt"
	"testing"
	"time"
)

func chunkPath(f upSpec, i int) string { return fmt.Sprintf("/api/files/%s/chunks/%d", f.id, i) }

func (a *account) downloads(id string) []obj {
	a.e.t.Helper()
	code, _, b := a.get("/api/files/" + id + "/downloads")
	if code != 200 {
		a.e.t.Fatalf("downloads: %d %s", code, b)
	}
	var out []obj
	if err := jsonUnmarshal(b, &out); err != nil {
		a.e.t.Fatal(err)
	}
	return out
}

func TestReadChunkContentAndHeaders(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 5*mib)
	for i := 0; i < 2; i++ {
		code, h, body := m.get(chunkPath(f, i))
		if code != 200 || !bytes.Equal(body, f.chunkBytes(i)) {
			t.Fatalf("chunk %d: %d, %d bytes", i, code, len(body))
		}
		if h.Get("Cache-Control") != "private, max-age=31536000, immutable" || h.Get("Content-Type") != "application/octet-stream" ||
			h.Get("Content-Length") != fmt.Sprint(len(body)) {
			t.Fatalf("headers: %v", h)
		}
	}
	// a download is not cached by the browser either
	_, h, _ := m.get(chunkPath(f, 0), "X-Vault-Intent", "download")
	if h.Get("Cache-Control") != "no-store" {
		t.Fatalf("download cache header: %q", h.Get("Cache-Control"))
	}
	for _, p := range []string{chunkPath(f, 2), chunkPath(f, 99), "/api/files/" + f.id + "/chunks/x"} {
		if code, _, _ := m.get(p); code != 404 {
			t.Fatalf("%s: %d", p, code)
		}
	}
	// a file that is not finished cannot be read
	u := newSpec("", 10)
	m.start(u)
	m.putChunk(u, 0)
	if code, _, _ := m.get(chunkPath(u, 0)); code != 404 {
		t.Fatalf("unfinished file: %d", code)
	}
}

func TestCacheFilledByOpeningNotByDownloading(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	c := w.e.srv.cache
	f := m.addFile("", 9*mib) // three chunks

	// opening: first read is a miss and fills the cache, the second is a hit
	m.get(chunkPath(f, 0))
	st := c.Stats()
	if st.Pieces != 1 || st.Misses != 1 || st.Hits != 0 {
		t.Fatalf("after first open: %+v", st)
	}
	_, _, body := m.get(chunkPath(f, 0))
	st = c.Stats()
	if st.Hits != 1 || !bytes.Equal(body, f.chunkBytes(0)) {
		t.Fatalf("after second open: %+v", st)
	}
	// downloading chunks 1 and 2: served, but the cache does not grow
	for i := 1; i <= 2; i++ {
		code, _, b := m.get(chunkPath(f, i), "X-Vault-Intent", "download")
		if code != 200 || !bytes.Equal(b, f.chunkBytes(i)) {
			t.Fatalf("download chunk %d: %d", i, code)
		}
	}
	st = c.Stats()
	if st.Pieces != 1 || st.Misses != 1 {
		t.Fatalf("a download must not fill the cache or count a miss: %+v", st)
	}
	// downloading chunk 0, which is cached: served from the cache, neither a hit nor refreshed
	code, _, b := m.get(chunkPath(f, 0), "X-Vault-Intent", "download")
	if code != 200 || !bytes.Equal(b, f.chunkBytes(0)) {
		t.Fatal("download of a cached chunk")
	}
	if st2 := c.Stats(); st2.Hits != st.Hits || st2.Pieces != 1 {
		t.Fatalf("a download must not count as a hit: %+v -> %+v", st, st2)
	}
	// files over the size limit are never cached
	if err := c.SetMaxFile(1 * mib); err != nil {
		t.Fatal(err)
	}
	m.get(chunkPath(f, 1))
	m.get(chunkPath(f, 1))
	if st3 := c.Stats(); st3.Pieces != 1 {
		t.Fatalf("a file over the limit was cached: %+v", st3)
	}
	// purging the file purges its chunks from the cache
	m.do("POST", "/api/trash", obj{"files": []string{f.id}, "folders": []string{}})
	m.do("POST", "/api/bin/purge", obj{"all": true})
	if st4 := c.Stats(); st4.Pieces != 0 || st4.Used != 0 {
		t.Fatalf("cache after purge: %+v", st4)
	}
}

func TestDownloadHistoryIntent(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 9*mib) // three chunks
	if got := m.downloads(f.id); len(got) != 0 {
		t.Fatalf("history of a file never read: %v", got)
	}
	dl := func(i int, hdr ...string) {
		t.Helper()
		h := append([]string{"X-Vault-Intent", "download", "User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36",
			"X-Forwarded-For", "82.64.1.2"}, hdr...)
		if code, _, _ := m.get(chunkPath(f, i), h...); code != 200 {
			t.Fatalf("chunk %d: %d", i, code)
		}
	}
	dl(0)
	h := m.downloads(f.id)
	if len(h) != 1 || h[0]["complete"] != false || h[0]["how"] != "single" || h[0]["device"] != "Chrome on Windows" ||
		h[0]["ip"] != "82.64.1.2" || h[0]["this_device"] != true {
		t.Fatalf("after the first chunk: %v", h)
	}
	partial := h[0]["sent"].(float64)
	if partial != float64(4*mib+28) {
		t.Fatalf("sent after one chunk: %v", partial)
	}
	dl(0) // the same chunk again (a retry) is not counted twice
	dl(1)
	dl(2)
	h = m.downloads(f.id)
	if len(h) != 1 || h[0]["complete"] != true || h[0]["sent"] != h[0]["size"] {
		t.Fatalf("after all chunks: %v", h)
	}
	// a second download of the same file, as part of a folder, is a new entry
	dl(0, "X-Vault-Via", "folder")
	h = m.downloads(f.id)
	if len(h) != 2 || h[0]["how"] != "folder" || h[0]["complete"] != false || h[1]["how"] != "single" {
		t.Fatalf("second download: %v", h)
	}
	// an unknown via value counts as single
	dl(1, "X-Vault-Via", "weird")
	// reading to open (no intent) does not touch the download entries
	m.get(chunkPath(f, 0))
	if h = m.downloads(f.id); len(h) != 2 {
		t.Fatalf("opening in the page must not add entries: %v", h)
	}
	// a download idle for more than 30 minutes is over: the next chunk starts a new entry
	w.clock.Set(40 * time.Minute)
	dl(2)
	if h = m.downloads(f.id); len(h) != 3 {
		t.Fatalf("after a long pause: %v", h)
	}
}

func TestDownloadHistoryDetectsWholeFileReads(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 9*mib) // three chunks: 90 % means all of them
	m.get(chunkPath(f, 0))
	m.get(chunkPath(f, 1))
	if h := m.downloads(f.id); len(h) != 0 {
		t.Fatalf("two of three chunks is a preview: %v", h)
	}
	m.get(chunkPath(f, 2))
	h := m.downloads(f.id)
	if len(h) != 1 || h[0]["how"] != "page" || h[0]["complete"] != true {
		t.Fatalf("whole file read in the page: %v", h)
	}
	// reading again does not add another entry in the same session
	m.get(chunkPath(f, 1))
	if h = m.downloads(f.id); len(h) != 1 {
		t.Fatalf("second read: %v", h)
	}
	// a file of a single chunk is just opened: never an entry
	small := m.addFile("", 1000)
	m.get(chunkPath(small, 0))
	if h := m.downloads(small.id); len(h) != 0 {
		t.Fatalf("a single-chunk file opened in the page: %v", h)
	}
	// 24 hours later the session's memory is gone: partial reads do not add up across days
	w.clock.Set(25 * time.Hour)
	m.get(chunkPath(small, 0))
	f2 := m.addFile("", 9*mib)
	m.get(chunkPath(f2, 0))
	w.clock.Set(50 * time.Hour)
	m.get(chunkPath(f2, 1))
	m.get(chunkPath(f2, 2))
	if h := m.downloads(f2.id); len(h) != 0 {
		t.Fatalf("reads spread over more than 24 h: %v", h)
	}
}

func TestDownloadHistoryPerSessionAndTrim(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 100)
	other := w.e.signIn(m) // the same member on another device
	if other.me.SessionID == m.me.SessionID {
		t.Fatal("same session")
	}
	m.get(chunkPath(f, 0), "X-Vault-Intent", "download")
	other.get(chunkPath(f, 0), "X-Vault-Intent", "download")
	mine, theirs := m.downloads(f.id), other.downloads(f.id)
	if len(mine) != 2 || len(theirs) != 2 {
		t.Fatalf("each session starts its own entry: %d %d", len(mine), len(theirs))
	}
	count := func(rows []obj) int {
		n := 0
		for _, r := range rows {
			if r["this_device"] == true {
				n++
			}
		}
		return n
	}
	if count(mine) != 1 || count(theirs) != 1 || mine[0]["this_device"] == theirs[0]["this_device"] {
		t.Fatalf("this_device: %v / %v", mine, theirs)
	}
	// only the newest ten are kept
	for i := 0; i < 12; i++ {
		m.get(chunkPath(f, 0), "X-Vault-Intent", "download")
	}
	if rows := m.downloads(f.id); len(rows) != 10 {
		t.Fatalf("history length %d, want 10", len(rows))
	}
	// the history goes with the file
	m.do("POST", "/api/trash", obj{"files": []string{f.id}, "folders": []string{}})
	m.do("POST", "/api/bin/purge", obj{"all": true})
	var n int
	_ = w.e.st.DB().QueryRow(`SELECT COUNT(*) FROM downloads`).Scan(&n)
	if n != 0 {
		t.Fatalf("history left after purge: %d", n)
	}
	if code, _, _ := m.get("/api/files/" + f.id + "/downloads"); code != 404 {
		t.Fatalf("history of a purged file: %d", code)
	}
}

func TestSweepForgetsOldSessions(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 100)
	m.get(chunkPath(f, 0))
	w.clock.Set(30 * time.Hour)
	if n := w.e.srv.reads.Sweep(); n != 1 {
		t.Fatalf("swept %d", n)
	}
	if n := w.e.srv.reads.Sweep(); n != 0 {
		t.Fatalf("swept again %d", n)
	}
}

func (a *account) recentDownloads(query string) []obj {
	a.e.t.Helper()
	code, _, b := a.get("/api/downloads" + query)
	if code != 200 {
		a.e.t.Fatalf("recent downloads: %d %s", code, b)
	}
	var out []obj
	if err := jsonUnmarshal(b, &out); err != nil {
		a.e.t.Fatal(err)
	}
	return out
}

func TestRecentDownloadsAcrossFiles(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	if got := m.recentDownloads(""); len(got) != 0 {
		t.Fatalf("nothing downloaded yet: %v", got)
	}
	a, b := m.addFile("", 100), m.addFile("", 100)
	other := w.e.signIn(m) // the same member on another device
	m.get(chunkPath(a, 0), "X-Vault-Intent", "download")
	w.clock.Set(time.Minute)
	other.get(chunkPath(b, 0), "X-Vault-Intent", "download")
	w.clock.Set(2 * time.Minute)
	m.get(chunkPath(b, 0), "X-Vault-Intent", "download")
	got := m.recentDownloads("")
	if len(got) != 3 {
		t.Fatalf("three entries expected: %v", got)
	}
	// newest first, each with its file id, and "this device" as seen from the asking session
	wantFile := []string{b.id, b.id, a.id}
	wantThis := []bool{true, false, true}
	for i, r := range got {
		if r["file"] != wantFile[i] || r["this_device"] != wantThis[i] || r["complete"] != true || r["how"] != "single" {
			t.Fatalf("entry %d: %v", i, r)
		}
	}
	// the other device sees the same entries, with its own "this device"
	if theirs := other.recentDownloads(""); len(theirs) != 3 || theirs[0]["this_device"] != false || theirs[1]["this_device"] != true {
		t.Fatalf("from the other device: %v", theirs)
	}
	// limit: 1 to 50, brought into range
	if n := len(m.recentDownloads("?limit=2")); n != 2 {
		t.Fatalf("limit 2: %d", n)
	}
	for q, want := range map[string]int{"?limit=0": 1, "?limit=-5": 1, "?limit=500": 3, "?limit=abc": 3} { // under 1 -> 1, over 50 -> 50, not a number -> 20
		if n := len(m.recentDownloads(q)); n != want {
			t.Fatalf("%s: %d, want %d", q, n, want)
		}
	}
	for i := 0; i < 14; i++ {
		m.get(chunkPath(a, 0), "X-Vault-Intent", "download")
	}
	if n := len(m.recentDownloads("?limit=500")); n != 12 { // each file keeps only its newest 10: a has 10, b has 2
		t.Fatalf("history is capped per file: %d", n)
	}
	// a purged file takes its entries with it
	m.do("POST", "/api/trash", obj{"files": []string{b.id}, "folders": []string{}})
	m.do("POST", "/api/bin/purge", obj{"all": true})
	for _, r := range m.recentDownloads("?limit=50") {
		if r["file"] == b.id {
			t.Fatalf("entry of a purged file: %v", r)
		}
	}
}

func TestRecentDownloadsAreOwnerOnly(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	paul := w.e.register("paul", w.e.memberInvite(1<<30))
	f := m.addFile("", 100)
	m.get(chunkPath(f, 0), "X-Vault-Intent", "download")
	if got := paul.recentDownloads("?limit=50"); len(got) != 0 {
		t.Fatalf("paul sees marie's downloads: %v", got)
	}
	if code, _, _ := w.e.do(w.e.newClient(), "GET", "/api/downloads", nil); code != 401 {
		t.Fatalf("signed out: %d", code)
	}
}

// A file opened, played or watched to the end is in its own history ("page"), not in the Downloads list.
func TestRecentDownloadsLeaveOutWholeFileReads(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	song := m.addFile("", 9*mib)
	for i := 0; i < 3; i++ {
		m.get(chunkPath(song, i))
	}
	if h := m.downloads(song.id); len(h) != 1 || h[0]["how"] != "page" {
		t.Fatalf("the file's history keeps the whole read: %v", h)
	}
	if got := m.recentDownloads(""); len(got) != 0 {
		t.Fatalf("played is not downloaded: %v", got)
	}
	m.get(chunkPath(song, 0), "X-Vault-Intent", "download")
	if got := m.recentDownloads(""); len(got) != 1 || got[0]["how"] != "single" {
		t.Fatalf("a real download shows: %v", got)
	}
}
