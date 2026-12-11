package server

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"vault/internal/store"
)

func (s *Server) registerThumbRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/files/{id}/thumb", s.authed(s.handleThumbGet))
	mux.HandleFunc("PUT /api/files/{id}/thumb", s.authed(s.handleThumbPut))
}

// thumbPath is where a file's locked thumbnail lives: thumbs/ab/<hex>, named by a hash of the id so ids never reach
// the file system as names.
func (s *Server) thumbPath(id string) string {
	h := sha256.Sum256([]byte(id))
	name := hex.EncodeToString(h[:16])
	return filepath.Join(s.thumbsDir, name[:2], name)
}

func (s *Server) handleThumbGet(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	id := r.PathValue("id")
	if !validID(id) {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	f, err := s.st.FileByID(r.Context(), sess.UserID, id)
	if err != nil || !f.Thumb {
		apiError(w, http.StatusNotFound, "not_found", "No thumbnail.")
		return
	}
	s.sendThumb(w, r, id, "private, max-age=31536000, immutable")
}

// sendThumb sends a file's locked thumbnail with the given cache policy and returns the bytes that went out (0 and a
// 404 when there is none on disk).
func (s *Server) sendThumb(w http.ResponseWriter, r *http.Request, id, cacheControl string) int64 {
	fh, err := os.Open(s.thumbPath(id))
	if err != nil {
		apiError(w, http.StatusNotFound, "not_found", "No thumbnail.")
		return 0
	}
	defer fh.Close()
	fi, err := fh.Stat()
	if err != nil {
		s.internal(w, r, "stat thumbnail", err)
		return 0
	}
	h := w.Header()
	h.Set("Content-Type", "application/octet-stream")
	h.Set("Content-Length", fmt.Sprint(fi.Size()))
	h.Set("Cache-Control", cacheControl)
	n, _ := io.Copy(w, fh)
	return n
}

func (s *Server) handleThumbPut(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	id := r.PathValue("id")
	if !validID(id) {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	if _, err := s.st.FileByID(r.Context(), sess.UserID, id); err != nil {
		apiError(w, http.StatusNotFound, "not_found", "That file is not there any more.")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxThumbBytes))
	if err != nil {
		apiError(w, http.StatusRequestEntityTooLarge, "too_big", "That thumbnail is too big.")
		return
	}
	if len(body) < 29 { // iv (12) + tag (16) + at least one byte
		apiError(w, http.StatusBadRequest, "bad_request", "That thumbnail is empty.")
		return
	}
	p := s.thumbPath(id)
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		s.internal(w, r, "thumbnail folder", err)
		return
	}
	tmp, err := os.CreateTemp(filepath.Dir(p), ".tmp-*")
	if err != nil {
		s.internal(w, r, "thumbnail temp file", err)
		return
	}
	_, werr := tmp.Write(body)
	cerr := tmp.Close()
	if werr != nil || cerr != nil {
		_ = os.Remove(tmp.Name())
		s.internal(w, r, "write thumbnail", errors.Join(werr, cerr))
		return
	}
	if err := os.Rename(tmp.Name(), p); err != nil {
		_ = os.Remove(tmp.Name())
		s.internal(w, r, "place thumbnail", err)
		return
	}
	if err := s.st.SetThumb(r.Context(), sess.UserID, id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			_ = os.Remove(p)
			apiError(w, http.StatusNotFound, "not_found", "That file is not there any more.")
			return
		}
		s.internal(w, r, "mark thumbnail", err)
		return
	}
	noContent(w)
}

// thumbSizeCache remembers the size of the thumbnail folder for a few minutes (walking 100 000 files is not free).
type thumbSizeCache struct {
	mu   sync.Mutex
	at   time.Time
	size int64
}

// ThumbBytes is the size of the thumbnail folder, at most 5 minutes old.
func (s *Server) ThumbBytes() int64 {
	c := &s.thumbSize
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.at.IsZero() && s.now().Sub(c.at) < 5*time.Minute {
		return c.size
	}
	var n int64
	_ = filepath.WalkDir(s.thumbsDir, func(_ string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if fi, err := d.Info(); err == nil {
			n += fi.Size()
		}
		return nil
	})
	c.at, c.size = s.now(), n
	return n
}
