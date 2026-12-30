package store

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/web"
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

func TestExportMatchesDecksJSON(t *testing.T) {
	path := filepath.Join(t.TempDir(), "karaoke.db")
	open(t, path, string(web.DecksJSON))
	got, err := ExportWords(path)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(bytes.TrimSpace(got), bytes.TrimSpace(web.DecksJSON)) {
		t.Error("exporting an untouched database must give decks.json back unchanged")
	}
	if _, err := ExportWords(filepath.Join(t.TempDir(), "none.db")); err == nil {
		t.Error("exporting a missing database must fail, not write an empty word list")
	}
}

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

func TestNotIn(t *testing.T) {
	got, err := NotIn([]byte(`{"en": {"1": ["sun", "Love"], "3": ["ox"]}, "es": {"1": ["sun"]}}`), []byte(`{"en": {"2": ["love", "sun"]}}`))
	if err != nil || strings.Join(got, ", ") != "ox (en), sun (es)" {
		t.Errorf("%q, %v", got, err)
	}
}

func TestADeletedGameNeverMixesWithTheNext(t *testing.T) {
	s := newStore(t, small)
	if err := s.SaveGame(game(day(1), "", []GamePlayer{scored(jose, 2), scored(ana, 1)}, "jose:pass:love:en:1:")); err != nil {
		t.Fatal(err)
	}
	// The sqlite3 shell leaves foreign keys off, so scores and turns stay behind.
	conn, err := s.db.Conn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{"PRAGMA foreign_keys = 0", "DELETE FROM games", "DELETE FROM players WHERE name = 'Ana'", "PRAGMA foreign_keys = 1"} {
		if _, err := conn.ExecContext(t.Context(), q); err != nil {
			t.Fatal(err)
		}
	}
	_ = conn.Close()
	if err := s.SaveGame(game(day(2), "", []GamePlayer{scored(jose, 0), scored(raissa, 5)}, "raissa:pass:sun:en:1:")); err != nil {
		t.Fatal(err)
	}
	b, err := s.Leaderboard(day(1))
	if err != nil {
		t.Fatal(err)
	}
	if len(b.Recent) != 1 || len(b.Recent[0].Scores) != 2 || b.All.Standings[0].Points != 0 || b.All.Standings[1].Games != 1 {
		t.Errorf("the deleted game is still in there: %+v", b)
	}
}

func draw(t *testing.T, s *Store, langs []string, dealt map[int64]bool, except string) Card {
	t.Helper()
	c, err := s.DrawWord(langs, dealt, except)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestNoWordRepeatsUntilItsGroupIsUsedUp(t *testing.T) {
	s := newStore(t, small)
	sizes := map[int]int{1: 4, 2: 2, 3: 1}
	seen := map[int]map[string]bool{1: {}, 2: {}, 3: {}}
	for range 200 { // a new game every time, so only the database remembers
		c := draw(t, s, []string{"en"}, map[int64]bool{}, "")
		if len(seen[c.Points]) == sizes[c.Points] {
			clear(seen[c.Points])
		}
		if seen[c.Points][c.Word] {
			t.Fatalf("%q came back before the other %d-point words were used", c.Word, c.Points)
		}
		seen[c.Points][c.Word] = true
	}
}

func TestDifficultyStaysTheSameAsWordsAreUsed(t *testing.T) {
	t.Parallel() // slow
	s := newStore(t, string(web.DecksJSON))
	counts := map[int]int{}
	const draws = 1000 // the 180 English words, five times over
	for range draws {
		counts[draw(t, s, []string{"en"}, map[int64]bool{}, "").Points]++
	}
	for points, want := range tierWeight {
		if got := counts[points] * 100 / draws; got < want-7 || got > want+7 {
			t.Errorf("%d-point cards: %d%%, want about %d%%", points, got, want)
		}
	}
}

func TestAGameKeepsItsWordsWhenAnotherMakesThemAvailable(t *testing.T) {
	s := newStore(t, `{"en": {"1": ["a", "b", "c", "d", "e", "f"]}}`)
	dealt := map[int64]bool{}
	words := map[string]bool{}
	for range 6 {
		words[draw(t, s, []string{"en"}, dealt, "").Word] = true
		s.must(t, "UPDATE words SET used_at = NULL")
	}
	if len(words) != 6 {
		t.Errorf("repeated within a game: %v", words)
	}
	draw(t, s, []string{"en"}, dealt, "")
	if len(dealt) != 1 {
		t.Errorf("after the whole group the game starts it again, remembering 1 word, not %d", len(dealt))
	}
}

func TestSwappingACardNeverGivesItBack(t *testing.T) {
	s := newStore(t, `{"en": {"1": ["a", "b"]}, "es": {"3": ["solo"]}}`)
	for range 20 {
		dealt := map[int64]bool{}
		first := draw(t, s, []string{"en"}, dealt, "")
		if second := draw(t, s, []string{"en"}, dealt, first.Word); second.ID == first.ID {
			t.Fatal("swapped for the same card")
		}
	}
	solo := draw(t, s, []string{"es"}, map[int64]bool{}, "")
	if _, err := s.DrawWord([]string{"es"}, map[int64]bool{}, solo.Word); !errors.Is(err, ErrNoWords) {
		t.Errorf("nothing to swap with, got %v", err)
	}
}

func TestSwappingACardNeverGivesTheSameWordInAnotherLanguage(t *testing.T) {
	s := newStore(t, `{"es": {"1": ["sol", "luz"]}, "pt": {"1": ["Sol", "lua"]}}`)
	for range 40 {
		if c := draw(t, s, []string{"es", "pt"}, map[int64]bool{}, "sol"); strings.EqualFold(c.Word, "sol") {
			t.Fatalf("swapped sol for %q (%s)", c.Word, c.Lang)
		}
	}
}

func TestAGameThatHasHadEveryWordTakesTheUnusedOnesFirst(t *testing.T) {
	s := newStore(t, `{"en": {"1": ["a", "b", "c"]}}`)
	for range 20 {
		s.must(t, "UPDATE words SET used_at = iif(word = 'b', NULL, 1)") // another room made them available, then used a and c
		dealt := map[int64]bool{1: true, 2: true, 3: true}
		if c := draw(t, s, []string{"en"}, dealt, ""); c.Word != "b" {
			t.Fatalf("dealt %q while b was unused", c.Word)
		}
		if len(dealt) != 1 {
			t.Fatalf("the game starts the group again, remembering 1 word, not %d", len(dealt))
		}
	}
}

func TestAGameThatHasHadTheUnusedWordsLeavesThemToOthers(t *testing.T) {
	s := newStore(t, `{"en": {"1": ["a", "b", "c"]}}`)
	s.must(t, "UPDATE words SET used_at = iif(word = 'a', NULL, 1)")
	dealt := map[int64]bool{1: true}
	first := draw(t, s, []string{"en"}, dealt, "")
	if n := s.count(t, "SELECT count(*) FROM words WHERE used_at IS NULL"); n != 1 {
		t.Errorf("%d words available: the group starts again only when every word is used", n)
	}
	second := draw(t, s, []string{"en"}, dealt, "")
	if first.Word == "a" || second.Word == "a" || first.Word == second.Word {
		t.Errorf("the game repeated a word before it had them all: %q, %q", first.Word, second.Word)
	}
	if c := draw(t, s, []string{"en"}, map[int64]bool{}, ""); c.Word != "a" {
		t.Errorf("another room got %q while a was unused", c.Word)
	}
}

func TestAWordAddedByHandIsDealtWithoutARestart(t *testing.T) {
	s := newStore(t, small)
	s.must(t, "UPDATE words SET used_at = 1")
	s.must(t, "INSERT INTO words (word, lang, points) VALUES ('mofongo', 'pt', 3)")
	if c := draw(t, s, []string{"pt"}, map[int64]bool{}, ""); c.Word != "mofongo" || c.Points != 3 {
		t.Errorf("dealt %+v", c)
	}
	if n := s.count(t, "SELECT count(*) FROM words WHERE word = 'mofongo' AND used_at IS NOT NULL"); n != 1 {
		t.Error("a dealt word is marked as used")
	}
}

func TestPrepareWords(t *testing.T) {
	deck := map[string][]string{}
	for points, n := range map[string]int{"1": 60, "2": 74, "3": 45} {
		for i := range n {
			deck[points] = append(deck[points], fmt.Sprintf("w%s-%d", points, i))
		}
	}
	decks, _ := json.Marshal(Decks{"en": deck, "es": deck, "pt": deck})
	s := newStore(t, string(decks))
	unused := func(lang string, points int) int {
		return s.count(t, "SELECT count(*) FROM words WHERE lang = ? AND points = ? AND used_at IS NULL", lang, points)
	}
	leave := func(lang string, points, n int) {
		s.must(t, "UPDATE words SET used_at = 1 WHERE lang = ?1 AND points = ?2", lang, points)
		s.must(t, "UPDATE words SET used_at = NULL WHERE id IN (SELECT id FROM words WHERE lang = ? AND points = ? LIMIT ?)", lang, points, n)
	}
	leave("en", 1, 10) // just enough for two players
	leave("en", 2, 9)  // one short
	leave("es", 1, 5)  // enough for the one player who has Spanish
	leave("pt", 1, 0)  // nobody has Portuguese
	if err := s.PrepareWords([][]string{{"en"}, {"en", "es"}}); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		lang         string
		points, want int
	}{{"en", 1, 10}, {"en", 2, 74}, {"es", 1, 5}, {"pt", 1, 0}} {
		if got := unused(tc.lang, tc.points); got != tc.want {
			t.Errorf("%s %d: %d unused, want %d", tc.lang, tc.points, got, tc.want)
		}
	}

	leave("en", 3, 23) // 12 players would need 60 of the 45, so half is enough
	many := make([][]string, 12)
	for i := range many {
		many[i] = []string{"en"}
	}
	if err := s.PrepareWords(many); err != nil {
		t.Fatal(err)
	}
	if got := unused("en", 3); got != 23 {
		t.Errorf("reset with half the group left: %d unused", got)
	}

	s.must(t, "DELETE FROM words WHERE lang = 'pt'")
	if err := s.PrepareWords([][]string{{"en"}, {"pt"}}); !errors.Is(err, ErrNoWords) {
		t.Errorf("a player with no words at all: %v", err)
	}
}

func TestPlayGoesOnWhileSomeoneEditsTheDatabase(t *testing.T) {
	t.Parallel() // slow
	path := filepath.Join(t.TempDir(), "karaoke.db")
	s := open(t, path, `{"en": {"1": ["a", "b"]}}`)
	other, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = other.Close() }()
	tx, err := other.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec("UPDATE words SET points = 2 WHERE word = 'a'"); err != nil {
		t.Fatal(err)
	}
	dealt := map[int64]bool{}
	start := time.Now()
	first := draw(t, s, []string{"en"}, dealt, "")
	if second := draw(t, s, []string{"en"}, dealt, ""); second.ID == first.ID {
		t.Error("the game repeated its own word")
	}
	if took := time.Since(start); took > 900*time.Millisecond {
		t.Errorf("two cards took %v, while every room waits", took)
	}
	if err := s.SaveGame(Game{Host: jose.Login, Players: []GamePlayer{{User: jose}}}); err == nil {
		t.Error("saving must report the lock, so it can be tried again")
	}
	_ = tx.Rollback()
}

func TestConcurrentGamesShareNoWords(t *testing.T) {
	s := newStore(t, string(web.DecksJSON))
	var mu sync.Mutex
	seen := map[int64]bool{}
	var wg sync.WaitGroup
	for range 5 {
		wg.Go(func() {
			dealt := map[int64]bool{}
			for range 8 {
				c, err := s.DrawWord([]string{"en", "es", "pt"}, dealt, "")
				mu.Lock()
				if err != nil || seen[c.ID] {
					t.Errorf("%+v dealt twice, or failed: %v", c, err)
				}
				seen[c.ID] = true
				mu.Unlock()
			}
		})
	}
	wg.Wait()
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

func TestLeaderboard(t *testing.T) {
	s := newStore(t, small)
	empty, err := s.Leaderboard(day(1))
	if err != nil {
		t.Fatal(err)
	}
	if b, _ := json.Marshal(empty); string(b) != `{"month":{"standings":[],"highlights":{}},"all":{"standings":[],"highlights":{}},"recent":[]}` {
		t.Errorf("no games yet: %s", b)
	}

	november := time.Date(2026, 11, 30, 23, 0, 0, 0, time.UTC)
	renamed := jose
	renamed.Name = "Jose I."
	for _, g := range []Game{
		game(november, raissa.Login, []GamePlayer{scored(jose, 1), scored(raissa, 6)}, "jose:pass:love:en:1:Hello", "raissa:pass:parrot:en:3:Parrots", "jose:pass:sun:en:1:Hello", "raissa:pass:parade:en:3:"),
		game(day(5), jose.Login, []GamePlayer{scored(jose, 3), scored(ana, 0)}, "jose:pass:heart:en:1:hello", "ana:missed:casa:pt:1:", "jose:pass:gold:en:2:Gold", "ana:fail:sol:pt:2:Sol"),
		game(day(6), "", []GamePlayer{scored(renamed, 1), scored(ana, 1)}, "jose:fail:night:en:1:", "ana:pass:lua:pt:1:Lua", "jose:pass:baby:en:1:Baby"),
	} {
		if err := s.SaveGame(g); err != nil {
			t.Fatal(err)
		}
	}
	b, err := s.Leaderboard(day(1))
	if err != nil {
		t.Fatal(err)
	}

	for _, standings := range [][]Standing{b.Month.Standings, b.All.Standings} {
		for i := range standings {
			standings[i].ID = 0 // which number each player got doesn't matter
		}
	}
	want := func(what string, got, want any) {
		t.Helper()
		g, _ := json.Marshal(got)
		w, _ := json.Marshal(want)
		if !bytes.Equal(g, w) {
			t.Errorf("%s:\n got %s\nwant %s", what, g, w)
		}
	}
	want("this month", b.Month.Standings, []Standing{
		{Name: "Jose I.", Picture: jose.Picture, Games: 2, Wins: 1, Points: 4, Sung: 4, Passed: 3, BestStreak: 2},
		{Name: "Ana", Games: 2, Points: 1, Sung: 2, Passed: 1, BestStreak: 1},
	})
	want("all time", b.All.Standings[:2], []Standing{
		{Name: "Jose I.", Picture: jose.Picture, Games: 3, Wins: 1, Points: 5, Sung: 6, Passed: 5, BestStreak: 4},
		{Name: "Raissa", Games: 1, Wins: 1, Points: 6, Sung: 2, Passed: 2, BestStreak: 2},
	})
	want("month highlights", b.Month.Highlights, Highlights{
		Song:   &TopSong{Song: "Baby", Lang: "en", Times: 1},
		Word:   &HardestWord{Word: "gold", Lang: "en", Points: 2, Player: "Jose I."},
		Streak: &Streak{Turns: 2, Player: "Jose I.", Ended: day(5).Add(-2 * time.Minute).UnixMilli()},
		Deck:   &TopDeck{Lang: "en", Percent: 57},
	})
	if song := b.All.Highlights.Song; song == nil || song.Times != 3 {
		t.Errorf("Hello and hello are one song, sung 3 times: %+v", song)
	}
	if len(b.Recent) != 3 || b.Recent[0].Winner != nil || *b.Recent[1].Winner != "Jose I." {
		t.Errorf("recent games, newest first, with nil for a tie: %+v", b.Recent)
	}
	want("scores, highest first", b.Recent[2].Scores, []Score{{"Raissa", 6}, {"Jose I.", 1}})
	if j, _ := json.Marshal(b); bytes.Contains(j, []byte("@")) {
		t.Errorf("logins must stay on the server: %s", j)
	}
}

func TestGamesSavedOutOfOrder(t *testing.T) {
	s := newStore(t, small)
	old, renamed := jose, jose
	old.Name, old.Picture = "Old name", "https://example.com/old.png"
	renamed.Name = "Jose I."
	// The game of day 5 was played with the newest profile, but the two before it are saved later.
	for _, g := range []Game{
		game(day(5), "", []GamePlayer{scored(renamed, 0)}, "jose:pass:gold:en:2:Gold"),
		game(day(4), "", []GamePlayer{scored(jose, 0)}, "jose:pass:ocean:en:2:Ocean"),
		game(day(2), "", []GamePlayer{scored(old, 0)}, "jose:pass:love:en:1:Love"),
	} {
		if err := s.SaveGame(g); err != nil {
			t.Fatal(err)
		}
	}
	if n := s.count(t, "SELECT count(*) FROM players WHERE name = ? AND picture = ? AND first_seen = ? AND last_seen = ?",
		renamed.Name, renamed.Picture, day(2).UnixMilli(), day(5).UnixMilli()); n != 1 {
		t.Error("the player must be as last seen, from the first game to the last")
	}
	b, err := s.Leaderboard(day(1))
	if err != nil {
		t.Fatal(err)
	}
	if h := b.All.Highlights; h.Word.Word != "gold" || h.Song.Song != "Gold" {
		t.Errorf("ties go to the latest turn, not the last one saved: %+v, %+v", h.Word, h.Song)
	}
}

func TestTheLeaderboardIsOneSnapshot(t *testing.T) {
	s := newStore(t, small)
	saved := make(chan error, 1)
	go func() {
		defer close(saved)
		for range 150 {
			if err := s.SaveGame(game(day(1), "", []GamePlayer{scored(jose, 1)}, "jose:pass:love:en:1:Hello")); err != nil {
				saved <- err
				return
			}
		}
	}()
	for done := false; !done; {
		select {
		case err := <-saved:
			if err != nil {
				t.Fatal(err)
			}
			done = true
		default:
		}
		b, err := s.Leaderboard(day(1))
		if err != nil {
			t.Fatal(err)
		}
		if len(b.All.Standings) == 0 {
			continue
		}
		m, a := b.Month.Standings[0], b.All.Standings[0]
		if a.Games != a.Points || a.Games != a.Passed || a.Games != b.All.Highlights.Song.Times || a != m || len(b.Recent) != min(a.Games, recentGames) {
			t.Fatalf("numbers from different moments: %+v, %+v, %+v, %d recent", m, a, b.All.Highlights.Song, len(b.Recent))
		}
	}
}

func TestAGameThatFailsToSaveLeavesNothing(t *testing.T) {
	s := newStore(t, small)
	g := game(day(1), "", []GamePlayer{scored(jose, 0)}, "jose:pass:love:en:1:", "jose:cheated:love:en:1:")
	if err := s.SaveGame(g); err == nil {
		t.Fatal("a turn without a real result must fail")
	}
	if n := s.count(t, "SELECT (SELECT count(*) FROM games) + (SELECT count(*) FROM players) + (SELECT count(*) FROM turns)"); n != 0 {
		t.Errorf("%d rows left behind", n)
	}
}
