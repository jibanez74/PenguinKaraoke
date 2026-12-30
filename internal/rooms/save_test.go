package rooms

import (
	"testing"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/store"
	"github.com/jibanez74/PenguinKaraoke/web"
)

func board(t *testing.T, h *Hub) store.Board {
	t.Helper()
	h.saving.Wait()
	b, err := h.store.Leaderboard(time.Now().Add(time.Hour)) // nothing is that recent, so "all" is what counts
	if err != nil {
		t.Fatal(err)
	}
	return b.All
}

func TestAWonGameIsSavedOnce(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: true, pass: true}, Settings{Langs: []string{"en"}, Secs: 30, Target: 10, JudgeLang: "en"})
	count := withWords(t, h, string(web.DecksJSON))
	for _, u := range []auth.User{jose, raissa} {
		_, stop, _ := h.Watch(id, u)
		defer stop()
	}
	_ = h.Start(id, jose)
	var v RoomView
	for n := 1; ; n++ {
		v = waitFor(t, h, id, "next turn or win", func(v RoomView) bool {
			return v.Phase == Finished || (v.Turn != nil && v.Turn.N == n && v.Turn.Stage == StageSinging)
		})
		if v.Phase == Finished {
			break
		}
		if n == 1 {
			_ = h.NewWord(id, jose, n)
		}
		if err := h.Submit(id, singerOf(v), n, []byte("x"), "audio/webm"); err != nil {
			t.Fatal(err)
		}
	}
	_ = h.End(id, jose) // too late: the game is over
	b := board(t, h)
	if len(b.Standings) != 2 {
		t.Fatalf("both players have a row: %+v", b.Standings)
	}
	sung := 0
	for i, p := range b.Standings {
		sung += p.Sung
		if p.Games != 1 || p.Name != v.Players[i].Name || p.Points != v.Players[i].Score || (p.Wins == 1) != (v.Winner == v.Players[i].Login) {
			t.Errorf("saved %+v, played %+v (winner %s)", p, v.Players[i], v.Winner)
		}
	}
	if sung != len(v.Rounds) || b.Highlights.Song == nil || b.Highlights.Song.Times != sung {
		t.Errorf("%d turns saved of %d; %+v", sung, len(v.Rounds), b.Highlights.Song)
	}
	if count("SELECT count(*) FROM games WHERE NOT ended_early AND secs = 30 AND target = 10") != 1 {
		t.Error("a won game isn't ended early, and keeps its settings")
	}
	if n := count("SELECT sum(decided_by = 'judge') FROM turns"); n != sung {
		t.Errorf("the judge decided %d of %d turns", n, sung)
	}
	if count("SELECT sum(new_word) FROM turns") != 1 {
		t.Error("one card was swapped")
	}
}

func TestAGameEndedEarlyIsSavedOnlyIfATurnFinished(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings())
	h.Second, h.VerdictFor = time.Second, time.Minute
	_ = h.Start(id, jose)
	if err := h.End(id, jose); err != nil {
		t.Fatal(err)
	}
	if b := board(t, h); len(b.Standings) != 0 {
		t.Fatalf("no turn finished, so there is no game to count: %+v", b.Standings)
	}
	_ = h.Start(id, jose)
	n := waitFor(t, h, id, "singing", stage(StageSinging)).Turn.N
	_ = h.Done(id, jose, n)
	if err := h.Decide(id, jose, n, true); err != nil {
		t.Fatal(err)
	}
	_ = h.End(id, jose)
	b := board(t, h)
	if len(b.Standings) != 2 || b.Standings[0].Wins != 1 || b.Standings[0].Passed != 1 || b.Standings[1].Games != 1 {
		t.Fatalf("one finished turn makes it count: %+v", b.Standings)
	}
}

func TestAGameWaitsToBeSavedWhileTheDatabaseFails(t *testing.T) {
	h, _ := lobby(t, &fakeJudge{}, DefaultSettings())
	h.SaveRetry = time.Hour
	_ = h.store.Close()
	h.mu.Lock()
	h.save(&room{name: "Friday", log: make([]store.Turn, 1)}, false)
	h.mu.Unlock()
	saved := make(chan struct{})
	go func() {
		h.FinishSaving()
		close(saved)
	}()
	select {
	case <-saved:
		t.Fatal("gave up at the first failure")
	case <-time.After(50 * time.Millisecond):
	}
	h.Close()
	select {
	case <-saved:
	case <-time.After(3 * time.Second):
		t.Fatal("a stopping server must not wait for the next try")
	}
}

func TestPlayingAgainSavesOnlyTheNewTurns(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings())
	count := withWords(t, h, string(web.DecksJSON))
	h.Second = time.Second
	_, stop, _ := h.Watch(id, jose)
	defer stop()
	playAndEnd(t, h, id, 2)
	playAndEnd(t, h, id, 2)
	if early, host := count("SELECT sum(ended_early) FROM games"), count("SELECT sum(decided_by = 'host') FROM turns"); early != 2 || host != 4 {
		t.Errorf("%d games ended early, want 2; the host decided %d turns, want 4", early, host)
	}
	b := board(t, h)
	if len(b.Standings) != 2 || b.Standings[0].Games != 2 || b.Standings[0].Sung+b.Standings[1].Sung != 4 {
		t.Errorf("2 games of 2 turns: %+v", b.Standings)
	}
}
