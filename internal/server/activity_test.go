package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"vault/internal/store"
)

type summaryOut struct {
	Days []struct {
		Day   int64 `json:"day"`
		N     int   `json:"n"`
		Other int   `json:"other"`
		Alert int   `json:"alert"`
	} `json:"days"`
	Devices []deviceJSON `json:"devices"`
	Failed  *failedJSON  `json:"failed"`
}

func (a *account) summary(t *testing.T) summaryOut {
	t.Helper()
	code, body := a.do("GET", "/api/activity/summary", nil)
	if code != 200 {
		t.Fatalf("summary: %d %s", code, body)
	}
	var out summaryOut
	if err := json.Unmarshal(body, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func (a *account) activity(t *testing.T, q string) []eventJSON {
	t.Helper()
	code, body := a.do("GET", "/api/activity"+q, nil)
	if code != 200 {
		t.Fatalf("activity: %d %s", code, body)
	}
	var out []eventJSON
	if err := json.Unmarshal(body, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func kinds(list []eventJSON) map[string]eventJSON {
	m := map[string]eventJSON{}
	for _, e := range list {
		if _, ok := m[e.Kind]; !ok {
			m[e.Kind] = e
		}
	}
	return m
}

func TestTheDeviceThatMakesTheAccountIsKnownAndASecondBrowserIsNot(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	s := a.summary(t)
	if len(s.Devices) != 1 || !s.Devices[0].Known || !s.Devices[0].ThisDevice || !s.Devices[0].SignedIn {
		t.Fatalf("first device: %+v", s.Devices)
	}
	if s.Failed != nil {
		t.Fatalf("no wrong password yet: %+v", s.Failed)
	}

	b := e.signIn(a) // another browser: no device cookie
	s = a.summary(t)
	if len(s.Devices) != 2 {
		t.Fatalf("two devices expected: %+v", s.Devices)
	}
	var other deviceJSON
	for _, d := range s.Devices {
		if !d.ThisDevice {
			other = d
		}
	}
	if other.Known || !other.SignedIn {
		t.Fatalf("the second browser is new and signed in: %+v", other)
	}
	// its sign-in counts as "other" and "alert" for the first device, and as neither for itself
	if n := len(s.Days); n != 1 || s.Days[0].N != 2 || s.Days[0].Other != 1 || s.Days[0].Alert != 1 {
		t.Fatalf("days seen from the first device: %+v", s.Days)
	}
	if sb := b.summary(t); sb.Days[0].Other != 1 || sb.Days[0].Alert != 0 {
		t.Fatalf("days seen from the new device: %+v", sb.Days)
	}

	// a device cannot vouch for itself; the other one can
	if code, _ := b.do("POST", fmt.Sprintf("/api/devices/%d/known", other.ID), nil); code != http.StatusConflict {
		t.Fatalf("vouching for itself: %d", code)
	}
	if code, _ := a.do("POST", fmt.Sprintf("/api/devices/%d/known", other.ID), nil); code != 204 {
		t.Fatalf("it was me: %d", code)
	}
	s = a.summary(t)
	if s.Days[0].Alert != 0 || s.Days[0].Other != 1 {
		t.Fatalf("after It was me: %+v", s.Days)
	}

	// signing the other device out ends its session and keeps it in the list
	if code, _ := a.do("POST", fmt.Sprintf("/api/devices/%d/signout", other.ID), nil); code != 204 {
		t.Fatalf("sign out device: %d", code)
	}
	if code, _ := b.do("GET", "/api/me", nil); code != 401 {
		t.Fatalf("the signed-out device still has a session: %d", code)
	}
	for _, d := range a.summary(t).Devices {
		if d.ID == other.ID && d.SignedIn {
			t.Fatalf("still marked signed in: %+v", d)
		}
	}
}

func TestTheSameBrowserIsTheSameDeviceAfterSigningInAgain(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	if code, _ := a.do("POST", "/api/logout", nil); code != 204 {
		t.Fatal("logout")
	}
	// the same cookie jar: the device cookie is still there
	code, _, body := e.do(a.c, "POST", "/api/login", map[string]string{"username": a.name, "auth": a.auth})
	if code != 200 {
		t.Fatalf("login: %d %s", code, body)
	}
	s := a.summary(t)
	if len(s.Devices) != 1 || !s.Devices[0].Known || !s.Devices[0].ThisDevice {
		t.Fatalf("one known device expected: %+v", s.Devices)
	}
}

func TestWrongPasswordsShowUntilTheMemberSaysTheySawThem(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	c := e.newClient()
	for i := 0; i < 2; i++ {
		if code, _, _ := e.do(c, "POST", "/api/login", map[string]string{"username": a.name, "auth": rnd(32)}, "X-Forwarded-For", "203.0.113.9"); code != 401 {
			t.Fatalf("wrong password: %d", code)
		}
	}
	// a name that does not exist leaves nothing anywhere
	e.do(c, "POST", "/api/login", map[string]string{"username": "nobody", "auth": rnd(32)}, "X-Forwarded-For", "203.0.113.9")
	s := a.summary(t)
	if s.Failed == nil || s.Failed.N != 2 || s.Failed.IP != "203.0.113.9" {
		t.Fatalf("wrong passwords: %+v", s.Failed)
	}
	if s.Days[0].Alert != 2 {
		t.Fatalf("they count as alerts: %+v", s.Days)
	}
	ev := kinds(a.activity(t, ""))["signin_failed"]
	if ev.N != 2 || ev.DeviceID != 0 || ev.ThisDevice || ev.Known {
		t.Fatalf("the folded line: %+v", ev)
	}
	if code, _ := a.do("POST", "/api/activity/ack", nil); code != 204 {
		t.Fatal("ack")
	}
	if s := a.summary(t); s.Failed != nil {
		t.Fatalf("seen: %+v", s.Failed)
	}
}

func TestWhatADeviceDoesIsWrittenDownWithItsFiles(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	u1 := a.addFile("", 100)
	u2 := a.addFile("", 100)
	// reading a file in the page is "opened", once per session and file; saving it is "downloaded"
	for i := 0; i < 2; i++ {
		if code, _, _ := a.get("/api/files/" + u1.id + "/chunks/0"); code != 200 {
			t.Fatalf("read: %d", code)
		}
	}
	if code, _, _ := a.get("/api/files/"+u2.id+"/chunks/0", "X-Vault-Intent", "download"); code != 200 {
		t.Fatal("download")
	}
	if code, _ := a.do("POST", "/api/trash", map[string]any{"files": []string{u1.id}}); code != 204 {
		t.Fatalf("trash: %d", code)
	}
	if code, _ := a.do("POST", "/api/bin/restore", map[string]any{"files": []string{u1.id}}); code != 204 {
		t.Fatalf("restore: %d", code)
	}
	k := kinds(a.activity(t, ""))
	if ev := k["added"]; ev.N != 2 || len(ev.Files) != 2 || !ev.ThisDevice || !ev.Known {
		t.Fatalf("added: %+v", ev)
	}
	if ev := k["opened"]; ev.N != 1 || len(ev.Files) != 1 || ev.Files[0] != u1.id {
		t.Fatalf("opened: %+v", ev)
	}
	if ev := k["downloaded"]; ev.N != 1 || ev.Files[0] != u2.id {
		t.Fatalf("downloaded: %+v", ev)
	}
	for _, kind := range []string{"signin", "deleted", "restored"} {
		if k[kind].N != 1 {
			t.Fatalf("%s: %+v", kind, k[kind])
		}
	}
	// paging: `before` and `limit`
	all := a.activity(t, "")
	page := a.activity(t, fmt.Sprintf("?limit=2&before=%d", all[0].ID))
	if len(page) != 2 || page[0].ID != all[1].ID {
		t.Fatalf("page: %+v", page)
	}
}

func TestActivityBelongsToItsMemberOnly(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	m := e.register("marie", e.memberInvite(store.MinQuota))
	m.addFile("", 50)
	for _, ev := range a.activity(t, "") {
		if ev.Kind == "added" {
			t.Fatalf("the admin sees a member's line: %+v", ev)
		}
	}
	dm := m.summary(t).Devices[0]
	for _, path := range []string{"known", "signout"} {
		if code, _ := a.do("POST", fmt.Sprintf("/api/devices/%d/%s", dm.ID, path), nil); code != 404 {
			t.Fatalf("%s on someone else's device: %d", path, code)
		}
	}
	if code, _, _ := e.do(e.newClient(), "GET", "/api/activity", nil); code != 401 {
		t.Fatalf("without a session: %d", code)
	}
}

func TestOldLinesAndForgottenDevicesAreDropped(t *testing.T) {
	e := newEnv(t)
	a := e.register("louis", e.firstInvite())
	old := store.NowMs() - store.EventKeep.Milliseconds() - 1000
	if _, err := e.st.DB().Exec(`UPDATE events SET at = ?, last_at = ?`, old, old); err != nil {
		t.Fatal(err)
	}
	a.addFile("", 10)
	if err := e.st.PurgeActivity(ctx()); err != nil {
		t.Fatal(err)
	}
	list := a.activity(t, "")
	if len(list) != 1 || list[0].Kind != "added" {
		t.Fatalf("only the new line stays: %+v", list)
	}
	// the device still holds a session: it stays
	if n := len(a.summary(t).Devices); n != 1 {
		t.Fatalf("devices: %d", n)
	}
}
