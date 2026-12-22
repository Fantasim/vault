// Package server holds the HTTP API, the middleware and the background jobs. This file is the frame: the Server
// type, the routing tree, the middleware and the small helpers every handler uses (JSON in and out, errors,
// sessions). Auth routes are in auth.go; the file, upload, download and admin routes register themselves through
// registerFileRoutes and registerAdminRoutes.
package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"

	"vault/internal/cache"
	"vault/internal/config"
	"vault/internal/convert"
	"vault/internal/storage"
	"vault/internal/store"
)

const (
	sessionCookie = "vault_session"
	csrfHeader    = "X-Vault"
	maxJSONBody   = 64 << 10
)

// Server is the HTTP application. Its fields are exported-by-convention inside this package (the other files of
// the package use them directly): config, the database, the storage backend, the disk cache and the logger.
type Server struct {
	cfg     config.Config
	st      *store.Store
	backend storage.Backend
	cache   *cache.Cache
	log     *slog.Logger

	// cacheOnLocal keeps the disk cache working when the backend is a folder on this machine. Off by default: a
	// second copy on the same disk gains nothing. Tests turn it on to exercise the cache.
	cacheOnLocal bool

	static *staticSite
	rate   *ipRates

	// BACKEND-2 state: the clock (tests replace it), the per-session read tracker behind the download history, the
	// folder holding thumbnails, and a short-lived cache of the thumbnail folder's size for the admin page.
	now       func() time.Time
	jsonLimit atomic.Int64 // nanoseconds a JSON request may take to arrive and be answered (tests shorten it)
	reads     *readTracker
	thumbsDir string
	grantKey  []byte // signs the grants of shared links (derived from VAULT_SECRET)
	thumbSize thumbSizeCache
	converter *convert.Converter // makes light copies for unlocked folders; nil without ffmpeg
	lightRest time.Time          // after a problem that is not the file's, no light copies until then (the job only)

	// Version of the running build, sent to pages so an open app can tell it is out of date and reload.
	Version string
}

// New builds the server. static is the embedded frontend (its root holds index.html; it may be empty before the
// first web build). backend and ca may be nil in tests that do not touch files. It fails only when a key cannot be
// derived from the configuration.
func New(cfg config.Config, st *store.Store, be storage.Backend, ca *cache.Cache, static fs.FS, log *slog.Logger) (*Server, error) {
	gk, err := grantKeyFrom(cfg.Secret)
	if err != nil {
		return nil, err
	}
	s := &Server{cfg: cfg, st: st, backend: be, cache: ca, log: log, rate: newIPRates(),
		now: time.Now, thumbsDir: filepath.Join(cfg.DataDir, "thumbs"), grantKey: gk}
	s.jsonLimit.Store(int64(30 * time.Second))
	if cfg.FFmpeg != "" {
		self, err := os.Executable()
		if err != nil {
			return nil, fmt.Errorf("own program: %w", err)
		}
		s.converter = &convert.Converter{FFmpeg: cfg.FFmpeg, Self: self}
	}
	s.reads = newReadTracker(func() time.Time { return s.now() })
	site, err := loadStatic(static)
	if err != nil {
		log.Warn("frontend not loaded", "err", err)
	}
	s.static = site
	return s, nil
}

type ctxKey int

const (
	sessKey ctxKey = iota + 1
	reqIDKey
)

// Handler returns the full routing tree wrapped in the middleware.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = io.WriteString(w, "ok")
	})
	s.registerAuthRoutes(mux)
	s.registerFileRoutes(mux)
	s.registerAdminRoutes(mux)
	s.registerShareRoutes(mux)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
	})
	mux.HandleFunc("/", s.handleStatic)
	return s.recoverer(s.requestLog(s.headers(s.deadlines(s.limitRate(s.csrf(mux))))))
}

// ---- middleware ----

// deadlines gives every request its own read and write time limit (http.Server only has one limit for all of them):
// a JSON call must finish in 30 seconds, a chunk upload may take a few minutes of a slow mobile line, a chunk download
// likewise. A client that sends or reads too slowly is cut off instead of holding a connection (and its memory) for ever.
func (s *Server) deadlines(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lim := time.Duration(s.jsonLimit.Load())
		read, write := lim, lim
		p := r.URL.Path
		switch {
		case strings.Contains(p, "/chunks/") && r.Method == http.MethodPut:
			read, write = 5*time.Minute, time.Minute
		case strings.Contains(p, "/chunks/"):
			write = 5 * time.Minute
		case p == "/api/index" || (strings.HasPrefix(p, "/api/s/") && strings.HasSuffix(p, "/open")):
			write = 3 * time.Minute // a long list (a shared folder lists up to 20 000 files)
		case !strings.HasPrefix(p, "/api/"):
			write = 2 * time.Minute // the biggest app files (PDF.js worker, HEIC decoder) are over a megabyte
		}
		rc := http.NewResponseController(w)
		now := time.Now()
		_ = rc.SetReadDeadline(now.Add(read))
		_ = rc.SetWriteDeadline(now.Add(write))
		next.ServeHTTP(w, r)
	})
}

// recoverer turns a panic in a handler into a 500 JSON answer instead of a dropped connection.
func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				s.log.Error("panic in handler", "path", logPath(r.URL.Path), "panic", fmt.Sprint(v), "req", requestID(r))
				apiError(w, http.StatusInternalServerError, "internal", "Something went wrong on the server.")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// statusWriter remembers the status and size for the access log. Unwrap lets http.ResponseController reach the
// real writer (flushing, deadlines).
type statusWriter struct {
	http.ResponseWriter
	status int
	bytes  int64
}

func (w *statusWriter) WriteHeader(code int) {
	if w.status == 0 {
		w.status = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	n, err := w.ResponseWriter.Write(b)
	w.bytes += int64(n)
	return n, err
}

// ReadFrom passes io.Copy through to the real writer's ReadFrom, so a cached chunk read from disk goes out with
// sendfile instead of a user-space copy (without it, wrapping the writer hides that path).
func (w *statusWriter) ReadFrom(r io.Reader) (int64, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	var n int64
	var err error
	if rf, ok := w.ResponseWriter.(io.ReaderFrom); ok {
		n, err = rf.ReadFrom(r)
	} else {
		n, err = io.Copy(w.ResponseWriter, r)
	}
	w.bytes += n
	return n, err
}

func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// requestLog gives every request an id and logs one line when it ends: method, path (no query string, and no share
// id: see logPath), status, size, time, client address and the id. Never bodies, cookies, tokens or the query.
func (s *Server) requestLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := store.RandHex(6)
		w.Header().Set("X-Request-Id", id)
		sw := &statusWriter{ResponseWriter: w}
		start := time.Now()
		next.ServeHTTP(sw, r.WithContext(context.WithValue(r.Context(), reqIDKey, id)))
		if r.URL.Path == "/healthz" {
			return
		}
		s.log.Info("request", "method", r.Method, "path", logPath(r.URL.Path), "status", sw.status, "bytes", sw.bytes,
			"ms", time.Since(start).Milliseconds(), "ip", logIP(s.clientIP(r)), "req", id)
	})
}

// logPath is the path as the log may show it. A shared link's id is in its path (/s/<id>, /api/s/<id>/..., and the
// member's /api/shares/<id>/...) and, with the secret after the #, opens what it shares: the log keeps only "/s/…",
// "/api/s/…" and "/api/shares/…".
func logPath(p string) string {
	switch {
	case strings.HasPrefix(p, "/api/s/"):
		return "/api/s/…"
	case strings.HasPrefix(p, "/api/shares/"):
		return "/api/shares/…"
	case strings.HasPrefix(p, "/s/"):
		return "/s/…"
	}
	return p
}

func requestID(r *http.Request) string {
	id, _ := r.Context().Value(reqIDKey).(string)
	return id
}

// contentSecurityPolicy is strict: only our own origin, no inline script. WebAssembly is allowed (HEIC photos, the
// compression codecs), and blob: for pictures, media and workers made in the page from unlocked bytes.
const contentSecurityPolicy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self'; " +
	"frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

func (s *Server) headers(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", contentSecurityPolicy)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		if !s.cfg.DevMode {
			h.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			h.Set("Cache-Control", "no-store") // handlers that serve immutable data (chunks, thumbnails) override it
		}
		next.ServeHTTP(w, r)
	})
}

// csrf requires the custom header on every state-changing request (cookies are also SameSite=Strict).
func (s *Server) csrf(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
		default:
			if r.Header.Get(csrfHeader) != "1" {
				apiError(w, http.StatusForbidden, "csrf", "Missing request header.")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// authed wraps a handler that needs a signed-in member. The session is found from the cookie; when it slid forward
// the cookie is sent again so it lives as long as the session does.
func (s *Server) authed(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := s.session(w, r)
		if sess == nil {
			apiError(w, http.StatusUnauthorized, "signed_out", "Please sign in.")
			return
		}
		h(w, r.WithContext(context.WithValue(r.Context(), sessKey, sess)))
	}
}

// adminOnly wraps a handler for the admin: anyone else (signed in or not) gets a plain 404, as if the route did not exist.
func (s *Server) adminOnly(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := s.session(w, r)
		if sess == nil || !sess.Admin {
			apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
			return
		}
		h(w, r.WithContext(context.WithValue(r.Context(), sessKey, sess)))
	}
}

// sessionOf returns the session set by authed or adminOnly.
func sessionOf(r *http.Request) *store.Session { return r.Context().Value(sessKey).(*store.Session) }

func (s *Server) session(w http.ResponseWriter, r *http.Request) *store.Session {
	c, err := r.Cookie(s.sessionCookieName())
	if err != nil || c.Value == "" {
		return nil
	}
	sess, err := s.st.SessionByToken(r.Context(), c.Value)
	if err != nil {
		if !errors.Is(err, store.ErrNotFound) {
			s.log.Error("session lookup", "err", err)
		}
		return nil
	}
	if sess.Renewed {
		http.SetCookie(w, s.cookie(s.sessionCookieName(), c.Value, store.SessionTTL))
	}
	return sess
}

// sessionCookieName: in production the cookie carries the __Host- prefix, so a browser only accepts it when it is Secure,
// has no Domain and covers the whole site (a sibling subdomain can then not plant or replace it). Plain-http development
// cannot set Secure cookies on every browser, so it keeps the plain name.
func (s *Server) sessionCookieName() string {
	if s.cfg.DevMode {
		return sessionCookie
	}
	return "__Host-" + sessionCookie
}

func (s *Server) cookie(name, value string, ttl time.Duration) *http.Cookie {
	return &http.Cookie{
		Name: name, Value: value, Path: "/", MaxAge: int(ttl.Seconds()),
		HttpOnly: true, Secure: !s.cfg.DevMode, SameSite: http.SameSiteStrictMode,
	}
}

// clearCookie tells the browser to drop a cookie now.
func (s *Server) clearCookie(name string) *http.Cookie {
	c := s.cookie(name, "", 0)
	c.MaxAge = -1
	c.Expires = time.Unix(0, 0)
	return c
}

// ---- helpers ----

// clientIP is the caller's address. Behind the local nginx (VAULT_TRUSTED_PROXY=true) it is the last entry of
// X-Forwarded-For, which nginx appended and a client cannot forge; the header is ignored unless the direct peer is
// the loopback proxy, and never trusted when the setting is off.
func (s *Server) clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if s.cfg.TrustedProxy {
		if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
			if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
				parts := strings.Split(xff, ",")
				if v := strings.TrimSpace(parts[len(parts)-1]); net.ParseIP(v) != nil {
					return v
				}
			}
		}
	}
	return host
}

type apiErr struct {
	Error   string `json:"error"`
	Message string `json:"message"`
}

func apiError(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, apiErr{Error: code, Message: msg})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if v != nil {
		_ = json.NewEncoder(w).Encode(v)
	}
}

func noContent(w http.ResponseWriter) { w.WriteHeader(http.StatusNoContent) }

// readJSON decodes a small JSON body (64 KiB at most) and answers 400/415 itself when it cannot.
func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBody)
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		apiError(w, http.StatusUnsupportedMediaType, "bad_request", "Expected JSON.")
		return false
	}
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(v); err != nil {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return false
	}
	return true
}

// internal logs a server-side failure (with the request id, never the request) and answers 500.
func (s *Server) internal(w http.ResponseWriter, r *http.Request, what string, err error) {
	s.log.Error(what, "err", err, "req", requestID(r))
	apiError(w, http.StatusInternalServerError, "internal", "Something went wrong on the server.")
}
