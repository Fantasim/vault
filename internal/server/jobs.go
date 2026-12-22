package server

import (
	"context"
	"time"

	"vault/internal/store"
)

// Job is a task the process repeats while it runs (purging the bin, retrying storage deletes, the nightly database
// copy...). Run must return when its context ends. Jobs are idempotent: running one twice, or late, does no harm.
type Job struct {
	Name  string
	Every time.Duration
	Run   func(ctx context.Context) error
}

// Jobs lists the background jobs.
func (s *Server) Jobs() []Job {
	return []Job{
		{Name: "purge-expired", Every: time.Hour, Run: func(ctx context.Context) error { return s.st.PurgeExpired(ctx) }},
		{Name: "bin-purge", Every: time.Minute, Run: func(ctx context.Context) error { _, err := s.PurgeBin(ctx); return err }},
		{Name: "storage-deletes", Every: time.Minute, Run: func(ctx context.Context) error { _, _, err := s.DrainDeletes(ctx); return err }},
		{Name: "expire-uploads", Every: time.Hour, Run: func(ctx context.Context) error { _, err := s.ExpireUploads(ctx); return err }},
		{Name: "backup", Every: time.Hour, Run: func(ctx context.Context) error { _, err := s.BackupIfDue(ctx); return err }},
		{Name: "cache-reconcile", Every: time.Hour, Run: func(ctx context.Context) error {
			if s.cache != nil {
				return s.cache.Reconcile(ctx)
			}
			return nil
		}},
		{Name: "sweep-reads", Every: 10 * time.Minute, Run: func(context.Context) error { s.reads.Sweep(); return nil }},
		{Name: "purge-activity", Every: 6 * time.Hour, Run: func(ctx context.Context) error { return s.st.PurgeActivity(ctx) }},
		{Name: "light-copies", Every: 20 * time.Second, Run: s.MakeLights},
		{Name: "shares", Every: time.Minute, Run: func(ctx context.Context) error { _, err := s.EndShares(ctx); return err }},
	}
}

// RunJobs runs every job on its own schedule until ctx ends. A failing job is logged and tried again next time.
// Each job also runs once shortly after start-up, so a restart never leaves work waiting for a full interval.
func (s *Server) RunJobs(ctx context.Context) {
	for _, j := range s.Jobs() {
		go func() {
			select {
			case <-ctx.Done():
				return
			case <-time.After(5 * time.Second):
			}
			run := func() {
				if err := j.Run(ctx); err != nil && ctx.Err() == nil {
					s.log.Error("job failed", "job", j.Name, "err", err)
				}
			}
			run()
			t := time.NewTicker(j.Every)
			defer t.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-t.C:
					run()
				}
			}
		}()
	}
}

// PurgeBin deletes for good everything that has been in the bin for 12 hours or more. It returns how many files and
// folders went. Run every minute; nothing happens to items younger than the limit.
func (s *Server) PurgeBin(ctx context.Context) (int, error) {
	cutoff := s.now().Add(-store.BinTTL).UnixMilli()
	users, err := s.st.BinUsersBefore(ctx, cutoff)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, uid := range users {
		res, err := s.st.PurgeBinBefore(ctx, uid, cutoff)
		if err != nil {
			return n, err
		}
		s.afterPurge(res)
		n += len(res.FileIDs) + len(res.FolderIDs)
	}
	if n > 0 {
		s.log.Info("bin purged", "items", n)
	}
	return n, nil
}

// DrainDeletes removes queued objects from the backend. An object that cannot be deleted now is tried again later
// with a growing wait (2, 4, 8... minutes, at most 6 hours). It returns how many were deleted and how many failed.
func (s *Server) DrainDeletes(ctx context.Context) (done, failed int, err error) {
	if s.backend == nil {
		return 0, 0, nil
	}
	for round := 0; round < 20; round++ {
		now := s.now()
		due, err := s.st.DuePendingDeletes(ctx, now.UnixMilli(), 200)
		if err != nil {
			return done, failed, err
		}
		if len(due) == 0 {
			break
		}
		progress := false
		for _, p := range due {
			if ctx.Err() != nil {
				return done, failed, ctx.Err()
			}
			if derr := s.backend.Delete(ctx, p.OKey); derr != nil {
				failed++
				wait := time.Duration(1<<min(p.Tries+1, 9)) * time.Minute
				if wait > 6*time.Hour {
					wait = 6 * time.Hour
				}
				if err := s.st.DeleteFailed(ctx, p.OKey, now.Add(wait).UnixMilli()); err != nil {
					return done, failed, err
				}
				continue
			}
			if err := s.st.DeleteDone(ctx, p.OKey); err != nil {
				return done, failed, err
			}
			done++
			progress = true
		}
		if !progress {
			break
		}
	}
	if done+failed > 0 {
		s.log.Info("storage deletes", "deleted", done, "failed", failed)
	}
	return done, failed, nil
}

// EndShares forgets the rows of shared links that ran out and deletes the links that ended (stopped or run out) more
// than 30 days ago (PROTOCOL.md 6.6). It returns how many links were deleted.
func (s *Server) EndShares(ctx context.Context) (int64, error) {
	n, err := s.st.EndShares(ctx, s.now().UnixMilli())
	if n > 0 {
		s.log.Info("ended shared links deleted", "count", n)
	}
	return n, err
}

// ExpireUploads deletes unfinished uploads not touched for 7 days.
func (s *Server) ExpireUploads(ctx context.Context) (int, error) {
	n, err := s.st.ExpireUploads(ctx, s.now().Add(-store.UploadTTL).UnixMilli())
	if n > 0 {
		s.log.Info("unfinished uploads expired", "count", n)
	}
	if err != nil {
		return n, err
	}
	_, err = s.st.ExpireLights(ctx, s.now().Add(-store.LightTTL).UnixMilli())
	return n, err
}
