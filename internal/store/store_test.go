package store

import (
	"bytes"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
)

const small = `{"en": {"1": ["love", "heart", "night", "baby"], "2": ["ocean", "gold"], "3": ["parrot"]}, "es": {"1": ["amor", "sol"]}}`

func open(t *testing.T, path, decks string) *Store {
	t.Helper()
	s, err := Open(path, []byte(decks))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func newStore(t *testing.T, decks string) *Store {
	t.Helper()
	return open(t, filepath.Join(t.TempDir(), "karaoke.db"), decks)
}

func (s *Store) must(t *testing.T, query string, args ...any) {
	t.Helper()
	if _, err := s.db.Exec(query, args...); err != nil {
		t.Fatal(err)
	}
}

func (s *Store) count(t *testing.T, query string, args ...any) int {
	t.Helper()
	var n int
	if err := s.db.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

var (
	jose   = auth.User{Login: "jose@example.com", Name: "José", Picture: "https://example.com/jose.png"}
	raissa = auth.User{Login: "raissa@example.com", Name: "Raissa"}
	ana    = auth.User{Login: "ana@example.com", Name: "Ana"}
)

func day(d int) time.Time { return time.Date(2026, 12, d, 20, 0, 0, 0, time.UTC) }

func scored(u auth.User, points int) GamePlayer { return GamePlayer{User: u, Score: points} }

// game's turns are a minute apart, each written as player:result:word:lang:points:song.
func game(ended time.Time, winner string, players []GamePlayer, turns ...string) Game {
	g := Game{Room: "Friday", Host: jose.Login, Winner: winner, Started: ended.Add(-time.Hour), Ended: ended, Langs: []string{"en", "pt"}, Secs: 60, Target: 10, Players: players}
	for i, s := range turns {
		f := strings.Split(s, ":")
		turn := Turn{Player: f[0] + "@example.com", Result: f[1], Word: f[2], Lang: f[3], Points: int(f[4][0] - '0'), Song: f[5], Ended: ended.Add(time.Duration(i-len(turns)) * time.Minute)}
		if turn.Result != Missed {
			turn.DecidedBy = ByJudge
		}
		g.Turns = append(g.Turns, turn)
	}
	return g
}

func TestWordsAreAddedOnlyToANewDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "new", "folder", "karaoke.db")
	s := open(t, path, small)
	if n := s.count(t, "SELECT count(*) FROM words"); n != 9 {
		t.Fatalf("%d words, want 9", n)
	}
	if info, _ := os.Stat(path); info.Mode().Perm() != 0o600 {
		t.Errorf("the file has logins in it, but its mode is %v", info.Mode())
	}
	s.must(t, "DELETE FROM words WHERE word = 'gold'")
	_ = s.Close()
	s = open(t, path, small)
	if n := s.count(t, "SELECT count(*) FROM words"); n != 8 {
		t.Errorf("a deleted word came back: %d words, want 8", n)
	}
}

func TestTheDatabaseIsInWALMode(t *testing.T) {
	path := filepath.Join(t.TempDir(), "karaoke.db")
	s := open(t, path, small)
	for name, db := range map[string]*sql.DB{"db": s.db, "deal": s.deal} {
		var mode string
		// SQLite keeps the old mode, without an error, when it can't switch.
		if err := db.QueryRow("PRAGMA journal_mode").Scan(&mode); err != nil || mode != "wal" {
			t.Errorf("%s: journal mode %q, %v", name, mode, err)
		}
	}
	if _, err := os.Stat(path + "-wal"); err != nil {
		t.Error(err)
	}
}

func TestADatabaseThatCantBeFilledStaysEmpty(t *testing.T) {
	path := filepath.Join(t.TempDir(), "karaoke.db")
	if _, err := Open(path, []byte(`{"en": {"1": ["love", "Love"]}}`)); err == nil {
		t.Fatal("the same word twice should fail")
	}
	open(t, path, small) // nothing half done is in the way
}

func TestWordsTypedByHandAreChecked(t *testing.T) {
	s := newStore(t, small)
	for _, bad := range []string{
		"('LOVE', 'en', 1)", "(' sun', 'en', 1)", "('', 'en', 1)", "('sun', 'fr', 1)", "('sun', 'en', 4)", "('sun', 'en', 'easy')",
	} {
		if _, err := s.db.Exec("INSERT INTO words (word, lang, points) VALUES " + bad); err == nil {
			t.Errorf("%s was accepted", bad)
		}
	}
	s.must(t, "INSERT INTO words (word, lang, points) VALUES ('love', 'pt', 1)") // the same spelling in another language
}

func TestAnotherSchemaIsRefusedAndLeftAlone(t *testing.T) {
	path := filepath.Join(t.TempDir(), "karaoke.db")
	s := open(t, path, small)
	s.must(t, "PRAGMA user_version = 99")
	_ = s.Close()
	if _, err := Open(path, []byte(small)); err == nil || !strings.Contains(err.Error(), "make db-reset") {
		t.Fatalf("want advice to reset, got %v", err)
	}
	if words, err := ExportWords(path); err != nil || !bytes.Contains(words, []byte("parrot")) {
		t.Errorf("the words of an old database must still export: %s, %v", words, err)
	}
}
