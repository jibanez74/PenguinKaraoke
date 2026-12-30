package store

import (
	"bytes"
	"encoding/json"
	"testing"
	"time"
)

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
