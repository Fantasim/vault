package server

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
)

// staticFile is one embedded frontend file, ready to send: its bytes, a gzip copy when that is smaller, an ETag and
// its cache policy.
type staticFile struct {
	body  []byte
	gz    []byte
	etag  string
	ctype string
	cache string
}

// staticSite is the whole frontend, held in memory (it is a few MB at most) with gzip copies made once.
type staticSite struct{ files map[string]*staticFile }

// compressible lists the text types worth gzipping (pictures, video and wasm are already dense).
var compressible = map[string]bool{
	".html": true, ".css": true, ".js": true, ".mjs": true, ".json": true, ".svg": true, ".webmanifest": true,
	".txt": true, ".map": true,
}

// loadStatic reads the embedded frontend once. A nil or empty root gives an empty site (the "not built" page).
func loadStatic(root fs.FS) (*staticSite, error) {
	site := &staticSite{files: map[string]*staticFile{}}
	if root == nil {
		return site, nil
	}
	err := fs.WalkDir(root, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || strings.HasPrefix(path.Base(name), ".") {
			return nil
		}
		b, err := fs.ReadFile(root, name)
		if err != nil {
			return fmt.Errorf("read %s: %w", name, err)
		}
		site.files[name] = newStaticFile(name, b)
		return nil
	})
	if err != nil {
		return site, fmt.Errorf("load frontend: %w", err)
	}
	return site, nil
}

func newStaticFile(name string, body []byte) *staticFile {
	f := &staticFile{body: body}
	ext := path.Ext(name)
	switch ext {
	case ".html":
		f.ctype = "text/html; charset=utf-8"
	case ".js", ".mjs":
		f.ctype = "text/javascript; charset=utf-8"
	case ".css":
		f.ctype = "text/css; charset=utf-8"
	case ".webmanifest":
		f.ctype = "application/manifest+json"
	case ".wasm":
		f.ctype = "application/wasm"
	case ".woff2":
		f.ctype = "font/woff2"
	case ".json", ".map":
		f.ctype = "application/json; charset=utf-8"
	default:
		f.ctype = mime.TypeByExtension(ext)
		if f.ctype == "" {
			f.ctype = http.DetectContentType(body)
		}
	}
	sum := sha256.Sum256(body)
	f.etag = `"` + hex.EncodeToString(sum[:8]) + `"`
	// Vite names built assets by content hash (assets/index-AbC123.js), so they never change under one name. Everything
	// else (index.html, sw.js, the manifest, icons) is checked on every visit and answers a tiny 304 when unchanged,
	// so a deploy shows at once.
	f.cache = "no-cache"
	if strings.HasPrefix(name, "assets/") {
		f.cache = "public, max-age=31536000, immutable"
	}
	if compressible[ext] && len(body) > 512 {
		var buf bytes.Buffer
		zw, _ := gzip.NewWriterLevel(&buf, gzip.BestCompression)
		_, _ = zw.Write(body)
		_ = zw.Close()
		if buf.Len() < len(body)*9/10 {
			f.gz = buf.Bytes()
		}
	}
	return f
}

// acceptsGzip reports whether the client takes gzip (and has not refused it with q=0).
func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		name, params, _ := strings.Cut(strings.TrimSpace(part), ";")
		if strings.EqualFold(strings.TrimSpace(name), "gzip") {
			params = strings.ReplaceAll(strings.TrimSpace(params), " ", "")
			return params != "q=0" && params != "q=0.0" && params != "q=0.00" && params != "q=0.000"
		}
	}
	return false
}

// etagMatches handles If-None-Match, including a list and W/ prefixes.
func etagMatches(header, etag string) bool {
	for _, t := range strings.Split(header, ",") {
		t = strings.TrimPrefix(strings.TrimSpace(t), "W/")
		if t == etag || t == "*" {
			return true
		}
	}
	return false
}

const notBuiltPage = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Vault</title>
<body style="font-family:system-ui;background:#070809;color:#F4F5F6;padding:2rem"><h1>Vault</h1>
<p>The web app is not built yet. Run <code>make build</code> (or <code>make dev-web</code> for development).</p></body></html>`

func (s *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		apiError(w, http.StatusMethodNotAllowed, "method_not_allowed", "Not allowed here.")
		return
	}
	name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
	if name == "" {
		name = "index.html"
	}
	f, ok := s.static.files[name]
	if !ok {
		// Single page app: an unknown address without a file extension is a screen of the app.
		if name != "index.html" && path.Ext(name) != "" {
			http.NotFound(w, r)
			return
		}
		name = "index.html"
		if f, ok = s.static.files[name]; !ok {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = io.WriteString(w, notBuiltPage)
			return
		}
	}
	s.serveStatic(w, r, f)
}

func (s *Server) serveStatic(w http.ResponseWriter, r *http.Request, f *staticFile) {
	h := w.Header()
	h.Set("Cache-Control", f.cache)
	h.Set("ETag", f.etag)
	h.Set("Content-Type", f.ctype)
	if f.gz != nil {
		h.Set("Vary", "Accept-Encoding")
	}
	if etagMatches(r.Header.Get("If-None-Match"), f.etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	body := f.body
	if f.gz != nil && acceptsGzip(r) {
		body = f.gz
		h.Set("Content-Encoding", "gzip")
	}
	h.Set("Content-Length", strconv.Itoa(len(body)))
	if r.Method == http.MethodHead {
		return
	}
	_, _ = w.Write(body)
}
