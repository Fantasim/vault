package server

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"

	"vault/internal/storage"
	"vault/internal/store"
)

func (s *Server) registerUploadRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/uploads", s.authed(s.handleUploadStart))
	mux.HandleFunc("GET /api/uploads", s.authed(s.handleUploadList))
	mux.HandleFunc("PUT /api/uploads/{id}/chunks/{i}", s.authed(s.handleUploadChunk))
	mux.HandleFunc("POST /api/uploads/{id}/finish", s.authed(s.handleUploadFinish))
	mux.HandleFunc("DELETE /api/uploads/{id}", s.authed(s.handleUploadDelete))
}

type uploadStartBody struct {
	ID      string `json:"id"`
	Folder  string `json:"folder"`
	Size    int64  `json:"size"` // plain bytes
	Chunks  int    `json:"chunks"`
	Fp      string `json:"fp"`
	SrcFp   string `json:"src_fp"`
	KeyWrap string `json:"key_wrap"`
	Meta    string `json:"meta"`
	Ext     string `json:"ext"`
	Kind    string `json:"kind"`
}

func (s *Server) handleUploadStart(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	var b uploadStartBody
	if !readJSON(w, r, &b) {
		return
	}
	if sess.Disabled {
		apiError(w, http.StatusForbidden, "account_disabled", "Your account is paused: you can't add files right now.")
		return
	}
	if b.Size < 0 || !validID(b.ID) || !validParent(b.Folder) || !validB64(b.Fp, minFpLen, maxFpLen) ||
		(b.SrcFp != "" && !validB64(b.SrcFp, minFpLen, maxFpLen)) ||
		!validB64(b.KeyWrap, minKeyWrapLen, maxKeyWrapLen) || !validB64(b.Meta, 1, maxMetaLen) ||
		!extRe.MatchString(b.Ext) || !kindEnum[b.Kind] {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return
	}
	if b.Size > store.MaxFile {
		apiError(w, http.StatusRequestEntityTooLarge, "too_big", "This file is over 20 GB, the most Vault takes.")
		return
	}
	if b.Chunks != store.ChunkCount(b.Size) {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return
	}
	u, err := s.st.UserByID(r.Context(), sess.UserID)
	if err != nil {
		s.internal(w, r, "upload user", err)
		return
	}
	out, err := s.st.StartUpload(r.Context(), sess.UserID, u.Quota, s.cfg.MaxTotalBytes, store.StartIn{
		ID: b.ID, Folder: b.Folder, SizePlain: b.Size, Chunks: b.Chunks, Fp: b.Fp, SrcFp: b.SrcFp,
		KeyWrap: b.KeyWrap, Meta: b.Meta, Ext: b.Ext, Kind: b.Kind,
	})
	var dup *store.DuplicateError
	switch {
	case err == nil:
		if out.Resume {
			// The stored key and meta belong to the id the first attempt used (they are bound to it): the browser
			// carries on with those.
			writeJSON(w, http.StatusOK, map[string]any{"id": out.ID, "have": out.Have, "key_wrap": out.KeyWrap, "meta": out.Meta, "resume": true})
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"id": out.ID, "have": []int{}})
	case errors.As(err, &dup):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "duplicate", "message": "You already have this file.",
			"file": dup.File, "deleted": dup.Deleted, "smaller": dup.Smaller})
	case errors.Is(err, store.ErrExists):
		apiError(w, http.StatusConflict, "exists", "That upload already exists.")
	case errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusNotFound, "not_found", "That folder is not there any more.")
	case errors.Is(err, store.ErrQuotaFull):
		apiError(w, http.StatusInsufficientStorage, "quota_full", "Not enough space left. Ask the admin for more, or add fewer files.")
	case errors.Is(err, store.ErrServiceFull):
		apiError(w, http.StatusInsufficientStorage, "service_full", "Vault is full, so nobody can add files right now. Ask the admin to make room.")
	default:
		s.internal(w, r, "start upload", err)
	}
}

func (s *Server) handleUploadChunk(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	if sess.Disabled {
		apiError(w, http.StatusForbidden, "account_disabled", "Your account is paused: you can't add files right now.")
		return
	}
	id := r.PathValue("id")
	idx, err := strconv.Atoi(r.PathValue("i"))
	if !validID(id) || err != nil || idx < 0 {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	f, err := s.st.UploadingFile(r.Context(), sess.UserID, id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			apiError(w, http.StatusNotFound, "not_found", "That upload is not there any more.")
			return
		}
		s.internal(w, r, "chunk upload lookup", err)
		return
	}
	if idx >= f.Chunks {
		apiError(w, http.StatusBadRequest, "bad_chunk", "That piece does not belong to this file.")
		return
	}
	want := store.ChunkSizeCT(f.SizePlain, f.Chunks, idx)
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
	if err := s.st.AddChunk(r.Context(), sess.UserID, id, idx, okey, want); err != nil {
		s.dropObject(okey)
		if errors.Is(err, store.ErrNotFound) {
			apiError(w, http.StatusNotFound, "not_found", "That upload is not there any more.")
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

// putChunk writes one chunk object. The storage backends already retry transient failures themselves.
func (s *Server) putChunk(ctx context.Context, okey string, body io.Reader, size int64) error {
	if s.backend == nil {
		return errors.New("no storage backend")
	}
	return s.backend.Put(ctx, okey, body, size)
}

// dropObject queues an object that was written but never recorded for deletion.
func (s *Server) dropObject(okey string) {
	if err := s.st.QueueDelete(context.Background(), okey); err != nil {
		s.log.Error("queue orphan object", "err", err)
	}
}

func (s *Server) handleUploadFinish(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	if sess.Disabled {
		apiError(w, http.StatusForbidden, "account_disabled", "Your account is paused: you can't add files right now.")
		return
	}
	id := r.PathValue("id")
	if !validID(id) {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	f, err := s.st.FinishUpload(r.Context(), sess.UserID, id)
	var inc *store.IncompleteError
	switch {
	case err == nil:
		s.did(r, store.EvAdded, 1, f.ID)
		writeJSON(w, http.StatusOK, fileOut(f))
	case errors.As(err, &inc):
		missing := inc.Missing
		if missing == nil {
			missing = []int{}
		}
		writeJSON(w, http.StatusConflict, map[string]any{"error": "incomplete", "message": "Some pieces are missing.", "missing": missing})
	case errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusNotFound, "not_found", "That upload is not there any more.")
	default:
		s.internal(w, r, "finish upload", err)
	}
}

func (s *Server) handleUploadList(w http.ResponseWriter, r *http.Request) {
	rows, err := s.st.ListUploads(r.Context(), sessionOf(r).UserID)
	if err != nil {
		s.internal(w, r, "list uploads", err)
		return
	}
	out := make([]map[string]any, 0, len(rows))
	for _, u := range rows {
		out = append(out, map[string]any{"id": u.File.ID, "folder": u.File.Folder, "size": u.File.SizePlain, "chunks": u.File.Chunks,
			"have": u.Have, "fp": u.File.Fp, "key_wrap": u.File.KeyWrap, "meta": u.File.Meta, "created_at": u.File.CreatedAt})
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleUploadDelete(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !validID(id) {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	s.finish204(w, r, s.st.DeleteUpload(r.Context(), sessionOf(r).UserID, id), "delete upload")
}
