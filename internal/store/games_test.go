package store

import (
	"testing"
)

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
