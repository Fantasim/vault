package server

import (
	"errors"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"

	"vault/internal/store"
)

// registerAdminRoutes adds the admin routes (PROTOCOL.md 6.5). All are behind adminOnly: anyone else gets a 404.
func (s *Server) registerAdminRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/admin/overview", s.adminOnly(s.handleAdminOverview))
	mux.HandleFunc("GET /api/admin/users", s.adminOnly(s.handleAdminUsers))
	mux.HandleFunc("POST /api/admin/users/{id}/quota", s.adminOnly(s.handleAdminQuota))
	mux.HandleFunc("POST /api/admin/users/{id}/disabled", s.adminOnly(s.handleAdminDisabled))
	mux.HandleFunc("GET /api/admin/invites", s.adminOnly(s.handleAdminInvites))
	mux.HandleFunc("POST /api/admin/invites", s.adminOnly(s.handleAdminInviteCreate))
	mux.HandleFunc("DELETE /api/admin/invites/{code}", s.adminOnly(s.handleAdminInviteCancel))
	mux.HandleFunc("GET /api/admin/cache", s.adminOnly(s.handleAdminCache))
	mux.HandleFunc("POST /api/admin/cache", s.adminOnly(s.handleAdminCacheSet))
	mux.HandleFunc("POST /api/admin/cache/clear", s.adminOnly(s.handleAdminCacheClear))
}

const (
	minCacheLimit = 1_000_000_000 // 1 GB
	snapshotsNote = "Snapshots are set up in the Storage Box's own console (daily, kept 7 days). They use box space and are not managed here."
)

func (s *Server) handleAdminOverview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	fig, err := s.st.Service(ctx)
	if err != nil {
		s.internal(w, r, "overview", err)
		return
	}
	boxUsed := fig.Stored
	var snapshots any // null when the backend cannot tell
	if s.backend != nil && s.backend.Kind() == "sftp" {
		if free, total, err := s.backend.Free(ctx); err == nil && total > 0 {
			boxUsed = total - free
			snapshots = max(0, boxUsed-fig.Stored)
		}
	}
	var free int64
	if s.cache != nil {
		free, _ = s.cache.DiskFree()
	}
	var last any
	if v, ok, err := s.st.Setting(ctx, store.SettingLastBackup); err == nil && ok {
		if n, perr := strconv.ParseInt(v, 10, 64); perr == nil {
			last = n
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"members": fig.Members, "paused": fig.Paused, "stored": fig.Stored, "service_cap": s.cfg.MaxTotalBytes,
		"box": map[string]any{"kind": s.cfg.BoxKind, "total": s.cfg.BoxTotalBytes, "used": boxUsed, "snapshots": snapshots,
			"price_month": s.cfg.BoxPriceMonth, "currency": "EUR"},
		"files": fig.Files, "snapshots_note": snapshotsNote,
		"vps":         map[string]any{"thumbs": s.ThumbBytes(), "db": s.st.DBSize(), "free_disk": free},
		"last_backup": last,
	})
}

type kindStat struct {
	Kind  string `json:"kind"`
	Files int64  `json:"files"`
	Bytes int64  `json:"bytes"`
}

type extStat struct {
	Ext   string `json:"ext"`
	Files int64  `json:"files"`
	Bytes int64  `json:"bytes"`
}

const topExts = 20

func (s *Server) handleAdminUsers(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	users, err := s.st.ListUsers(ctx)
	if err != nil {
		s.internal(w, r, "list users", err)
		return
	}
	figs, err := s.st.AllFigures(ctx)
	if err != nil {
		s.internal(w, r, "figures", err)
		return
	}
	rows, err := s.st.KindExtStats(ctx)
	if err != nil {
		s.internal(w, r, "kind stats", err)
		return
	}
	kinds := map[int64]map[string]*kindStat{}
	exts := map[int64][]extStat{}
	for _, k := range rows {
		if kinds[k.UserID] == nil {
			kinds[k.UserID] = map[string]*kindStat{}
		}
		ks := kinds[k.UserID][k.Kind]
		if ks == nil {
			ks = &kindStat{Kind: k.Kind}
			kinds[k.UserID][k.Kind] = ks
		}
		ks.Files += k.Files
		ks.Bytes += k.Bytes
		exts[k.UserID] = append(exts[k.UserID], extStat{Ext: k.Ext, Files: k.Files, Bytes: k.Bytes})
	}
	var total int64
	for _, f := range figs {
		total += f.Used
	}
	out := make([]map[string]any, 0, len(users))
	for _, u := range users {
		f := figs[u.ID]
		ks := make([]kindStat, 0, len(kinds[u.ID]))
		for _, v := range kinds[u.ID] {
			ks = append(ks, *v)
		}
		sort.Slice(ks, func(i, j int) bool {
			return ks[i].Bytes > ks[j].Bytes || (ks[i].Bytes == ks[j].Bytes && ks[i].Kind < ks[j].Kind)
		})
		es := mergeExts(exts[u.ID])
		var seen any
		if u.LastSeen > 0 {
			seen = u.LastSeen
		}
		cost := 0.0
		if total > 0 {
			cost = math.Round(s.cfg.BoxPriceMonth*float64(f.Used)/float64(total)*100) / 100
		}
		out = append(out, map[string]any{
			"id": u.ID, "username": u.Username, "admin": u.Admin, "created_at": u.CreatedAt, "last_seen": seen,
			"quota": u.Quota, "used": f.Used, "bin": f.Bin, "files": f.Files, "disabled": u.Disabled(),
			"cost_month": cost, "kinds": ks, "exts": es,
		})
	}
	writeJSON(w, http.StatusOK, out)
}

// mergeExts sums rows that share an extension (the same ext can appear under two kinds) and keeps the biggest.
func mergeExts(in []extStat) []extStat {
	by := map[string]*extStat{}
	for _, e := range in {
		if cur := by[e.Ext]; cur != nil {
			cur.Files += e.Files
			cur.Bytes += e.Bytes
		} else {
			c := e
			by[e.Ext] = &c
		}
	}
	out := make([]extStat, 0, len(by))
	for _, e := range by {
		out = append(out, *e)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Bytes > out[j].Bytes || (out[i].Bytes == out[j].Bytes && out[i].Ext < out[j].Ext)
	})
	if len(out) > topExts {
		out = out[:topExts]
	}
	return out
}

func userIDParam(r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	return id, err == nil && id > 0
}

func (s *Server) handleAdminQuota(w http.ResponseWriter, r *http.Request) {
	id, ok := userIDParam(r)
	var b struct {
		Quota int64 `json:"quota"`
	}
	if !ok {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	if !readJSON(w, r, &b) {
		return
	}
	err := s.st.SetQuota(r.Context(), id, b.Quota)
	switch {
	case err == nil:
		noContent(w)
	case errors.Is(err, store.ErrQuotaSmall):
		apiError(w, http.StatusBadRequest, "quota_small", "At least 100 MB.")
	case errors.Is(err, store.ErrQuotaLower):
		apiError(w, http.StatusBadRequest, "quota_lower", "Space can only go up.")
	case errors.Is(err, store.ErrIsAdmin):
		apiError(w, http.StatusBadRequest, "not_allowed", "The admin has no space limit.")
	case errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusNotFound, "not_found", "That member is not there.")
	default:
		s.internal(w, r, "set quota", err)
	}
}

func (s *Server) handleAdminDisabled(w http.ResponseWriter, r *http.Request) {
	id, ok := userIDParam(r)
	var b struct {
		Disabled bool `json:"disabled"`
	}
	if !ok {
		apiError(w, http.StatusNotFound, "not_found", "Unknown address.")
		return
	}
	if !readJSON(w, r, &b) {
		return
	}
	err := s.st.SetDisabled(r.Context(), id, b.Disabled)
	switch {
	case err == nil:
		noContent(w)
	case errors.Is(err, store.ErrIsAdmin):
		apiError(w, http.StatusBadRequest, "not_allowed", "The admin account can't be paused.")
	case errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusNotFound, "not_found", "That member is not there.")
	default:
		s.internal(w, r, "set disabled", err)
	}
}

func (s *Server) handleAdminInvites(w http.ResponseWriter, r *http.Request) {
	list, err := s.st.ListInvites(r.Context())
	if err != nil {
		s.internal(w, r, "list invites", err)
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, inv := range list {
		var by any
		if inv.UsedBy != nil {
			by = inv.UsedByName
		}
		out = append(out, map[string]any{"code": inv.Code, "quota": inv.Quota, "note": inv.Note, "created_at": inv.CreatedAt,
			"expires_at": inv.ExpiresAt, "used_by": by, "used_at": inv.UsedAt})
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleAdminInviteCreate(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Quota int64  `json:"quota"`
		Note  string `json:"note"`
	}
	if !readJSON(w, r, &b) {
		return
	}
	note := strings.TrimSpace(b.Note)
	if len([]rune(note)) > 100 {
		apiError(w, http.StatusBadRequest, "bad_request", "That note is too long.")
		return
	}
	inv, err := s.st.CreateInvite(r.Context(), sessionOf(r).UserID, b.Quota, note)
	switch {
	case err == nil:
		writeJSON(w, http.StatusCreated, map[string]any{"code": inv.Code, "expires_at": inv.ExpiresAt})
	case errors.Is(err, store.ErrQuotaSmall):
		apiError(w, http.StatusBadRequest, "quota_small", "At least 100 MB.")
	default:
		s.internal(w, r, "create invite", err)
	}
}

func (s *Server) handleAdminInviteCancel(w http.ResponseWriter, r *http.Request) {
	s.finish204(w, r, s.st.CancelInvite(r.Context(), r.PathValue("code")), "cancel invite")
}

// ---- cache ----

func (s *Server) cacheJSON() (map[string]any, error) {
	st := s.cache.Stats()
	free, err := s.cache.DiskFree()
	if err != nil {
		return nil, err
	}
	maxLimit, err := s.cache.MaxLimit()
	if err != nil {
		return nil, err
	}
	return map[string]any{"limit": st.Limit, "used": st.Used, "pieces": st.Pieces, "hits": st.Hits, "misses": st.Misses,
		"evictions": st.Evictions, "max_file": st.MaxFile, "free_disk": free, "max_limit": maxLimit}, nil
}

func (s *Server) handleAdminCache(w http.ResponseWriter, r *http.Request) {
	if s.cache == nil {
		apiError(w, http.StatusServiceUnavailable, "no_cache", "The disk cache is not running.")
		return
	}
	out, err := s.cacheJSON()
	if err != nil {
		s.internal(w, r, "cache stats", err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleAdminCacheSet(w http.ResponseWriter, r *http.Request) {
	if s.cache == nil {
		apiError(w, http.StatusServiceUnavailable, "no_cache", "The disk cache is not running.")
		return
	}
	var b struct {
		Limit   *int64 `json:"limit"`
		MaxFile *int64 `json:"max_file"`
	}
	if !readJSON(w, r, &b) {
		return
	}
	if b.Limit != nil {
		maxLimit, err := s.cache.MaxLimit()
		if err != nil {
			s.internal(w, r, "cache max limit", err)
			return
		}
		switch {
		case *b.Limit < minCacheLimit:
			apiError(w, http.StatusBadRequest, "cache_too_small", "At least 1 GB.")
			return
		case *b.Limit > maxLimit:
			apiError(w, http.StatusBadRequest, "cache_too_big", "At most 80 % of the free disk.")
			return
		}
	}
	if b.MaxFile != nil && *b.MaxFile < 0 {
		apiError(w, http.StatusBadRequest, "bad_request", "Could not read the request.")
		return
	}
	if b.Limit != nil {
		if err := s.cache.Resize(*b.Limit); err != nil {
			s.internal(w, r, "cache resize", err)
			return
		}
	}
	if b.MaxFile != nil {
		if err := s.cache.SetMaxFile(*b.MaxFile); err != nil {
			s.internal(w, r, "cache max file", err)
			return
		}
	}
	noContent(w)
}

func (s *Server) handleAdminCacheClear(w http.ResponseWriter, r *http.Request) {
	if s.cache == nil {
		apiError(w, http.StatusServiceUnavailable, "no_cache", "The disk cache is not running.")
		return
	}
	if err := s.cache.Clear(); err != nil {
		s.internal(w, r, "cache clear", err)
		return
	}
	noContent(w)
}
