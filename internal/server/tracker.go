package server

import (
	"context"
	"sync"
	"time"

	"vault/internal/store"
)

// The download history (PROTOCOL.md 6.4). The server decides what counts as a download from what it actually sent,
// not from what the browser says: for each (session, file) it remembers which chunks it has served in the last 24
// hours. An entry is written
//   - when the request said it was a download (X-Vault-Intent: download), from the first chunk, or
//   - when a session has been served at least 90 % of a file's chunks without saying so (how = "page"), for files of
//     two chunks or more (a single-chunk file opened in the page is a preview, not a download).
//
// Entries are updated in place as more chunks go out.
const (
	trackerTTL         = 24 * time.Hour
	downloadIdle       = 30 * time.Minute // a download idle this long is over; the next one is a new entry
	pageDetectMinChunk = 2
)

// readKey is who read what: a member's session, or one grant of a shared link (link = a hash of the grant, never
// the grant itself), and the file.
type readKey struct {
	session int64
	link    string
	file    string
}

type bitset struct {
	bits  []bool
	count int
	bytes int64
}

func newBitset(n int) *bitset { return &bitset{bits: make([]bool, n)} }

// mark records a chunk; it reports whether it was new.
func (b *bitset) mark(i int, size int64) bool {
	if i < 0 || i >= len(b.bits) || b.bits[i] {
		return false
	}
	b.bits[i] = true
	b.count++
	b.bytes += size
	return true
}

func (b *bitset) full() bool { return b.count == len(b.bits) }

type readState struct {
	mu   sync.Mutex
	last time.Time

	opened    bool    // "opened" was written in the member's activity
	view      *bitset // every chunk served in this session, whatever the intent
	viewEntry int64   // history entry written for a whole-file read in the page (0 = none)

	dl      *bitset // chunks served with the download intent, in the current download
	dlEntry int64
	dlLast  time.Time
}

type readTracker struct {
	now func() time.Time
	mu  sync.Mutex
	m   map[readKey]*readState
}

func newReadTracker(now func() time.Time) *readTracker {
	return &readTracker{now: now, m: map[readKey]*readState{}}
}

func (t *readTracker) get(k readKey) *readState {
	now := t.now()
	t.mu.Lock()
	defer t.mu.Unlock()
	st := t.m[k]
	if st == nil || now.Sub(st.last) > trackerTTL {
		st = &readState{}
		t.m[k] = st
	}
	st.last = now
	return st
}

// Sweep forgets sessions idle for more than 24 hours.
func (t *readTracker) Sweep() int {
	now := t.now()
	t.mu.Lock()
	defer t.mu.Unlock()
	n := 0
	for k, st := range t.m {
		if now.Sub(st.last) > trackerTTL {
			delete(t.m, k)
			n++
		}
	}
	return n
}

// served is what the handler tells the tracker after a chunk went out in full.
type served struct {
	sess   *store.Session // nil for a read through a shared link
	link   string         // for a read through a shared link: a hash of its grant (one entry per grant and file)
	file   *store.File
	idx    int
	size   int64 // stored size of that chunk
	intent bool  // X-Vault-Intent: download
	via    string
	ip     string
	device string
}

// record updates the history for one served chunk. Failures are returned for logging; they never affect the read.
func (s *Server) recordRead(ctx context.Context, e served) error {
	key := readKey{link: e.link, file: e.file.ID}
	if e.sess != nil {
		key.session = e.sess.ID
	}
	st := s.reads.get(key)
	st.mu.Lock()
	defer st.mu.Unlock()
	now := s.now()
	n := e.file.Chunks

	// Through a shared link (PROTOCOL.md 4.6): one entry per grant and file, how = "link", written by the same rules
	// (a save from its first chunk, or 90 % of a file of two chunks or more read in the page) and moved forward by
	// every new chunk the grant is served, whatever the intent.
	if e.link != "" {
		if st.view == nil {
			st.view = newBitset(n)
		}
		fresh := st.view.mark(e.idx, e.size)
		if st.viewEntry == 0 {
			// No entry yet: a save makes one at once (even for chunks the page had already shown), a read in the page
			// once 90 % of a file of two chunks or more went out.
			if !e.intent && (n < pageDetectMinChunk || st.view.count*10 < n*9) {
				return nil
			}
			return s.writeEntry(ctx, e, st.view, &st.viewEntry, "link", now)
		}
		if !fresh {
			return nil
		}
		return s.writeEntry(ctx, e, st.view, &st.viewEntry, "link", now)
	}

	if e.intent {
		if st.dl == nil || st.dl.full() || now.Sub(st.dlLast) > downloadIdle {
			st.dl, st.dlEntry = newBitset(n), 0
		}
		st.dlLast = now
		if !st.dl.mark(e.idx, e.size) {
			return nil
		}
		how := "single"
		if e.via == "folder" {
			how = "folder"
		}
		return s.writeEntry(ctx, e, st.dl, &st.dlEntry, how, now)
	}

	if st.view == nil {
		st.view = newBitset(n)
	}
	if !st.view.mark(e.idx, e.size) {
		return nil
	}
	s.markOpened(ctx, st, e, now)
	if st.viewEntry == 0 && (n < pageDetectMinChunk || st.view.count*10 < n*9) {
		return nil
	}
	return s.writeEntry(ctx, e, st.view, &st.viewEntry, "page", now)
}

// markOpened writes "opened" in the member's activity (6.7) at the first piece of a file this session had not read.
func (s *Server) markOpened(ctx context.Context, st *readState, e served, now time.Time) {
	if st.opened {
		return
	}
	st.opened = true
	s.event(ctx, store.Event{UserID: e.file.UserID, DeviceID: e.sess.DeviceID, Kind: store.EvOpened, Files: []string{e.file.ID},
		Device: e.device, IP: e.ip, At: now.UnixMilli()})
}

// recordLightRead notes that a light copy was played (6.8): the file counts as opened, never as downloaded.
func (s *Server) recordLightRead(ctx context.Context, e served) {
	st := s.reads.get(readKey{session: e.sess.ID, file: e.file.ID})
	st.mu.Lock()
	defer st.mu.Unlock()
	s.markOpened(ctx, st, e, s.now())
}

// writeEntry creates the history entry the first time and updates it afterwards.
func (s *Server) writeEntry(ctx context.Context, e served, b *bitset, entry *int64, how string, now time.Time) error {
	ms := now.UnixMilli()
	if *entry == 0 {
		var sid int64 // 0 for a shared link: no session, never "This device"
		if e.sess != nil {
			sid = e.sess.ID
		}
		d := &store.Download{FileID: e.file.ID, UserID: e.file.UserID, SessionID: sid, At: ms, LastAt: ms,
			IP: e.ip, Device: e.device, How: how, Sent: b.bytes, Size: e.file.SizeCT, Complete: b.full()}
		if err := s.st.CreateDownload(ctx, d); err != nil {
			return err
		}
		*entry = d.ID
		if e.sess != nil && how != "page" {
			s.event(ctx, store.Event{UserID: e.file.UserID, DeviceID: e.sess.DeviceID, Kind: store.EvDownloaded, Files: []string{e.file.ID},
				Device: e.device, IP: e.ip, At: ms})
		}
		return nil
	}
	return s.st.UpdateDownload(ctx, *entry, b.bytes, b.full(), ms)
}
