package server

import (
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"vault/internal/store"
)

// Sharing a file or a folder by link (PROTOCOL.md 4.6, 6.6).
//
// The member's routes need a session and only ever see the member's own shares (404 otherwise). The four /api/s/...
// routes answer people who are not signed in: they never set or read a cookie; `open` needs the share's proof (counted
// like a sign-in, per address and per share), the two reads need a grant this server made for that share. Every read
// is then checked again against the share and the file (store.SharedChunk), so stopping a share, letting it run out,
// moving a file out of a shared folder or deleting it ends access at once, whatever grant a visitor holds.
//
// Nothing here logs a share id, a proof, a grant or a sealed value; the access log shortens /s/<id> paths (logPath).

const (
	shareIDSize    = 16 // share_id: 128 random bits
	grantTTL       = time.Hour
	grantInfo      = "vault/v1/grants"
	grantPrefix    = "vault/v1/grant|"
	grantSize      = 8 + sha256.Size
	shareHeader    = "X-Vault-Share"
	maxShareBody   = 9 << 20 // 500 rows of the largest size, with room to spare
	maxShareTitle  = 8192    // title_s, b64u characters
	maxShareMeta   = 16384   // meta_s, b64u characters (the file's meta plus the folder path)
	shareWrapBytes = 12 + 32 + 16
	ownerWrapNoPw  = 12 + 32 + 16 // iv || AES-GCM(ikm = sk) || tag
	ownerWrapPw    = 12 + 64 + 16 // iv || AES-GCM(ikm = sk || pw) || tag
	shareLockCap   = time.Hour    // a stranger who has the address but not the key cannot lock a link for long
)

func (s *Server) registerShareRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/shares", s.authed(s.handleShareCreate))
	mux.HandleFunc("GET /api/shares", s.authed(s.handleShareList))
	mux.HandleFunc("GET /api/shares/{id}", s.authed(s.handleShareGet))
	mux.HandleFunc("PUT /api/shares/{id}/items", s.authed(s.handleShareItems))
	mux.HandleFunc("DELETE /api/shares/{id}", s.authed(s.handleShareStop))

	mux.HandleFunc("GET /api/s/{id}", s.handleShareInfo)
	mux.HandleFunc("POST /api/s/{id}/open", s.handleShareOpen)
	mux.HandleFunc("GET /api/s/{id}/files/{file}/chunks/{i}", s.handleShareChunk)
	mux.HandleFunc("GET /api/s/{id}/files/{file}/thumb", s.handleShareThumb)
}

// ---- grants ----

// grantKeyFrom derives the key that signs grants from VAULT_SECRET (HKDF-SHA-256, empty salt, its own info string).
func grantKeyFrom(secret string) ([]byte, error) {
	k, err := hkdf.Key(sha256.New, []byte(secret), nil, grantInfo, 32)
	if err != nil {
		return nil, fmt.Errorf("derive the key for shared-link grants: %w", err)
	}
	return k, nil
}

func (s *Server) grantMAC(shareID string, exp int64) []byte {
	m := hmac.New(sha256.New, s.grantKey)
	m.Write([]byte(grantPrefix + shareID + "|" + strconv.FormatInt(exp, 10)))
	return m.Sum(nil)
}

// makeGrant is b64u(expires_at_ms as 8 bytes || HMAC-SHA-256(key, "vault/v1/grant|" + share_id + "|" + expires_at_ms)).
func (s *Server) makeGrant(shareID string, exp int64) string {
	b := make([]byte, 8, grantSize)
	binary.BigEndian.PutUint64(b, uint64(exp))
	return b64u.EncodeToString(append(b, s.grantMAC(shareID, exp)...))
}

// grantValid checks a grant for this share at now: canonical spelling, not run out, and the server's own signature
// (compared in constant time). The server keeps no list of grants.
func (s *Server) grantValid(shareID, grant string, now int64) bool {
	b, ok := decodeExact(grant, grantSize)
	if !ok {
		return false
	}
	exp := int64(binary.BigEndian.Uint64(b[:8]))
	if exp <= now {
		return false
	}
	return hmac.Equal(b[8:], s.grantMAC(shareID, exp))
}

// grantTrack is what the download history keys a grant's reads by: a hash, so the tracker never holds the grant.
func grantTrack(grant string) string {
	h := sha256.Sum256([]byte(grant))
	return hex.EncodeToString(h[:12])
}

// ---- answers ----

// badShare is the one answer for a share that is unknown, stopped or run out (and for an address that cannot be one).
func badShare(w http.ResponseWriter) {
	apiError(w, http.StatusNotFound, "bad_share", "This link no longer works.")
}

func validShareID(id string) bool {
	_, ok := decodeExact(id, shareIDSize)
	return ok
}

// shareLock is the per-share brute-force counter (only made for shares that stand, so nobody can fill the table).
func shareLock(id string) lockKey { return lockKey{"share:" + id, shareLockCap} }

// ---- the member's routes ----

type shareOpenJSON struct {
	At     int64  `json:"at"`
	Device string `json:"device"`
	IP     string `json:"ip"`
}

type shareJSON struct {
	ID          string         `json:"id"`
	Kind        string         `json:"kind"`
	Root        string         `json:"root"`
	Title       string         `json:"title"`
	OwnerWrap   string         `json:"owner_wrap"`
	HasPassword bool           `json:"has_password"`
	Salt        *string        `json:"salt,omitempty"`
	CreatedAt   int64          `json:"created_at"`
	ExpiresAt   *int64         `json:"expires_at,omitempty"`
	StoppedAt   *int64         `json:"stopped_at,omitempty"`
	Files       int64          `json:"files"`
	Opens       int64          `json:"opens"`
	LastOpen    *shareOpenJSON `json:"last_open,omitempty"`
	Sent        int64          `json:"sent"`
}

func shareOut(sh *store.Share) shareJSON {
	out := shareJSON{ID: sh.ID, Kind: sh.Kind, Root: sh.Root, Title: sh.Title, OwnerWrap: sh.OwnerWrap,
		HasPassword: sh.Salt != nil, Salt: sh.Salt, CreatedAt: sh.CreatedAt, ExpiresAt: sh.ExpiresAt, StoppedAt: sh.StoppedAt,
		Files: sh.Files, Opens: sh.Opens, Sent: sh.Sent}
	if o := sh.LastOpen; o != nil {
		out.LastOpen = &shareOpenJSON{At: o.At, Device: o.Device, IP: o.IP}
	}
	return out
}

type shareItemJSON struct {
	File    string `json:"file"`
	KeyWrap string `json:"key_wrap"`
	Meta    string `json:"meta"`
}

// validSealed checks a value sealed by the browser over pad64'd text: b64u, at most max characters, and iv (12) +
// a multiple of 64 bytes (at least 64) + tag (16).
func validSealed(v string, max int) bool {
	if len(v) > max {
		return false
	}
	b, err := b64u.DecodeString(v)
	if err != nil || b64u.EncodeToString(b) != v {
		return false
	}
	body := len(b) - 28
	return body >= 64 && body%64 == 0
}

// shareItems checks the rows of a create or update call and converts them.
func shareItems(in []shareItemJSON) ([]store.ShareItem, bool) {
	if len(in) > 500 {
		return nil, false
	}
	out := make([]store.ShareItem, 0, len(in))
	for _, it := range in {
		if !validID(it.File) || !validSealed(it.Meta, maxShareMeta) {
			return nil, false
		}
		if _, ok := decodeExact(it.KeyWrap, shareWrapBytes); !ok {
			return nil, false
		}
		out = append(out, store.ShareItem{File: it.File, KeyWrap: it.KeyWrap, Meta: it.Meta})
	}
	return out, true
}

func (s *Server) handleShareCreate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID        string          `json:"id"`
		Kind      string          `json:"kind"`
		Root      string          `json:"root"`
		Auth      string          `json:"auth"`
		Salt      *string         `json:"salt"`
		Title     string          `json:"title"`
		OwnerWrap string          `json:"owner_wrap"`
		ExpiresAt *int64          `json:"expires_at"`
		Items     []shareItemJSON `json:"items"`
	}
	if !readJSONMax(w, r, &body, maxShareBody) {
		return
	}
	bad := func() { apiError(w, http.StatusBadRequest, "bad_request", "Some details are not valid.") }
	now := s.now().UnixMilli()
	auth, okA := decodeLen(body.Auth, 32)
	if !validShareID(body.ID) || (body.Kind != "file" && body.Kind != "folder") || !validID(body.Root) || !okA ||
		!validSealed(body.Title, maxShareTitle) {
		bad()
		return
	}
	wrapLen := ownerWrapNoPw
	if body.Salt != nil {
		if _, ok := decodeExact(*body.Salt, 16); !ok {
			bad()
			return
		}
		wrapLen = ownerWrapPw
	}
	if _, ok := decodeExact(body.OwnerWrap, wrapLen); !ok {
		bad()
		return
	}
	if e := body.ExpiresAt; e != nil && (*e <= now || *e > now+store.ShareMaxAhead.Milliseconds()) {
		bad()
		return
	}
	items, ok := shareItems(body.Items)
	if !ok {
		bad()
		return
	}
	sh, err := s.st.CreateShare(r.Context(), store.NewShare{ID: body.ID, UserID: sessionOf(r).UserID, Kind: body.Kind, Root: body.Root,
		Auth: auth, Salt: body.Salt, Title: body.Title, OwnerWrap: body.OwnerWrap, ExpiresAt: body.ExpiresAt, Items: items}, now)
	switch {
	case errors.Is(err, store.ErrExists):
		apiError(w, http.StatusConflict, "exists", "That already exists.")
	case errors.Is(err, store.ErrTooMany):
		apiError(w, http.StatusConflict, "too_many", "You have too many shared links, or this one has too many files.")
	case errors.Is(err, store.ErrInvalid):
		bad()
	case err != nil:
		s.internal(w, r, "create share", err)
	default:
		s.did(r, store.EvShareMade, 1)
		writeJSON(w, http.StatusCreated, shareOut(sh))
	}
}

func (s *Server) handleShareList(w http.ResponseWriter, r *http.Request) {
	list, err := s.st.Shares(r.Context(), sessionOf(r).UserID, s.now().UnixMilli())
	if err != nil {
		s.internal(w, r, "list shares", err)
		return
	}
	out := make([]shareJSON, 0, len(list))
	for _, sh := range list {
		out = append(out, shareOut(sh))
	}
	writeJSON(w, http.StatusOK, out)
}

func notYours(w http.ResponseWriter) {
	apiError(w, http.StatusNotFound, "not_found", "That isn't here any more.")
}

func (s *Server) handleShareGet(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !validShareID(id) {
		notYours(w)
		return
	}
	sh, items, opens, err := s.st.ShareOf(r.Context(), sessionOf(r).UserID, id)
	if errors.Is(err, store.ErrNotFound) {
		notYours(w)
		return
	}
	if err != nil {
		s.internal(w, r, "read share", err)
		return
	}
	list := make([]shareOpenJSON, 0, len(opens))
	for _, o := range opens {
		list = append(list, shareOpenJSON{At: o.At, Device: o.Device, IP: o.IP})
	}
	writeJSON(w, http.StatusOK, struct {
		shareJSON
		Items     []string        `json:"items"`
		OpensList []shareOpenJSON `json:"opens_list"`
	}{shareOut(sh), items, list})
}

func (s *Server) handleShareItems(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !validShareID(id) {
		notYours(w)
		return
	}
	var body struct {
		Add    []shareItemJSON `json:"add"`
		Remove []string        `json:"remove"`
		Title  *string         `json:"title"`
	}
	if !readJSONMax(w, r, &body, maxShareBody) {
		return
	}
	bad := func() { apiError(w, http.StatusBadRequest, "bad_request", "Some details are not valid.") }
	add, ok := shareItems(body.Add)
	if !ok || len(body.Remove) > 500 || !validIDs(body.Remove) {
		bad()
		return
	}
	if body.Title != nil && !validSealed(*body.Title, maxShareTitle) {
		bad()
		return
	}
	err := s.st.UpdateShare(r.Context(), sessionOf(r).UserID, id, add, body.Remove, body.Title, s.now().UnixMilli())
	switch {
	case errors.Is(err, store.ErrNotFound):
		notYours(w)
	case errors.Is(err, store.ErrEnded):
		apiError(w, http.StatusConflict, "ended", "This link was stopped or has run out.")
	case errors.Is(err, store.ErrTooMany):
		apiError(w, http.StatusConflict, "too_many", "This link has too many files.")
	case errors.Is(err, store.ErrInvalid):
		bad()
	case err != nil:
		s.internal(w, r, "update share", err)
	default:
		noContent(w)
	}
}

func (s *Server) handleShareStop(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !validShareID(id) {
		notYours(w)
		return
	}
	err := s.st.StopShare(r.Context(), sessionOf(r).UserID, id, s.now().UnixMilli())
	switch {
	case errors.Is(err, store.ErrNotFound):
		notYours(w)
	case err != nil:
		s.internal(w, r, "stop share", err)
	default:
		s.did(r, store.EvShareStopped, 1)
		noContent(w)
	}
}

// ---- the visitor's routes (no session) ----

// standingShare returns the share when it exists and stands; nil (and no error) otherwise.
func (s *Server) standingShare(r *http.Request, id string, now int64) (*store.Share, error) {
	if !validShareID(id) {
		return nil, nil
	}
	sh, err := s.st.ShareByID(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !sh.Live(now) {
		return nil, nil
	}
	return sh, nil
}

// handleShareInfo tells the visitor's page whether a password is needed (and the salt to stretch it with).
func (s *Server) handleShareInfo(w http.ResponseWriter, r *http.Request) {
	sh, err := s.standingShare(r, r.PathValue("id"), s.now().UnixMilli())
	if err != nil {
		s.internal(w, r, "read share", err)
		return
	}
	if sh == nil {
		badShare(w)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Kind        string  `json:"kind"`
		HasPassword bool    `json:"has_password"`
		Salt        *string `json:"salt,omitempty"`
	}{sh.Kind, sh.Salt != nil, sh.Salt})
}

type openItemJSON struct {
	File    string `json:"file"`
	Size    int64  `json:"size"`
	Chunks  int    `json:"chunks"`
	Ext     string `json:"ext"`
	Kind    string `json:"kind"`
	Thumb   bool   `json:"thumb"`
	KeyWrap string `json:"key_wrap"`
	Meta    string `json:"meta"`
}

// handleShareOpen checks the visitor's proof and answers with a grant and the files. Like sign-in: a locked address
// is refused before anything is read; failures count against the address (the one counter every check shares) and,
// for a share that stands, against the share (capped at an hour). Unknown, stopped and run-out shares get the one
// bad_share answer, after the same proof check.
func (s *Server) handleShareOpen(w http.ResponseWriter, r *http.Request) {
	ipl := s.ipLock(r)
	if s.locked(w, r, ipl) {
		return
	}
	var body struct {
		Auth string `json:"auth"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	auth, _ := decodeLen(body.Auth, 32) // a malformed proof is a wrong proof
	now := s.now().UnixMilli()
	id := r.PathValue("id")
	sh, err := s.standingShare(r, id, now)
	if err != nil {
		s.internal(w, r, "read share", err)
		return
	}
	if sh == nil {
		store.CheckNoShareProof(auth) // the same work as a real check
		s.failed(r, "share", ipl)
		badShare(w)
		return
	}
	sl := shareLock(sh.ID)
	if s.locked(w, r, sl) {
		return
	}
	if auth == nil || !sh.CheckProof(auth) {
		counts := s.failed(r, "share", ipl, sl)
		// Tries before the first pause (the 5th failure in a row locks), whichever of the two counters is nearer.
		left := max(0, store.FreeFails-max(counts[0], counts[1]))
		writeJSON(w, http.StatusUnauthorized, struct {
			apiErr
			TriesLeft int `json:"tries_left"`
		}{apiErr{"bad_share_proof", "That password does not open this link."}, left})
		return
	}
	s.succeeded(r, sl)
	items, err := s.st.ShareItems(r.Context(), sh)
	if err != nil {
		s.internal(w, r, "list share items", err)
		return
	}
	if err := s.st.RecordShareOpen(r.Context(), sh.ID, store.ShareOpen{At: now, Device: DeviceLabel(r.UserAgent()), IP: s.clientIP(r)}); err != nil {
		s.log.Error("record share open", "err", err, "req", requestID(r))
	}
	s.event(r.Context(), store.Event{UserID: sh.UserID, Kind: store.EvShareOpened, At: now, Device: DeviceLabel(r.UserAgent()), IP: s.clientIP(r)})
	exp := now + grantTTL.Milliseconds()
	if sh.ExpiresAt != nil && *sh.ExpiresAt < exp {
		exp = *sh.ExpiresAt
	}
	list := make([]openItemJSON, 0, len(items))
	for _, it := range items {
		list = append(list, openItemJSON{File: it.File, Size: it.SizeCT, Chunks: it.Chunks, Ext: it.Ext, Kind: it.Kind,
			Thumb: it.Thumb, KeyWrap: it.KeyWrap, Meta: it.Meta})
	}
	writeJSON(w, http.StatusOK, struct {
		Grant          string         `json:"grant"`
		GrantExpiresAt int64          `json:"grant_expires_at"`
		Kind           string         `json:"kind"`
		Title          string         `json:"title"`
		ExpiresAt      *int64         `json:"expires_at,omitempty"`
		Items          []openItemJSON `json:"items"`
	}{s.makeGrant(sh.ID, exp), exp, sh.Kind, sh.Title, sh.ExpiresAt, list})
}

// shareRead does what both reads through a share do first: the address, then the grant. It returns false when it
// has answered.
func (s *Server) shareRead(w http.ResponseWriter, r *http.Request) (id, file, grant string, now int64, ok bool) {
	id, file = r.PathValue("id"), r.PathValue("file")
	w.Header().Set("Cache-Control", "no-store") // a stopped share must never be read from a browser's cache
	if !validShareID(id) || !validID(file) {
		badShare(w)
		return
	}
	now = s.now().UnixMilli()
	grant = r.Header.Get(shareHeader)
	if !s.grantValid(id, grant, now) {
		apiError(w, http.StatusUnauthorized, "bad_grant", "Open the link again.")
		return
	}
	return id, file, grant, now, true
}

// notShared answers a read that failed the checks: the one bad_share answer when the share no longer stands, else
// not_found (the share stands but this file is no longer in it).
func (s *Server) notShared(w http.ResponseWriter, r *http.Request, id string, now int64) {
	stands, err := s.st.ShareStands(r.Context(), id, now)
	if err != nil {
		s.internal(w, r, "read share", err)
		return
	}
	if !stands {
		badShare(w)
		return
	}
	apiError(w, http.StatusNotFound, "not_found", "This file is no longer shared.")
}

func (s *Server) handleShareChunk(w http.ResponseWriter, r *http.Request) {
	id, file, grant, now, ok := s.shareRead(w, r)
	if !ok {
		return
	}
	idx, err := strconv.Atoi(r.PathValue("i"))
	if err != nil || idx < 0 {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	f, c, err := s.st.SharedChunk(r.Context(), id, file, idx, now)
	if errors.Is(err, store.ErrNotShared) {
		s.notShared(w, r, id, now)
		return
	}
	if err != nil {
		s.internal(w, r, "shared chunk lookup", err)
		return
	}
	intent := r.Header.Get("X-Vault-Intent") == "download"
	if !s.sendChunk(w, r, f, c, intent) {
		return
	}
	if err := s.st.AddShareSent(r.Context(), id, c.Size); err != nil {
		s.log.Error("count share bytes", "err", err, "req", requestID(r))
	}
	if err := s.recordRead(r.Context(), served{link: grantTrack(grant), file: f, idx: idx, size: c.Size, intent: intent,
		ip: s.clientIP(r), device: DeviceLabel(r.UserAgent())}); err != nil {
		s.log.Error("record read", "err", err, "req", requestID(r))
	}
}

func (s *Server) handleShareThumb(w http.ResponseWriter, r *http.Request) {
	id, file, _, now, ok := s.shareRead(w, r)
	if !ok {
		return
	}
	f, err := s.st.SharedFile(r.Context(), id, file, now)
	if errors.Is(err, store.ErrNotShared) {
		s.notShared(w, r, id, now)
		return
	}
	if err != nil {
		s.internal(w, r, "shared file lookup", err)
		return
	}
	if !f.Thumb {
		apiError(w, http.StatusNotFound, "not_found", "No thumbnail.")
		return
	}
	if n := s.sendThumb(w, r, f.ID, "no-store"); n > 0 {
		if err := s.st.AddShareSent(r.Context(), id, n); err != nil {
			s.log.Error("count share bytes", "err", err, "req", requestID(r))
		}
	}
}
