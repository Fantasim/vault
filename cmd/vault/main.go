// Command vault runs the Vault server.
//
//	vault            run the server (same as "vault serve")
//	vault invite     print the one-time invite for the very first account, the admin (run on the server)
//	vault backup     send an encrypted copy of the database to the storage now (the nightly copy, on demand)
//	vault restore-backup <copy.db.enc> <out.db>   decrypt a nightly database copy (key in VAULT_BACKUP_KEY)
//	vault version
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"vault/internal/cache"
	"vault/internal/config"
	"vault/internal/convert"
	"vault/internal/server"
	"vault/internal/storage"
	"vault/internal/store"
	"vault/web"
)

var version = "dev"

func main() {
	// Everything the program creates (database, thumbnails, cache, restored backups) is private to its user.
	restrictUmask()
	cmd := "serve"
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	var err error
	switch cmd {
	case "serve":
		err = serve()
	case "invite":
		err = invite()
	case "backup":
		err = backupNow()
	case "restore-backup":
		err = restoreBackup(os.Args[2:])
	case convert.Command:
		convert.Box(os.Args[2:]) // the server's own use: it becomes ffmpeg, boxed in
	case "version":
		fmt.Println(version)
	default:
		err = fmt.Errorf("unknown command %q (use serve, invite, backup, restore-backup or version)", cmd)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "vault:", err)
		os.Exit(1)
	}
}

// invite prints the invitation for the first account. Once an account exists the admin makes invitations on the
// admin page, so the command refuses.
func invite() error {
	cfg := config.LoadForCLI()
	st, err := store.Open(cfg.DataDir)
	if err != nil {
		return err
	}
	defer st.Close()
	inv, err := st.CreateFirstInvite(context.Background())
	if errors.Is(err, store.ErrUsersExist) {
		return errors.New("accounts already exist: the admin makes invitations on the admin page")
	}
	if err != nil {
		return err
	}
	fmt.Printf("Invite code: %s (valid 7 days, works once, creates the first account: the admin)\n", inv.Code)
	fmt.Printf("Link: https://%s/#join=%s\n", cfg.PublicHost, inv.Code)
	return nil
}

// backupNow makes the nightly database copy at once (before a risky change, or to rehearse a restore). It is safe while
// the server runs: the copy is a consistent snapshot of the database. It counts as that day's copy.
func backupNow() error {
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("configuration: %w", err)
	}
	log := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	st, err := store.Open(cfg.DataDir)
	if err != nil {
		return err
	}
	defer st.Close()
	be, err := storage.Open(cfg)
	if err != nil {
		return err
	}
	defer be.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	srv, err := server.New(cfg, st, be, nil, nil, log)
	if err != nil {
		return err
	}
	return srv.RunBackup(ctx)
}

// restoreBackup decrypts a nightly database copy (downloaded from the storage under backups/) to a database file.
// Put the result in the data folder as vault.db (with the server stopped) to restore.
func restoreBackup(args []string) error {
	if len(args) != 2 {
		return errors.New("usage: vault restore-backup <copy.db.enc> <out.db>   (key in VAULT_BACKUP_KEY)")
	}
	key, err := server.ParseBackupKey(os.Getenv("VAULT_BACKUP_KEY"))
	if err != nil {
		return fmt.Errorf("VAULT_BACKUP_KEY: %w", err)
	}
	if err := server.DecryptBackupFile(args[0], args[1], key); err != nil {
		return err
	}
	fmt.Printf("Restored database written to %s\n", args[1])
	return nil
}

func serve() error {
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("configuration: %w", err)
	}
	log := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(log)
	if cfg.TrustedProxy && !loopbackAddr(cfg.Addr) {
		log.Warn("VAULT_TRUSTED_PROXY is on but the server listens on a non-loopback address: anyone who can reach it directly can forge their IP (use 127.0.0.1 behind nginx)", "addr", cfg.Addr)
	}

	st, err := store.Open(cfg.DataDir)
	if err != nil {
		return err
	}
	defer st.Close()

	be, err := storage.Open(cfg)
	if err != nil {
		return err
	}
	defer be.Close()
	if p, ok := be.(interface{ Ping(context.Context) error }); ok {
		pctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		if err := p.Ping(pctx); err != nil {
			// A box that is briefly down must not keep the service from starting: reads and writes retry on their own.
			log.Warn("storage not reachable at start-up", "kind", be.Kind(), "err", err)
		}
		cancel()
	}

	ca, err := cache.Open(filepath.Join(cfg.DataDir, "cache"), st)
	if err != nil {
		return err
	}
	defer ca.Close()

	static, err := web.FS()
	if err != nil {
		return fmt.Errorf("frontend files: %w", err)
	}
	if cfg.WebDir != "" {
		static = os.DirFS(cfg.WebDir) // tests only (validated: dev mode)
		log.Warn("serving the browser app from a folder (tests only)", "dir", cfg.WebDir)
	}
	srv, err := server.New(cfg, st, be, ca, static, log)
	if err != nil {
		return err
	}
	srv.Version = version

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	srv.RunJobs(ctx)

	hs := &http.Server{
		Addr:              cfg.Addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		// Backstops for every request; the server gives each route its own limits (chunk transfers get minutes).
		ReadTimeout:  30 * time.Second,
		WriteTimeout: 30 * time.Second,
		IdleTimeout:  2 * time.Minute,
	}
	errc := make(chan error, 1)
	go func() { errc <- hs.ListenAndServe() }()
	log.Info("vault listening", "addr", cfg.Addr, "host", cfg.PublicHost, "storage", be.Kind(), "version", version)

	select {
	case err := <-errc:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		log.Info("shutting down")
		sctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		return hs.Shutdown(sctx)
	}
	return nil
}

// loopbackAddr reports whether a listen address ("127.0.0.1:8091", "[::1]:8091", "localhost:8091") is loopback only.
func loopbackAddr(addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return false
	}
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
