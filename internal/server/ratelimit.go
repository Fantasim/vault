package server

import (
	"net/http"
	"strings"
	"sync"
	"time"

	"golang.org/x/time/rate"
)

// ipRates keeps one token bucket per client address and per class of route, and forgets idle ones.
type ipRates struct {
	mu      sync.Mutex
	buckets map[string]*bucket
	last    time.Time
}

type bucket struct {
	lim  *rate.Limiter
	seen time.Time
}

func newIPRates() *ipRates { return &ipRates{buckets: map[string]*bucket{}} }

// allow takes one token from the (class, ip) bucket.
func (p *ipRates) allow(class, ip string, perSec float64, burst int) bool {
	now := time.Now()
	p.mu.Lock()
	defer p.mu.Unlock()
	if now.Sub(p.last) > time.Minute {
		p.last = now
		for k, b := range p.buckets {
			if now.Sub(b.seen) > 10*time.Minute {
				delete(p.buckets, k)
			}
		}
	}
	key := class + "|" + ip
	b := p.buckets[key]
	if b == nil {
		b = &bucket{lim: rate.NewLimiter(rate.Limit(perSec), burst)}
		p.buckets[key] = b
	}
	b.seen = now
	return b.lim.AllowN(now, 1)
}

// limitRate applies per-address request limits. Sign-in style routes get a much tighter bucket than the rest (the
// database lockouts in lockout.go are the real brute-force defence; this keeps bots cheap to refuse). The general
// bucket is generous: a 20 GB upload is about 5 000 chunk requests, and a gallery opens many thumbnails. The static
// bucket is more generous still: installing the service worker alone fetches ~120 files at once, and a page refused
// with a JSON error instead of the app is the worst failure a family member can meet (found by the e2e suite).
func (s *Server) limitRate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := ipGroup(s.clientIP(r))
		class, perSec, burst := "api", 80.0, 300
		switch {
		case !strings.HasPrefix(r.URL.Path, "/api/"):
			class, perSec, burst = "static", 200.0, 1000
		// Shared links (PROTOCOL.md 6.6) have buckets of their own: reading through a link (a folder's thumbnails, a
		// video) like the general bucket, asking about a link and opening it like sign-in.
		case strings.HasPrefix(r.URL.Path, "/api/s/") && strings.Contains(r.URL.Path, "/files/"):
			class, perSec, burst = "share-read", 80.0, 300
		case strings.HasPrefix(r.URL.Path, "/api/s/"):
			class, perSec, burst = "share", 5.0, 20
		case r.URL.Path == "/api/login" || r.URL.Path == "/api/register" || r.URL.Path == "/api/join" ||
			r.URL.Path == "/api/kdf" || r.URL.Path == "/api/me/password" || r.URL.Path == "/api/device-link/claim" ||
			(strings.HasPrefix(r.URL.Path, "/api/folders/") && strings.HasSuffix(r.URL.Path, "/unlock")):
			class, perSec, burst = "auth", 5.0, 20
		}
		if !s.rate.allow(class, ip, perSec, burst) {
			w.Header().Set("Retry-After", "1")
			writeJSON(w, http.StatusTooManyRequests, struct {
				apiErr
				RetryAfter int `json:"retry_after"`
			}{apiErr{"slow_down", "Too many requests. Please wait a moment."}, 1})
			return
		}
		next.ServeHTTP(w, r)
	})
}
