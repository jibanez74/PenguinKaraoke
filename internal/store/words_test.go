package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jibanez74/PenguinKaraoke/web"
)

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
