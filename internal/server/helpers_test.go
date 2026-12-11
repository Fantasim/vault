package server

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/fstest"

	"vault/internal/cache"
	"vault/internal/config"
	"vault/internal/storage"
	"vault/internal/store"
)

// env is a running server on a temporary database, folder storage and cache.
type env struct {
	t    testing.TB
	ts   *httptest.Server
	st   *store.Store
	srv  *Server
	cfg  config.Config
	logs *lockedBuf
}

type lockedBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedBuf) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedBuf) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

func testFS() fstest.MapFS {
	return fstest.MapFS{
		"index.html":        {Data: []byte("<!doctype html><title>Vault</title><div id=root></div>" + strings.Repeat(" ", 600))},
		"sw.js":             {Data: []byte("self.addEventListener('install',()=>{})" + strings.Repeat(" ", 600))},
		"assets/app-abc.js": {Data: []byte("console.log('app')" + strings.Repeat(" ", 600))},
		"icons/icon.png":    {Data: []byte("\x89PNG\r\n\x1a\n")},
		".gitkeep":          {Data: nil},
	}
}

func newEnv(t testing.TB, mut ...func(*config.Config)) *env {
	t.Helper()
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	be, err := storage.OpenDir(dir + "/files")
	if err != nil {
		t.Fatal(err)
	}
	ca, err := cache.Open(dir+"/cache", st)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ca.Close() })
	cfg := config.Config{Secret: strings.Repeat("s", 40), DevMode: true, TrustedProxy: true, PublicHost: "example.test", DataDir: dir}
	for _, m := range mut {
		m(&cfg)
	}
	logs := &lockedBuf{}
	srv, err := New(cfg, st, be, ca, testFS(), slog.New(slog.NewTextHandler(logs, nil)))
	if err != nil {
		t.Fatal(err)
	}
	srv.cacheOnLocal = true // exercise the cache even on a local folder; TestLocalFolderBackendSkipsCache covers the real default
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	return &env{t: t, ts: ts, st: st, srv: srv, cfg: cfg, logs: logs}
}

func rnd(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return b64u.EncodeToString(b)
}

func (e *env) newClient() *http.Client {
	jar, _ := cookiejar.New(nil)
	return &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

// do sends a request with the CSRF header and JSON content type, optionally "from" an address (the test server
// trusts X-Forwarded-For because it sees the loopback proxy).
func (e *env) do(c *http.Client, method, path string, body any, hdr ...string) (int, http.Header, []byte) {
	e.t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, e.ts.URL+path, rd)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Vault", "1")
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	resp, err := c.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer resp.Body.Close()
	out, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, resp.Header, out
}

// account is a signed-in test member.
type account struct {
	e    *env
	c    *http.Client
	name string
	auth string // the b64u login proof the "browser" sent
	me   meJSON
}

func (a *account) do(method, path string, body any, hdr ...string) (int, []byte) {
	code, _, b := a.e.do(a.c, method, path, body, hdr...)
	return code, b
}

func registerBody(name, invite, auth string) map[string]any {
	return map[string]any{
		"invite": invite, "username": name, "auth": auth,
		"kdf":         map[string]any{"salt": rnd(16), "iter": 600000},
		"wrap_master": rnd(wrapMasterSize),
	}
}

// firstInvite makes the operator's invite for the first account.
func (e *env) firstInvite() string {
	inv, err := e.st.CreateFirstInvite(ctx())
	if err != nil {
		e.t.Fatal(err)
	}
	return inv.Code
}

// memberInvite makes an admin invitation for a member with the given space.
func (e *env) memberInvite(quota int64) string {
	list, _ := e.st.ListUsers(ctx())
	if len(list) == 0 {
		e.t.Fatal("make the first account first")
	}
	inv, err := e.st.CreateInvite(ctx(), list[0].ID, quota, "")
	if err != nil {
		e.t.Fatal(err)
	}
	return inv.Code
}

func (e *env) register(name, invite string) *account {
	e.t.Helper()
	a := &account{e: e, c: e.newClient(), name: name, auth: rnd(32)}
	code, _, body := e.do(a.c, "POST", "/api/register", registerBody(name, invite, a.auth))
	if code != 201 {
		e.t.Fatalf("register %s: %d %s", name, code, body)
	}
	if err := json.Unmarshal(body, &a.me); err != nil {
		e.t.Fatal(err)
	}
	return a
}

// signIn opens a new session for an account the way the browser does (same proof).
func (e *env) signIn(a *account) *account {
	e.t.Helper()
	b := &account{e: e, c: e.newClient(), name: a.name, auth: a.auth}
	code, _, body := e.do(b.c, "POST", "/api/login", map[string]string{"username": a.name, "auth": a.auth})
	if code != 200 {
		e.t.Fatalf("login %s: %d %s", a.name, code, body)
	}
	_ = json.Unmarshal(body, &b.me)
	return b
}
