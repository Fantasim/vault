package server

import (
	"fmt"
	"net/http"
	"testing"
)

// Every route is scoped to the signed-in member: another member's ids answer 404, never 403, and change nothing.
func TestMembersAreIsolated(t *testing.T) {
	w := newWorld(t, 0)
	marie := w.marie
	paul := w.e.register("paul", w.e.memberInvite(1<<30))

	folder := marie.mkFolder("")
	file := marie.addFile(folder, 100)
	loose := marie.addFile("", 100)
	pending := newSpec("", 100)
	marie.start(pending)
	marie.putChunk(pending, 0)
	trashed := marie.addFile("", 100)
	marie.do("POST", "/api/trash", obj{"files": []string{trashed.id}, "folders": []string{}})
	thumb := make([]byte, 64)
	if code, _ := marie.raw("PUT", "/api/files/"+file.id+"/thumb", thumb); code != 204 {
		t.Fatalf("thumb put: %d", code)
	}
	paulFolder := paul.mkFolder("")
	shared := newShare("folder", folder, file.id)
	marie.mustShare(shared)

	type call struct {
		name   string
		method string
		path   string
		body   any
		raw    []byte
	}
	calls := []call{
		{"rename folder", "PATCH", "/api/folders/" + folder, obj{"name": rnd(40)}, nil},
		{"rename file", "PATCH", "/api/files/" + file.id, obj{"meta": rnd(40)}, nil},
		{"new folder under foreign folder", "POST", "/api/folders", obj{"id": fid(), "parent": folder, "name": rnd(40)}, nil},
		{"move foreign file", "POST", "/api/move", obj{"files": []string{file.id}, "folders": []string{}, "to": paulFolder}, nil},
		{"move foreign folder", "POST", "/api/move", obj{"files": []string{}, "folders": []string{folder}, "to": ""}, nil},
		{"move into foreign folder", "POST", "/api/move", obj{"files": []string{}, "folders": []string{paulFolder}, "to": folder}, nil},
		{"trash foreign file", "POST", "/api/trash", obj{"files": []string{file.id}, "folders": []string{}}, nil},
		{"trash foreign folder", "POST", "/api/trash", obj{"files": []string{}, "folders": []string{folder}}, nil},
		{"restore foreign", "POST", "/api/bin/restore", obj{"files": []string{trashed.id}, "folders": []string{}}, nil},
		{"purge foreign", "POST", "/api/bin/purge", obj{"files": []string{trashed.id}, "folders": []string{}}, nil},
		{"read chunk", "GET", fmt.Sprintf("/api/files/%s/chunks/0", file.id), nil, nil},
		{"read thumb", "GET", "/api/files/" + file.id + "/thumb", nil, nil},
		{"put thumb", "PUT", "/api/files/" + file.id + "/thumb", nil, thumb},
		{"downloads", "GET", "/api/files/" + file.id + "/downloads", nil, nil},
		{"chunk of foreign upload", "PUT", fmt.Sprintf("/api/uploads/%s/chunks/0", pending.id), nil, pending.chunkBytes(0)},
		{"finish foreign upload", "POST", "/api/uploads/" + pending.id + "/finish", nil, nil},
		{"delete foreign upload", "DELETE", "/api/uploads/" + pending.id, nil, nil},
		{"upload into foreign folder", "POST", "/api/uploads", newSpec(folder, 10).body(), nil},
		{"read foreign share", "GET", "/api/shares/" + shared.id, nil, nil},
		{"change foreign share", "PUT", "/api/shares/" + shared.id + "/items", obj{"add": []obj{}, "remove": []string{file.id}}, nil},
		{"stop foreign share", "DELETE", "/api/shares/" + shared.id, nil, nil},
	}
	for _, c := range calls {
		var code int
		if c.raw != nil {
			code, _ = paul.raw(c.method, c.path, c.raw)
		} else {
			code, _ = paul.do(c.method, c.path, c.body)
		}
		if code != 404 {
			t.Errorf("%s: status %d, want 404", c.name, code)
		}
	}
	marie.get(fmt.Sprintf("/api/files/%s/chunks/0", file.id), "X-Vault-Intent", "download")
	// the foreign member's recent downloads show none of marie's (the list is empty, not an error)
	if got := paul.recentDownloads("?limit=50"); len(got) != 0 {
		t.Fatalf("paul's recent downloads: %v", got)
	}
	// the foreign member's shared links show none of marie's, and hers is untouched
	if _, _, b := paul.get("/api/shares"); string(b) != "[]\n" {
		t.Fatalf("paul's shares: %s", b)
	}
	if st := marie.shareState(shared.id); st["stopped_at"] != nil || st["files"] != float64(1) {
		t.Fatalf("marie's share after paul's calls: %v", st)
	}
	// the foreign member's index, usage and unfinished list show none of it
	_, folders, files, _, _ := paul.index(0)
	if len(folders) != 1 || folders[0]["id"] != paulFolder || len(files) != 0 {
		t.Fatalf("paul's index: %v %v", folders, files)
	}
	if used, _, _ := usage(t, paul); used != 0 {
		t.Fatalf("paul's usage: %d", used)
	}
	if _, b := paul.do("GET", "/api/uploads", nil); string(b) != "[]\n" {
		t.Fatalf("paul's uploads: %q", b)
	}
	// ... and marie's data is untouched
	_, mf, mfiles, _, _ := marie.index(0)
	if len(mf) != 1 || len(mfiles) != 3 {
		t.Fatalf("marie's index: %d folders, %d files", len(mf), len(mfiles))
	}
	_ = loose
	// the check route only knows a member's own fingerprints
	_, b := paul.do("POST", "/api/check", obj{"fps": []string{file.fp}})
	if d := decode(t, b)["dups"].(obj); len(d) != 0 {
		t.Fatalf("fingerprint of another member's file leaked: %v", d)
	}
}

func TestAdminRoutesHideFromEveryoneElse(t *testing.T) {
	w := newWorld(t, 0)
	anon := w.e.newClient()
	routes := []struct{ method, path string }{
		{"GET", "/api/admin/overview"}, {"GET", "/api/admin/users"}, {"POST", "/api/admin/users/1/quota"},
		{"POST", "/api/admin/users/1/disabled"}, {"GET", "/api/admin/invites"}, {"POST", "/api/admin/invites"},
		{"DELETE", "/api/admin/invites/ABCD-EFGH"}, {"GET", "/api/admin/cache"}, {"POST", "/api/admin/cache"},
		{"POST", "/api/admin/cache/clear"},
	}
	for _, r := range routes {
		if code, _, _ := w.e.do(anon, r.method, r.path, obj{}); code != http.StatusNotFound {
			t.Errorf("anonymous %s %s: %d, want 404", r.method, r.path, code)
		}
		if code, _ := w.marie.do(r.method, r.path, obj{}); code != http.StatusNotFound {
			t.Errorf("member %s %s: %d, want 404", r.method, r.path, code)
		}
	}
	// the state of the world is unchanged: marie still has her quota and is not paused
	u, _ := w.e.st.UserByID(ctx(), w.marie.me.User.ID)
	if u.Disabled() || u.Quota == nil || *u.Quota != 1<<30 {
		t.Fatalf("a refused admin call changed something: %+v", u)
	}
}
