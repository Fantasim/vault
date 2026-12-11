package server

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// readFromRecorder is a ResponseWriter that also has ReadFrom, like the real connection's writer.
type readFromRecorder struct {
	*httptest.ResponseRecorder
	used bool
}

func (r *readFromRecorder) ReadFrom(src io.Reader) (int64, error) {
	r.used = true
	return io.Copy(r.ResponseRecorder.Body, src)
}

func TestStatusWriterReadFromCountsAndPassesThrough(t *testing.T) {
	// The wrapped writer has ReadFrom: io.Copy reaches it (the sendfile path) and the log still sees status and size.
	rf := &readFromRecorder{ResponseRecorder: httptest.NewRecorder()}
	sw := &statusWriter{ResponseWriter: rf}
	n, err := io.Copy(sw, io.LimitReader(strings.NewReader("hello world"), 5))
	if err != nil || n != 5 || !rf.used || sw.bytes != 5 || sw.status != http.StatusOK || rf.Body.String() != "hello" {
		t.Fatalf("n=%d err=%v used=%v bytes=%d status=%d body=%q", n, err, rf.used, sw.bytes, sw.status, rf.Body.String())
	}
	// Without ReadFrom underneath it falls back to a plain copy.
	rec := httptest.NewRecorder()
	sw = &statusWriter{ResponseWriter: rec}
	if n, err := io.Copy(sw, strings.NewReader("abc")); err != nil || n != 3 || sw.bytes != 3 || rec.Body.String() != "abc" {
		t.Fatalf("fallback: n=%d err=%v bytes=%d body=%q", n, err, sw.bytes, rec.Body.String())
	}
}

func TestChunkServedFromPooledBuffersAndCache(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 9*mib) // three chunks, the last one short
	// Every path several times over, so pooled buffers are reused between chunks of different sizes.
	for round := 0; round < 3; round++ {
		for i := 0; i < 3; i++ {
			for _, hdr := range [][]string{nil, {"X-Vault-Intent", "download"}} {
				code, _, body := m.get(chunkPath(f, i), hdr...)
				if code != 200 || !bytes.Equal(body, f.chunkBytes(i)) {
					t.Fatalf("round %d chunk %d %v: %d, %d bytes", round, i, hdr, code, len(body))
				}
			}
		}
	}
	if st := w.e.srv.cache.Stats(); st.Pieces != 3 {
		t.Fatalf("cache: %+v", st)
	}
}

func TestChunkTooLongInStorageIsRefusedAndNotCached(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 10)
	_, c, err := w.e.st.ChunkOf(context.Background(), m.me.User.ID, f.id, 0)
	if err != nil {
		t.Fatal(err)
	}
	long := append(append([]byte{}, f.chunkBytes(0)...), 'x')
	if err := w.e.srv.backend.Put(context.Background(), c.OKey, bytes.NewReader(long), int64(len(long))); err != nil {
		t.Fatal(err)
	}
	if code, _, _ := m.get(chunkPath(f, 0)); code == 200 {
		t.Fatal("an object longer than its record was served")
	}
	if st := w.e.srv.cache.Stats(); st.Pieces != 0 {
		t.Fatalf("a bad object was cached: %+v", st)
	}
}
