package server

import (
	"bufio"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strconv"

	"vault/internal/store"
)

// registerFileRoutes adds the folder, file, upload, bin and download routes (PROTOCOL.md 6.2 to 6.4). The routes of
// uploads, reading and thumbnails are registered from their own files.
func (s *Server) registerFileRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/index", s.authed(s.handleIndex))
	mux.HandleFunc("POST /api/folders", s.authed(s.handleCreateFolder))
	mux.HandleFunc("PATCH /api/folders/{id}", s.authed(s.handleRenameFolder))
	mux.HandleFunc("PATCH /api/files/{id}", s.authed(s.handleRenameFile))
	mux.HandleFunc("POST /api/move", s.authed(s.handleMove))
	mux.HandleFunc("POST /api/trash", s.authed(s.handleTrash))
	mux.HandleFunc("POST /api/bin/restore", s.authed(s.handleRestore))
	mux.HandleFunc("POST /api/bin/purge", s.authed(s.handlePurge))
	mux.HandleFunc("POST /api/check", s.authed(s.handleCheck))
	mux.HandleFunc("GET /api/usage", s.authed(s.handleUsage))
	s.registerUploadRoutes(mux)
	s.registerReadRoutes(mux)
	s.registerThumbRoutes(mux)
	s.registerLightRoutes(mux)
	s.registerOpenRoutes(mux)
}

// ---- JSON shapes (PROTOCOL.md 6.2) ----

type folderJSON struct {
	ID        string `json:"id"`
	Parent    string `json:"parent"`
	Name      string `json:"name"`
	Rev       int64  `json:"rev"`
	Open      bool   `json:"open,omitempty"`
	DeletedAt *int64 `json:"deleted_at,omitempty"`
}

type fileJSON struct {
	ID        string     `json:"id"`
	Folder    string     `json:"folder"`
	Size      int64      `json:"size"` // size_ct
	Chunks    int        `json:"chunks"`
	Meta      string     `json:"meta"`
	KeyWrap   string     `json:"key_wrap"`
	Ext       string     `json:"ext"`
	Kind      string     `json:"kind"`
	Thumb     bool       `json:"thumb"`
	Light     *lightJSON `json:"light,omitempty"`
	Open      bool       `json:"open,omitempty"`
	CreatedAt int64      `json:"created_at"`
	Rev       int64      `json:"rev"`
	DeletedAt *int64     `json:"deleted_at,omitempty"`
}

func fileOut(f *store.File) fileJSON {
	return fileJSON{ID: f.ID, Folder: f.Folder, Size: f.SizeCT, Chunks: f.Chunks, Meta: f.Meta, KeyWrap: f.KeyWrap,
		Ext: f.Ext, Kind: f.Kind, Thumb: f.Thumb, Light: lightOut(f.Light), Open: f.Open, CreatedAt: f.CreatedAt, Rev: f.Rev, DeletedAt: f.DeletedAt}
}

func folderOut(f *store.Folder) folderJSON {
	return folderJSON{ID: f.ID, Parent: f.Parent, Name: f.Name, Rev: f.Rev, Open: f.Open, DeletedAt: f.DeletedAt}
}

// ---- index ----

// handleIndex streams what changed after ?since=N (everything when 0), consistent as of the member's counter read
// first: rows changed meanwhile carry a higher rev and come with the next call.
func (s *Server) handleIndex(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	var since int64
	if v := r.URL.Query().Get("since"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n < 0 {
			apiError(w, http.StatusBadRequest, "bad_request", "Bad address.")
			return
		}
		since = n
	}
	ctx := r.Context()
	upTo, err := s.st.UserRev(ctx, sess.UserID)
	if err != nil {
		s.internal(w, r, "index rev", err)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	bw := bufio.NewWriterSize(w, 64<<10)
	enc := func(v any) error {
		b, err := json.Marshal(v)
		if err != nil {
			return err
		}
		_, err = bw.Write(b)
		return err
	}
	fail := func(what string, err error) {
		// The answer is already under way: all that is left is to cut the connection so the browser retries.
		s.log.Error(what, "err", err, "req", requestID(r))
		panic(http.ErrAbortHandler)
	}
	_, _ = bw.WriteString(`{"rev":` + strconv.FormatInt(upTo, 10) + `,"folders":[`)
	first := true
	comma := func() error {
		if !first {
			return bw.WriteByte(',')
		}
		first = false
		return nil
	}
	if err := s.st.EachFolderSince(ctx, sess.UserID, since, upTo, func(f *store.Folder) error {
		if err := comma(); err != nil {
			return err
		}
		return enc(folderOut(f))
	}); err != nil {
		fail("index folders", err)
	}
	_, _ = bw.WriteString(`],"files":[`)
	first = true
	if err := s.st.EachFileSince(ctx, sess.UserID, since, upTo, func(f *store.File) error {
		if err := comma(); err != nil {
			return err
		}
		return enc(fileOut(f))
	}); err != nil {
		fail("index files", err)
	}
	removed := map[string][]string{"folders": {}, "files": {}}
	if since > 0 {
		if err := s.st.EachTombstoneSince(ctx, sess.UserID, since, upTo, func(kind, id string) error {
			if kind == "folder" {
				removed["folders"] = append(removed["folders"], id)
			} else {
				removed["files"] = append(removed["files"], id)
			}
			return nil
		}); err != nil {
			fail("index tombstones", err)
		}
	}
	_, _ = bw.WriteString(`],"removed":`)
	if err := enc(removed); err != nil {
		fail("index removed", err)
	}
	_, _ = bw.WriteString("}\n")
	if err := bw.Flush(); err != nil {
		fail("index flush", err)
	}
}

// ---- folders and files ----

type folderBody struct {
	ID     string `json:"id"`
	Parent string `json:"parent"`
	Name   string `json:"name"`
	Open   bool   `json:"open"`
}

func (s *Server) handleCreateFolder(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	var b folderBody
	if !readJSON(w, r, &b) {
		return
	}
	if !validID(b.ID) || !validParent(b.Parent) || !validB64(b.Name, 1, maxNameLen) {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return
	}
	f, err := s.st.CreateFolder(r.Context(), sess.UserID, b.ID, b.Parent, b.Name, b.Open)
	switch {
	case err == nil:
		writeJSON(w, http.StatusCreated, folderOut(f))
	case errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusNotFound, "not_found", "That folder is not there any more.")
	case errors.Is(err, store.ErrExists):
		apiError(w, http.StatusConflict, "exists", "That folder already exists.")
	default:
		s.internal(w, r, "create folder", err)
	}
}

func (s *Server) handleRenameFolder(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	id := r.PathValue("id")
	var b struct {
		Name string `json:"name"`
	}
	if !validID(id) {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	if !readJSON(w, r, &b) {
		return
	}
	if !validB64(b.Name, 1, maxNameLen) {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return
	}
	s.finish204(w, r, s.st.RenameFolder(r.Context(), sess.UserID, id, b.Name), "rename folder")
}

func (s *Server) handleRenameFile(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	id := r.PathValue("id")
	var b struct {
		Meta string `json:"meta"`
		Rev  int64  `json:"rev"`
	}
	if !validID(id) {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	if !readJSON(w, r, &b) {
		return
	}
	if !validB64(b.Meta, 1, maxMetaLen) {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return
	}
	s.finish204(w, r, s.st.RenameFile(r.Context(), sess.UserID, id, b.Meta, b.Rev), "rename file")
}

// finish204 answers 204 on success and maps the usual store errors otherwise.
func (s *Server) finish204(w http.ResponseWriter, r *http.Request, err error, what string) {
	switch {
	case err == nil:
		noContent(w)
	case errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusNotFound, "not_found", "That is not there any more.")
	case errors.Is(err, store.ErrCycle):
		apiError(w, http.StatusConflict, "cycle", "A folder can't go inside itself.")
	case errors.Is(err, store.ErrChanged):
		apiError(w, http.StatusConflict, "changed", "That was changed on another device.")
	default:
		s.internal(w, r, what, err)
	}
}

type itemsBody struct {
	Files   []string `json:"files"`
	Folders []string `json:"folders"`
	To      string   `json:"to"`
	All     bool     `json:"all"`

	// a move into an unlocked folder: the password's proof and the keys of what was locked
	Auth string            `json:"auth"`
	Keys map[string]string `json:"keys"`
}

func (s *Server) readItems(w http.ResponseWriter, r *http.Request) (itemsBody, bool) {
	var b itemsBody
	if !readJSONMax(w, r, &b, maxOpenBody) {
		return b, false
	}
	if !validIDs(b.Files) || !validIDs(b.Folders) || !validParent(b.To) {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return b, false
	}
	return b, true
}

func (s *Server) handleMove(w http.ResponseWriter, r *http.Request) {
	b, ok := s.readItems(w, r)
	if !ok {
		return
	}
	keys, ok := openKeys(w, b.Keys)
	if !ok || (len(keys) > 0 && !s.passwordOK(w, r, b.Auth)) {
		return
	}
	err := s.st.Move(r.Context(), sessionOf(r).UserID, b.Files, b.Folders, b.To, keys)
	if keysNeeded(w, err) {
		return
	}
	s.finish204(w, r, err, "move")
}

func (s *Server) handleTrash(w http.ResponseWriter, r *http.Request) {
	b, ok := s.readItems(w, r)
	if !ok {
		return
	}
	err := s.st.Trash(r.Context(), sessionOf(r).UserID, b.Files, b.Folders)
	if err == nil {
		s.did(r, store.EvDeleted, len(b.Files)+len(b.Folders), b.Files...)
	}
	s.finish204(w, r, err, "trash")
}

func (s *Server) handleRestore(w http.ResponseWriter, r *http.Request) {
	b, ok := s.readItems(w, r)
	if !ok {
		return
	}
	err := s.st.Restore(r.Context(), sessionOf(r).UserID, b.Files, b.Folders)
	if err == nil {
		s.did(r, store.EvRestored, len(b.Files)+len(b.Folders), b.Files...)
	}
	s.finish204(w, r, err, "restore")
}

func (s *Server) handlePurge(w http.ResponseWriter, r *http.Request) {
	b, ok := s.readItems(w, r)
	if !ok {
		return
	}
	res, err := s.st.PurgeBin(r.Context(), sessionOf(r).UserID, b.Files, b.Folders, b.All)
	if err == nil {
		s.afterPurge(res)
		s.did(r, store.EvPurged, max(1, len(b.Files)+len(b.Folders)), b.Files...)
	}
	s.finish204(w, r, err, "purge")
}

// afterPurge cleans up what lives outside the database once rows are gone: cached chunks and thumbnails. The chunk
// objects themselves were queued for deletion by the store and are removed by a job.
func (s *Server) afterPurge(res *store.PurgeResult) {
	if res == nil {
		return
	}
	if s.cache != nil && len(res.OKeys) > 0 {
		if err := s.cache.Purge(res.OKeys...); err != nil {
			s.log.Error("purge cache", "err", err)
		}
	}
	for _, id := range res.ThumbIDs {
		if err := os.Remove(s.thumbPath(id)); err != nil && !errors.Is(err, os.ErrNotExist) {
			s.log.Error("remove thumbnail", "err", err)
		}
	}
}

// ---- duplicate check and usage ----

func (s *Server) handleCheck(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Fps []string `json:"fps"`
	}
	if !readJSONMax(w, r, &b, maxBatchBody) {
		return
	}
	if len(b.Fps) > maxCheckFps {
		apiError(w, http.StatusBadRequest, "bad_request", "Too many files at once.")
		return
	}
	for _, f := range b.Fps {
		if !validB64(f, minFpLen, maxFpLen) {
			apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
			return
		}
	}
	dups, err := s.st.Check(r.Context(), sessionOf(r).UserID, b.Fps)
	if err != nil {
		s.internal(w, r, "check", err)
		return
	}
	out := make(map[string]dupJSON, len(dups))
	for k, d := range dups {
		out[k] = dupJSON{File: d.File, Deleted: d.Deleted, Smaller: d.Smaller}
	}
	writeJSON(w, http.StatusOK, map[string]any{"dups": out})
}

type dupJSON struct {
	File    string `json:"file"`
	Deleted bool   `json:"deleted"`
	Smaller bool   `json:"smaller"`
}

func (s *Server) handleUsage(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	ctx := r.Context()
	u, err := s.st.UserByID(ctx, sess.UserID)
	if err != nil {
		s.internal(w, r, "usage user", err)
		return
	}
	used, bin, adding, err := s.st.Usage(ctx, sess.UserID)
	if err != nil {
		s.internal(w, r, "usage", err)
		return
	}
	files, folders, err := s.st.Counts(ctx, sess.UserID)
	if err != nil {
		s.internal(w, r, "usage counts", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"used": used, "quota": u.Quota, "bin": bin, "adding": adding, "files": files, "folders": folders})
}
