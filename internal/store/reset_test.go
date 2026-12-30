package store

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestReset(t *testing.T) {
	path := filepath.Join(t.TempDir(), "karaoke.db")
	s := open(t, path, small)
	s.must(t, "INSERT INTO words (word, lang, points) VALUES ('mofongo', 'es', 3)")
	s.must(t, "DELETE FROM words WHERE word = 'gold'")
	s.must(t, "UPDATE words SET used_at = 1")
	if err := s.SaveGame(game(day(1), "", []GamePlayer{scored(jose, 0)})); err != nil {
		t.Fatal(err)
	}
	s.must(t, "PRAGMA user_version = 99") // from another version of the server
	now := time.Date(2026, 12, 29, 20, 15, 0, 0, time.Local)
	if _, err := Reset(path, now); err == nil || !strings.Contains(err.Error(), "in use") {
		t.Fatalf("reset a database the game has open: %v", err)
	}
	if n := s.count(t, "SELECT count(*) FROM games"); n != 1 {
		t.Fatal("a refused reset must change nothing")
	}
	_ = s.Close()
	before, _ := ExportWords(path)
	old, err := Reset(path, now)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(old) != "karaoke-20261229-201500.db" {
		t.Errorf("renamed to %s", old)
	}
	if words, _ := ExportWords(old); !bytes.Equal(words, before) {
		t.Error("the old database lost its words")
	}
	// Whatever words the server was built with, the new database has the ones edited by hand.
	s = open(t, path, small)
	if words, _ := ExportWords(path); !bytes.Equal(words, before) || !bytes.Contains(words, []byte("mofongo")) {
		t.Errorf("the words changed: %s", words)
	}
	if n := s.count(t, "SELECT (SELECT count(*) FROM games) + (SELECT count(*) FROM words WHERE used_at IS NOT NULL)"); n != 0 {
		t.Error("a new database has no games and no used words")
	}
	_ = s.Close()
	if left, _ := filepath.Glob(path + "?*"); len(left) != 0 {
		t.Errorf("left behind: %v", left)
	}
}

func TestAFailedResetPutsTheOldDatabaseBack(t *testing.T) {
	path := filepath.Join(t.TempDir(), "karaoke.db")
	old := path + ".old"
	if err := os.WriteFile(old, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := replace(path+".missing", path, old); err == nil {
		t.Fatal("replaced the database with a file that doesn't exist")
	}
	if b, _ := os.ReadFile(path); string(b) != "old" {
		t.Errorf("the old database isn't back in its place: %q", b)
	}
}
