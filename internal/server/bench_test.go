package server

import (
	"fmt"
	"testing"
)

// seedRows puts files and folders straight into the database, one revision each.
func seedRows(tb testing.TB, w *world, folders, files int) {
	tb.Helper()
	uid := w.marie.me.User.ID
	err := w.e.st.WithTx(ctx(), func(tx *sqlTx) error {
		var rev int64
		meta, key := rnd(96), rnd(60)
		for i := 0; i < folders; i++ {
			rev++
			if _, err := tx.Exec(`INSERT INTO folders (id, user_id, parent, name, created_at, rev) VALUES (?,?,?,?,?,?)`,
				fmt.Sprintf("folder-%015d", i), uid, "", meta[:48], 1, rev); err != nil {
				return err
			}
		}
		for i := 0; i < files; i++ {
			rev++
			if _, err := tx.Exec(`INSERT INTO files (id, user_id, folder, size_plain, size_ct, chunks, meta, key_wrap, ext, kind, fp, state, created_at, updated_at, rev)
				VALUES (?,?,?,?,?,?,?,?,?,?,?,'ready',?,?,?)`,
				fmt.Sprintf("file-%017d", i), uid, "", 10, 38, 1, meta, key, "jpg", "photo", fmt.Sprintf("fp%061d", i), 1, 1, rev); err != nil {
				return err
			}
		}
		_, err := tx.Exec(`UPDATE users SET rev = ? WHERE id = ?`, rev, uid)
		return err
	})
	if err != nil {
		tb.Fatal(err)
	}
}

// BenchmarkIndex100k measures the full index of a member with 100 000 files and 2 000 folders (the size of a big
// photo library): `go test ./internal/server -bench Index100k -run '^$'`.
func BenchmarkIndex100k(b *testing.B) {
	w := newWorld(b, 0)
	seedRows(b, w, 2000, 100000)
	b.ResetTimer()
	var bytes int
	for i := 0; i < b.N; i++ {
		code, _, body := w.marie.get("/api/index?since=0")
		if code != 200 {
			b.Fatalf("index: %d", code)
		}
		bytes = len(body)
	}
	b.SetBytes(int64(bytes))
	b.ReportMetric(float64(bytes)/1e6, "MB/answer")
}

// BenchmarkIndexDelta100k is the common case: nothing, or a few rows, changed since the last visit.
func BenchmarkIndexDelta100k(b *testing.B) {
	w := newWorld(b, 0)
	seedRows(b, w, 2000, 100000)
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		code, _, _ := w.marie.get("/api/index?since=101990")
		if code != 200 {
			b.Fatalf("index: %d", code)
		}
	}
}
