package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"

	"vault/internal/store"
)

// A device link as the signed-in browser makes it (PROTOCOL.md 3.1): an id, a proof and the wrapped master key.
type dlink struct{ id, auth, wrap string }

func newLink() dlink { return dlink{id: rnd(16), auth: rnd(32), wrap: rnd(wrapMasterSize)} }

func (a *account) makeLink(l dlink) (int, obj) {
	a.e.t.Helper()
	code, b := a.do("POST", "/api/me/device-link", obj{"id": l.id, "auth": l.auth, "wrap": l.wrap})
	return code, decode(a.e.t, b)
}

func (a *account) linkState() obj {
	a.e.t.Helper()
	code, _, b := a.get("/api/me/device-link")
	if code != 200 {
		a.e.t.Fatalf("link state: %d %s", code, b)
	}
	return decode(a.e.t, b)
}

type claimed struct {
	Me     meJSON `json:"me"`
	WrapDl string `json:"wrap_dl"`
}

// claim is the new device: a fresh browser (no cookie) from its own address.
func (e *env) claim(l dlink, ip string) (int, http.Header, []byte, *http.Client) {
	e.t.Helper()
	c := e.newClient()
	code, hdr, b := e.do(c, "POST", "/api/device-link/claim", obj{"id": l.id, "auth": l.auth}, "X-Forwarded-For", ip)
	return code, hdr, b, c
}

const badLinkBody = `{"error":"bad_device_link","message":"This code no longer works. Show a new one on your signed-in device."}` + "\n"

func expectBadLink(t *testing.T, what string, code int, body []byte) {
	t.Helper()
	if code != 404 || string(body) != badLinkBody {
		t.Fatalf("%s: %d %s, want the one bad_device_link answer", what, code, body)
	}
}

func TestDeviceLinkSignsTheNewDeviceIn(t *testing.T) {
	w := newWorld(t, 0)
	l := newLink()
	code, m := w.marie.makeLink(l)
	exp, _ := m["expires_at"].(float64)
	now := float64(store.NowMs())
	if code != 201 || exp < now+9*60_000 || exp > now+10*60_000+1000 {
		t.Fatalf("create: %d %v (expires in %.0f ms)", code, m, exp-now)
	}
	st := w.marie.linkState()
	if st["open"] != true || st["id"] != l.id || st["expires_at"] != exp || st["used_at"] != nil {
		t.Fatalf("state while open: %v", st)
	}

	code, hdr, body, phone := w.e.claim(l, "198.51.100.40")
	if code != 200 {
		t.Fatalf("claim: %d %s", code, body)
	}
	var out claimed
	if err := json.Unmarshal(body, &out); err != nil {
		t.Fatal(err)
	}
	if out.WrapDl != l.wrap || out.Me.User.Username != "marie" || out.Me.WrapMaster != w.marie.me.WrapMaster || out.Me.Kdf != w.marie.me.Kdf {
		t.Fatalf("claim answer: %s", body)
	}
	// A NEW session, with the cookie exactly as sign-in sets it.
	if out.Me.SessionID == 0 || out.Me.SessionID == w.marie.me.SessionID {
		t.Fatalf("new session id: %d (marie's own: %d)", out.Me.SessionID, w.marie.me.SessionID)
	}
	var set string
	for _, c := range hdr.Values("Set-Cookie") {
		if strings.HasPrefix(c, sessionCookie+"=") {
			set = c
		}
	}
	for _, want := range []string{"HttpOnly", "SameSite=Strict", "Path=/", "Max-Age=2592000"} {
		if !strings.Contains(set, want) {
			t.Errorf("cookie %q lacks %s", set, want)
		}
	}
	if code, _, b := w.e.do(phone, "GET", "/api/me", nil); code != 200 || !strings.Contains(string(b), `"username":"marie"`) {
		t.Fatalf("the new device is signed in: %d %s", code, b)
	}
	var label, ip string
	var expires int64
	_ = w.e.st.DB().QueryRow(`SELECT label, ip, expires_at FROM sessions WHERE id = ?`, out.Me.SessionID).Scan(&label, &ip, &expires)
	if ip != "198.51.100.40" || label == "" || expires < store.NowMs()+store.SessionTTL.Milliseconds()-60_000 {
		t.Fatalf("session row: %q %q %d", label, ip, expires)
	}

	// The signed-in device learns it was used; the server no longer holds the wrapped key.
	st = w.marie.linkState()
	if st["open"] != false || st["id"] != l.id || st["used_at"] == nil {
		t.Fatalf("state after use: %v", st)
	}
	var wrap string
	_ = w.e.st.DB().QueryRow(`SELECT wrap FROM device_links WHERE id = ?`, l.id).Scan(&wrap)
	if wrap != "" {
		t.Fatal("the wrapped key must be forgotten once used")
	}
	// Single use.
	code, _, body, _ = w.e.claim(l, "198.51.100.41")
	expectBadLink(t, "second claim", code, body)
}

func TestDeviceLinkNewOneReplacesTheOld(t *testing.T) {
	w := newWorld(t, 0)
	a, b := newLink(), newLink()
	w.marie.makeLink(a)
	if code, m := w.marie.makeLink(b); code != 201 {
		t.Fatalf("second link: %d %v", code, m)
	}
	if st := w.marie.linkState(); st["id"] != b.id || st["open"] != true {
		t.Fatalf("state: %v", st)
	}
	var n int
	_ = w.e.st.DB().QueryRow(`SELECT COUNT(*) FROM device_links`).Scan(&n)
	if n != 1 {
		t.Fatalf("one link per account, found %d", n)
	}
	code, _, body, _ := w.e.claim(a, "198.51.100.42")
	expectBadLink(t, "replaced link", code, body)
	if code, _, body, _ := w.e.claim(b, "198.51.100.43"); code != 200 {
		t.Fatalf("new link: %d %s", code, body)
	}
}

func TestDeviceLinkCancel(t *testing.T) {
	w := newWorld(t, 0)
	l := newLink()
	w.marie.makeLink(l)
	if code, b := w.marie.do("DELETE", "/api/me/device-link", nil); code != 204 {
		t.Fatalf("cancel: %d %s", code, b)
	}
	if st := w.marie.linkState(); st["open"] != false || st["used_at"] != nil {
		t.Fatalf("state after cancel: %v", st)
	}
	var wrap string
	_ = w.e.st.DB().QueryRow(`SELECT wrap FROM device_links WHERE id = ?`, l.id).Scan(&wrap)
	if wrap != "" {
		t.Fatal("a cancelled link must forget the wrapped key")
	}
	code, _, body, _ := w.e.claim(l, "198.51.100.44")
	expectBadLink(t, "cancelled link", code, body)
	// Cancelling with nothing open is fine.
	if code, _ := w.marie.do("DELETE", "/api/me/device-link", nil); code != 204 {
		t.Fatalf("second cancel: %d", code)
	}
}

func TestDeviceLinkExpiresAfterTenMinutesAndIsPurged(t *testing.T) {
	w := newWorld(t, 0)
	l := newLink()
	w.marie.makeLink(l)
	if _, err := w.e.st.DB().Exec(`UPDATE device_links SET expires_at = ?`, store.NowMs()-1); err != nil {
		t.Fatal(err)
	}
	if st := w.marie.linkState(); st["open"] != false {
		t.Fatalf("an expired link is not open: %v", st)
	}
	code, _, body, _ := w.e.claim(l, "198.51.100.45")
	expectBadLink(t, "expired link", code, body)
	if err := w.e.st.PurgeExpired(ctx()); err != nil {
		t.Fatal(err)
	}
	var n int
	_ = w.e.st.DB().QueryRow(`SELECT COUNT(*) FROM device_links`).Scan(&n)
	if n != 0 {
		t.Fatalf("expired links must be purged, %d left", n)
	}
	if st := w.marie.linkState(); st["open"] != false || len(st) != 1 {
		t.Fatalf("no link: %v", st)
	}
	// An open link is not purged.
	w.marie.makeLink(newLink())
	_ = w.e.st.PurgeExpired(ctx())
	_ = w.e.st.DB().QueryRow(`SELECT COUNT(*) FROM device_links`).Scan(&n)
	if n != 1 {
		t.Fatal("an open link must survive the purge")
	}
}

func TestDeviceLinkIsUsedOnceEvenWhenClaimsRace(t *testing.T) {
	w := newWorld(t, 0)
	l := newLink()
	w.marie.makeLink(l)
	const n = 12
	codes := make([]int, n)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			b, _ := json.Marshal(obj{"id": l.id, "auth": l.auth})
			req, _ := http.NewRequest("POST", w.e.ts.URL+"/api/device-link/claim", bytes.NewReader(b))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-Vault", "1")
			req.Header.Set("X-Forwarded-For", "203.0.113."+itoa(100+i)) // one address each: the lockout stays out of it
			<-start
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				return
			}
			_, _ = io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
			codes[i] = resp.StatusCode
		}()
	}
	close(start)
	wg.Wait()
	won, lost := 0, 0
	for _, c := range codes {
		switch c {
		case 200:
			won++
		case 404:
			lost++
		}
	}
	if won != 1 || lost != n-1 {
		t.Fatalf("racing claims: %v (want exactly one 200)", codes)
	}
	var sessions int
	_ = w.e.st.DB().QueryRow(`SELECT COUNT(*) FROM sessions WHERE user_id = ?`, w.marie.me.User.ID).Scan(&sessions)
	if sessions != 2 { // marie's own and the one winner
		t.Fatalf("sessions: %d", sessions)
	}
}

func TestDeviceLinkWrongProofIsRefusedAndDoesNotUseTheLinkUp(t *testing.T) {
	w := newWorld(t, 0)
	l := newLink()
	w.marie.makeLink(l)
	wrong := l
	wrong.auth = rnd(32)
	code, _, body, _ := w.e.claim(wrong, "198.51.100.46")
	expectBadLink(t, "wrong proof", code, body)
	if code, _, body, _ := w.e.claim(l, "198.51.100.47"); code != 200 {
		t.Fatalf("the right proof still works: %d %s", code, body)
	}
}

func TestDeviceLinkRefusalsAreAllAlike(t *testing.T) {
	w := newWorld(t, 0)
	ip := 0
	next := func() string { ip++; return "192.0.2." + itoa(ip) }
	used, cancelled, expired, open := newLink(), newLink(), newLink(), newLink()
	paul := w.e.register("paul", w.e.memberInvite(1<<30))
	louis := w.admin

	w.marie.makeLink(used)
	if code, _, _, _ := w.e.claim(used, next()); code != 200 {
		t.Fatal("setup: use")
	}
	paul.makeLink(cancelled)
	paul.do("DELETE", "/api/me/device-link", nil)
	louis.makeLink(expired)
	_, _ = w.e.st.DB().Exec(`UPDATE device_links SET expires_at = ? WHERE id = ?`, store.NowMs()-1, expired.id)
	w.marie.makeLink(open)
	wrongAuth := open
	wrongAuth.auth = rnd(32)

	cases := map[string]obj{
		"unknown":          {"id": rnd(16), "auth": rnd(32)},
		"used":             {"id": used.id, "auth": used.auth},
		"cancelled":        {"id": cancelled.id, "auth": cancelled.auth},
		"expired":          {"id": expired.id, "auth": expired.auth},
		"wrong proof":      {"id": wrongAuth.id, "auth": wrongAuth.auth},
		"short id":         {"id": rnd(8), "auth": open.auth},
		"odd id spelling":  {"id": open.id[:21] + "B", "auth": open.auth},
		"short proof":      {"id": open.id, "auth": rnd(16)},
		"not base64":       {"id": "***", "auth": "***"},
		"nothing":          {},
		"another field id": {"dl_id": open.id, "auth": open.auth},
	}
	for name, body := range cases {
		code, _, b := w.e.do(w.e.newClient(), "POST", "/api/device-link/claim", body, "X-Forwarded-For", next())
		expectBadLink(t, name, code, b)
	}
	// None of that touched the open link.
	if code, _, b, _ := w.e.claim(open, next()); code != 200 {
		t.Fatalf("open link after the refusals: %d %s", code, b)
	}
}

func TestDeviceLinkClaimsAreCountedLikeSignIns(t *testing.T) {
	w := newWorld(t, 0)
	l := newLink()
	w.marie.makeLink(l)
	guess := func(ip string) (int, http.Header, []byte) {
		return w.e.do(w.e.newClient(), "POST", "/api/device-link/claim", obj{"id": rnd(16), "auth": rnd(32)}, "X-Forwarded-For", ip)
	}
	for i := range 5 {
		if code, _, b := guess("203.0.113.9"); code != 404 {
			t.Fatalf("guess %d: %d %s", i, code, b)
		}
	}
	// Locked, checked before the proof: even the right code is refused from that address, and it says how long.
	code, hdr, body := w.e.do(w.e.newClient(), "POST", "/api/device-link/claim", obj{"id": l.id, "auth": l.auth}, "X-Forwarded-For", "203.0.113.9")
	if code != 429 || hdr.Get("Retry-After") == "" || !strings.Contains(string(body), `"slow_down"`) {
		t.Fatalf("locked address: %d %v %s", code, hdr, body)
	}
	// The address counter is the one sign-in uses: sign-in from there is locked too.
	if code, _, _ := w.e.do(w.e.newClient(), "POST", "/api/login", obj{"username": "marie", "auth": w.marie.auth}, "X-Forwarded-For", "203.0.113.9"); code != 429 {
		t.Fatalf("sign-in from a locked address: %d", code)
	}
	// IPv6: the whole /64 is one address.
	for i := range 5 {
		guess("2001:db8:7:7::" + itoa(i+1))
	}
	if code, _, _ := guess("2001:db8:7:7::ffff"); code != 429 {
		t.Fatalf("the /64 must be locked: %d", code)
	}
	// Another address is unaffected, and the link was never used up by the guesses.
	if code, _, b, _ := w.e.claim(l, "203.0.113.10"); code != 200 {
		t.Fatalf("other address: %d %s", code, b)
	}
	// And failed sign-ins count against a claim from the same address.
	for range 5 {
		w.e.do(w.e.newClient(), "POST", "/api/login", obj{"username": "nobody", "auth": rnd(32)}, "X-Forwarded-For", "203.0.113.11")
	}
	l2 := newLink()
	w.marie.makeLink(l2)
	if code, _, _, _ := w.e.claim(l2, "203.0.113.11"); code != 429 {
		t.Fatalf("claim from an address locked by sign-in failures: %d", code)
	}
}

func TestDeviceLinkRoutesAndSessions(t *testing.T) {
	w := newWorld(t, 0)
	anon := w.e.newClient()
	for _, r := range []struct{ method, path string }{
		{"POST", "/api/me/device-link"}, {"GET", "/api/me/device-link"}, {"DELETE", "/api/me/device-link"},
	} {
		code, _, b := w.e.do(anon, r.method, r.path, newLink().body())
		if code != 401 || !strings.Contains(string(b), "signed_out") {
			t.Errorf("%s %s without a session: %d %s", r.method, r.path, code, b)
		}
	}
	// The claim needs none (the new device has none), and a session of someone else changes nothing about it.
	l := newLink()
	w.marie.makeLink(l)
	code, _, b := w.e.do(w.admin.c, "POST", "/api/device-link/claim", obj{"id": l.id, "auth": l.auth}, "X-Forwarded-For", "198.51.100.60")
	if code != 200 || !strings.Contains(string(b), `"username":"marie"`) {
		t.Fatalf("claim on a device signed in as someone else: %d %s", code, b)
	}
	// ...it is now signed in as marie (the cookie was replaced); louis's own session still exists on the server.
	if code, _, b := w.e.do(w.admin.c, "GET", "/api/me", nil); code != 200 || !strings.Contains(string(b), `"username":"marie"`) {
		t.Fatalf("after the claim: %d %s", code, b)
	}
}

func (l dlink) body() obj { return obj{"id": l.id, "auth": l.auth, "wrap": l.wrap} }

func TestDeviceLinkCreateValidates(t *testing.T) {
	w := newWorld(t, 0)
	good := newLink()
	cases := map[string]obj{
		"short id":   {"id": rnd(8), "auth": good.auth, "wrap": good.wrap},
		"odd id":     {"id": good.id[:21] + "B", "auth": good.auth, "wrap": good.wrap},
		"short auth": {"id": good.id, "auth": rnd(16), "wrap": good.wrap},
		"short wrap": {"id": good.id, "auth": good.auth, "wrap": rnd(40)},
		"long wrap":  {"id": good.id, "auth": good.auth, "wrap": rnd(wrapMasterSize + 1)},
		"no wrap":    {"id": good.id, "auth": good.auth},
		"not base64": {"id": "!!", "auth": "!!", "wrap": "!!"},
		"empty":      {},
	}
	for name, body := range cases {
		if code, b := w.marie.do("POST", "/api/me/device-link", body); code != 400 {
			t.Errorf("%s: %d %s", name, code, b)
		}
	}
	if code, _ := w.marie.makeLink(good); code != 201 {
		t.Fatalf("valid: %d", code)
	}
	// Another member cannot take an id that is in use (and so cannot replace marie's link).
	code, b := w.admin.do("POST", "/api/me/device-link", obj{"id": good.id, "auth": rnd(32), "wrap": rnd(wrapMasterSize)})
	if code != 409 {
		t.Fatalf("duplicate id: %d %s", code, b)
	}
	if code, _, b, _ := w.e.claim(good, "198.51.100.61"); code != 200 || !strings.Contains(string(b), `"username":"marie"`) {
		t.Fatalf("marie's link is untouched: %d %s", code, b)
	}
}

func TestDeviceLinkMembersSeeAndCancelOnlyTheirOwn(t *testing.T) {
	w := newWorld(t, 0)
	paul := w.e.register("paul", w.e.memberInvite(1<<30))
	l := newLink()
	w.marie.makeLink(l)
	if st := paul.linkState(); st["open"] != false || st["id"] != nil {
		t.Fatalf("paul sees marie's link: %v", st)
	}
	if code, _ := paul.do("DELETE", "/api/me/device-link", nil); code != 204 {
		t.Fatalf("paul's cancel: %d", code)
	}
	if st := w.marie.linkState(); st["open"] != true {
		t.Fatalf("paul cancelled marie's link: %v", st)
	}
	if code, _, b, _ := w.e.claim(l, "198.51.100.62"); code != 200 || !strings.Contains(string(b), `"username":"marie"`) {
		t.Fatalf("marie's link: %d %s", code, b)
	}
}

func TestPasswordChangeEndsOpenDeviceLinks(t *testing.T) {
	w := newWorld(t, 0)
	l := newLink()
	w.marie.makeLink(l)
	body := obj{"old_auth": w.marie.auth, "kdf": obj{"salt": rnd(16), "iter": 600000}, "auth": rnd(32), "wrap_master": rnd(wrapMasterSize)}
	if code, b := w.marie.do("POST", "/api/me/password", body); code != 204 {
		t.Fatalf("change password: %d %s", code, b)
	}
	if st := w.marie.linkState(); st["open"] != false {
		t.Fatalf("state: %v", st)
	}
	code, _, b, _ := w.e.claim(l, "198.51.100.63")
	expectBadLink(t, "link made before the password change", code, b)
	// A link made after the change works.
	l2 := newLink()
	w.marie.makeLink(l2)
	if code, _, b, _ := w.e.claim(l2, "198.51.100.64"); code != 200 {
		t.Fatalf("new link: %d %s", code, b)
	}
}

func TestDeviceLinkWorksForAPausedMember(t *testing.T) {
	w := newWorld(t, 0)
	if err := w.e.st.SetDisabled(ctx(), w.marie.me.User.ID, true); err != nil {
		t.Fatal(err)
	}
	l := newLink()
	if code, m := w.marie.makeLink(l); code != 201 {
		t.Fatalf("a paused member makes a link: %d %v", code, m)
	}
	code, _, b, _ := w.e.claim(l, "198.51.100.65")
	var out claimed
	_ = json.Unmarshal(b, &out)
	if code != 200 || !out.Me.Disabled {
		t.Fatalf("claim for a paused member: %d %s", code, b)
	}
}

func TestDeviceLinkLogsHoldNoSecrets(t *testing.T) {
	w := newWorld(t, 0)
	l := newLink()
	w.marie.makeLink(l)
	w.marie.linkState()
	bad := newLink()
	w.e.claim(bad, "198.51.100.66")
	_, hdr, _, _ := w.e.claim(l, "198.51.100.67")
	w.marie.do("DELETE", "/api/me/device-link", nil)
	var cookie string
	for _, c := range hdr.Values("Set-Cookie") {
		cookie = strings.TrimPrefix(strings.SplitN(c, ";", 2)[0], sessionCookie+"=")
	}
	logs := w.e.logs.String()
	for _, leak := range []string{l.id, l.auth, l.wrap, bad.id, bad.auth, cookie} {
		if leak == "" || strings.Contains(logs, leak) {
			t.Fatalf("logs leak %q", leak)
		}
	}
	if !strings.Contains(logs, "path=/api/device-link/claim") || !strings.Contains(logs, `kind="device link"`) {
		t.Fatalf("expected the access line and the failure line:\n%s", logs)
	}
}

func TestDeviceLinkClaimIsRateLimitedLikeSignIn(t *testing.T) {
	e := newEnv(t)
	limited := 0
	for range 40 {
		_, _, b := e.do(e.newClient(), "POST", "/api/device-link/claim", obj{"id": rnd(16), "auth": rnd(32)}, "X-Forwarded-For", "192.0.2.200")
		if strings.Contains(string(b), "Too many requests") { // the rate bucket, not the lockout ("Too many tries")
			limited++
		}
	}
	if limited == 0 {
		t.Fatal("a burst of claims must hit the sign-in rate bucket")
	}
}
