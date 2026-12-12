package server

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"vault/internal/store"
)

// Activity and devices (PROTOCOL.md 6.7): what each device did on a member's account, for the member alone.

const deviceCookie = "vault_dev"

func (s *Server) registerActivityRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/activity/summary", s.authed(s.handleActivitySummary))
	mux.HandleFunc("GET /api/activity", s.authed(s.handleActivity))
	mux.HandleFunc("POST /api/activity/ack", s.authed(s.handleActivityAck))
	mux.HandleFunc("POST /api/devices/{id}/known", s.authed(s.handleDeviceKnown))
	mux.HandleFunc("POST /api/devices/{id}/signout", s.authed(s.handleDeviceSignOut))
}

// deviceCookieName: like the session cookie, __Host- in production.
func (s *Server) deviceCookieName() string {
	if s.cfg.DevMode {
		return deviceCookie
	}
	return "__Host-" + deviceCookie
}

func (s *Server) deviceToken(r *http.Request) string {
	c, err := r.Cookie(s.deviceCookieName())
	if err != nil {
		return ""
	}
	return c.Value
}

// bindDevice ties a session that just started to the browser's device (making one when the browser has no token or
// an unknown one), sends the token back and writes the "signin" line. A failure is logged and never stops a sign-in.
func (s *Server) bindDevice(w http.ResponseWriter, r *http.Request, userID, sessionID int64, known bool) {
	label, ip := DeviceLabel(r.UserAgent()), s.clientIP(r)
	token, id, err := s.st.BindDevice(r.Context(), userID, sessionID, s.deviceToken(r), label, ip, known)
	if err != nil {
		s.log.Error("bind device", "err", err, "req", requestID(r))
		return
	}
	http.SetCookie(w, s.cookie(s.deviceCookieName(), token, store.DeviceCookieTTL))
	s.event(r.Context(), store.Event{UserID: userID, DeviceID: id, Kind: store.EvSignIn, Device: label, IP: ip})
}

// adoptDevice gives the browser of a session older than devices its token (once: when it has none that fits).
func (s *Server) adoptDevice(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	if sess.DeviceID == 0 {
		return
	}
	ok, err := s.st.DeviceHasToken(r.Context(), sess.UserID, sess.DeviceID, s.deviceToken(r))
	if err != nil || ok {
		return
	}
	token, err := s.st.AdoptDevice(r.Context(), sess.UserID, sess.DeviceID)
	if err != nil {
		s.log.Error("adopt device", "err", err, "req", requestID(r))
		return
	}
	http.SetCookie(w, s.cookie(s.deviceCookieName(), token, store.DeviceCookieTTL))
}

// event writes a line of activity. It never fails a request: the thing was done whether or not it could be noted.
func (s *Server) event(ctx context.Context, e store.Event) {
	if e.At == 0 {
		e.At = s.now().UnixMilli()
	}
	// the request's context may already be over (a client that went away after its read): the line is still written
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err := s.st.RecordEvent(ctx, e); err != nil {
		s.log.Error("record activity", "err", err, "kind", e.Kind)
	}
}

// did writes a line for something the signed-in member's device just did.
func (s *Server) did(r *http.Request, kind string, n int, files ...string) {
	sess := sessionOf(r)
	s.event(r.Context(), store.Event{UserID: sess.UserID, DeviceID: sess.DeviceID, Kind: kind, N: n, Files: files,
		Device: DeviceLabel(r.UserAgent()), IP: s.clientIP(r)})
}

type deviceJSON struct {
	ID         int64  `json:"id"`
	Label      string `json:"label"`
	IP         string `json:"ip"`
	FirstSeen  int64  `json:"first_seen"`
	LastSeen   int64  `json:"last_seen"`
	ThisDevice bool   `json:"this_device"`
	Known      bool   `json:"known"`
	SignedIn   bool   `json:"signed_in"`
}

type dayJSON struct {
	Day   int64 `json:"day"`
	N     int   `json:"n"`
	Other int   `json:"other"`
	Alert int   `json:"alert"`
}

type failedJSON struct {
	N      int    `json:"n"`
	LastAt int64  `json:"last_at"`
	Device string `json:"device"`
	IP     string `json:"ip"`
}

const (
	activityDaysMax = 371 // 53 weeks
	tzMaxMinutes    = 14 * 60
)

func intParam(r *http.Request, name string, def, lo, hi int64) int64 {
	v := r.URL.Query().Get(name)
	if v == "" {
		return def
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil {
		return def
	}
	return min(max(n, lo), hi)
}

func (s *Server) handleActivitySummary(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	tz := intParam(r, "tz", 0, -tzMaxMinutes, tzMaxMinutes) * 60_000
	days := intParam(r, "days", activityDaysMax, 1, activityDaysMax)
	now := s.now().UnixMilli()
	// from the start of the first day asked for, in the browser's offset
	since := ((now+tz)/86_400_000-(days-1))*86_400_000 - tz
	list, err := s.st.EventDays(r.Context(), sess.UserID, sess.DeviceID, tz, since)
	if err != nil {
		s.internal(w, r, "activity days", err)
		return
	}
	devs, err := s.st.Devices(r.Context(), sess.UserID)
	if err != nil {
		s.internal(w, r, "list devices", err)
		return
	}
	failed, err := s.st.FailedSince(r.Context(), sess.UserID)
	if err != nil {
		s.internal(w, r, "wrong passwords", err)
		return
	}
	out := struct {
		Days    []dayJSON    `json:"days"`
		Devices []deviceJSON `json:"devices"`
		Failed  *failedJSON  `json:"failed"`
	}{Days: make([]dayJSON, 0, len(list)), Devices: make([]deviceJSON, 0, len(devs))}
	for _, d := range list {
		out.Days = append(out.Days, dayJSON{Day: d.Day, N: d.N, Other: d.Other, Alert: d.Alert})
	}
	for _, d := range devs {
		out.Devices = append(out.Devices, deviceJSON{ID: d.ID, Label: d.Label, IP: d.IP, FirstSeen: d.FirstSeen, LastSeen: d.LastSeen,
			ThisDevice: d.ID == sess.DeviceID, Known: d.Known, SignedIn: d.SignedIn})
	}
	if failed != nil {
		out.Failed = &failedJSON{N: failed.N, LastAt: failed.LastAt, Device: failed.Device, IP: failed.IP}
	}
	writeJSON(w, http.StatusOK, out)
}

type eventJSON struct {
	ID         int64    `json:"id"`
	At         int64    `json:"at"`
	LastAt     int64    `json:"last_at"`
	Kind       string   `json:"kind"`
	N          int      `json:"n"`
	Files      []string `json:"files"`
	DeviceID   int64    `json:"device_id"`
	Device     string   `json:"device"`
	IP         string   `json:"ip"`
	ThisDevice bool     `json:"this_device"`
	Known      bool     `json:"known"`
}

func (s *Server) handleActivity(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	const far = int64(1) << 53
	from := intParam(r, "from", 0, 0, far)
	to := intParam(r, "to", 0, 0, far)
	before := intParam(r, "before", 0, 0, far)
	limit := int(intParam(r, "limit", 50, 1, 100))
	list, err := s.st.Events(r.Context(), sess.UserID, from, to, before, limit)
	if err != nil {
		s.internal(w, r, "list activity", err)
		return
	}
	out := make([]eventJSON, 0, len(list))
	for _, e := range list {
		files := e.Files
		if files == nil {
			files = []string{}
		}
		out = append(out, eventJSON{ID: e.ID, At: e.At, LastAt: e.LastAt, Kind: e.Kind, N: e.N, Files: files, DeviceID: e.DeviceID,
			Device: e.Device, IP: e.IP, ThisDevice: e.DeviceID != 0 && e.DeviceID == sess.DeviceID, Known: e.Known})
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleActivityAck(w http.ResponseWriter, r *http.Request) {
	if err := s.st.AckActivity(r.Context(), sessionOf(r).UserID); err != nil {
		s.internal(w, r, "ack activity", err)
		return
	}
	noContent(w)
}

func deviceID(r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	return id, err == nil && id > 0
}

func (s *Server) handleDeviceKnown(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	id, ok := deviceID(r)
	if !ok {
		apiError(w, http.StatusNotFound, "not_found", "That is not there any more.")
		return
	}
	err := s.st.MarkDeviceKnown(r.Context(), sess.UserID, id, sess.DeviceID)
	switch {
	case errors.Is(err, store.ErrSameDevice):
		apiError(w, http.StatusConflict, "same_device", "Say this from another of your devices.")
	case errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusNotFound, "not_found", "That is not there any more.")
	case err != nil:
		s.internal(w, r, "mark device known", err)
	default:
		noContent(w)
	}
}

func (s *Server) handleDeviceSignOut(w http.ResponseWriter, r *http.Request) {
	sess := sessionOf(r)
	id, ok := deviceID(r)
	if !ok {
		apiError(w, http.StatusNotFound, "not_found", "That is not there any more.")
		return
	}
	err := s.st.SignOutDevice(r.Context(), sess.UserID, id)
	switch {
	case errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusNotFound, "not_found", "That is not there any more.")
	case err != nil:
		s.internal(w, r, "sign out device", err)
	default:
		if id == sess.DeviceID {
			http.SetCookie(w, s.clearCookie(s.sessionCookieName()))
		}
		noContent(w)
	}
}
