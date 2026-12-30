package testutil

import (
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/jibanez74/PenguinKaraoke/internal/store"
	"github.com/jibanez74/PenguinKaraoke/web"
)

// newDatabase is a database file with the built-in words, made once because the race detector makes that slow.
var newDatabase = sync.OnceValues(func() ([]byte, error) {
	dir, err := os.MkdirTemp("", "karaoke")
	if err != nil {
		return nil, err
	}
	defer func() { _ = os.RemoveAll(dir) }()
	path := filepath.Join(dir, "karaoke.db")
	st, err := store.Open(path, web.DecksJSON)
	if err != nil {
		return nil, err
	}
	if err := st.Close(); err != nil { // which also folds the -wal file into it
		return nil, err
	}
	return os.ReadFile(path)
})

// Store is a new database with the built-in words, for one test.
func Store(t testing.TB) *store.Store {
	t.Helper()
	path := filepath.Join(t.TempDir(), "karaoke.db")
	file, err := newDatabase()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, file, 0o600); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(path, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st
}
