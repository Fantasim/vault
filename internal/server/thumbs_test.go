package server

import (
	"bytes"
	"os"
	"testing"
)

func TestThumbnails(t *testing.T) {
	w := newWorld(t, 0)
	m := w.marie
	f := m.addFile("", 100)
	if code, _, _ := m.get("/api/files/" + f.id + "/thumb"); code != 404 {
		t.Fatalf("thumb before upload: %d", code)
	}
	rev0, _, _, _, _ := m.index(0)
	thumb := bytes.Repeat([]byte{7}, 4000)
	if code, b := m.raw("PUT", "/api/files/"+f.id+"/thumb", thumb); code != 204 {
		t.Fatalf("put: %d %s", code, b)
	}
	// the index tells the browser the file now has one (a revision bump)
	_, _, files, _, _ := m.index(rev0)
	if len(files) != 1 || files[0]["thumb"] != true {
		t.Fatalf("index after thumb: %v", files)
	}
	code, h, body := m.get("/api/files/" + f.id + "/thumb")
	if code != 200 || !bytes.Equal(body, thumb) || h.Get("Cache-Control") != "private, max-age=31536000, immutable" {
		t.Fatalf("get: %d %v", code, h)
	}
	// limits
	if code, _ := m.raw("PUT", "/api/files/"+f.id+"/thumb", make([]byte, 64<<10+1)); code != 413 {
		t.Fatalf("too big: %d", code)
	}
	if code, _ := m.raw("PUT", "/api/files/"+f.id+"/thumb", make([]byte, 10)); code != 400 {
		t.Fatalf("too small: %d", code)
	}
	if code, _ := m.raw("PUT", "/api/files/"+fid()+"/thumb", thumb); code != 404 {
		t.Fatalf("unknown file: %d", code)
	}
	// it is replaceable, and goes away with the file
	thumb2 := bytes.Repeat([]byte{9}, 100)
	m.raw("PUT", "/api/files/"+f.id+"/thumb", thumb2)
	if _, _, b := m.get("/api/files/" + f.id + "/thumb"); !bytes.Equal(b, thumb2) {
		t.Fatal("replace")
	}
	p := w.e.srv.thumbPath(f.id)
	if _, err := os.Stat(p); err != nil {
		t.Fatalf("thumbnail file: %v", err)
	}
	m.do("POST", "/api/trash", obj{"files": []string{f.id}, "folders": []string{}})
	// still readable while in the bin (the bin list shows pictures)
	if code, _, _ := m.get("/api/files/" + f.id + "/thumb"); code != 200 {
		t.Fatalf("thumb in the bin: %d", code)
	}
	m.do("POST", "/api/bin/purge", obj{"all": true})
	if _, err := os.Stat(p); !os.IsNotExist(err) {
		t.Fatalf("thumbnail file after purge: %v", err)
	}
	// a thumbnail may be put on a file that is still uploading; it is announced when the file finishes
	u := newSpec("", 100)
	m.start(u)
	if code, _ := m.raw("PUT", "/api/files/"+u.id+"/thumb", thumb); code != 204 {
		t.Fatalf("thumb on an unfinished upload: %d", code)
	}
	m.putChunk(u, 0)
	m.finish(u.id)
	_, _, files, _, _ = m.index(0)
	if len(files) != 1 || files[0]["thumb"] != true {
		t.Fatalf("finished file: %v", files)
	}
	if n := w.e.srv.ThumbBytes(); n != int64(len(thumb)) {
		t.Fatalf("thumb bytes: %d", n)
	}
}
