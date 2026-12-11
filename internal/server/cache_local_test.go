package server

import "testing"

// With a plain local-folder backend the cache is never filled: a second copy on the same disk gains nothing.
func TestLocalFolderBackendSkipsCache(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	w.e.srv.cacheOnLocal = false
	f := m.addFile("", 5*mib)
	for i := 0; i < 2; i++ {
		if code, _, _ := m.get(chunkPath(f, i)); code != 200 {
			t.Fatalf("chunk %d: %d", i, code)
		}
	}
	if st := w.e.srv.cache.Stats(); st.Pieces != 0 || st.Used != 0 {
		t.Fatalf("a local backend filled the cache: %+v", st)
	}
}
