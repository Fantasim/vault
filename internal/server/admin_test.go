package server

import (
	"fmt"
	"math"
	"testing"

	"vault/internal/config"
)

func (a *account) adminJSON(method, path string, body any) (int, obj) {
	a.e.t.Helper()
	code, b := a.do(method, path, body)
	if len(b) == 0 {
		return code, nil
	}
	return code, decode(a.e.t, b)
}

func box(c *config.Config) {
	c.BoxKind, c.BoxTotalBytes, c.BoxPriceMonth = "BX21", 5_000_000_000_000, 10.90
}

func TestAdminOverviewAndUsers(t *testing.T) {
	w := newWorld(t, 0, box)
	// admin: one big video; marie: a photo and a text file; louis' 3 chunks cost more than marie's two small files
	v := newSpec("", 9*mib)
	v.ext, v.kind = "mov", "video"
	w.admin.start(v)
	for i := 0; i < 3; i++ {
		w.admin.putChunk(v, i)
	}
	w.admin.finish(v.id)
	p := newSpec("", 3*mib)
	p.ext, p.kind = "jpg", "photo"
	w.marie.start(p)
	w.marie.putChunk(p, 0)
	w.marie.finish(p.id)
	tx := newSpec("", 1000)
	w.marie.start(tx)
	w.marie.putChunk(tx, 0)
	w.marie.finish(tx.id)
	w.marie.do("POST", "/api/trash", obj{"files": []string{tx.id}, "folders": []string{}}) // the bin still uses space
	if err := w.e.st.SetSetting(ctx(), "last_backup", "1700000000000"); err != nil {
		t.Fatal(err)
	}

	code, ov := w.admin.adminJSON("GET", "/api/admin/overview", nil)
	if code != 200 {
		t.Fatalf("overview: %d", code)
	}
	storedWant := float64(9*mib + 3*28 + 3*mib + 28 + 1000 + 28)
	if ov["members"].(float64) != 2 || ov["paused"].(float64) != 0 || ov["stored"].(float64) != storedWant || ov["files"].(float64) != 2 {
		t.Fatalf("overview numbers: %v", ov)
	}
	box := ov["box"].(obj)
	if box["kind"] != "BX21" || box["price_month"].(float64) != 10.9 || box["currency"] != "EUR" || box["used"].(float64) != storedWant || box["snapshots"] != nil {
		t.Fatalf("box: %v", box)
	}
	vps := ov["vps"].(obj)
	if vps["db"].(float64) <= 0 || vps["free_disk"].(float64) <= 0 {
		t.Fatalf("vps: %v", vps)
	}
	if ov["last_backup"].(float64) != 1700000000000 || ov["snapshots_note"] == "" {
		t.Fatalf("overview extras: %v", ov)
	}

	_, b := w.admin.do("GET", "/api/admin/users", nil)
	var users []obj
	if err := jsonUnmarshal(b, &users); err != nil || len(users) != 2 {
		t.Fatalf("users: %v %s", err, b)
	}
	by := map[string]obj{}
	for _, u := range users {
		by[u["username"].(string)] = u
	}
	louis, marie := by["louis"], by["marie"]
	if louis["admin"] != true || louis["quota"] != nil || marie["quota"].(float64) != 1<<30 || marie["disabled"] != false {
		t.Fatalf("users basics: %v %v", louis, marie)
	}
	if marie["files"].(float64) != 1 || marie["bin"].(float64) != float64(1000+28) {
		t.Fatalf("marie's counts: %v", marie)
	}
	// cost is each member's share of what is stored, of the box price
	total := louis["used"].(float64) + marie["used"].(float64)
	wantMarie := math.Round(10.90*marie["used"].(float64)/total*100) / 100
	if marie["cost_month"].(float64) != wantMarie {
		t.Fatalf("marie cost %v, want %v", marie["cost_month"], wantMarie)
	}
	if sum := louis["cost_month"].(float64) + marie["cost_month"].(float64); math.Abs(sum-10.90) > 0.011 {
		t.Fatalf("costs add up to %v", sum)
	}
	kinds := marie["kinds"].([]any)
	if len(kinds) != 2 || kinds[0].(obj)["kind"] != "photo" {
		t.Fatalf("marie kinds (biggest first): %v", kinds)
	}
	exts := louis["exts"].([]any)
	if len(exts) != 1 || exts[0].(obj)["ext"] != "mov" || exts[0].(obj)["files"].(float64) != 1 {
		t.Fatalf("louis exts: %v", exts)
	}
}

func TestAdminCostWithNothingStored(t *testing.T) {
	w := newWorld(t, 0, box)
	_, b := w.admin.do("GET", "/api/admin/users", nil)
	var users []obj
	_ = jsonUnmarshal(b, &users)
	for _, u := range users {
		if u["cost_month"].(float64) != 0 || u["used"].(float64) != 0 {
			t.Fatalf("empty service: %v", u)
		}
	}
}

func TestAdminQuotaAndPause(t *testing.T) {
	w := newWorld(t, 200<<20)
	id := w.marie.me.User.ID
	q := func(n int64) (int, obj) {
		return w.admin.adminJSON("POST", fmt.Sprintf("/api/admin/users/%d/quota", id), obj{"quota": n})
	}
	if code, m := q(300 << 20); code != 204 {
		t.Fatalf("raise: %d %v", code, m)
	}
	if code, m := q(300 << 20); code != 204 { // the same value is fine
		t.Fatalf("same: %d %v", code, m)
	}
	if code, m := q(250 << 20); code != 400 || m["error"] != "quota_lower" {
		t.Fatalf("lower: %d %v", code, m)
	}
	if code, m := q(50 << 20); code != 400 || m["error"] != "quota_small" {
		t.Fatalf("small: %d %v", code, m)
	}
	if code, m := w.admin.adminJSON("POST", fmt.Sprintf("/api/admin/users/%d/quota", w.admin.me.User.ID), obj{"quota": 500 << 20}); code != 400 || m["error"] != "not_allowed" {
		t.Fatalf("quota for the admin: %d %v", code, m)
	}
	if code, _ := w.admin.adminJSON("POST", "/api/admin/users/9999/quota", obj{"quota": 500 << 20}); code != 404 {
		t.Fatalf("unknown member: %d", code)
	}
	if code, _ := w.admin.adminJSON("POST", "/api/admin/users/abc/quota", obj{"quota": 500 << 20}); code != 404 {
		t.Fatalf("bad id: %d", code)
	}
	// pause and resume; the admin cannot be paused
	pause := func(uid int64, on bool) (int, obj) {
		return w.admin.adminJSON("POST", fmt.Sprintf("/api/admin/users/%d/disabled", uid), obj{"disabled": on})
	}
	if code, _ := pause(id, true); code != 204 {
		t.Fatal("pause")
	}
	_, me := w.marie.do("GET", "/api/me", nil)
	if decode(t, me)["disabled"] != true {
		t.Fatal("me.disabled")
	}
	if code, _ := pause(id, false); code != 204 {
		t.Fatal("resume")
	}
	if code, m := pause(w.admin.me.User.ID, true); code != 400 || m["error"] != "not_allowed" {
		t.Fatalf("pausing the admin: %d %v", code, m)
	}
	_, ov := w.admin.adminJSON("GET", "/api/admin/overview", nil)
	if ov["paused"].(float64) != 0 {
		t.Fatalf("paused count: %v", ov["paused"])
	}
}

func TestAdminInvites(t *testing.T) {
	w := newWorld(t, 0)
	code, inv := w.admin.adminJSON("POST", "/api/admin/invites", obj{"quota": 100 << 20, "note": "For Hugo"})
	if code != 201 || inv["code"] == nil || inv["expires_at"].(float64) <= 0 {
		t.Fatalf("create: %d %v", code, inv)
	}
	if code, m := w.admin.adminJSON("POST", "/api/admin/invites", obj{"quota": 99_000_000}); code != 400 || m["error"] != "quota_small" {
		t.Fatalf("small invite: %d %v", code, m)
	}
	long := make([]rune, 101)
	for i := range long {
		long[i] = 'x'
	}
	if code, _ := w.admin.adminJSON("POST", "/api/admin/invites", obj{"quota": 100 << 20, "note": string(long)}); code != 400 {
		t.Fatalf("long note: %d", code)
	}
	_, b := w.admin.do("GET", "/api/admin/invites", nil)
	var list []obj
	_ = jsonUnmarshal(b, &list)
	var found obj
	for _, i := range list {
		if i["code"] == inv["code"] {
			found = i
		}
	}
	if found == nil || found["note"] != "For Hugo" || found["used_by"] != nil || found["quota"].(float64) != 100<<20 {
		t.Fatalf("listed invite: %v (all: %v)", found, list)
	}
	// the invitation works once and then shows who used it
	hugo := w.e.register("hugo", inv["code"].(string))
	if hugo.me.Quota == nil || *hugo.me.Quota != 100<<20 {
		t.Fatalf("hugo's quota: %v", hugo.me.Quota)
	}
	_, b = w.admin.do("GET", "/api/admin/invites", nil)
	_ = jsonUnmarshal(b, &list)
	for _, i := range list {
		if i["code"] == inv["code"] && (i["used_by"] != "hugo" || i["used_at"] == nil) {
			t.Fatalf("used invite: %v", i)
		}
	}
	// a waiting invite can be cancelled; a used one cannot
	_, inv2 := w.admin.adminJSON("POST", "/api/admin/invites", obj{"quota": 100 << 20})
	if code, _ := w.admin.do("DELETE", "/api/admin/invites/"+inv2["code"].(string), nil); code != 204 {
		t.Fatalf("cancel: %d", code)
	}
	if code, _ := w.admin.do("DELETE", "/api/admin/invites/"+inv2["code"].(string), nil); code != 404 {
		t.Fatalf("cancel twice: %d", code)
	}
	if code, _ := w.admin.do("DELETE", "/api/admin/invites/"+inv["code"].(string), nil); code != 404 {
		t.Fatalf("cancel a used invite: %d", code)
	}
}

func TestAdminCacheSettings(t *testing.T) {
	w := newWorld(t, 0)
	code, c := w.admin.adminJSON("GET", "/api/admin/cache", nil)
	if code != 200 || c["limit"].(float64) != float64(100_000_000_000) || c["max_file"].(float64) != float64(1_000_000_000) ||
		c["max_limit"].(float64) <= 0 || c["free_disk"].(float64) <= 0 || c["pieces"].(float64) != 0 {
		t.Fatalf("defaults: %d %v", code, c)
	}
	maxLimit := int64(c["max_limit"].(float64))
	set := func(b obj) (int, obj) { return w.admin.adminJSON("POST", "/api/admin/cache", b) }

	if code, m := set(obj{"limit": 1_000_000_000 - 1}); code != 400 || m["error"] != "cache_too_small" {
		t.Fatalf("under 1 GB: %d %v", code, m)
	}
	if code, m := set(obj{"limit": maxLimit + 1<<20}); code != 400 || m["error"] != "cache_too_big" {
		t.Fatalf("over 80 %% of the free disk: %d %v", code, m)
	}
	if code, _ := set(obj{"max_file": -1}); code != 400 {
		t.Fatalf("negative max_file: %d", code)
	}
	// nothing was applied by the refused calls
	_, c = w.admin.adminJSON("GET", "/api/admin/cache", nil)
	if c["limit"].(float64) != float64(100_000_000_000) {
		t.Fatalf("a refused call changed the limit: %v", c)
	}
	if code, m := set(obj{"limit": 2 << 30, "max_file": 500 << 20}); code != 204 {
		t.Fatalf("set: %d %v", code, m)
	}
	_, c = w.admin.adminJSON("GET", "/api/admin/cache", nil)
	if c["limit"].(float64) != float64(2<<30) || c["max_file"].(float64) != float64(500<<20) {
		t.Fatalf("after set: %v", c)
	}
	// the setting is kept in the database (it survives a restart)
	if v, _, _ := w.e.st.Setting(ctx(), "cache_bytes"); v != fmt.Sprint(int64(2<<30)) {
		t.Fatalf("stored setting: %q", v)
	}
	// fill a little, then clear
	f := w.marie.addFile("", 5*mib)
	w.marie.get(chunkPath(f, 0))
	w.marie.get(chunkPath(f, 1))
	_, c = w.admin.adminJSON("GET", "/api/admin/cache", nil)
	if c["pieces"].(float64) != 2 || c["misses"].(float64) != 2 || c["used"].(float64) != float64(4*mib+28+1*mib+28) {
		t.Fatalf("after reading: %v", c)
	}
	if code, _ := w.admin.do("POST", "/api/admin/cache/clear", nil); code != 204 {
		t.Fatal("clear")
	}
	_, c = w.admin.adminJSON("GET", "/api/admin/cache", nil)
	if c["pieces"].(float64) != 0 || c["used"].(float64) != 0 {
		t.Fatalf("after clear: %v", c)
	}
	// reading still works after a clear (the chunks come from storage again)
	if code, _, _ := w.marie.get(chunkPath(f, 0)); code != 200 {
		t.Fatal("read after clear")
	}
}
