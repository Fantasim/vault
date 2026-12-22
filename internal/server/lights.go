package server

import (
	"errors"
	"io"
	"net/http"
	"strconv"

	"vault/internal/storage"
	"vault/internal/store"
)

// Light copies of songs and videos (PROTOCOL.md 4.7, 6.8).

func (s *Server) registerLightRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/files/{id}/light", s.authed(s.handleLightStart))
	mux.HandleFunc("PUT /api/files/{id}/light/{light}/chunks/{i}", s.authed(s.handleLightPut))
	mux.HandleFunc("POST /api/files/{id}/light/{light}/finish", s.authed(s.handleLightFinish))
	mux.HandleFunc("GET /api/files/{id}/light/{light}/chunks/{i}", s.authed(s.handleLightChunk))
}

type lightJSON struct {
	ID   string `json:"id"`
	Size int64  `json:"size"` // plain bytes
}

func lightOut(l *store.LightRef) *lightJSON {
	if l == nil {
		return nil
	}
	return &lightJSON{ID: l.ID, Size: l.Size}
}

const lightGone = "That light copy is not there any more."

// lightPath reads {id}, {light} and, when the route has one, {i}; it has answered when ok is false.
func lightPath(w http.ResponseWriter, r *http.Request) (id, light string, idx int, ok bool) {
	id, light = r.PathValue("id"), r.PathValue("light")
	if v := r.PathValue("i"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil {
			n = -1
		}
		idx = n
	}
	if !validID(id) || !validID(light) || idx < 0 {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return "", "", 0, false
	}
	return id, light, idx, true
}

func (s *Server) handleLightStart(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	var b struct {
		ID     string `json:"id"`
		Size   int64  `json:"size"` // plain bytes
		Chunks int    `json:"chunks"`
	}
	if !readJSON(w, r, &b) {
		return
	}
	if sess.Disabled {
		apiError(w, http.StatusForbidden, "account_disabled", "Your account is paused: you can't add files right now.")
		return
	}
	id := r.PathValue("id")
	if !validID(id) {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	if !validID(b.ID) || b.Size < 1 || b.Size > store.MaxFile || b.Chunks != store.ChunkCount(b.Size) {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return
	}
	err := s.st.StartLight(r.Context(), sess.UserID, s.cfg.MaxTotalBytes, id, b.ID, b.Size)
	switch {
	case err == nil:
		writeJSON(w, http.StatusCreated, map[string]any{"id": b.ID})
	case errors.Is(err, store.ErrExists):
		apiError(w, http.StatusConflict, "exists", "This file already has a light copy.")
	case errors.Is(err, store.ErrLightBusy):
		apiError(w, http.StatusConflict, "busy", "Another device is making this light copy.")
	case errors.Is(err, store.ErrLightRefused):
		apiError(w, http.StatusBadRequest, "no_light", "This file can't have that light copy.")
	case errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusNotFound, "not_found", "That file is not there any more.")
	case errors.Is(err, store.ErrServiceFull):
		apiError(w, http.StatusInsufficientStorage, "service_full", "Vault is full, so nobody can add files right now. Ask the admin to make room.")
	default:
		s.internal(w, r, "start light copy", err)
	}
}

func (s *Server) handleLightPut(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	if sess.Disabled {
		apiError(w, http.StatusForbidden, "account_disabled", "Your account is paused: you can't add files right now.")
		return
	}
	id, light, idx, ok := lightPath(w, r)
	if !ok {
		return
	}
	l, err := s.st.UploadingLight(r.Context(), sess.UserID, id, light)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			apiError(w, http.StatusNotFound, "not_found", lightGone)
			return
		}
		s.internal(w, r, "light copy lookup", err)
		return
	}
	if idx >= l.Chunks {
		apiError(w, http.StatusBadRequest, "bad_chunk", "That piece does not belong to this file.")
		return
	}
	s.receiveChunk(w, r, store.ChunkSizeCT(l.SizePlain, l.Chunks, idx), lightGone, func(okey string, size int64) error {
		return s.st.AddLightChunk(r.Context(), sess.UserID, id, light, idx, okey, size)
	})
}

// receiveChunk stores the request's body, which must be exactly want bytes, as a new object and records it; the object is
// queued for deletion when it cannot be recorded. Shared by uploads and light copies.
func (s *Server) receiveChunk(w http.ResponseWriter, r *http.Request, want int64, gone string, record func(okey string, size int64) error) {
	if r.ContentLength >= 0 && r.ContentLength != want {
		apiError(w, http.StatusBadRequest, "bad_chunk", "That piece has the wrong size.")
		return
	}
	// One byte more than expected tells a too long body apart from an exact one without reading it all.
	body := io.LimitReader(r.Body, want+1)
	okey := storage.NewKey()
	if err := s.putChunk(r.Context(), okey, body, want); err != nil {
		switch {
		case errors.Is(err, storage.ErrShortWrite):
			apiError(w, http.StatusBadRequest, "bad_chunk", "That piece has the wrong size.")
		case r.Context().Err() != nil:
			// the browser went away; nothing to answer
		default:
			s.log.Error("store chunk", "err", err, "req", requestID(r))
			apiError(w, http.StatusServiceUnavailable, "storage_down", "Couldn't reach where your files are kept. Try again.")
		}
		return
	}
	if err := record(okey, want); err != nil {
		s.dropObject(okey)
		if errors.Is(err, store.ErrNotFound) {
			apiError(w, http.StatusNotFound, "not_found", gone)
			return
		}
		if r.Context().Err() != nil {
			return // the browser went away (closed or reloaded); the piece is sent again next time
		}
		s.internal(w, r, "record chunk", err)
		return
	}
	noContent(w)
}

func (s *Server) handleLightFinish(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	if sess.Disabled {
		apiError(w, http.StatusForbidden, "account_disabled", "Your account is paused: you can't add files right now.")
		return
	}
	id, light, _, ok := lightPath(w, r)
	if !ok {
		return
	}
	f, err := s.st.FinishLight(r.Context(), sess.UserID, id, light)
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, fileOut(f))
	case errors.Is(err, store.ErrIncomplete):
		apiError(w, http.StatusConflict, "incomplete", "Some pieces are missing.")
	case errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusNotFound, "not_found", lightGone)
	default:
		s.internal(w, r, "finish light copy", err)
	}
}

// handleLightChunk serves one locked chunk of a light copy. Playing one is "opened" in the member's activity like the
// file itself, but never a download: it is not the member's file.
func (s *Server) handleLightChunk(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	id, light, idx, ok := lightPath(w, r)
	if !ok {
		return
	}
	f, c, err := s.st.LightChunkOf(r.Context(), sess.UserID, id, light, idx)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			apiError(w, http.StatusNotFound, "not_found", lightGone)
			return
		}
		s.internal(w, r, "light chunk lookup", err)
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	// The cache's size limit per file is about what is being read: the light copy, not the original.
	read := *f
	read.SizeCT = store.SizeCT(f.Light.Size, store.ChunkCount(f.Light.Size))
	if !s.sendChunk(w, r, &read, c, false) {
		return
	}
	s.recordLightRead(r.Context(), served{sess: sess, file: f, ip: s.clientIP(r), device: DeviceLabel(r.UserAgent())})
}
