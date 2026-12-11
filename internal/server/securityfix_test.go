package server

import (
	"bufio"
	"fmt"
	"net"
	"net/url"
	"strings"
	"testing"
	"time"

	"vault/internal/config"
)

func TestIPGroupAndLogIP(t *testing.T) {
	for in, want := range map[string]string{
		"203.0.113.77":              "203.0.113.77",
		"::ffff:203.0.113.77":       "203.0.113.77",
		"2001:db8:1:2:aaaa:bbbb::1": "2001:db8:1:2::/64",
		"2001:db8:1:2::ffff":        "2001:db8:1:2::/64",
		"not-an-ip":                 "not-an-ip",
	} {
		if got := ipGroup(in); got != want {
			t.Errorf("ipGroup(%q) = %q, want %q", in, got, want)
		}
	}
	for in, want := range map[string]string{
		"203.0.113.77":              "203.0.113.0/24",
		"2001:db8:1:2:aaaa:bbbb::1": "2001:db8:1::/48",
		"nonsense":                  "unknown",
	} {
		if got := logIP(in); got != want {
			t.Errorf("logIP(%q) = %q, want %q", in, got, want)
		}
	}
}

// A person at home has a whole /64: counters keyed on the full address would give them 2^64 fresh ones.
func TestIPv6LockoutIsPerBlock(t *testing.T) {
	e := newEnv(t)
	c := e.newClient()
	login := func(ip string) int {
		code, _, _ := e.do(c, "POST", "/api/login", map[string]string{"username": "nobody", "auth": rnd(32)}, "X-Forwarded-For", ip)
		return code
	}
	// Different names would dodge the per-name counter; the address counter must catch the block by itself.
	for i := 0; i < 5; i++ {
		code, _, _ := e.do(c, "POST", "/api/login", map[string]string{"username": fmt.Sprintf("name%d", i), "auth": rnd(32)},
			"X-Forwarded-For", fmt.Sprintf("2001:db8:1:2::%x", i+1))
		if code != 401 {
			t.Fatalf("try %d: %d", i, code)
		}
	}
	if code := login("2001:db8:1:2:ffff:ffff:ffff:ffff"); code != 429 {
		t.Fatalf("another address of the same /64 must be locked: %d", code)
	}
	if code := login("2001:db8:1:3::1"); code != 401 {
		t.Fatalf("the next /64 is somebody else: %d", code)
	}
}

// Wrong invite codes count against everyone together, so spreading guesses over addresses does not help.
func TestWrongInvitesLockEverybodyTogether(t *testing.T) {
	e := newEnv(t)
	c := e.newClient()
	for i := 0; i < 5; i++ {
		if code, _, _ := e.do(c, "POST", "/api/join", map[string]string{"code": "NOPE-NOPE-NOPE"}, "X-Forwarded-For", fmt.Sprintf("198.51.100.%d", i+1)); code != 400 {
			t.Fatalf("guess %d: %d", i, code)
		}
	}
	code, _, body := e.do(c, "POST", "/api/join", map[string]string{"code": "NOPE-NOPE-NOPE"}, "X-Forwarded-For", "192.0.2.200")
	if code != 429 || !strings.Contains(string(body), "retry_after") {
		t.Fatalf("a sixth wrong code from a brand new address must be refused for now: %d %s", code, body)
	}
	if code, _, _ := e.do(c, "POST", "/api/register", registerBody("someone", "NOPE-NOPE-NOPE", rnd(32)), "X-Forwarded-For", "192.0.2.201"); code != 429 {
		t.Fatalf("register is behind the same lock: %d", code)
	}
}

func TestAccessLogShortensAddressesAndHoldsNoQuery(t *testing.T) {
	e := newEnv(t)
	c := e.newClient()
	e.do(c, "GET", "/api/kdf?username=louis", nil, "X-Forwarded-For", "203.0.113.77")
	e.do(c, "GET", "/api/state", nil, "X-Forwarded-For", "2001:db8:aaaa:bbbb:cccc::9")
	logs := e.logs.String()
	if strings.Contains(logs, "203.0.113.77") || strings.Contains(logs, "bbbb:cccc") {
		t.Fatalf("full addresses in the access log:\n%s", logs)
	}
	if !strings.Contains(logs, "ip=203.0.113.0/24") || !strings.Contains(logs, "ip=2001:db8:aaaa::/48") {
		t.Fatalf("shortened addresses expected:\n%s", logs)
	}
	if strings.Contains(logs, "username=") || strings.Contains(logs, "louis") {
		t.Fatalf("the /api/kdf query must never be logged:\n%s", logs)
	}
	// A brute-force record may keep the whole address.
	e.do(c, "POST", "/api/login", map[string]string{"username": "louis", "auth": rnd(32)}, "X-Forwarded-For", "203.0.113.78")
	if !strings.Contains(e.logs.String(), "auth failure") || !strings.Contains(e.logs.String(), "ip=203.0.113.78") {
		t.Fatalf("the failure record should name the address:\n%s", e.logs.String())
	}
}

func TestServerRefusesWeakKdf(t *testing.T) {
	e := newEnv(t)
	body := registerBody("louis", e.firstInvite(), rnd(32))
	body["kdf"] = map[string]any{"salt": rnd(16), "iter": 599_999}
	if code, _, b := e.do(e.newClient(), "POST", "/api/register", body); code != 400 {
		t.Fatalf("599 999 iterations must be refused: %d %s", code, b)
	}
}

// A member paused while an upload is under way can no longer add anything to it.
func TestPausedMemberCannotProgressAnUpload(t *testing.T) {
	w := newWorld(t, 0)
	u := newSpec("", 3*4<<20) // 3 chunks
	if code, m := w.marie.start(u); code != 201 {
		t.Fatalf("start: %d %v", code, m)
	}
	if code := w.marie.putChunk(u, 0); code != 204 {
		t.Fatalf("chunk 0: %d", code)
	}
	set := func(on bool) {
		code, b := w.admin.do("POST", fmt.Sprintf("/api/admin/users/%d/disabled", w.marie.me.User.ID), obj{"disabled": on})
		if code != 204 {
			t.Fatalf("pause %v: %d %s", on, code, b)
		}
	}
	set(true)
	if code := w.marie.putChunk(u, 1); code != 403 {
		t.Fatalf("a paused member's chunk: %d", code)
	}
	if code, m := w.marie.finish(u.id); code != 403 || m["error"] != "account_disabled" {
		t.Fatalf("a paused member's finish: %d %v", code, m)
	}
	// The unfinished upload is kept: after resuming the member carries on where it stopped.
	set(false)
	for i := 1; i < 3; i++ {
		if code := w.marie.putChunk(u, i); code != 204 {
			t.Fatalf("chunk %d after resume: %d", i, code)
		}
	}
	if code, m := w.marie.finish(u.id); code != 200 {
		t.Fatalf("finish after resume: %d %v", code, m)
	}
}

// Slow readers of the big index answer must not use up the database: a sign-in has to go through meanwhile.
func TestSlowIndexReadersCannotStarveASignIn(t *testing.T) {
	w := newWorld(t, 0)
	seedRows(t, w, 2000, 25000)    // several MB of answer: more than the socket buffers hold
	w.e.st.DB().SetMaxOpenConns(2) // a tiny pool: one reader holding a connection while it waits for its browser would already block everyone
	u, _ := url.Parse(w.e.ts.URL)
	var cookie string
	for _, c := range w.marie.c.Jar.Cookies(u) {
		cookie = c.Name + "=" + c.Value
	}
	var conns []net.Conn
	for i := 0; i < 12; i++ { // more readers than the database has connections
		conn, err := net.Dial("tcp", u.Host)
		if err != nil {
			t.Fatal(err)
		}
		conns = append(conns, conn)
		fmt.Fprintf(conn, "GET /api/index?since=0 HTTP/1.1\r\nHost: x\r\nCookie: %s\r\nX-Forwarded-For: 10.9.9.%d\r\n\r\n", cookie, i)
		// ...and never read the answer.
	}
	t.Cleanup(func() {
		for _, c := range conns {
			_ = c.Close()
		}
	})
	time.Sleep(500 * time.Millisecond) // let every handler get as far as it can
	done := make(chan int, 1)
	go func() {
		code, _, _ := w.e.do(w.e.newClient(), "POST", "/api/login", map[string]string{"username": "marie", "auth": w.marie.auth})
		done <- code
	}()
	select {
	case code := <-done:
		if code != 200 {
			t.Fatalf("sign-in: %d", code)
		}
	// The readers never read, so a sign-in that had to wait for them would wait for ever. The limit only has to be
	// longer than the time the handlers need to load the index into memory (about 5 s under the race detector).
	case <-time.After(5 * raceSlow * time.Second):
		t.Fatal("a sign-in is stuck behind slow readers of the index")
	}
}

// A client that never finishes sending its request is cut off at the route's limit.
func TestSlowSenderIsCutOff(t *testing.T) {
	e := newEnv(t)
	e.srv.jsonLimit.Store(int64(400 * time.Millisecond))
	u, _ := url.Parse(e.ts.URL)
	conn, err := net.Dial("tcp", u.Host)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	// Headers promise 100 bytes, only 10 arrive.
	fmt.Fprint(conn, "POST /api/login HTTP/1.1\r\nHost: x\r\nX-Vault: 1\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{\"username\"")
	start := time.Now()
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	line, err := bufio.NewReader(conn).ReadString('\n')
	took := time.Since(start)
	if took > 3*time.Second {
		t.Fatalf("not cut off in time: %v (%q, %v)", took, line, err)
	}
	if err == nil && !strings.Contains(line, "400") && !strings.Contains(line, "408") {
		t.Fatalf("expected an error answer or a closed connection, got %q", line)
	}
}

func TestDeadlinesDoNotCutOffAChunkUpload(t *testing.T) {
	w := newWorld(t, 0)
	w.e.srv.jsonLimit.Store(int64(200 * time.Millisecond)) // JSON routes are short...
	u := newSpec("", 1<<20)
	if code, m := w.marie.start(u); code != 201 {
		t.Fatalf("start: %d %v", code, m)
	}
	time.Sleep(300 * time.Millisecond)
	if code := w.marie.putChunk(u, 0); code != 204 { // ...chunk transfers have their own, longer limit
		t.Fatalf("chunk: %d", code)
	}
}

func TestProductionCookieHasTheHostPrefix(t *testing.T) {
	e := newEnv(t, func(c *config.Config) { c.DevMode = false })
	code, hdr, body := e.do(e.newClient(), "POST", "/api/register", registerBody("louis", e.firstInvite(), rnd(32)))
	if code != 201 {
		t.Fatalf("register: %d %s", code, body)
	}
	var found string
	for _, v := range hdr.Values("Set-Cookie") {
		if strings.HasPrefix(v, "__Host-vault_session=") {
			found = v
		}
	}
	if found == "" {
		t.Fatalf("expected a __Host- cookie, got %v", hdr.Values("Set-Cookie"))
	}
	for _, need := range []string{"Secure", "HttpOnly", "Path=/", "SameSite=Strict"} {
		if !strings.Contains(found, need) {
			t.Errorf("cookie lacks %s: %s", need, found)
		}
	}
	if strings.Contains(strings.ToLower(found), "domain=") {
		t.Errorf("a __Host- cookie must not set Domain: %s", found)
	}
	if hsts := hdr.Get("Strict-Transport-Security"); !strings.Contains(hsts, "includeSubDomains") {
		t.Errorf("HSTS: %q", hsts)
	}
}
