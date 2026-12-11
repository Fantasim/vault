package store

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var ctx = context.Background()

func newStore(t *testing.T) *Store {
	t.Helper()
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st
}

func newUser(name string) *User {
	salt, hash := NewProof([]byte("proof-" + name))
	return &User{Username: name, KdfSalt: "c2FsdHNhbHRzYWx0c2FsdA", KdfIter: 600_000, AuthSalt: salt, AuthHash: hash, WrapMaster: "d3JhcA"}
}

// firstAdmin creates the admin through the operator invite.
func firstAdmin(t *testing.T, st *Store) *User {
	t.Helper()
	inv, err := st.CreateFirstInvite(ctx)
	if err != nil {
		t.Fatal(err)
	}
	u := newUser("louis")
	if err := st.CreateUser(ctx, u, inv.Code); err != nil {
		t.Fatal(err)
	}
	return u
}

func member(t *testing.T, st *Store, admin *User, name string, quota int64) *User {
	t.Helper()
	inv, err := st.CreateInvite(ctx, admin.ID, quota, "for "+name)
	if err != nil {
		t.Fatal(err)
	}
	u := newUser(name)
	if err := st.CreateUser(ctx, u, inv.Code); err != nil {
		t.Fatal(err)
	}
	return u
}

func TestMigrationsAreIdempotent(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	st.Close()
	st, err = Open(dir) // opens again: nothing is applied twice
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	var n int
	files, _ := migrationsFS.ReadDir("migrations")
	if err := st.db.QueryRow(`SELECT COUNT(*) FROM schema_migrations`).Scan(&n); err != nil || n != len(files) {
		t.Fatalf("migrations recorded: %d of %d, %v", n, len(files), err)
	}
	if st.Dir() != dir {
		t.Fatal("Dir")
	}
}

func TestFirstAccountIsAdminWithoutQuota(t *testing.T) {
	st := newStore(t)
	if n, _ := st.CountUsers(ctx); n != 0 {
		t.Fatal("fresh store has no users")
	}
	u := firstAdmin(t, st)
	got, err := st.UserByName(ctx, "louis")
	if err != nil {
		t.Fatal(err)
	}
	if !got.Admin || got.Quota != nil || got.ID != u.ID || got.Disabled() {
		t.Fatalf("first account: %+v", got)
	}
	// After that, the operator cannot make more invites with the CLI path.
	if _, err := st.CreateFirstInvite(ctx); !errors.Is(err, ErrUsersExist) {
		t.Fatalf("CreateFirstInvite after first account: %v", err)
	}
}

func TestSecondAccountTakesInviteQuotaAndIsNotAdmin(t *testing.T) {
	st := newStore(t)
	admin := firstAdmin(t, st)
	u := member(t, st, admin, "marie", 500<<30)
	got, _ := st.UserByID(ctx, u.ID)
	if got.Admin || got.Quota == nil || *got.Quota != 500<<30 || got.InvitedBy == nil || *got.InvitedBy != admin.ID {
		t.Fatalf("member: %+v", got)
	}
}

func TestSpareFirstAccountInviteCannotMakeASecondAdmin(t *testing.T) {
	st := newStore(t)
	a, _ := st.CreateFirstInvite(ctx)
	b, _ := st.CreateFirstInvite(ctx) // an operator who ran the command twice
	if err := st.CreateUser(ctx, newUser("louis"), a.Code); err != nil {
		t.Fatal(err)
	}
	if err := st.CreateUser(ctx, newUser("mallory"), b.Code); !errors.Is(err, ErrBadInvite) {
		t.Fatalf("spare operator code after the first account: %v", err)
	}
	if _, _, err := st.InviteInfo(ctx, b.Code); !errors.Is(err, ErrBadInvite) {
		t.Fatalf("InviteInfo of a spare operator code: %v", err)
	}
}

func TestInviteRules(t *testing.T) {
	st := newStore(t)
	admin := firstAdmin(t, st)
	if _, err := st.CreateInvite(ctx, admin.ID, MinQuota-1, ""); !errors.Is(err, ErrQuotaSmall) {
		t.Fatalf("below minimum: %v", err)
	}
	inv, err := st.CreateInvite(ctx, admin.ID, MinQuota, "For Hugo")
	if err != nil {
		t.Fatal(err)
	}
	if len(inv.Code) != 14 || inv.ExpiresAt-inv.CreatedAt != InviteTTL.Milliseconds() {
		t.Fatalf("invite: %+v", inv)
	}
	info, first, err := st.InviteInfo(ctx, strings.ToLower(" "+inv.Code+" "))
	if err != nil || first || *info.Quota != MinQuota || info.Note != "For Hugo" || info.InviterName != "louis" {
		t.Fatalf("info: %+v first=%v err=%v", info, first, err)
	}
	// Single use.
	if err := st.CreateUser(ctx, newUser("hugo"), inv.Code); err != nil {
		t.Fatal(err)
	}
	if err := st.CreateUser(ctx, newUser("hugo2"), inv.Code); !errors.Is(err, ErrBadInvite) {
		t.Fatalf("second use: %v", err)
	}
	// Taken names: the invite is not consumed.
	inv2, _ := st.CreateInvite(ctx, admin.ID, MinQuota, "")
	if err := st.CreateUser(ctx, newUser("hugo"), inv2.Code); !errors.Is(err, ErrNameTaken) {
		t.Fatalf("name taken: %v", err)
	}
	if _, _, err := st.InviteInfo(ctx, inv2.Code); err != nil {
		t.Fatalf("a failed sign-up must keep the invite open: %v", err)
	}
	// Expired.
	if _, err := st.db.Exec(`UPDATE invites SET expires_at = ? WHERE code = ?`, NowMs()-1, inv2.Code); err != nil {
		t.Fatal(err)
	}
	if err := st.CreateUser(ctx, newUser("late"), inv2.Code); !errors.Is(err, ErrBadInvite) {
		t.Fatalf("expired: %v", err)
	}
	if _, _, err := st.InviteInfo(ctx, "NOPE-NOPE"); !errors.Is(err, ErrBadInvite) {
		t.Fatalf("unknown: %v", err)
	}
	// List, cancel (only waiting ones).
	inv3, _ := st.CreateInvite(ctx, admin.ID, MinQuota, "x")
	list, err := st.ListInvites(ctx)
	if err != nil || len(list) != 4 { // the operator's first invite, used by louis, is a record too
		t.Fatalf("list: %d %v", len(list), err)
	}
	var usedName string
	for _, i := range list {
		if i.Code == inv.Code {
			usedName = i.UsedByName
		}
	}
	if usedName != "hugo" {
		t.Fatalf("used_by name: %q", usedName)
	}
	if err := st.CancelInvite(ctx, inv3.Code); err != nil {
		t.Fatal(err)
	}
	if err := st.CancelInvite(ctx, inv.Code); !errors.Is(err, ErrNotFound) {
		t.Fatalf("a used invite stays as a record: %v", err)
	}
}

func TestSessionsSlideAndExpire(t *testing.T) {
	st := newStore(t)
	u := firstAdmin(t, st)
	tok, err := st.CreateSession(ctx, u.ID, "Chrome on Windows", "203.0.113.5")
	if err != nil {
		t.Fatal(err)
	}
	s, err := st.SessionByToken(ctx, tok)
	if err != nil || s.UserID != u.ID || s.Username != "louis" || !s.Admin || s.Label != "Chrome on Windows" || s.IP != "203.0.113.5" {
		t.Fatalf("session: %+v %v", s, err)
	}
	if _, err := st.SessionByToken(ctx, tok+"x"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown token: %v", err)
	}
	// Used 10 days later: the expiry slides to 30 days from then.
	old := NowMs() - (10 * 24 * time.Hour).Milliseconds()
	if _, err := st.db.Exec(`UPDATE sessions SET last_seen = ?, expires_at = ? WHERE id = ?`, old, old+SessionTTL.Milliseconds(), s.ID); err != nil {
		t.Fatal(err)
	}
	if sl, err := st.SessionByToken(ctx, tok); err != nil || !sl.Renewed {
		t.Fatalf("a slid session says so: %+v %v", sl, err)
	}
	var exp int64
	_ = st.db.QueryRow(`SELECT expires_at FROM sessions WHERE id = ?`, s.ID).Scan(&exp)
	if exp < NowMs()+SessionTTL.Milliseconds()-5000 {
		t.Fatalf("expiry did not slide: %d", exp-NowMs())
	}
	// Expired.
	if _, err := st.db.Exec(`UPDATE sessions SET expires_at = ? WHERE id = ?`, NowMs()-1, s.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.SessionByToken(ctx, tok); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expired session: %v", err)
	}
	var n int
	_ = st.db.QueryRow(`SELECT COUNT(*) FROM sessions`).Scan(&n)
	if n != 0 {
		t.Fatalf("expired session must be deleted, %d left", n)
	}
}

func TestChangePasswordEndsOtherSessions(t *testing.T) {
	st := newStore(t)
	u := firstAdmin(t, st)
	t1, _ := st.CreateSession(ctx, u.ID, "a", "")
	t2, _ := st.CreateSession(ctx, u.ID, "b", "")
	s1, _ := st.SessionByToken(ctx, t1)
	salt, hash := NewProof([]byte("new"))
	if err := st.ChangePassword(ctx, u.ID, s1.ID, "bmV3c2FsdG5ld3NhbHQ", 600_000, salt, hash, "bmV3d3JhcA"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.SessionByToken(ctx, t1); err != nil {
		t.Fatalf("the current session stays: %v", err)
	}
	if _, err := st.SessionByToken(ctx, t2); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other sessions end: %v", err)
	}
	got, _ := st.UserByID(ctx, u.ID)
	if got.WrapMaster != "bmV3d3JhcA" || !CheckProof(got.AuthSalt, got.AuthHash, []byte("new")) || CheckProof(got.AuthSalt, got.AuthHash, []byte("proof-louis")) {
		t.Fatal("password material not replaced")
	}
}

func TestLockoutGrowsAndClears(t *testing.T) {
	st := newStore(t)
	for i := 1; i <= 4; i++ {
		d, n, err := st.RecordFailure(ctx, "user:x", time.Hour)
		if err != nil || d != 0 || n != i {
			t.Fatalf("failure %d is free: %v %v", i, d, err)
		}
	}
	if d, _ := st.LockedFor(ctx, "user:x"); d != 0 {
		t.Fatal("not locked yet")
	}
	d, n5, _ := st.RecordFailure(ctx, "user:x", time.Hour)
	if d != time.Minute || n5 != 5 {
		t.Fatalf("5th failure locks 1 minute, got %s", d)
	}
	if left, _ := st.LockedFor(ctx, "user:x"); left <= 0 || left > time.Minute {
		t.Fatalf("locked for %s", left)
	}
	if d, _, _ := st.RecordFailure(ctx, "user:x", time.Hour); d != 2*time.Minute {
		t.Fatalf("6th doubles: %s", d)
	}
	if err := st.ClearFailures(ctx, "user:x"); err != nil {
		t.Fatal(err)
	}
	if left, _ := st.LockedFor(ctx, "user:x"); left != 0 {
		t.Fatal("cleared")
	}
	// A key forgets failures after a day.
	for i := 0; i < 5; i++ {
		_, _, _ = st.RecordFailure(ctx, "ip:1", time.Hour)
	}
	_, _ = st.db.Exec(`UPDATE auth_failures SET last_at = ?, locked_until = 0 WHERE key = 'ip:1'`, NowMs()-FailMemory.Milliseconds()-1)
	if d, n, _ := st.RecordFailure(ctx, "ip:1", time.Hour); d != 0 || n != 1 {
		t.Fatalf("old failures are forgotten: %s", d)
	}
}

func TestLockDuration(t *testing.T) {
	cases := []struct {
		fails int
		cap   time.Duration
		want  time.Duration
	}{
		{1, time.Hour, 0}, {4, time.Hour, 0}, {5, time.Hour, time.Minute}, {6, time.Hour, 2 * time.Minute},
		{8, time.Hour, 8 * time.Minute}, {11, time.Hour, time.Hour}, {50, time.Hour, time.Hour},
		{16, 24 * time.Hour, 24 * time.Hour}, {15, 24 * time.Hour, 1024 * time.Minute},
	}
	for _, c := range cases {
		if got := LockDuration(c.fails, c.cap); got != c.want {
			t.Errorf("LockDuration(%d, %s) = %s, want %s", c.fails, c.cap, got, c.want)
		}
	}
}

func TestQuotaOnlyGoesUp(t *testing.T) {
	st := newStore(t)
	admin := firstAdmin(t, st)
	m := member(t, st, admin, "paul", 200<<30)
	if err := st.SetQuota(ctx, m.ID, 300<<30); err != nil {
		t.Fatal(err)
	}
	if err := st.SetQuota(ctx, m.ID, 300<<30); err != nil {
		t.Fatalf("the same quota is a no-op: %v", err)
	}
	if err := st.SetQuota(ctx, m.ID, 250<<30); !errors.Is(err, ErrQuotaLower) {
		t.Fatalf("lowering: %v", err)
	}
	if err := st.SetQuota(ctx, m.ID, MinQuota-1); !errors.Is(err, ErrQuotaSmall) {
		t.Fatalf("below minimum: %v", err)
	}
	if err := st.SetQuota(ctx, admin.ID, 1<<40); !errors.Is(err, ErrIsAdmin) {
		t.Fatalf("admin has no quota: %v", err)
	}
	if err := st.SetQuota(ctx, 999, 1<<40); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown: %v", err)
	}
	got, _ := st.UserByID(ctx, m.ID)
	if *got.Quota != 300<<30 {
		t.Fatalf("quota: %d", *got.Quota)
	}
}

func TestPauseAndResume(t *testing.T) {
	st := newStore(t)
	admin := firstAdmin(t, st)
	m := member(t, st, admin, "jo", MinQuota)
	if err := st.SetDisabled(ctx, m.ID, true); err != nil {
		t.Fatal(err)
	}
	tok, _ := st.CreateSession(ctx, m.ID, "x", "")
	if s, _ := st.SessionByToken(ctx, tok); !s.Disabled {
		t.Fatal("session must show the pause")
	}
	if err := st.SetDisabled(ctx, m.ID, false); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.UserByID(ctx, m.ID); got.Disabled() {
		t.Fatal("resumed")
	}
	if err := st.SetDisabled(ctx, admin.ID, true); !errors.Is(err, ErrIsAdmin) {
		t.Fatalf("the admin cannot be paused: %v", err)
	}
}

func TestBumpRevAndUsage(t *testing.T) {
	st := newStore(t)
	u := firstAdmin(t, st)
	var r1, r2 int64
	if err := st.WithTx(ctx, func(tx *sql.Tx) error {
		var err error
		if r1, err = BumpRev(ctx, tx, u.ID); err != nil {
			return err
		}
		r2, err = BumpRev(ctx, tx, u.ID)
		return err
	}); err != nil || r1 != 1 || r2 != 2 {
		t.Fatalf("rev: %d %d %v", r1, r2, err)
	}
	now := NowMs()
	for _, f := range []struct {
		id, fp string
		size   int64
		del    any
	}{{"f1", "a", 100, nil}, {"f2", "b", 50, now}} {
		if _, err := st.db.Exec(`INSERT INTO files (id, user_id, size_plain, size_ct, chunks, meta, key_wrap, fp, state, created_at, updated_at, rev, deleted_at)
			VALUES (?,?,?,?,1,'m','k',?,'ready',?,?,?,?)`, f.id, u.ID, f.size-28, f.size, f.fp, now, now, r2, f.del); err != nil {
			t.Fatal(err)
		}
	}
	used, bin, _, err := st.Usage(ctx, u.ID)
	if err != nil || used != 150 || bin != 50 {
		t.Fatalf("usage: %d %d %v", used, bin, err)
	}
	if total, _ := st.TotalStored(ctx); total != 150 {
		t.Fatalf("total: %d", total)
	}
	// One fingerprint per member.
	if _, err := st.db.Exec(`INSERT INTO files (id, user_id, size_plain, size_ct, chunks, meta, key_wrap, fp, created_at, updated_at, rev)
		VALUES ('f3',?,1,29,1,'m','k','a',?,?,3)`, u.ID, now, now); err == nil {
		t.Fatal("the same fp twice for one member must be refused")
	}
}

func TestChunkRowsQueueTheirObjectsForDeletion(t *testing.T) {
	st := newStore(t)
	u := firstAdmin(t, st)
	now := NowMs()
	if _, err := st.db.Exec(`INSERT INTO files (id, user_id, size_plain, size_ct, chunks, meta, key_wrap, fp, created_at, updated_at, rev)
		VALUES ('f1',?,10,38,1,'m','k','fp',?,?,1)`, u.ID, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`INSERT INTO file_chunks (file_id, idx, okey, size) VALUES ('f1',0,'v1/aa/bb/obj',38)`); err != nil {
		t.Fatal(err)
	}
	// Purging the file cascades to its chunk rows, and the trigger queues the object.
	if _, err := st.db.Exec(`DELETE FROM files WHERE id = 'f1'`); err != nil {
		t.Fatal(err)
	}
	var key string
	if err := st.db.QueryRow(`SELECT okey FROM pending_deletes`).Scan(&key); err != nil || key != "v1/aa/bb/obj" {
		t.Fatalf("pending delete: %q %v", key, err)
	}
}

func TestDownloadHistoryKeepsTheLastTen(t *testing.T) {
	st := newStore(t)
	u := firstAdmin(t, st)
	now := NowMs()
	if _, err := st.db.Exec(`INSERT INTO files (id, user_id, size_plain, size_ct, chunks, meta, key_wrap, fp, created_at, updated_at, rev)
		VALUES ('f1',?,10,38,1,'m','k','fp',?,?,1)`, u.ID, now, now); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 15; i++ {
		if _, err := st.db.Exec(`INSERT INTO downloads (file_id, user_id, session_id, at, last_at, ip, device, how, sent, size)
			VALUES ('f1',?,1,?,?, '1.2.3.4','Chrome on Windows','single',38,38)`, u.ID, now+int64(i), now+int64(i)); err != nil {
			t.Fatal(err)
		}
	}
	var n int
	var oldest int64
	_ = st.db.QueryRow(`SELECT COUNT(*), MIN(at) FROM downloads WHERE file_id = 'f1'`).Scan(&n, &oldest)
	if n != 10 || oldest != now+5 {
		t.Fatalf("history: %d rows, oldest at +%d", n, oldest-now)
	}
}

func TestSettings(t *testing.T) {
	st := newStore(t)
	if _, ok, _ := st.Setting(ctx, "x"); ok {
		t.Fatal("unset")
	}
	if n, _ := st.SettingInt(ctx, SettingCacheBytes, 7); n != 7 {
		t.Fatalf("default: %d", n)
	}
	_ = st.SetSettingInt(ctx, SettingCacheBytes, 100<<30)
	_ = st.SetSetting(ctx, "bad", "abc")
	if n, _ := st.SettingInt(ctx, SettingCacheBytes, 7); n != 100<<30 {
		t.Fatalf("stored: %d", n)
	}
	if n, _ := st.SettingInt(ctx, "bad", 9); n != 9 {
		t.Fatalf("not a number falls back: %d", n)
	}
	_ = st.SetSettingInt(ctx, SettingCacheBytes, 5) // overwrite
	if n, _ := st.SettingInt(ctx, SettingCacheBytes, 7); n != 5 {
		t.Fatalf("overwrite: %d", n)
	}
}

func TestPurgeExpired(t *testing.T) {
	st := newStore(t)
	admin := firstAdmin(t, st)
	old, _ := st.CreateInvite(ctx, admin.ID, MinQuota, "old")
	recent, _ := st.CreateInvite(ctx, admin.ID, MinQuota, "recent")
	_, _ = st.db.Exec(`UPDATE invites SET expires_at = ? WHERE code = ?`, NowMs()-(40*24*time.Hour).Milliseconds(), old.Code)
	_, _ = st.db.Exec(`UPDATE invites SET expires_at = ? WHERE code = ?`, NowMs()-(2*24*time.Hour).Milliseconds(), recent.Code)
	tok, _ := st.CreateSession(ctx, admin.ID, "x", "")
	_, _ = st.db.Exec(`UPDATE sessions SET expires_at = ?`, NowMs()-1)
	if err := st.PurgeExpired(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := st.SessionByToken(ctx, tok); !errors.Is(err, ErrNotFound) {
		t.Fatal("expired session purged")
	}
	list, _ := st.ListInvites(ctx)
	if len(list) != 2 || list[0].Code != recent.Code { // recent unused + the first account's used invite
		t.Fatalf("invites kept: %+v", list)
	}
}

func TestBackupWritesACopy(t *testing.T) {
	st := newStore(t)
	firstAdmin(t, st)
	path := filepath.Join(t.TempDir(), "copy.db")
	if err := st.Backup(ctx, path); err != nil {
		t.Fatal(err)
	}
	if fi, err := os.Stat(path); err != nil || fi.Size() == 0 {
		t.Fatalf("backup file: %v", err)
	}
	if err := st.Backup(ctx, path); err == nil {
		t.Fatal("must not overwrite an existing file")
	}
	if st.DBSize() == 0 {
		t.Fatal("DBSize")
	}
}

func TestInviteCodeShapeAndSpread(t *testing.T) {
	const alphabet = "23456789ABCDEFGHJKMNPQRSTVWXYZ"
	seen := map[byte]int{}
	codes := map[string]bool{}
	for i := 0; i < 3000; i++ {
		c := inviteCode()
		if len(c) != 14 || c[4] != '-' || c[9] != '-' {
			t.Fatalf("shape: %q", c)
		}
		if codes[c] {
			t.Fatalf("repeated code %q", c)
		}
		codes[c] = true
		for _, ch := range []byte(strings.ReplaceAll(c, "-", "")) {
			if !strings.ContainsRune(alphabet, rune(ch)) {
				t.Fatalf("character %q outside the alphabet", ch)
			}
			seen[ch]++
		}
	}
	// 36 000 draws over 30 letters: 1200 each on average. Modulo bias (the old scheme) would make the first 16
	// letters about 6 % more likely than the rest; a fair draw stays well inside +-15 %.
	for _, ch := range []byte(alphabet) {
		if n := seen[ch]; n < 1020 || n > 1380 {
			t.Errorf("letter %q drawn %d times (expected about 1200)", ch, n)
		}
	}
}

// An existing data folder that was created open to others is closed when the server starts.
func TestOpenClosesAnExistingDataFolder(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	st, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	fi, err := os.Stat(dir)
	if err != nil {
		t.Fatal(err)
	}
	if fi.Mode().Perm() != 0o700 {
		t.Fatalf("data folder mode %o, want 700", fi.Mode().Perm())
	}
}

// An unfinished upload is a reservation ("adding"), not data: it does not show as used, but the quota check still
// counts it.
func TestUsageSeparatesAddingFromUsed(t *testing.T) {
	st := newStore(t)
	u := firstAdmin(t, st)
	now := NowMs()
	for _, f := range []struct {
		id, fp, state string
		size          int64
	}{{"r1", "a", "ready", 100}, {"u1", "b", "uploading", 40}} {
		if _, err := st.db.Exec(`INSERT INTO files (id, user_id, size_plain, size_ct, chunks, meta, key_wrap, fp, state, created_at, updated_at, rev)
			VALUES (?,?,?,?,1,'m','k',?,?,?,?,1)`, f.id, u.ID, f.size-28, f.size, f.fp, f.state, now, now); err != nil {
			t.Fatal(err)
		}
	}
	used, bin, adding, err := st.Usage(ctx, u.ID)
	if err != nil || used != 100 || bin != 0 || adding != 40 {
		t.Fatalf("usage: used=%d bin=%d adding=%d err=%v", used, bin, adding, err)
	}
	if total, _ := st.TotalStored(ctx); total != 140 {
		t.Fatalf("the service total still counts reservations: %d", total)
	}
}
