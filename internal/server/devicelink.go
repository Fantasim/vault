package server

import (
	"errors"
	"net/http"

	"vault/internal/store"
)

// Signing in on another device with a QR code (PROTOCOL.md 3.1). The signed-in device proves the password to itself
// (the server is not asked), then hands the server a link: an id and a proof derived from a secret that only travels
// inside the QR code, and the master key wrapped under a key derived from that same secret. The new device claims
// the link with the id and the proof and gets the wrapped key and a session. The server never sees the secret, so it
// cannot open the wrapped key. Nothing here logs an id, a proof or a wrap.

const dlIDSize = 16 // dl_id: 128 bits

func (s *Server) registerDeviceLinkRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/me/device-link", s.authed(s.handleDeviceLinkCreate))
	mux.HandleFunc("GET /api/me/device-link", s.authed(s.handleDeviceLinkState))
	mux.HandleFunc("DELETE /api/me/device-link", s.authed(s.handleDeviceLinkCancel))
	mux.HandleFunc("POST /api/device-link/claim", s.handleDeviceLinkClaim)
}

// decodeExact is decodeLen that also refuses a non-canonical spelling, so one id has exactly one string form.
func decodeExact(v string, n int) ([]byte, bool) {
	b, ok := decodeLen(v, n)
	if !ok || b64u.EncodeToString(b) != v {
		return nil, false
	}
	return b, true
}

func (s *Server) handleDeviceLinkCreate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID   string `json:"id"`
		Auth string `json:"auth"`
		Wrap string `json:"wrap"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	_, okID := decodeExact(body.ID, dlIDSize)
	auth, okA := decodeLen(body.Auth, 32)
	_, okW := decodeLen(body.Wrap, wrapMasterSize) // iv || AES-GCM(master) || tag, the size of wrap_master
	if !okID || !okA || !okW {
		apiError(w, http.StatusBadRequest, "bad_request", "Some details are not valid.")
		return
	}
	expires, err := s.st.CreateDeviceLink(r.Context(), sessionOf(r).UserID, body.ID, auth, body.Wrap)
	if errors.Is(err, store.ErrExists) {
		apiError(w, http.StatusConflict, "exists", "That already exists.")
		return
	}
	if err != nil {
		s.internal(w, r, "create device link", err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]int64{"expires_at": expires})
}

// handleDeviceLinkState tells the signed-in device whether its code was used (it polls while the code is on screen).
// `id` lets it tell its own link from a newer one made on another of its devices.
func (s *Server) handleDeviceLinkState(w http.ResponseWriter, r *http.Request) {
	type stateJSON struct {
		Open      bool   `json:"open"`
		ID        string `json:"id,omitempty"`
		ExpiresAt int64  `json:"expires_at,omitempty"`
		UsedAt    *int64 `json:"used_at,omitempty"`
	}
	d, err := s.st.DeviceLinkState(r.Context(), sessionOf(r).UserID)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeJSON(w, http.StatusOK, stateJSON{})
	case err != nil:
		s.internal(w, r, "device link state", err)
	default:
		writeJSON(w, http.StatusOK, stateJSON{Open: d.Open, ID: d.ID, ExpiresAt: d.ExpiresAt, UsedAt: d.UsedAt})
	}
}

func (s *Server) handleDeviceLinkCancel(w http.ResponseWriter, r *http.Request) {
	if err := s.st.CancelDeviceLink(r.Context(), sessionOf(r).UserID); err != nil {
		s.internal(w, r, "cancel device link", err)
		return
	}
	noContent(w)
}

// handleDeviceLinkClaim signs the new device in. Like sign-in, failures count against the address (the one counter
// shared by every kind of check) and a locked address is refused before anything is checked. Unknown, used,
// cancelled and expired links and wrong proofs all get the same answer.
func (s *Server) handleDeviceLinkClaim(w http.ResponseWriter, r *http.Request) {
	ipl := s.ipLock(r)
	if s.locked(w, r, ipl) {
		return
	}
	var body struct {
		ID   string `json:"id"`
		Auth string `json:"auth"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	bad := func() {
		s.failed(r, "device link", ipl)
		apiError(w, http.StatusNotFound, "bad_device_link", "This code no longer works. Show a new one on your signed-in device.")
	}
	_, okID := decodeExact(body.ID, dlIDSize)
	auth, okA := decodeLen(body.Auth, 32)
	if !okID || !okA {
		store.CheckProof(make([]byte, 16), make([]byte, 32), auth) // keep the timing similar
		bad()
		return
	}
	c, err := s.st.ClaimDeviceLink(r.Context(), body.ID, auth, DeviceLabel(r.UserAgent()), s.clientIP(r))
	if errors.Is(err, store.ErrBadDeviceLink) {
		bad()
		return
	}
	if err != nil {
		s.internal(w, r, "claim device link", err)
		return
	}
	http.SetCookie(w, s.cookie(s.sessionCookieName(), c.Token, store.SessionTTL))
	s.bindDevice(w, r, c.User.ID, c.SessionID, false)
	me, err := s.me(r, c.User, c.SessionID)
	if err != nil {
		s.internal(w, r, "me", err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Me     meJSON `json:"me"`
		WrapDl string `json:"wrap_dl"`
	}{me, c.Wrap})
}
