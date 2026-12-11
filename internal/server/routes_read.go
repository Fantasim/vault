package server

import (
	"errors"
	"io"
	"net/http"
	"strconv"
	"sync"

	"vault/internal/storage"
	"vault/internal/store"
)

func (s *Server) registerReadRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/files/{id}/chunks/{i}", s.authed(s.handleChunk))
	mux.HandleFunc("GET /api/files/{id}/downloads", s.authed(s.handleDownloads))
	mux.HandleFunc("GET /api/downloads", s.authed(s.handleRecentDownloads))
}

// handleChunk serves one locked chunk of the member's own file (PROTOCOL.md 6.4).
func (s *Server) handleChunk(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	id := r.PathValue("id")
	idx, err := strconv.Atoi(r.PathValue("i"))
	if !validID(id) || err != nil {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	f, c, err := s.st.ChunkOf(r.Context(), sess.UserID, id, idx)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			apiError(w, http.StatusNotFound, "not_found", "That file is not there any more.")
			return
		}
		s.internal(w, r, "chunk lookup", err)
		return
	}
	intent := r.Header.Get("X-Vault-Intent") == "download"
	if intent {
		w.Header().Set("Cache-Control", "no-store")
	} else {
		w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	}
	if !s.sendChunk(w, r, f, c, intent) {
		return
	}
	via := r.Header.Get("X-Vault-Via")
	if err := s.recordRead(r.Context(), served{sess: sess, file: f, idx: idx, size: c.Size, intent: intent, via: via,
		ip: s.clientIP(r), device: DeviceLabel(r.UserAgent())}); err != nil {
		s.log.Error("record read", "err", err, "req", requestID(r))
	}
}

// sendChunk sends one locked chunk (the caller has set Cache-Control) and reports whether all of it went out.
//
// Reading to open something in the page goes through the disk cache: a hit is served from disk, a miss is fetched
// from the backend and kept when the file is small enough (cache_max_file). A download (intent) is served from the
// cache when the chunk happens to be there, but never fills it and never refreshes it, so a 20 GB download cannot
// push everyone else's chunks out. Members and visitors of a shared link go through the same path.
func (s *Server) sendChunk(w http.ResponseWriter, r *http.Request, f *store.File, c *store.Chunk, intent bool) bool {
	h := w.Header()
	h.Set("Content-Type", "application/octet-stream")
	h.Set("Content-Length", strconv.FormatInt(c.Size, 10))
	switch {
	case s.cache != nil && s.serveCached(w, c, !intent):
		return true
	case s.backend == nil:
		apiError(w, http.StatusServiceUnavailable, "storage_down", "Couldn't reach where your files are kept. Try again.")
		return false
	// A local-folder backend is already on this machine's disk: keeping a second copy in the cache gains nothing.
	case !intent && s.cache != nil && (s.backend.Kind() != "dir" || s.cacheOnLocal || s.cfg.CacheLocal) && s.cache.Allowed(f.SizeCT):
		return s.serveAndKeep(w, r, c)
	default:
		return s.serveFromBackend(w, r, c)
	}
}

// serveCached sends the chunk from the cache when it is there. touch = this read opens something (counts, refreshes).
func (s *Server) serveCached(w http.ResponseWriter, c *store.Chunk, touch bool) bool {
	f, ok := s.cache.Get(c.OKey, touch)
	if !ok {
		return false
	}
	defer f.Close()
	if fi, err := f.Stat(); err != nil || fi.Size() != c.Size {
		return false // a damaged or stale cache file: fall back to the backend
	}
	// A LimitedReader over the *os.File (no WriteTo of its own) lets the copy reach the connection's ReadFrom, which
	// hands the file to the kernel (sendfile) instead of copying it through user space.
	n, err := io.Copy(w, io.LimitReader(f, c.Size))
	return err == nil && n == c.Size
}

// chunkBufs holds chunk-sized buffers (a locked chunk is at most 4 MiB + 28 bytes, plus one byte to notice an object
// that is too long), so serving chunks does not allocate 4 MiB per request for the garbage collector to sweep.
var chunkBufs = sync.Pool{New: func() any {
	b := make([]byte, store.ChunkSize+store.ChunkOver+1)
	return &b
}}

// serveAndKeep fetches the chunk from the backend, sends it and keeps a copy in the cache.
func (s *Server) serveAndKeep(w http.ResponseWriter, r *http.Request, c *store.Chunk) bool {
	if c.Size > store.ChunkSize+store.ChunkOver {
		return s.serveFromBackend(w, r, c) // never for a real chunk; do not cache what does not fit a buffer
	}
	rc, err := s.backend.Get(r.Context(), c.OKey, 0, -1)
	if err != nil {
		s.backendReadFailed(w, r, err)
		return false
	}
	buf := chunkBufs.Get().(*[]byte)
	defer chunkBufs.Put(buf)
	// One large read: the SFTP client turns it into many requests in flight instead of one round trip per 32 KiB.
	n, err := io.ReadFull(rc, (*buf)[:c.Size+1])
	_ = rc.Close()
	// A whole object ends exactly at c.Size, so ReadFull stops one byte short of the buffer; reading that extra byte
	// means the object is too long.
	if errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, io.EOF) {
		err = nil
	}
	if err != nil || int64(n) != c.Size {
		s.backendReadFailed(w, r, errors.Join(err, storage.ErrShortWrite))
		return false
	}
	data := (*buf)[:c.Size]
	if _, err := w.Write(data); err != nil {
		return false
	}
	// Put writes the bytes before it returns, so the buffer can go back to the pool afterwards.
	if err := s.cache.Put(c.OKey, data); err != nil {
		s.log.Error("cache put", "err", err, "req", requestID(r))
	}
	return true
}

// serveFromBackend streams the chunk straight through, in chunk-sized reads from a pooled buffer (the SFTP client
// keeps many requests in flight for a large read; a 32 KiB copy would wait one round trip per 32 KiB).
func (s *Server) serveFromBackend(w http.ResponseWriter, r *http.Request, c *store.Chunk) bool {
	rc, err := s.backend.Get(r.Context(), c.OKey, 0, -1)
	if err != nil {
		s.backendReadFailed(w, r, err)
		return false
	}
	defer rc.Close()
	buf := chunkBufs.Get().(*[]byte)
	defer chunkBufs.Put(buf)
	// writerOnly hides ReadFrom, which would make io.CopyBuffer ignore the buffer.
	n, err := io.CopyBuffer(writerOnly{w}, io.LimitReader(rc, c.Size), *buf)
	return err == nil && n == c.Size
}

type writerOnly struct{ io.Writer }

// backendReadFailed answers when the object could not be read. Headers are not sent yet at this point.
func (s *Server) backendReadFailed(w http.ResponseWriter, r *http.Request, err error) {
	s.log.Error("read chunk from storage", "err", err, "req", requestID(r))
	w.Header().Del("Content-Length")
	w.Header().Set("Cache-Control", "no-store")
	if errors.Is(err, storage.ErrNotFound) {
		apiError(w, http.StatusBadGateway, "storage_missing", "This file could not be read from storage. Tell the admin.")
		return
	}
	apiError(w, http.StatusServiceUnavailable, "storage_down", "Couldn't reach where your files are kept. Try again.")
}

type downloadJSON struct {
	File       string `json:"file,omitempty"` // only in the member's recent list (GET /api/downloads)
	At         int64  `json:"at"`
	Device     string `json:"device"`
	IP         string `json:"ip"`
	How        string `json:"how"`
	Sent       int64  `json:"sent"`
	Size       int64  `json:"size"`
	Complete   bool   `json:"complete"`
	ThisDevice bool   `json:"this_device"`
}

func (s *Server) handleDownloads(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	id := r.PathValue("id")
	if !validID(id) {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	list, err := s.st.Downloads(r.Context(), sess.UserID, id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			apiError(w, http.StatusNotFound, "not_found", "That file is not there any more.")
			return
		}
		s.internal(w, r, "list downloads", err)
		return
	}
	out := make([]downloadJSON, 0, len(list))
	for _, d := range list {
		out = append(out, downloadJSON{At: d.At, Device: d.Device, IP: d.IP, How: d.How, Sent: d.Sent, Size: d.Size,
			Complete: d.Complete, ThisDevice: d.SessionID == sess.ID})
	}
	writeJSON(w, http.StatusOK, out)
}

const (
	recentDownloadsDefault = 20
	recentDownloadsMax     = 50
)

// handleRecentDownloads lists the member's newest download entries across all their files (PROTOCOL.md 6.4).
// `limit` is 1 to 50 (default 20): anything else is brought into that range.
func (s *Server) handleRecentDownloads(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	limit := recentDownloadsDefault
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			limit = min(max(n, 1), recentDownloadsMax)
		}
	}
	list, err := s.st.RecentDownloads(r.Context(), sess.UserID, limit)
	if err != nil {
		s.internal(w, r, "list recent downloads", err)
		return
	}
	out := make([]downloadJSON, 0, len(list))
	for _, d := range list {
		out = append(out, downloadJSON{File: d.FileID, At: d.At, Device: d.Device, IP: d.IP, How: d.How, Sent: d.Sent, Size: d.Size,
			Complete: d.Complete, ThisDevice: d.SessionID == sess.ID})
	}
	writeJSON(w, http.StatusOK, out)
}
