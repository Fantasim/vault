package server

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"time"

	"vault/internal/store"
)

// Unlocked folders (PROTOCOL.md 4.8 and 6.9): the member hands over the keys of the files in a folder, and the server
// can then send its songs and videos ready to play, byte by byte. Nothing unlocked is ever written to disk.

const (
	maxOpenBody   = 8 << 20         // keys of every file of a folder, as JSON (about 75 bytes each)
	plainIdle     = 5 * time.Minute // a player that takes nothing for this long is cut off; it asks again when it needs more
	fileKeyLength = 32
	maxOpenKeys   = 100_000
)

func (s *Server) registerOpenRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/folders/{id}/unlock", s.authed(s.handleUnlockFolder))
	mux.HandleFunc("POST /api/folders/{id}/lock", s.authed(s.handleLockFolder))
	mux.HandleFunc("GET /api/files/{id}/plain", s.authed(s.handlePlain))
	mux.HandleFunc("GET /api/files/{id}/light/{light}/plain", s.authed(s.handlePlain))
}

// openKeys reads file keys sent by the browser. An empty map is fine.
func openKeys(w http.ResponseWriter, in map[string]string) (store.Keys, bool) {
	bad := func() (store.Keys, bool) {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return nil, false
	}
	if len(in) > maxOpenKeys {
		return bad()
	}
	out := make(store.Keys, len(in))
	for id, v := range in {
		k, ok := decodeLen(v, fileKeyLength)
		if !ok || !validID(id) {
			return bad()
		}
		out[id] = k
	}
	return out, true
}

// passwordOK checks the sign-in proof of the signed-in member again (a session alone must not unlock anything), with the
// same slowing down as a sign-in. It answers itself when the proof is wrong.
func (s *Server) passwordOK(w http.ResponseWriter, r *http.Request, proof string) bool {
	sess := sessionOf(r)
	keys := []lockKey{s.ipLock(r), userLock(sess.Username)}
	if s.locked(w, r, keys...) {
		return false
	}
	u, err := s.st.UserByID(r.Context(), sess.UserID)
	if err != nil {
		s.internal(w, r, "password check", err)
		return false
	}
	auth, ok := decodeLen(proof, 32)
	if !ok || !store.CheckProof(u.AuthSalt, u.AuthHash, auth) {
		s.failed(r, "unlocking", keys...)
		apiError(w, http.StatusUnauthorized, "bad_login", "That is not your password.")
		return false
	}
	s.succeeded(r, userLock(sess.Username))
	return true
}

// keysNeeded answers 409 with the files whose keys are missing, and says whether err was that.
func keysNeeded(w http.ResponseWriter, err error) bool {
	var need *store.KeysNeededError
	if !errors.As(err, &need) {
		return false
	}
	writeJSON(w, http.StatusConflict, map[string]any{"error": "keys_needed", "message": "That folder is unlocked.", "missing": need.Missing})
	return true
}

func (s *Server) handleUnlockFolder(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !validID(id) {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	var b struct {
		Auth string            `json:"auth"`
		Name string            `json:"name"`
		Keys map[string]string `json:"keys"`
	}
	if !readJSONMax(w, r, &b, maxOpenBody) {
		return
	}
	if !validB64(b.Name, 1, maxNameLen) {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return
	}
	if !s.passwordOK(w, r, b.Auth) {
		return
	}
	keys, ok := openKeys(w, b.Keys)
	if !ok {
		return
	}
	err := s.st.OpenFolder(r.Context(), sessionOf(r).UserID, id, b.Name, keys)
	if keysNeeded(w, err) {
		return
	}
	if err == nil {
		s.did(r, store.EvUnlocked, 1)
	}
	s.finish204(w, r, err, "unlock folder")
}

func (s *Server) handleLockFolder(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !validID(id) {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	var b struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &b) {
		return
	}
	if !validB64(b.Name, 1, maxNameLen) {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return
	}
	err := s.st.LockFolder(r.Context(), sessionOf(r).UserID, id, b.Name)
	if errors.Is(err, store.ErrInsideOpen) {
		apiError(w, http.StatusConflict, "inside_unlocked", "The folder it is in is unlocked. Lock that one, or move this one out.")
		return
	}
	if err == nil {
		s.did(r, store.EvLocked, 1)
	}
	s.finish204(w, r, err, "lock folder")
}

// ---- playing ----

// plainTypes are the only types ever announced: sound and video, which a browser plays and never runs.
var plainTypes = map[string]string{
	"mp3": "audio/mpeg", "m4a": "audio/mp4", "m4b": "audio/mp4", "aac": "audio/aac", "flac": "audio/flac", "wav": "audio/wav",
	"ogg": "audio/ogg", "oga": "audio/ogg", "opus": "audio/ogg", "weba": "audio/webm",
	"mp4": "video/mp4", "m4v": "video/mp4", "mov": "video/mp4", "webm": "video/webm", "mkv": "video/webm", "ogv": "video/ogg",
}

// handlePlain sends a song or a video of an unlocked folder (or its light copy) ready to play, with byte ranges, so a
// player takes only what it plays.
func (s *Server) handlePlain(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	id, light := r.PathValue("id"), r.PathValue("light")
	gone := func() { apiError(w, http.StatusNotFound, "not_found", "That file is not there any more.") }
	if !validID(id) || (light != "" && !validID(light)) {
		gone()
		return
	}
	f, err := s.st.FileByID(r.Context(), sess.UserID, id)
	if err == nil && (!f.Open || (f.Kind != "music" && f.Kind != "video") || (light != "" && (f.Light == nil || f.Light.ID != light))) {
		err = store.ErrNotFound
	}
	var key []byte
	if err == nil {
		key, err = s.st.OpenKey(r.Context(), sess.UserID, id)
	}
	if errors.Is(err, store.ErrNotFound) {
		gone()
		return
	}
	if err != nil {
		s.internal(w, r, "plain lookup", err)
		return
	}
	gcm, err := newGCM(key)
	if err != nil {
		s.internal(w, r, "plain key", err)
		return
	}
	p := &plainReader{ctx: r.Context(), s: s, gcm: gcm, file: f, size: f.SizePlain, chunks: f.Chunks, at: -1,
		e: served{sess: sess, file: f, ip: s.clientIP(r), device: DeviceLabel(r.UserAgent())}}
	defer p.close()
	ctype, tag := plainTypes[f.Ext], id
	if light != "" {
		p.light, p.size, p.chunks = light, f.Light.Size, store.ChunkCount(f.Light.Size)
		ctype, tag = "audio/mp4", light
		if f.Kind == "video" {
			ctype = "video/mp4"
		}
	}
	if ctype == "" {
		ctype = "application/octet-stream"
	}
	h := w.Header()
	h.Set("Content-Type", ctype)
	h.Set("Content-Disposition", "attachment") // opened as a page it is only saved; a player does not mind
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox; frame-ancestors 'none'")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("Cache-Control", "private, max-age=604800") // the same song again costs no data
	h.Set("ETag", `"`+tag+`"`)
	h.Set("X-Accel-Buffering", "no") // nginx: do not read far ahead of the player
	http.ServeContent(&steadyWriter{ResponseWriter: w, rc: http.NewResponseController(w)}, r, "", time.Time{}, p)
	if p.err != nil && r.Context().Err() == nil {
		s.log.Error("send plain", "err", p.err, "req", requestID(r))
	}
}

func newGCM(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("file key: %w", err)
	}
	return cipher.NewGCM(block)
}

// steadyWriter moves the write limit forward while the player keeps taking bytes: a film lasts longer than any fixed limit.
type steadyWriter struct {
	http.ResponseWriter
	rc *http.ResponseController
}

func (w *steadyWriter) Write(b []byte) (int, error) {
	_ = w.rc.SetWriteDeadline(time.Now().Add(plainIdle))
	return w.ResponseWriter.Write(b)
}

// plainReader is the unlocked file as a seekable stream, one piece in memory at a time.
type plainReader struct {
	ctx    context.Context
	s      *Server
	gcm    cipher.AEAD
	file   *store.File
	light  string // "" = the file itself
	size   int64
	chunks int
	e      served

	pos   int64
	buf   *[]byte // from chunkBufs
	plain []byte  // the piece in buf, unlocked
	at    int     // its index, -1 = none
	quiet bool    // read by the server itself: nothing goes in the history or the cache
	err   error
}

func (p *plainReader) close() {
	if p.buf != nil {
		clear(*p.buf)
		chunkBufs.Put(p.buf)
		p.buf = nil
	}
}

func (p *plainReader) Seek(off int64, whence int) (int64, error) {
	switch whence {
	case io.SeekCurrent:
		off += p.pos
	case io.SeekEnd:
		off += p.size
	}
	if off < 0 {
		return 0, errors.New("seek before the start")
	}
	p.pos = off
	return off, nil
}

func (p *plainReader) Read(b []byte) (int, error) {
	if p.pos >= p.size {
		return 0, io.EOF
	}
	if i := int(p.pos / store.ChunkSize); i != p.at {
		if err := p.load(i); err != nil {
			p.err = err
			return 0, err
		}
	}
	n := copy(b, p.plain[p.pos%store.ChunkSize:])
	p.pos += int64(n)
	return n, nil
}

// load fetches one locked piece (cache first, like any other read), checks and unlocks it.
func (p *plainReader) load(i int) error {
	p.at = -1
	var c *store.Chunk
	var err error
	aad := "vault/v1/chunk|" + p.file.ID
	sizeCT := p.file.SizeCT
	if p.light != "" {
		aad = "vault/v1/light|" + p.file.ID + "|" + p.light
		sizeCT = store.SizeCT(p.size, p.chunks)
		_, c, err = p.s.st.LightChunkOf(p.ctx, p.file.UserID, p.file.ID, p.light, i)
	} else {
		_, c, err = p.s.st.ChunkOf(p.ctx, p.file.UserID, p.file.ID, i)
	}
	if err != nil {
		return err
	}
	if c.Size != store.ChunkSizeCT(p.size, p.chunks, i) {
		return fmt.Errorf("piece %d has %d bytes", i, c.Size)
	}
	if p.buf == nil {
		p.buf = chunkBufs.Get().(*[]byte)
	}
	sealed := (*p.buf)[:c.Size]
	if err := p.s.readLocked(p.ctx, c, sealed, sizeCT, !p.quiet); err != nil {
		return err
	}
	const iv = 12
	p.plain, err = p.gcm.Open(sealed[iv:iv], sealed[:iv], sealed[iv:], []byte(aad+"|"+strconv.Itoa(i)+"|"+strconv.Itoa(p.chunks)))
	if err != nil {
		return fmt.Errorf("unlock piece %d: %w", i, err)
	}
	p.at = i
	if p.quiet {
		return nil
	}
	if p.light != "" {
		p.s.recordLightRead(p.ctx, p.e)
		return nil
	}
	e := p.e
	e.idx, e.size = i, c.Size
	if err := p.s.recordRead(p.ctx, e); err != nil {
		p.s.log.Error("record read", "err", err)
	}
	return nil
}

// readLocked fills b with a whole locked piece, from the disk cache or the storage (then kept in the cache if keep, when allowed).
func (s *Server) readLocked(ctx context.Context, c *store.Chunk, b []byte, fileSizeCT int64, keep bool) error {
	if s.cache != nil {
		if f, ok := s.cache.Get(c.OKey, true); ok {
			ok = wholeFile(f, b)
			_ = f.Close()
			if ok {
				return nil
			}
		}
	}
	if s.backend == nil {
		return errors.New("no storage backend")
	}
	rc, err := s.backend.Get(ctx, c.OKey, 0, -1)
	if err != nil {
		return fmt.Errorf("read piece: %w", err)
	}
	defer rc.Close()
	if _, err := io.ReadFull(rc, b); err != nil {
		return fmt.Errorf("read piece: %w", err)
	}
	if keep && s.cache != nil && (s.backend.Kind() != "dir" || s.cacheOnLocal || s.cfg.CacheLocal) && s.cache.Allowed(fileSizeCT) {
		if err := s.cache.Put(c.OKey, b); err != nil {
			s.log.Error("cache put", "err", err)
		}
	}
	return nil
}

func wholeFile(f *os.File, b []byte) bool {
	fi, err := f.Stat()
	if err != nil || fi.Size() != int64(len(b)) {
		return false
	}
	_, err = io.ReadFull(f, b)
	return err == nil
}
