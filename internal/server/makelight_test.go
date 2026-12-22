package server

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"vault/internal/convert"
	"vault/internal/store"
)

// The test program stands in for the vault program, which boxes ffmpeg in.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == convert.Command {
		convert.Box(os.Args[2:])
	}
	os.Exit(m.Run())
}

func withFFmpeg(t *testing.T, w *world) string {
	t.Helper()
	ff, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("needs ffmpeg")
	}
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	w.e.srv.converter = &convert.Converter{FFmpeg: ff, Self: self}
	return ff
}

func made(t *testing.T, ff, name string, args ...string) []byte {
	t.Helper()
	out := filepath.Join(t.TempDir(), name)
	if b, err := exec.Command(ff, append(append([]string{"-loglevel", "error"}, args...), out)...).CombinedOutput(); err != nil {
		t.Fatalf("fixture: %v %s", err, b)
	}
	b, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// probe says what a light copy holds.
func probe(t *testing.T, light []byte) (codecs, title string, height int, seconds string) {
	t.Helper()
	p := filepath.Join(t.TempDir(), "light.mp4")
	if err := os.WriteFile(p, light, 0o600); err != nil {
		t.Fatal(err)
	}
	b, err := exec.Command("ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", p).Output()
	if err != nil {
		t.Fatalf("ffprobe: %v", err)
	}
	var v struct {
		Streams []struct {
			Codec  string `json:"codec_name"`
			Height int    `json:"height"`
		}
		Format struct {
			Duration string
			Tags     map[string]string
		}
	}
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	var c []string
	for _, s := range v.Streams {
		c = append(c, s.Codec)
		height = max(height, s.Height)
	}
	return strings.Join(c, "+"), v.Format.Tags["title"], height, strings.SplitN(v.Format.Duration, ".", 2)[0]
}

func TestServerMakesLightCopies(t *testing.T) {
	w := newWorld(t, 0)
	ff := withFFmpeg(t, w)
	songBytes := made(t, ff, "s.mp3", "-f", "lavfi", "-i", "anoisesrc=duration=120", "-f", "lavfi", "-i", "testsrc=size=900x900:duration=1:rate=1",
		"-map", "0:a", "-map", "1:v", "-ac", "2", "-c:a", "libmp3lame", "-b:a", "320k", "-c:v", "mjpeg", "-disposition:v", "attached_pic", "-metadata", "title=Long Song")
	// the table of contents is at the end of this one: ffmpeg has to jump to it
	filmBytes := made(t, ff, "f.mov", "-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=60:duration=6", "-f", "lavfi", "-i", "sine=duration=6",
		"-c:v", "libx264", "-preset", "ultrafast", "-b:v", "12M", "-c:a", "aac", "-metadata", "location=+10.0+20.0/")
	broken := append([]byte("ID3"), bytes.Repeat([]byte{7}, 3<<20)...)

	dir := w.marie.mkFolder("")
	song := w.marie.addLockedBytes(t, dir, "mp3", "music", songBytes)
	film := w.marie.addLockedBytes(t, dir, "mov", "video", filmBytes)
	bad := w.marie.addLockedBytes(t, dir, "mp3", "music", broken)
	private := w.marie.addLockedBytes(t, "", "mp3", "music", append([]byte{0}, songBytes...))
	small := w.marie.addLockedBytes(t, dir, "mp3", "music", songBytes[:500_000])
	if err := w.e.srv.MakeLights(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, _, files, _, _ := w.marie.index(0); len(files) != 5 {
		t.Fatalf("files: %d", len(files))
	}
	light := func(f lockedFile) string {
		_, _, files, _, _ := w.marie.index(0)
		l, _ := ids(files)[f.id]["light"].(map[string]any)
		id, _ := l["id"].(string)
		return id
	}
	if light(song) != "" || light(film) != "" {
		t.Fatal("a locked folder: the server cannot, and must not try")
	}

	if code, m := w.marie.unlock(dir, song, film, bad, small); code != 204 {
		t.Fatalf("unlock: %d %v", code, m)
	}
	if err := w.e.srv.MakeLights(t.Context()); err != nil {
		t.Fatal(err)
	}
	if light(bad) != "" || light(small) != "" || light(private) != "" {
		t.Fatal("made for a broken, a small or a locked song")
	}
	for _, c := range []struct {
		f      lockedFile
		codecs string
		title  string
		height int
		secs   string
	}{{song, "aac+mjpeg", "Long Song", 320, "120"}, {film, "h264+aac", "", 854, "6"}} {
		code, _, b := w.marie.get("/api/files/" + c.f.id + "/light/" + light(c.f) + "/plain")
		if code != 200 || len(b) > len(c.f.plain)*3/4 {
			t.Fatalf("light copy: %d, %d bytes of %d", code, len(b), len(c.f.plain))
		}
		codecs, title, height, secs := probe(t, b)
		if codecs != c.codecs || title != c.title || height != c.height || secs != c.secs {
			t.Fatalf("light copy: %s %q %d %s", codecs, title, height, secs)
		}
		if bytes.Contains(b, []byte("+10.0")) {
			t.Fatal("the place it was filmed stayed in")
		}
		if i, j := bytes.Index(b, []byte("moov")), bytes.Index(b, []byte("mdat")); i > j {
			t.Fatal("the table of contents must come first")
		}
	}
	if left, _ := os.ReadDir(w.e.srv.convertDir()); len(left) != 0 {
		t.Fatalf("left behind: %v", left)
	}
	// reading a file to convert it is not the member opening it
	if _, _, b := w.marie.get("/api/files/" + film.id + "/downloads"); strings.Contains(string(b), "page") && strings.Count(string(b), "{") > 1 {
		t.Fatalf("history: %s", b)
	}
	if _, err := w.e.st.NextToLighten(t.Context(), lightMinSize); err != store.ErrNotFound {
		t.Fatalf("nothing should be left to do: %v", err)
	}
}

func TestLockingStopsTheConversion(t *testing.T) {
	w := newWorld(t, 0)
	slow := filepath.Join(t.TempDir(), "slow")
	if err := os.WriteFile(slow, []byte("#!/bin/sh\nexec sleep 60\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	w.e.srv.converter = &convert.Converter{FFmpeg: "ffmpeg", Self: slow}
	dir := w.marie.mkFolder("")
	song := w.marie.addLocked(t, dir, "mp3", "music", 3<<20)
	if code, m := w.marie.unlock(dir, song); code != 204 {
		t.Fatalf("unlock: %d %v", code, m)
	}
	done := make(chan error, 1)
	start := time.Now()
	go func() { done <- w.e.srv.MakeLights(t.Context()) }()
	time.Sleep(300 * time.Millisecond)
	if code, b := w.marie.do("POST", "/api/folders/"+dir+"/lock", obj{"name": rnd(48)}); code != 204 {
		t.Fatalf("lock: %d %s", code, b)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if took := time.Since(start); took > 20*time.Second {
		t.Fatalf("went on for %s after the folder was locked", took)
	}
	if left, _ := os.ReadDir(w.e.srv.convertDir()); len(left) != 0 {
		t.Fatalf("left behind: %v", left)
	}
}

func TestLightCopyBox(t *testing.T) {
	w := newWorld(t, 0)
	withFFmpeg(t, w)
	secret := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(secret, []byte("secret"), 0o644); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	run := func(args ...string) (string, error) {
		cmd := exec.Command(w.e.srv.converter.Self, append([]string{convert.Command, "/usr/bin/env", dir, "1", "1000"}, args...)...)
		cmd.Env = []string{}
		b, err := cmd.CombinedOutput()
		return string(b), err
	}
	if out, err := run("cat", "/usr/share/common-licenses/BSD"); err != nil {
		t.Fatalf("system files: %v %s", err, out)
	}
	for _, args := range [][]string{
		{"cat", secret},
		{"cat", "/proc/" + "self/environ"},
		{"ls", w.e.srv.cfg.DataDir},
		{"touch", secret + "2"},
		{"bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/22"},
	} {
		out, err := run(args...)
		if err == nil || !strings.Contains(out, "denied") {
			t.Fatalf("%v got out of the box: %v %s", args, err, out)
		}
	}
	if out, err := run("touch", filepath.Join(dir, "ok")); err != nil {
		t.Fatalf("its own folder: %v %s", err, out)
	}
}
