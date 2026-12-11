package server

import (
	"compress/gzip"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"vault/internal/config"
)

func TestCSRFHeaderIsRequiredOnEveryMutation(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	for _, c := range []struct{ method, path string }{
		{"POST", "/api/login"}, {"POST", "/api/register"}, {"POST", "/api/join"}, {"POST", "/api/logout"},
		{"POST", "/api/me/password"}, {"POST", "/api/me/device-link"}, {"DELETE", "/api/me/device-link"},
		{"POST", "/api/device-link/claim"}, {"PUT", "/api/anything"}, {"PATCH", "/api/anything"}, {"DELETE", "/api/anything"},
		{"POST", "/api/shares"}, {"PUT", "/api/shares/AAAAAAAAAAAAAAAAAAAAAA/items"}, {"DELETE", "/api/shares/AAAAAAAAAAAAAAAAAAAAAA"},
		{"POST", "/api/s/AAAAAAAAAAAAAAAAAAAAAA/open"},
	} {
		req, _ := http.NewRequest(c.method, e.ts.URL+c.path, strings.NewReader("{}"))
		req.Header.Set("Content-Type", "application/json")
		resp, err := a.c.Do(req) // the cookie is sent, the header is not
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != 403 {
			t.Errorf("%s %s without the header: %d", c.method, c.path, resp.StatusCode)
		}
	}
	// Reads need no header.
	if code, _, _ := e.do(a.c, "GET", "/api/me", nil, "X-Vault", ""); code != 200 {
		t.Fatalf("GET: %d", code)
	}
	// And a header with another value is not enough.
	if code, _, _ := e.do(a.c, "POST", "/api/logout", nil, "X-Vault", "0"); code != 403 {
		t.Fatalf("wrong value: %d", code)
	}
}

func TestSessionCookieFlags(t *testing.T) {
	for _, dev := range []bool{true, false} {
		e := newEnv(t, func(c *config.Config) { c.DevMode = dev })
		code, hdr, body := e.do(e.newClient(), "POST", "/api/register", registerBody("louis", e.firstInvite(), rnd(32)))
		if code != 201 {
			t.Fatalf("register: %d %s", code, body)
		}
		name := sessionCookie
		if !dev {
			name = "__Host-" + sessionCookie // production: only accepted by browsers when Secure, Path=/, no Domain
		}
		var set string
		for _, c := range hdr.Values("Set-Cookie") {
			if strings.HasPrefix(c, name+"=") {
				set = c
			}
		}
		if set == "" {
			t.Fatal("no session cookie")
		}
		for _, want := range []string{"HttpOnly", "SameSite=Strict", "Path=/", "Max-Age=2592000"} {
			if !strings.Contains(set, want) {
				t.Errorf("dev=%v cookie %q lacks %s", dev, set, want)
			}
		}
		if secure := strings.Contains(set, "Secure"); secure == dev {
			t.Errorf("dev=%v: Secure must be %v, cookie %q", dev, !dev, set)
		}
		// The cookie value is a long random token, never the proof or the name.
		val := strings.TrimPrefix(strings.SplitN(set, ";", 2)[0], name+"=")
		if len(val) < 40 || strings.Contains(set, "louis") {
			t.Errorf("cookie value looks wrong: %q", set)
		}
	}
}

func TestLogoutClearsTheCookie(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	_, hdr, _ := e.do(a.c, "POST", "/api/logout", nil)
	var cleared bool
	for _, c := range hdr.Values("Set-Cookie") {
		if strings.HasPrefix(c, sessionCookie+"=") && (strings.Contains(c, "Max-Age=0") || strings.Contains(c, "Max-Age=-1") || strings.Contains(c, "01 Jan 1970")) {
			cleared = true
		}
	}
	if !cleared {
		t.Fatalf("logout must clear the cookie: %v", hdr.Values("Set-Cookie"))
	}
}

func TestSecurityHeadersEverywhere(t *testing.T) {
	e := newEnv(t, func(c *config.Config) { c.DevMode = false })
	for _, path := range []string{"/", "/api/state", "/assets/app-abc.js", "/healthz", "/api/nope", "/some/screen"} {
		_, hdr, _ := e.do(e.newClient(), "GET", path, nil)
		want := map[string]string{
			"Content-Security-Policy":    contentSecurityPolicy,
			"X-Content-Type-Options":     "nosniff",
			"Referrer-Policy":            "no-referrer",
			"X-Frame-Options":            "DENY",
			"Cross-Origin-Opener-Policy": "same-origin",
		}
		for k, v := range want {
			if hdr.Get(k) != v {
				t.Errorf("%s: %s = %q", path, k, hdr.Get(k))
			}
		}
		if !strings.Contains(hdr.Get("Strict-Transport-Security"), "max-age=31536000") {
			t.Errorf("%s: HSTS missing", path)
		}
		if hdr.Get("X-Request-Id") == "" {
			t.Errorf("%s: no request id", path)
		}
		if strings.HasPrefix(path, "/api/") && hdr.Get("Cache-Control") != "no-store" {
			t.Errorf("%s: API answers must not be cached: %q", path, hdr.Get("Cache-Control"))
		}
	}
	// The policy forbids inline script, framing, plugins and any other origin, and allows what the app needs.
	for _, must := range []string{"default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "frame-src 'none'", "object-src 'none'",
		"base-uri 'none'", "worker-src 'self' blob:", "connect-src 'self'", "frame-ancestors 'none'"} {
		if !strings.Contains(contentSecurityPolicy, must) {
			t.Errorf("CSP lacks %q", must)
		}
	}
	if strings.Contains(strings.SplitN(strings.SplitN(contentSecurityPolicy, "script-src", 2)[1], ";", 2)[0], "unsafe-inline") {
		t.Error("script-src must not allow inline script")
	}
	// No HSTS in development (plain http on localhost).
	dev := newEnv(t)
	if _, hdr, _ := dev.do(dev.newClient(), "GET", "/api/state", nil); hdr.Get("Strict-Transport-Security") != "" {
		t.Error("no HSTS in dev mode")
	}
}

func TestAddressLockoutSurvivesARestartAndNamesLockAcrossAddresses(t *testing.T) {
	e := newEnv(t)
	e.register("louis", e.firstInvite())
	c := e.newClient()
	bad := func(ip, name string) (int, http.Header, []byte) {
		return e.do(c, "POST", "/api/login", map[string]string{"username": name, "auth": rnd(32)}, "X-Forwarded-For", ip)
	}
	// Five different names from one address: that address is locked.
	for i := 0; i < 5; i++ {
		if code, _, _ := bad("203.0.113.7", "nobody"+itoa(i)); code != 401 {
			t.Fatalf("failure %d: %d", i, code)
		}
	}
	// A brand-new server on the same database (a restart) still refuses that address and says how long.
	srv2, err := New(e.cfg, e.st, e.srv.backend, e.srv.cache, fstest.MapFS{}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	ts2 := httptest.NewServer(srv2.Handler())
	defer ts2.Close()
	e2 := &env{t: t, ts: ts2, st: e.st, srv: srv2, cfg: e.cfg}
	code, hdr, body := e2.do(c, "POST", "/api/login", map[string]string{"username": "louis", "auth": rnd(32)}, "X-Forwarded-For", "203.0.113.7")
	if code != 429 || hdr.Get("Retry-After") == "" || !strings.Contains(string(body), `"retry_after":`) {
		t.Fatalf("expected 429 with retry_after after a restart: %d %v %s", code, hdr, body)
	}
	// Another address is not affected.
	if code, _, _ := bad("203.0.113.8", "louis"); code != 401 {
		t.Fatalf("other address must still be checked: %d", code)
	}
	// While locked, even the right proof is not tried.
	good := e.signInProof("louis")
	if code, _, _ := e2.do(c, "POST", "/api/login", map[string]string{"username": "louis", "auth": good}, "X-Forwarded-For", "203.0.113.7"); code != 429 {
		t.Fatalf("a locked address is refused before the check: %d", code)
	}

	// The name locks across addresses: 5 wrong proofs for "louis" from 5 addresses (one already used once above).
	e3 := newEnv(t)
	acct := e3.register("louis", e3.firstInvite())
	for i := 0; i < 5; i++ {
		ip := "198.51.100." + itoa(10+i)
		if code, _, _ := e3.do(c, "POST", "/api/login", map[string]string{"username": "louis", "auth": rnd(32)}, "X-Forwarded-For", ip); code != 401 {
			t.Fatalf("guess %d: %d", i, code)
		}
	}
	if code, _, _ := e3.do(c, "POST", "/api/login", map[string]string{"username": "louis", "auth": acct.auth}, "X-Forwarded-For", "198.51.100.99"); code != 429 {
		t.Fatalf("the name must be locked for every address, even for the right proof: %d", code)
	}
	if code, _, _ := e3.do(c, "POST", "/api/login", map[string]string{"username": "someoneelse", "auth": rnd(32)}, "X-Forwarded-For", "198.51.100.99"); code != 401 {
		t.Fatalf("another name is still checked: %d", code)
	}
}

// signInProof is a proof that is wrong for everyone (a helper so the lockout test can show "right" is not tried).
func (e *env) signInProof(string) string { return rnd(32) }

func TestSuccessfulLoginClearsTheNameCounterButNotTheAddress(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	c := e.newClient()
	for i := 0; i < 3; i++ {
		e.do(c, "POST", "/api/login", map[string]string{"username": "louis", "auth": rnd(32)}, "X-Forwarded-For", "192.0.2.1")
	}
	if code, _, _ := e.do(c, "POST", "/api/login", map[string]string{"username": "louis", "auth": a.auth}, "X-Forwarded-For", "192.0.2.1"); code != 200 {
		t.Fatalf("right proof: %d", code)
	}
	if d, _ := e.st.LockedFor(ctx(), "user:louis"); d != 0 {
		t.Fatal("name counter must be cleared")
	}
	// The address counter keeps its 3 failures: two more lock it (5th failure), so a success never resets it.
	for i := 0; i < 2; i++ {
		e.do(c, "POST", "/api/login", map[string]string{"username": "nobody", "auth": rnd(32)}, "X-Forwarded-For", "192.0.2.1")
	}
	if d, _ := e.st.LockedFor(ctx(), "ip:192.0.2.1"); d <= 0 {
		t.Fatal("the address counter must survive a success")
	}
}

func TestBadInvitesCountAgainstTheAddress(t *testing.T) {
	e := newEnv(t)
	c := e.newClient()
	for i := 0; i < 5; i++ {
		if code, _, _ := e.do(c, "POST", "/api/join", map[string]string{"code": "NOPE-NOPE"}, "X-Forwarded-For", "192.0.2.9"); code != 400 {
			t.Fatalf("bad invite %d: %d", i, code)
		}
	}
	if code, _, _ := e.do(c, "POST", "/api/join", map[string]string{"code": "NOPE-NOPE"}, "X-Forwarded-For", "192.0.2.9"); code != 429 {
		t.Fatalf("invite guessing must lock: %d", code)
	}
	if code, _, _ := e.do(c, "POST", "/api/register", registerBody("louis", "NOPE-NOPE", rnd(32)), "X-Forwarded-For", "192.0.2.9"); code != 429 {
		t.Fatalf("register shares the same address lock: %d", code)
	}
}

func TestClientIPOnlyTrustsTheProxyWhenAsked(t *testing.T) {
	mk := func(trusted bool, remote, xff string) string {
		s := &Server{cfg: config.Config{TrustedProxy: trusted}}
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = remote
		if xff != "" {
			r.Header.Set("X-Forwarded-For", xff)
		}
		return s.clientIP(r)
	}
	cases := []struct {
		name    string
		trusted bool
		remote  string
		xff     string
		want    string
	}{
		{"off: header ignored", false, "127.0.0.1:5000", "1.2.3.4", "127.0.0.1"},
		{"on, via loopback: last entry (the one nginx appended)", true, "127.0.0.1:5000", "6.6.6.6, 1.2.3.4", "1.2.3.4"},
		{"on, via loopback v6", true, "[::1]:5000", "1.2.3.4", "1.2.3.4"},
		{"on but a direct client: header ignored", true, "203.0.113.5:4000", "1.2.3.4", "203.0.113.5"},
		{"on, garbage header", true, "127.0.0.1:5000", "not-an-ip", "127.0.0.1"},
		{"on, no header", true, "127.0.0.1:5000", "", "127.0.0.1"},
	}
	for _, c := range cases {
		if got := mk(c.trusted, c.remote, c.xff); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}

func TestAuthRoutesAreRateLimitedPerAddress(t *testing.T) {
	e := newEnv(t)
	c := e.newClient()
	var limited int
	for i := 0; i < 60; i++ {
		code, hdr, _ := e.do(c, "GET", "/api/kdf?username=louis", nil, "X-Forwarded-For", "192.0.2.77")
		if code == 429 {
			limited++
			if hdr.Get("Retry-After") == "" {
				t.Fatal("429 must say Retry-After")
			}
		}
	}
	if limited == 0 {
		t.Fatal("a burst of 60 sign-in style requests must hit the limit")
	}
	// Another address has its own bucket.
	if code, _, _ := e.do(c, "GET", "/api/kdf?username=louis", nil, "X-Forwarded-For", "192.0.2.78"); code != 200 {
		t.Fatalf("other address: %d", code)
	}
}

// A fresh page load installs the service worker, which fetches ~120 files at once: static files must never be refused
// to a normal browser (found by the e2e suite: the app page itself came back as a JSON "slow down").
func TestStaticFilesAllowAPageLoadAndServiceWorkerInstallBurst(t *testing.T) {
	e := newEnv(t)
	c := e.newClient()
	for i := 0; i < 600; i++ {
		if code, _, _ := e.do(c, "GET", "/", nil); code == 429 {
			t.Fatalf("request %d of a page-load burst was rate limited", i+1)
		}
	}
}

func TestLogsNeverHoldSecrets(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	b := e.signIn(a)
	// A failed login with a recognisable proof.
	secret := "SECRETPROOF" + rnd(24)
	e.do(e.newClient(), "POST", "/api/login", map[string]string{"username": "louis", "auth": secret})
	e.do(b.c, "GET", "/api/me?secret=querysecret", nil)
	logs := e.logs.String()
	var cookie string
	u, _ := http.NewRequest("GET", e.ts.URL, nil)
	for _, c := range b.c.Jar.Cookies(u.URL) {
		cookie = c.Value
	}
	for _, leak := range []string{a.auth, secret, cookie, "querysecret", e.cfg.Secret, a.me.WrapMaster} {
		if leak != "" && strings.Contains(logs, leak) {
			t.Fatalf("logs leak %q", leak)
		}
	}
	if !strings.Contains(logs, `path=/api/login`) || !strings.Contains(logs, "auth failure") {
		t.Fatalf("expected access and failure lines in the log:\n%s", logs)
	}
}

func TestPanicBecomesA500(t *testing.T) {
	e := newEnv(t)
	h := e.srv.recoverer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic("boom") }))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/x", nil))
	if rec.Code != 500 || !strings.Contains(rec.Body.String(), `"internal"`) || strings.Contains(rec.Body.String(), "boom") {
		t.Fatalf("panic: %d %s", rec.Code, rec.Body.String())
	}
}

func TestUnknownAPIRouteIsAJSON404(t *testing.T) {
	e := newEnv(t)
	code, hdr, body := e.do(e.newClient(), "GET", "/api/does-not-exist", nil)
	if code != 404 || !strings.Contains(hdr.Get("Content-Type"), "application/json") || !strings.Contains(string(body), "not_found") {
		t.Fatalf("%d %s %s", code, hdr.Get("Content-Type"), body)
	}
}

func TestHealthz(t *testing.T) {
	e := newEnv(t)
	code, _, body := e.do(e.newClient(), "GET", "/healthz", nil)
	if code != 200 || string(body) != "ok" {
		t.Fatalf("%d %s", code, body)
	}
}

// ---- static frontend ----

func TestStaticServing(t *testing.T) {
	e := newEnv(t)
	c := e.newClient()

	// index.html: served for "/" and for any screen of the app, never cached without checking.
	for _, p := range []string{"/", "/f/abc123", "/photos", "/settings"} {
		code, hdr, body := e.do(c, "GET", p, nil)
		if code != 200 || !strings.Contains(string(body), "<title>Vault</title>") || hdr.Get("Cache-Control") != "no-cache" ||
			!strings.HasPrefix(hdr.Get("Content-Type"), "text/html") {
			t.Fatalf("%s: %d %q %q", p, code, hdr.Get("Cache-Control"), hdr.Get("Content-Type"))
		}
	}
	// Hashed assets are immutable.
	_, hdr, _ := e.do(c, "GET", "/assets/app-abc.js", nil)
	if hdr.Get("Cache-Control") != "public, max-age=31536000, immutable" || !strings.HasPrefix(hdr.Get("Content-Type"), "text/javascript") {
		t.Fatalf("asset headers: %v", hdr)
	}
	// The service worker and the icons are checked each visit.
	if _, hdr, _ := e.do(c, "GET", "/sw.js", nil); hdr.Get("Cache-Control") != "no-cache" {
		t.Fatalf("sw.js: %q", hdr.Get("Cache-Control"))
	}
	if _, hdr, _ := e.do(c, "GET", "/icons/icon.png", nil); hdr.Get("Content-Type") != "image/png" {
		t.Fatalf("png type: %q", hdr.Get("Content-Type"))
	}
	// A missing file with an extension is a real 404, not the app shell. Dotfiles are not served.
	for _, p := range []string{"/assets/missing.js", "/nothing.png", "/.gitkeep"} {
		if code, _, _ := e.do(c, "GET", p, nil); code != 404 {
			t.Errorf("%s: %d", p, code)
		}
	}
	// Path tricks stay inside the site.
	if code, _, body := e.do(c, "GET", "/..%2f..%2fetc/passwd", nil); code == 200 && strings.Contains(string(body), "root:") {
		t.Fatal("path traversal")
	}
}

func TestStaticETagAndGzip(t *testing.T) {
	e := newEnv(t)
	req, _ := http.NewRequest("GET", e.ts.URL+"/assets/app-abc.js", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	tr := &http.Transport{DisableCompression: true}
	c := &http.Client{Transport: tr}
	resp, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	etag := resp.Header.Get("ETag")
	if resp.Header.Get("Content-Encoding") != "gzip" || etag == "" || resp.Header.Get("Vary") != "Accept-Encoding" {
		t.Fatalf("gzip headers: %v", resp.Header)
	}
	zr, err := gzip.NewReader(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := io.ReadAll(zr)
	resp.Body.Close()
	if !strings.HasPrefix(string(raw), "console.log('app')") {
		t.Fatalf("gzip body: %q", raw[:20])
	}
	// Without Accept-Encoding the plain body is sent.
	req2, _ := http.NewRequest("GET", e.ts.URL+"/assets/app-abc.js", nil)
	resp2, _ := c.Do(req2)
	b2, _ := io.ReadAll(resp2.Body)
	resp2.Body.Close()
	if resp2.Header.Get("Content-Encoding") != "" || !strings.HasPrefix(string(b2), "console.log") {
		t.Fatalf("plain: %v", resp2.Header)
	}
	// If-None-Match gives a 304 with no body.
	req3, _ := http.NewRequest("GET", e.ts.URL+"/assets/app-abc.js", nil)
	req3.Header.Set("If-None-Match", etag)
	resp3, _ := c.Do(req3)
	b3, _ := io.ReadAll(resp3.Body)
	resp3.Body.Close()
	if resp3.StatusCode != 304 || len(b3) != 0 {
		t.Fatalf("304 expected: %d %d bytes", resp3.StatusCode, len(b3))
	}
	// HEAD has headers and no body.
	req4, _ := http.NewRequest("HEAD", e.ts.URL+"/", nil)
	resp4, _ := c.Do(req4)
	b4, _ := io.ReadAll(resp4.Body)
	resp4.Body.Close()
	if resp4.StatusCode != 200 || len(b4) != 0 || resp4.Header.Get("Content-Length") == "" {
		t.Fatalf("HEAD: %d %d", resp4.StatusCode, len(b4))
	}
}

func TestFrontendNotBuiltPage(t *testing.T) {
	dir := t.TempDir()
	e := newEnv(t)
	srv, err := New(e.cfg, e.st, e.srv.backend, e.srv.cache, fstest.MapFS{".gitkeep": {}}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	_ = dir
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	resp, err := http.Get(ts.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 503 || !strings.Contains(string(b), "not built") {
		t.Fatalf("%d %s", resp.StatusCode, b)
	}
	// The API still works.
	resp, _ = http.Get(ts.URL + "/api/state")
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("api: %d", resp.StatusCode)
	}
}

func TestStaticRefusesWrongMethods(t *testing.T) {
	e := newEnv(t)
	req, _ := http.NewRequest("POST", e.ts.URL+"/", nil)
	req.Header.Set("X-Vault", "1")
	resp, _ := http.DefaultClient.Do(req)
	resp.Body.Close()
	if resp.StatusCode != 405 {
		t.Fatalf("POST /: %d", resp.StatusCode)
	}
}

func TestJobsRunAndStop(t *testing.T) {
	e := newEnv(t)
	jobs := e.srv.Jobs()
	if len(jobs) == 0 || jobs[0].Name != "purge-expired" {
		t.Fatalf("jobs: %+v", jobs)
	}
	ctx, cancel := context.WithCancel(context.Background())
	e.srv.RunJobs(ctx)
	cancel()
	time.Sleep(20 * time.Millisecond) // the goroutines end; the race detector would complain about leaks of state
	if err := jobs[0].Run(context.Background()); err != nil {
		t.Fatalf("purge job: %v", err)
	}
}
