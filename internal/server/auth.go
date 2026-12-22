package server

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/http"
	"regexp"
	"strings"

	"vault/internal/store"
)

var (
	b64u       = base64.RawURLEncoding
	usernameRe = regexp.MustCompile(`^[a-z0-9_-]{3,24}$`)
)

const (
	defaultIter    = 600_000
	minIter        = 600_000
	maxIter        = 5_000_000
	wrapMasterSize = 12 + 32 + 16 // iv || AES-GCM(master 32 bytes) incl. the tag
)

func (s *Server) registerAuthRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/state", s.handleState)
	mux.HandleFunc("POST /api/join", s.handleJoin)
	mux.HandleFunc("GET /api/kdf", s.handleKdf)
	mux.HandleFunc("POST /api/register", s.handleRegister)
	mux.HandleFunc("POST /api/login", s.handleLogin)
	mux.HandleFunc("POST /api/logout", s.authed(s.handleLogout))
	mux.HandleFunc("GET /api/me", s.authed(s.handleMe))
	mux.HandleFunc("POST /api/me/password", s.authed(s.handleChangePassword))
	s.registerDeviceLinkRoutes(mux)
	s.registerActivityRoutes(mux)
}

type userJSON struct {
	ID        int64  `json:"id"`
	Username  string `json:"username"`
	Admin     bool   `json:"admin"`
	CreatedAt int64  `json:"created_at,omitempty"` // Unix ms, "member since"; only in `me`
}

type kdfJSON struct {
	Salt string `json:"salt"`
	Iter int    `json:"iter"`
}

// meJSON is the "me" object of PROTOCOL.md 6.1.
type meJSON struct {
	User       userJSON `json:"user"`
	WrapMaster string   `json:"wrap_master"`
	Kdf        kdfJSON  `json:"kdf"`
	Disabled   bool     `json:"disabled"`
	Quota      *int64   `json:"quota"`  // bytes; null = no limit
	Used       int64    `json:"used"`   // finished files, bin included
	Bin        int64    `json:"bin"`    // the part of used that is in the bin
	Adding     int64    `json:"adding"` // bytes reserved by unfinished uploads
	SessionID  int64    `json:"session_id"`
	MakesLight bool     `json:"makes_light"` // the server makes the light copies of unlocked folders (4.8)
}

func (s *Server) me(r *http.Request, u *store.User, sessionID int64) (meJSON, error) {
	used, bin, adding, err := s.st.Usage(r.Context(), u.ID)
	if err != nil {
		return meJSON{}, err
	}
	return meJSON{
		User:       userJSON{ID: u.ID, Username: u.Username, Admin: u.Admin, CreatedAt: u.CreatedAt},
		WrapMaster: u.WrapMaster, Kdf: kdfJSON{Salt: u.KdfSalt, Iter: u.KdfIter},
		Disabled: u.Disabled(), Quota: u.Quota, Used: used, Bin: bin, Adding: adding, SessionID: sessionID, MakesLight: s.MakesLight(),
	}, nil
}

// decodeLen decodes b64u and checks the byte length.
func decodeLen(s string, n int) ([]byte, bool) {
	b, err := b64u.DecodeString(s)
	if err != nil || len(b) != n {
		return nil, false
	}
	return b, true
}

func (s *Server) handleState(w http.ResponseWriter, r *http.Request) {
	n, err := s.st.CountUsers(r.Context())
	if err != nil {
		s.internal(w, r, "count users", err)
		return
	}
	out := struct {
		User    *userJSON `json:"user"`
		Version string    `json:"version"`
		First   bool      `json:"first"` // no account exists yet: the next one becomes the admin
	}{Version: s.Version, First: n == 0}
	if sess := s.session(w, r); sess != nil {
		out.User = &userJSON{ID: sess.UserID, Username: sess.Username, Admin: sess.Admin}
	}
	writeJSON(w, http.StatusOK, out)
}

// handleJoin checks an invite code from a link and says how much space it carries (nothing else).
func (s *Server) handleJoin(w http.ResponseWriter, r *http.Request) {
	ipl := s.ipLock(r)
	if s.locked(w, r, ipl, inviteAnyLock) {
		return
	}
	var body struct {
		Code string `json:"code"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	inv, first, err := s.st.InviteInfo(r.Context(), body.Code)
	if errors.Is(err, store.ErrBadInvite) {
		s.failed(r, "invite", ipl, inviteAnyLock)
		apiError(w, http.StatusBadRequest, "bad_invite", "This invite is not valid any more. Ask for a new one.")
		return
	}
	if err != nil {
		s.internal(w, r, "invite info", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"quota": inv.Quota, "first": first, "inviter": inv.InviterName})
}

// handleKdf returns the client's PBKDF2 parameters. Unknown names get a stable fake salt so names cannot be probed.
func (s *Server) handleKdf(w http.ResponseWriter, r *http.Request) {
	name := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("username")))
	if !usernameRe.MatchString(name) {
		apiError(w, http.StatusBadRequest, "bad_request", "That name is not valid.")
		return
	}
	u, err := s.st.UserByName(r.Context(), name)
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, kdfJSON{Salt: u.KdfSalt, Iter: u.KdfIter})
	case errors.Is(err, store.ErrNotFound):
		m := hmac.New(sha256.New, []byte(s.cfg.Secret))
		m.Write([]byte("fake-salt|" + name))
		writeJSON(w, http.StatusOK, kdfJSON{Salt: b64u.EncodeToString(m.Sum(nil)[:16]), Iter: defaultIter})
	default:
		s.internal(w, r, "kdf lookup", err)
	}
}

// startSession opens a session and ties it to the browser's device (`known`: the device that makes the account).
func (s *Server) startSession(w http.ResponseWriter, r *http.Request, userID int64, known bool) (int64, bool) {
	token, err := s.st.CreateSession(r.Context(), userID, DeviceLabel(r.UserAgent()), s.clientIP(r))
	if err != nil {
		s.internal(w, r, "create session", err)
		return 0, false
	}
	sess, err := s.st.SessionByToken(r.Context(), token)
	if err != nil {
		s.internal(w, r, "read new session", err)
		return 0, false
	}
	http.SetCookie(w, s.cookie(s.sessionCookieName(), token, store.SessionTTL))
	s.bindDevice(w, r, userID, sess.ID, known)
	return sess.ID, true
}

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	ipl := s.ipLock(r)
	if s.locked(w, r, ipl, inviteAnyLock) {
		return
	}
	var body struct {
		Invite     string  `json:"invite"`
		Username   string  `json:"username"`
		Kdf        kdfJSON `json:"kdf"`
		Auth       string  `json:"auth"`
		WrapMaster string  `json:"wrap_master"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	body.Username = strings.ToLower(strings.TrimSpace(body.Username))
	auth, okA := decodeLen(body.Auth, 32)
	_, okS := decodeLen(body.Kdf.Salt, 16)
	_, okW := decodeLen(body.WrapMaster, wrapMasterSize)
	if !usernameRe.MatchString(body.Username) || !okA || !okS || !okW || body.Kdf.Iter < minIter || body.Kdf.Iter > maxIter {
		apiError(w, http.StatusBadRequest, "bad_request", "Some details are not valid.")
		return
	}
	aSalt, aHash := store.NewProof(auth)
	u := &store.User{
		Username: body.Username, KdfSalt: body.Kdf.Salt, KdfIter: body.Kdf.Iter,
		AuthSalt: aSalt, AuthHash: aHash, WrapMaster: body.WrapMaster,
	}
	switch err := s.st.CreateUser(r.Context(), u, body.Invite); {
	case err == nil:
	case errors.Is(err, store.ErrBadInvite):
		s.failed(r, "invite", ipl, inviteAnyLock)
		apiError(w, http.StatusBadRequest, "bad_invite", "This invite is not valid any more. Ask for a new one.")
		return
	case errors.Is(err, store.ErrNameTaken):
		apiError(w, http.StatusConflict, "name_taken", "Someone already uses this name. Try another.")
		return
	default:
		s.internal(w, r, "create user", err)
		return
	}
	sid, ok := s.startSession(w, r, u.ID, true)
	if !ok {
		return
	}
	out, err := s.me(r, u, sid)
	if err != nil {
		s.internal(w, r, "me", err)
		return
	}
	writeJSON(w, http.StatusCreated, out)
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		Auth     string `json:"auth"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	name := strings.ToLower(strings.TrimSpace(body.Username))
	keys := []lockKey{s.ipLock(r), userLock(name)}
	if s.locked(w, r, keys...) {
		return
	}
	auth, ok := decodeLen(body.Auth, 32)
	fail := func() {
		counts := s.failed(r, "sign-in", keys...)
		// tries_left: tries before the first lock (the 5th failure locks), counted per name even when the name does
		// not exist, so the answer is the same for a wrong password and an unknown name.
		left := max(0, store.FreeFails-counts[1])
		writeJSON(w, http.StatusUnauthorized, struct {
			apiErr
			TriesLeft int `json:"tries_left"`
		}{apiErr{"bad_login", "The name or the password is not right."}, left})
	}
	if !ok || !usernameRe.MatchString(name) {
		fail()
		return
	}
	u, err := s.st.UserByName(r.Context(), name)
	if errors.Is(err, store.ErrNotFound) {
		store.CheckProof(make([]byte, 16), make([]byte, 32), auth) // keep the timing similar
		fail()
		return
	}
	if err != nil {
		s.internal(w, r, "login lookup", err)
		return
	}
	if !store.CheckProof(u.AuthSalt, u.AuthHash, auth) {
		// a wrong password for a name that exists: the member sees it in their activity (6.7)
		s.event(r.Context(), store.Event{UserID: u.ID, Kind: store.EvSignInFailed, Device: DeviceLabel(r.UserAgent()), IP: s.clientIP(r)})
		fail()
		return
	}
	s.succeeded(r, userLock(name))
	sid, ok := s.startSession(w, r, u.ID, false)
	if !ok {
		return
	}
	out, err := s.me(r, u, sid)
	if err != nil {
		s.internal(w, r, "me", err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	u, err := s.st.UserByID(r.Context(), sess.UserID)
	if err != nil {
		s.internal(w, r, "me", err)
		return
	}
	s.adoptDevice(w, r, sess)
	out, err := s.me(r, u, sess.ID)
	if err != nil {
		s.internal(w, r, "me", err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	_ = s.st.DeleteSession(r.Context(), sess.UserID, sess.ID)
	http.SetCookie(w, s.clearCookie(s.sessionCookieName()))
	w.Header().Set("Clear-Site-Data", `"cache"`) // songs of unlocked folders the browser kept (6.9)
	noContent(w)
}

// handleChangePassword re-keys the account with a new password (PROTOCOL.md 6.1): the browser proves the current
// password and sends the master key re-wrapped under the new one; the server never sees either password. Every
// other session ends, so a device that knew the old password is signed out, and so does an open device link (3.1).
func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	keys := []lockKey{s.ipLock(r), userLock(sess.Username)}
	if s.locked(w, r, keys...) {
		return
	}
	var body struct {
		OldAuth    string  `json:"old_auth"`
		Kdf        kdfJSON `json:"kdf"`
		Auth       string  `json:"auth"`
		WrapMaster string  `json:"wrap_master"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	u, err := s.st.UserByID(r.Context(), sess.UserID)
	if err != nil {
		s.internal(w, r, "change password lookup", err)
		return
	}
	old, okO := decodeLen(body.OldAuth, 32)
	if !okO || !store.CheckProof(u.AuthSalt, u.AuthHash, old) {
		s.failed(r, "password change", keys...)
		apiError(w, http.StatusUnauthorized, "bad_login", "That is not your current password.")
		return
	}
	auth, okA := decodeLen(body.Auth, 32)
	_, okS := decodeLen(body.Kdf.Salt, 16)
	_, okW := decodeLen(body.WrapMaster, wrapMasterSize)
	if !okA || !okS || !okW || body.Kdf.Iter < minIter || body.Kdf.Iter > maxIter {
		apiError(w, http.StatusBadRequest, "bad_request", "Some details are not valid.")
		return
	}
	aSalt, aHash := store.NewProof(auth)
	if err := s.st.ChangePassword(r.Context(), u.ID, sess.ID, body.Kdf.Salt, body.Kdf.Iter, aSalt, aHash, body.WrapMaster); err != nil {
		s.internal(w, r, "change password", err)
		return
	}
	s.succeeded(r, userLock(sess.Username))
	s.did(r, store.EvPassword, 1)
	noContent(w)
}

// DeviceLabel turns a User-Agent into a short human label like "Chrome on Windows" or "Safari on iPhone" (used for
// the session and for the download history).
func DeviceLabel(ua string) string {
	browser := "Browser"
	switch {
	case strings.Contains(ua, "Edg/"):
		browser = "Edge"
	case strings.Contains(ua, "OPR/") || strings.Contains(ua, "Opera"):
		browser = "Opera"
	case strings.Contains(ua, "Firefox/") || strings.Contains(ua, "FxiOS"):
		browser = "Firefox"
	case strings.Contains(ua, "Chrome/") || strings.Contains(ua, "CriOS"):
		browser = "Chrome"
	case strings.Contains(ua, "Safari/"):
		browser = "Safari"
	}
	osName := "unknown device"
	switch {
	case strings.Contains(ua, "Android"):
		osName = "Android"
	case strings.Contains(ua, "iPhone"):
		osName = "iPhone"
	case strings.Contains(ua, "iPad"):
		osName = "iPad"
	case strings.Contains(ua, "Windows"):
		osName = "Windows"
	case strings.Contains(ua, "Mac OS X"):
		osName = "Mac"
	case strings.Contains(ua, "CrOS"):
		osName = "ChromeOS"
	case strings.Contains(ua, "Linux"):
		osName = "Linux"
	}
	return browser + " on " + osName
}
