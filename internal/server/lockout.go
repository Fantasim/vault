package server

import (
	"math"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"
)

// Brute-force protection (PROTOCOL.md 6.1). Counters live in the database, so a restart does not reset them. One IP
// counter is shared by every kind of check (invite, sign-in, password change), so switching between them gives an
// attacker no extra tries. A success never clears the IP counter: an attacker with an account of their own could
// otherwise reset it between guesses. It only clears the username counter.

type lockKey struct {
	key string
	max time.Duration
}

const (
	ipLockCap   = 24 * time.Hour
	userLockCap = time.Hour // short cap: an attacker can slow a member down, never lock them out for days
)

func (s *Server) ipLock(r *http.Request) lockKey {
	return lockKey{"ip:" + ipGroup(s.clientIP(r)), ipLockCap}
}

// inviteAnyLock is one counter for every wrong invite code from anywhere. Codes are 59 bits, so guessing is hopeless
// anyway; this keeps a botnet spread over many addresses (or one IPv6 block) from trying at all. The cap is short:
// the worst it can do is stop new members joining for ten minutes at a time.
var inviteAnyLock = lockKey{"invite:any", 10 * time.Minute}

// ipGroup is what brute-force counters and rate buckets are keyed by: an IPv4 address as it is, an IPv6 address by its
// /64 (a single customer is handed a whole /64, so keying on the full address would give an attacker 2^64 counters).
func ipGroup(ip string) string {
	p, err := netip.ParseAddr(ip)
	if err != nil {
		return ip
	}
	p = p.Unmap()
	if p.Is6() {
		if g, err := p.Prefix(64); err == nil {
			return g.Masked().Addr().String() + "/64"
		}
	}
	return p.String()
}

// logIP is the shortened address written to the ordinary access log: IPv4 /24, IPv6 /48. The full address only
// appears in brute-force records (PROTOCOL.md 8).
func logIP(ip string) string {
	p, err := netip.ParseAddr(ip)
	if err != nil {
		return "unknown"
	}
	p = p.Unmap()
	bits := 24
	if p.Is6() {
		bits = 48
	}
	g, err := p.Prefix(bits)
	if err != nil {
		return "unknown"
	}
	return g.Masked().String()
}

// userLock is the counter of a sign-in name. It counts names that do not exist too (so the answer never tells whether
// a name exists); names that cannot be a name at all share one counter, so nobody can fill the table with junk.
func userLock(name string) lockKey {
	if !usernameRe.MatchString(name) {
		name = "invalid"
	}
	return lockKey{"user:" + name, userLockCap}
}

// locked answers 429 and returns true when any of the keys is locked. Nothing is checked while locked.
func (s *Server) locked(w http.ResponseWriter, r *http.Request, keys ...lockKey) bool {
	var worst time.Duration
	for _, k := range keys {
		d, err := s.st.LockedFor(r.Context(), k.key)
		if err != nil {
			s.internal(w, r, "lockout check", err) // fail closed
			return true
		}
		worst = max(worst, d)
	}
	if worst <= 0 {
		return false
	}
	secs := int(math.Ceil(worst.Seconds()))
	w.Header().Set("Retry-After", strconv.Itoa(secs))
	writeJSON(w, http.StatusTooManyRequests, struct {
		apiErr
		RetryAfter int `json:"retry_after"`
	}{apiErr{"slow_down", "Too many tries. Please wait before trying again."}, secs})
	return true
}

// failed counts one failure on every key and logs it (address and kind only, never what was typed). It returns the
// number of failures in a row each key now has, in the order of the keys.
func (s *Server) failed(r *http.Request, kind string, keys ...lockKey) []int {
	ip := s.clientIP(r)
	s.log.Warn("auth failure", "kind", kind, "ip", ip)
	counts := make([]int, len(keys))
	for i, k := range keys {
		lock, n, err := s.st.RecordFailure(r.Context(), k.key, k.max)
		if err != nil {
			s.log.Error("record failure", "kind", kind, "err", err)
			continue
		}
		counts[i] = n
		if lock > 0 {
			scope, _, _ := strings.Cut(k.key, ":")
			s.log.Warn("locked after repeated failures", "kind", kind, "ip", ip, "scope", scope, "for", lock.String())
		}
	}
	return counts
}

// succeeded forgets the failures of the given keys.
func (s *Server) succeeded(r *http.Request, keys ...lockKey) {
	for _, k := range keys {
		if err := s.st.ClearFailures(r.Context(), k.key); err != nil {
			s.log.Error("clear failures", "err", err)
		}
	}
}
