package server

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
)

// Shapes the browser must send (PROTOCOL.md 4.1, 4.5, 6.2, 6.3). The server cannot read what is locked, so it
// checks form and size only.
var (
	idRe     = regexp.MustCompile(`^[A-Za-z0-9_-]{22}$`)
	b64Re    = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)
	extRe    = regexp.MustCompile(`^[a-z0-9]{0,10}$`)
	kindEnum = map[string]bool{"photo": true, "video": true, "music": true, "pdf": true, "text": true, "data": true, "code": true, "archive": true, "other": true}
)

const (
	maxNameLen    = 2048     // locked folder name (b64u characters)
	maxMetaLen    = 8192     // locked file meta
	minKeyWrapLen = 60       // 45 bytes would be the shortest possible wrap; the real one is 80
	maxKeyWrapLen = 200      //
	minFpLen      = 20       // a fingerprint is an HMAC, b64u
	maxFpLen      = 128      //
	maxBatchIDs   = 20000    // ids in one move, trash, restore or purge
	maxBatchBody  = 2 << 20  // 2 MiB of JSON for those
	maxThumbBytes = 64 << 10 // a locked thumbnail
	maxCheckFps   = 500      //
)

func validID(s string) bool { return idRe.MatchString(s) }

// validParent accepts "" (top level) or an id.
func validParent(s string) bool { return s == "" || idRe.MatchString(s) }

func validB64(s string, min, max int) bool {
	return len(s) >= min && len(s) <= max && b64Re.MatchString(s)
}

func validIDs(ids []string) bool {
	if len(ids) > maxBatchIDs {
		return false
	}
	for _, id := range ids {
		if !validID(id) {
			return false
		}
	}
	return true
}

// readJSONMax is readJSON with a bigger body limit, for the routes that take lists of ids.
func readJSONMax(w http.ResponseWriter, r *http.Request, v any, max int64) bool {
	r.Body = http.MaxBytesReader(w, r.Body, max)
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		apiError(w, http.StatusUnsupportedMediaType, "bad_request", "Expected JSON.")
		return false
	}
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return false
	}
	return true
}
