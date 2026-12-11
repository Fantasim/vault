package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"vault/internal/store"
)

func TestStateFirstAccountThenNot(t *testing.T) {
	e := newEnv(t)
	code, _, body := e.do(e.newClient(), "GET", "/api/state", nil)
	var st struct {
		User  *userJSON `json:"user"`
		First bool      `json:"first"`
	}
	_ = json.Unmarshal(body, &st)
	if code != 200 || st.User != nil || !st.First {
		t.Fatalf("fresh state: %d %s", code, body)
	}
	a := e.register("louis", e.firstInvite())
	code, body = a.do("GET", "/api/state", nil)
	st.User, st.First = nil, true
	_ = json.Unmarshal(body, &st)
	if code != 200 || st.User == nil || st.User.Username != "louis" || !st.User.Admin || st.First {
		t.Fatalf("state after: %d %s", code, body)
	}
}

func TestFirstAccountIsAdminWithoutQuotaAndOthersAreNot(t *testing.T) {
	e := newEnv(t)
	adm := e.register("louis", e.firstInvite())
	if !adm.me.User.Admin || adm.me.Quota != nil || adm.me.Disabled {
		t.Fatalf("first account: %+v", adm.me)
	}
	m := e.register("marie", e.memberInvite(500<<30))
	if m.me.User.Admin || m.me.Quota == nil || *m.me.Quota != 500<<30 {
		t.Fatalf("member: %+v", m.me)
	}
	// /api/join says how much space an invite carries.
	code, _, body := e.do(e.newClient(), "POST", "/api/join", map[string]string{"code": e.memberInvite(100 << 20)})
	if code != 200 || !strings.Contains(string(body), `"quota":104857600`) || !strings.Contains(string(body), `"first":false`) || !strings.Contains(string(body), `"inviter":"louis"`) {
		t.Fatalf("join: %d %s", code, body)
	}
}

func TestJoinOfTheFirstInviteHasNoInviter(t *testing.T) {
	e := newEnv(t)
	code, _, body := e.do(e.newClient(), "POST", "/api/join", map[string]string{"code": e.firstInvite()})
	if code != 200 || !strings.Contains(string(body), `"first":true`) || !strings.Contains(string(body), `"quota":null`) || !strings.Contains(string(body), `"inviter":""`) {
		t.Fatalf("%d %s", code, body)
	}
}

func TestSpareOperatorInviteCannotMakeASecondAdmin(t *testing.T) {
	e := newEnv(t)
	spare := e.firstInvite()
	e.register("louis", e.firstInvite())
	code, _, _ := e.do(e.newClient(), "POST", "/api/register", registerBody("mallory", spare, rnd(32)))
	if code != 400 {
		t.Fatalf("the spare code must be refused, got %d", code)
	}
}

func TestRegisterValidatesEverything(t *testing.T) {
	e := newEnv(t)
	inv := e.firstInvite()
	good := func() map[string]any { return registerBody("louis", inv, rnd(32)) }
	cases := map[string]func(m map[string]any){
		"short name":    func(m map[string]any) { m["username"] = "ab" },
		"upper symbols": func(m map[string]any) { m["username"] = "bad name!" },
		"short auth":    func(m map[string]any) { m["auth"] = rnd(16) },
		"bad auth":      func(m map[string]any) { m["auth"] = "***" },
		"short salt":    func(m map[string]any) { m["kdf"] = map[string]any{"salt": rnd(8), "iter": 600000} },
		"low iter":      func(m map[string]any) { m["kdf"] = map[string]any{"salt": rnd(16), "iter": 1000} },
		"huge iter":     func(m map[string]any) { m["kdf"] = map[string]any{"salt": rnd(16), "iter": 99999999} },
		"short wrap":    func(m map[string]any) { m["wrap_master"] = rnd(20) },
		"no wrap":       func(m map[string]any) { delete(m, "wrap_master") },
	}
	for name, mut := range cases {
		m := good()
		mut(m)
		if code, _, body := e.do(e.newClient(), "POST", "/api/register", m); code != 400 {
			t.Errorf("%s: %d %s", name, code, body)
		}
	}
	// The invite is still good after all those refusals, and the name is lower-cased.
	m := good()
	m["username"] = "  LOUIS "
	if code, _, body := e.do(e.newClient(), "POST", "/api/register", m); code != 201 {
		t.Fatalf("valid register: %d %s", code, body)
	}
	if code, _, _ := e.do(e.newClient(), "POST", "/api/register", registerBody("louis", e.memberInvite(100<<20), rnd(32))); code != 409 {
		t.Fatalf("name taken: %d", code)
	}
	// Not JSON.
	req, _ := http.NewRequest("POST", e.ts.URL+"/api/register", strings.NewReader("x"))
	req.Header.Set("X-Vault", "1")
	resp, _ := e.newClient().Do(req)
	if resp.StatusCode != 415 {
		t.Fatalf("content type: %d", resp.StatusCode)
	}
}

func TestKdfDoesNotLeakWhichNamesExist(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	get := func(name string) kdfJSON {
		code, _, body := e.do(e.newClient(), "GET", "/api/kdf?username="+name, nil)
		if code != 200 {
			t.Fatalf("kdf %s: %d %s", name, code, body)
		}
		var k kdfJSON
		_ = json.Unmarshal(body, &k)
		return k
	}
	real := get("louis")
	if real.Iter != 600000 || len(real.Salt) != 22 {
		t.Fatalf("real: %+v", real)
	}
	f1, f2 := get("nobody"), get("nobody")
	if f1 != f2 || f1.Iter != 600000 || len(f1.Salt) != 22 || f1.Salt == real.Salt || get("someone-else").Salt == f1.Salt {
		t.Fatalf("fake salts must be stable per name and differ between names: %+v %+v", f1, f2)
	}
	_ = a
	if code, _, _ := e.do(e.newClient(), "GET", "/api/kdf?username=A", nil); code != 400 {
		t.Fatalf("bad name: %d", code)
	}
}

func TestLoginRightAndWrong(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	b := e.signIn(a)
	if b.me.User.Username != "louis" || !b.me.User.Admin || b.me.WrapMaster == "" || b.me.Kdf.Iter != 600000 || b.me.SessionID == 0 {
		t.Fatalf("login me: %+v", b.me)
	}
	n := 0
	for _, c := range []map[string]string{
		{"username": "louis", "auth": rnd(32)},      // wrong proof
		{"username": "nobody", "auth": rnd(32)},     // unknown name
		{"username": "louis", "auth": "short"},      // malformed
		{"username": "Not Valid!", "auth": rnd(32)}, // malformed name
	} {
		n++ // a different address each time, so the address lockout stays out of this test
		code, _, body := e.do(e.newClient(), "POST", "/api/login", c, "X-Forwarded-For", "198.51.100."+itoa(n))
		if code != 401 || !strings.Contains(string(body), `"bad_login"`) {
			t.Fatalf("%v: %d %s", c, code, body)
		}
	}
}

func TestLoginTriesLeftIsTheSameForRealAndUnknownNames(t *testing.T) {
	e := newEnv(t)
	e.register("louis", e.firstInvite())
	tries := func(name, ip string) (int, int) {
		code, _, body := e.do(e.newClient(), "POST", "/api/login", map[string]string{"username": name, "auth": rnd(32)}, "X-Forwarded-For", ip)
		var out struct {
			Error     string `json:"error"`
			Message   string `json:"message"`
			TriesLeft int    `json:"tries_left"`
		}
		_ = json.Unmarshal(body, &out)
		if code == 401 && out.Error != "bad_login" {
			t.Fatalf("error code: %s", body)
		}
		return code, out.TriesLeft
	}
	// Each name has its own counter, real or not, and the first answers match exactly (no hint about which names exist).
	for i, want := range []int{4, 3, 2, 1, 0} {
		for _, name := range []string{"louis", "ghost"} {
			ip := "198.51.100." + itoa(100+i*2)
			if name == "ghost" {
				ip = "198.51.100." + itoa(101+i*2)
			}
			if code, left := tries(name, ip); code != 401 || left != want {
				t.Fatalf("%s failure %d: %d, tries_left %d, want %d", name, i+1, code, left, want)
			}
		}
	}
	// The 6th try is locked for both, from any address.
	for _, name := range []string{"louis", "ghost"} {
		if code, _ := tries(name, "198.51.100.200"); code != 429 {
			t.Fatalf("%s must be locked: %d", name, code)
		}
	}
	// Names that cannot be names share one counter instead of growing the table.
	for i := 0; i < 3; i++ {
		tries("Not A Name "+itoa(i), "198.51.100."+itoa(210+i))
	}
	var n int
	_ = e.st.DB().QueryRow(`SELECT COUNT(*) FROM auth_failures WHERE key LIKE 'user:%'`).Scan(&n)
	if n != 3 { // louis, ghost, invalid
		t.Fatalf("user counters: %d", n)
	}
}

func TestLoginWorksForAPausedMember(t *testing.T) {
	e := newEnv(t)
	adm := e.register("louis", e.firstInvite())
	m := e.register("joe", e.memberInvite(100<<20))
	if err := e.st.SetDisabled(ctx(), m.me.User.ID, true); err != nil {
		t.Fatal(err)
	}
	b := e.signIn(m)
	if !b.me.Disabled {
		t.Fatalf("me must show the pause: %+v", b.me)
	}
	_ = adm
}

func TestMeAndLogout(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	code, body := a.do("GET", "/api/me", nil)
	if code != 200 || !strings.Contains(string(body), `"wrap_master"`) || !strings.Contains(string(body), `"used":0`) || !strings.Contains(string(body), `"created_at":`) {
		t.Fatalf("me: %d %s", code, body)
	}
	if code, _, _ := e.do(e.newClient(), "GET", "/api/me", nil); code != 401 {
		t.Fatalf("anonymous me: %d", code)
	}
	if code, _ := a.do("POST", "/api/logout", nil); code != 204 {
		t.Fatalf("logout: %d", code)
	}
	if code, _ := a.do("GET", "/api/me", nil); code != 401 {
		t.Fatalf("after logout: %d", code)
	}
}

func TestChangePasswordEndsOtherSessions(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	other := e.signIn(a) // a second device
	newAuth := rnd(32)
	body := map[string]any{"old_auth": a.auth, "kdf": map[string]any{"salt": rnd(16), "iter": 600000}, "auth": newAuth, "wrap_master": rnd(wrapMasterSize)}
	// Wrong current password: refused and counted.
	bad := map[string]any{"old_auth": rnd(32), "kdf": body["kdf"], "auth": newAuth, "wrap_master": body["wrap_master"]}
	if code, b := a.do("POST", "/api/me/password", bad); code != 401 {
		t.Fatalf("wrong old password: %d %s", code, b)
	}
	if code, b := a.do("POST", "/api/me/password", body); code != 204 {
		t.Fatalf("change: %d %s", code, b)
	}
	if code, _ := a.do("GET", "/api/me", nil); code != 200 {
		t.Fatalf("this session stays: %d", code)
	}
	if code, _ := other.do("GET", "/api/me", nil); code != 401 {
		t.Fatalf("the other device must be signed out: %d", code)
	}
	if code, _, _ := e.do(e.newClient(), "POST", "/api/login", map[string]string{"username": "louis", "auth": a.auth}); code != 401 {
		t.Fatalf("old password must stop working: %d", code)
	}
	if code, _, _ := e.do(e.newClient(), "POST", "/api/login", map[string]string{"username": "louis", "auth": newAuth}); code != 200 {
		t.Fatalf("new password must work: %d", code)
	}
	// Malformed new material is refused after the proof checks out.
	if code, _ := a.do("POST", "/api/me/password", map[string]any{"old_auth": newAuth, "kdf": map[string]any{"salt": "x", "iter": 1}, "auth": "x", "wrap_master": "x"}); code != 400 {
		t.Fatalf("malformed: %d", code)
	}
}

func TestSessionExpiresAndSlidesWithACookieRefresh(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	// Used 10 days after it was opened: still good, and the cookie is sent again with a fresh 30 days.
	old := store.NowMs() - (10 * 24 * time.Hour).Milliseconds()
	if _, err := e.st.DB().Exec(`UPDATE sessions SET last_seen = ?, expires_at = ?`, old, old+store.SessionTTL.Milliseconds()); err != nil {
		t.Fatal(err)
	}
	code, hdr, _ := e.do(a.c, "GET", "/api/me", nil)
	if code != 200 {
		t.Fatalf("slid session: %d", code)
	}
	var found bool
	for _, c := range hdr.Values("Set-Cookie") {
		if strings.HasPrefix(c, sessionCookie+"=") && strings.Contains(c, "Max-Age=2592000") {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected the session cookie to be renewed: %v", hdr.Values("Set-Cookie"))
	}
	// A second call right after does not renew again.
	if _, hdr, _ := e.do(a.c, "GET", "/api/me", nil); len(hdr.Values("Set-Cookie")) != 0 {
		t.Fatalf("no renewal expected: %v", hdr.Values("Set-Cookie"))
	}
	// Expired for good.
	if _, err := e.st.DB().Exec(`UPDATE sessions SET expires_at = ?`, store.NowMs()-1); err != nil {
		t.Fatal(err)
	}
	if code, _ := a.do("GET", "/api/me", nil); code != 401 {
		t.Fatalf("expired: %d", code)
	}
}

func TestAdminOnlyAnswers404ToEveryoneElse(t *testing.T) {
	e := newEnv(t)
	adm := e.register("louis", e.firstInvite())
	mem := e.register("marie", e.memberInvite(100<<20))
	h := e.srv.adminOnly(func(w http.ResponseWriter, r *http.Request) { noContent(w) })
	call := func(a *account) int {
		req, _ := http.NewRequest("GET", e.ts.URL+"/x", nil)
		if a != nil {
			u, _ := http.NewRequest("GET", e.ts.URL, nil)
			for _, c := range a.c.Jar.Cookies(u.URL) {
				req.AddCookie(c)
			}
		}
		rec := &recorder{header: http.Header{}}
		h(rec, req)
		return rec.code
	}
	if call(adm) != 204 || call(mem) != 404 || call(nil) != 404 {
		t.Fatalf("admin=%d member=%d anonymous=%d", call(adm), call(mem), call(nil))
	}
}

type recorder struct {
	header http.Header
	code   int
}

func (r *recorder) Header() http.Header         { return r.header }
func (r *recorder) Write(b []byte) (int, error) { return len(b), nil }
func (r *recorder) WriteHeader(c int)           { r.code = c }

func TestDeviceLabel(t *testing.T) {
	cases := map[string]string{
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36":                             "Chrome on Windows",
		"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1": "Safari on iPhone",
		"Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0":                                                                  "Firefox on Linux",
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15":                   "Safari on Mac",
		"Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 Edg/131.0":                      "Edge on Android",
		"curl/8": "Browser on unknown device",
		"":       "Browser on unknown device",
	}
	for ua, want := range cases {
		if got := DeviceLabel(ua); got != want {
			t.Errorf("DeviceLabel(%q) = %q, want %q", ua, got, want)
		}
	}
}
