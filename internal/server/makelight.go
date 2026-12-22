package server

import (
	"bytes"
	"context"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync/atomic"
	"time"

	"vault/internal/convert"
	"vault/internal/storage"
	"vault/internal/store"
)

// The light copies of songs and videos in unlocked folders are made here, one at a time (PROTOCOL.md 4.8).

// lightMinSize: a smaller song is not worth a second copy (the browser's rule too, light/rules.ts).
const lightMinSize = 2 << 20

// convertDir holds the copy being made, unlocked, until it is stored; emptied at start-up.
func (s *Server) convertDir() string { return filepath.Join(s.cfg.DataDir, "convert") }

// MakesLight says whether this server makes light copies itself.
func (s *Server) MakesLight() bool { return s.converter != nil }

// MakeLights makes every light copy that is missing, until none is left.
func (s *Server) MakeLights(ctx context.Context) error {
	if s.converter == nil || s.backend == nil || s.now().Before(s.lightRest) {
		return nil
	}
	if err := os.RemoveAll(s.convertDir()); err != nil { // left by a stop in the middle
		return fmt.Errorf("empty the convert folder: %w", err)
	}
	for ctx.Err() == nil {
		f, err := s.st.NextToLighten(ctx, lightMinSize)
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		start := time.Now()
		size, err := s.makeLight(ctx, f)
		switch {
		case err == nil:
			s.log.Info("light copy made", "file", f.ID, "kind", f.Kind, "from", f.SizePlain, "to", size, "took", time.Since(start).Round(time.Second).String())
		case ctx.Err() != nil: // the server is stopping: again at the next start
		case errors.Is(err, store.ErrNotFound), errors.Is(err, store.ErrExists), errors.Is(err, store.ErrLightBusy):
			return nil // locked, deleted, or made by a browser meanwhile: the next run looks again
		case errors.Is(err, store.ErrServiceFull):
			s.lightRest = s.now().Add(time.Hour) // the conversion was for nothing: not again at once
			return err
		case errors.Is(err, convert.ErrRefused), errors.Is(err, store.ErrLightRefused), errors.Is(err, context.DeadlineExceeded):
			s.log.Warn("light copy not made", "file", f.ID, "kind", f.Kind, "err", err)
			if err := s.st.LightFailed(ctx, f.ID); err != nil {
				return err
			}
		default: // the storage, the disk, ffmpeg itself: not this file's fault, so nothing is held against it
			s.lightRest = s.now().Add(10 * time.Minute)
			return fmt.Errorf("light copy of %s: %w", f.ID, err)
		}
	}
	return nil
}

func (s *Server) makeLight(ctx context.Context, f *store.File) (int64, error) {
	key, err := s.st.OpenKey(ctx, f.UserID, f.ID)
	if err != nil {
		return 0, err
	}
	defer clear(key)
	gcm, err := newGCM(key)
	if err != nil {
		return 0, err
	}
	if err := os.MkdirAll(s.convertDir(), 0o700); err != nil {
		return 0, fmt.Errorf("convert folder: %w", err)
	}
	dir, err := os.MkdirTemp(s.convertDir(), "")
	if err != nil {
		return 0, fmt.Errorf("convert folder: %w", err)
	}
	defer os.RemoveAll(dir)

	src, err := s.serveOne(ctx, f, gcm)
	if err != nil {
		return 0, err
	}
	defer src.close()
	// Locked again, or deleted, while ffmpeg reads it: it must stop at once, not when it is done.
	rctx, stop := context.WithCancelCause(ctx)
	defer stop(nil)
	go func() {
		t := time.NewTicker(2 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-rctx.Done():
				return
			case <-t.C:
				if _, err := s.st.OpenKey(rctx, f.UserID, f.ID); errors.Is(err, store.ErrNotFound) {
					stop(err)
				}
			}
		}
	}()
	out, err := s.converter.Run(rctx, convert.Job{Video: f.Kind == "video", Port: src.port, Path: src.path, Dir: dir, MaxSize: f.SizePlain / 4 * 3})
	if errors.Is(context.Cause(rctx), store.ErrNotFound) {
		return 0, store.ErrNotFound
	}
	if rerr := src.failed.Load(); rerr != nil {
		return 0, fmt.Errorf("read the file: %w", *rerr) // the storage, not the file: whatever came out is not whole
	}
	if err != nil {
		return 0, err
	}
	return s.storeLight(ctx, f, gcm, out)
}

// oneFile serves one unlocked file to ffmpeg, on a port of this machine and at an address nobody else knows.
type oneFile struct {
	port   int
	path   string
	srv    *http.Server
	failed atomic.Pointer[error]
}

func (o *oneFile) close() { _ = o.srv.Close() }

func (s *Server) serveOne(ctx context.Context, f *store.File, gcm cipher.AEAD) (*oneFile, error) {
	var lc net.ListenConfig
	lc.SetMultipathTCP(false)
	l, err := lc.Listen(ctx, "tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("listen for ffmpeg: %w", err)
	}
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		_ = l.Close()
		return nil, fmt.Errorf("random: %w", err)
	}
	o := &oneFile{port: l.Addr().(*net.TCPAddr).Port, path: "/" + base64.RawURLEncoding.EncodeToString(secret)}
	o.srv = &http.Server{ReadHeaderTimeout: 10 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != o.path {
			http.NotFound(w, r)
			return
		}
		p := &plainReader{ctx: r.Context(), s: s, gcm: gcm, file: f, size: f.SizePlain, chunks: f.Chunks, at: -1, quiet: true}
		defer p.close()
		w.Header().Set("Content-Type", "application/octet-stream")
		http.ServeContent(w, r, "", time.Time{}, p)
		if p.err != nil && r.Context().Err() == nil {
			o.failed.Store(&p.err)
		}
	})}
	go func() { _ = o.srv.Serve(l) }()
	return o, nil
}

// storeLight locks the finished copy with the file's own key and stores it, exactly as a browser does (4.7).
func (s *Server) storeLight(ctx context.Context, f *store.File, gcm cipher.AEAD, path string) (int64, error) {
	in, err := os.Open(path)
	if err != nil {
		return 0, fmt.Errorf("open the copy: %w", err)
	}
	defer in.Close()
	fi, err := in.Stat()
	if err != nil {
		return 0, fmt.Errorf("open the copy: %w", err)
	}
	size, n := fi.Size(), store.ChunkCount(fi.Size())
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return 0, fmt.Errorf("random: %w", err)
	}
	id := base64.RawURLEncoding.EncodeToString(raw)
	if err := s.st.StartLight(ctx, f.UserID, s.cfg.MaxTotalBytes, f.ID, id, size); err != nil {
		return 0, err
	}
	const iv = 12
	plain := make([]byte, store.ChunkSize)
	sealed := make([]byte, 0, store.ChunkSize+28)
	for i := 0; i < n; i++ {
		// Locked meanwhile: the member took the key back.
		if _, err := s.st.OpenKey(ctx, f.UserID, f.ID); err != nil {
			return 0, err
		}
		part := plain[:min(size-int64(i)*store.ChunkSize, store.ChunkSize)]
		if _, err := io.ReadFull(in, part); err != nil {
			return 0, fmt.Errorf("read the copy: %w", err)
		}
		sealed = sealed[:iv]
		if _, err := rand.Read(sealed); err != nil {
			return 0, fmt.Errorf("random: %w", err)
		}
		sealed = gcm.Seal(sealed, sealed[:iv], part, []byte("vault/v1/light|"+f.ID+"|"+id+"|"+strconv.Itoa(i)+"|"+strconv.Itoa(n)))
		okey := storage.NewKey()
		if err := s.putChunk(ctx, okey, bytes.NewReader(sealed), int64(len(sealed))); err != nil {
			return 0, fmt.Errorf("store the copy: %w", err)
		}
		if err := s.st.AddLightChunk(ctx, f.UserID, f.ID, id, i, okey, int64(len(sealed))); err != nil {
			s.dropObject(okey)
			return 0, err
		}
	}
	_, err = s.st.FinishLight(ctx, f.UserID, f.ID, id)
	return size, err
}
