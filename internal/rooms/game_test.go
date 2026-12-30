package rooms

import (
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
)

func TestPlayersPickTheirOwnDecks(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: true, pass: true}, Settings{Langs: []string{"en"}, Secs: 30, Target: 0, JudgeLang: "en"})
	if err := h.SetMyDecks(id, ana, []string{"pt"}); !errors.Is(err, ErrNotPlayer) {
		t.Fatalf("only players pick decks, got %v", err)
	}
	if err := h.SetMyDecks(id, raissa, []string{"pt", "xx", "pt"}); err != nil {
		t.Fatal(err)
	}
	v, _ := h.Room(id)
	if got := v.Players[1].Langs; len(got) != 1 || got[0] != "pt" {
		t.Fatalf("Raissa's decks: %v", got)
	}
	_, stop1, _ := h.Watch(id, jose)
	defer stop1()
	_, stop2, _ := h.Watch(id, raissa)
	defer stop2()
	_ = h.Start(id, jose)
	if err := h.SetMyDecks(id, raissa, []string{"es"}); !errors.Is(err, ErrLocked) {
		t.Fatalf("decks are fixed during a game, got %v", err)
	}
	for n := 1; n <= 6; n++ {
		v = waitFor(t, h, id, "singing", func(v RoomView) bool { return v.Turn != nil && v.Turn.N == n && v.Turn.Stage == StageSinging })
		singer, want := singerOf(v), "en"
		if singer == raissa {
			want = "pt"
		}
		if v.Turn.Lang != want {
			t.Fatalf("turn %d for %s dealt %q (%s), want %s", n, v.Turn.Singer, v.Turn.Word, v.Turn.Lang, want)
		}
		if n == 2 {
			_ = h.NewWord(id, singer, n)
			v, _ = h.Room(id)
			if v.Turn.Lang != want {
				t.Fatalf("new word left the player's decks: %s", v.Turn.Lang)
			}
		}
		_ = h.Submit(id, singer, n, []byte("x"), "audio/webm")
	}
	if err := h.SetMyDecks(id, raissa, nil); err == nil {
		t.Fatal("still mid-game")
	}
}

func TestEndGame(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: true, pass: true}, Settings{Langs: []string{"en"}, Secs: 120, Target: 0, JudgeLang: "en"})
	h.VerdictFor = time.Minute
	_, stopHost, _ := h.Watch(id, jose)
	if err := h.End(id, jose); !errors.Is(err, ErrNotNow) {
		t.Fatalf("no game to end yet, got %v", err)
	}
	_ = h.Start(id, jose)
	if err := h.End(id, raissa); !errors.Is(err, ErrNotHost) {
		t.Fatalf("the host is here, so it's their call, got %v", err)
	}
	waitFor(t, h, id, "singing", stage(StageSinging))
	_ = h.Submit(id, jose, 1, []byte("x"), "audio/webm")
	waitFor(t, h, id, "verdict", stage(StageVerdict))
	if err := h.End(id, jose); err != nil {
		t.Fatal(err)
	}
	if v, _ := h.Room(id); v.Phase != Finished || v.Winner != jose.Login || v.Turn != nil || len(v.Rounds) != 1 {
		t.Fatalf("the leader wins and the rounds stay: %+v", v)
	}

	h.HostGrace = 200 * time.Millisecond
	_ = h.Start(id, jose)
	sub, stopGuest, _ := h.Watch(id, raissa)
	defer stopGuest()
	stopHost()
	if err := h.End(id, raissa); !errors.Is(err, ErrNotHost) {
		t.Fatalf("a refresh or a blip doesn't hand over the game, got %v", err)
	}
	toldHostIsGone(t, sub)
	if err := h.End(id, ana); !errors.Is(err, ErrNotPlayer) {
		t.Fatalf("watchers can't end it, got %v", err)
	}
	if err := h.End(id, raissa); err != nil {
		t.Fatalf("any player can end it once the host is gone, got %v", err)
	}
	if v, _ := h.Room(id); v.Winner != "" || v.Host != raissa.Login {
		t.Fatalf("nobody scored, so nobody wins, and Raissa hosts now: %+v", v)
	}
	if err := h.Start(id, raissa); err != nil {
		t.Fatalf("the room can go on without the old host: %v", err)
	}
}

func TestResultsStayWhenPlayersLeave(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings())
	playAndEnd(t, h, id, 1)
	_ = h.Leave(id, jose) // who won
	_ = h.Join(id, ana)
	v, _ := h.Room(id)
	if len(v.Results) != 2 || v.Results[0].Name != jose.Name || v.Results[0].Score == 0 || v.Winner != jose.Login {
		t.Fatalf("the results are the finished game's: %+v", v)
	}
	if err := h.Start(id, raissa); err != nil {
		t.Fatal(err)
	}
	if v, _ := h.Room(id); v.Results != nil {
		t.Fatalf("a new game has no results yet: %+v", v.Results)
	}
}

func TestLeader(t *testing.T) {
	for _, tc := range []struct {
		scores [3]int
		want   string
	}{
		{[3]int{0, 0, 0}, ""},
		{[3]int{2, 5, 1}, raissa.Login},
		{[3]int{4, 4, 1}, ""},
		{[3]int{4, 4, 6}, ana.Login},
	} {
		r := &room{}
		for i, u := range []auth.User{jose, raissa, ana} {
			r.players = append(r.players, &Player{User: u, Score: tc.scores[i]})
		}
		if got := r.leader(); got != tc.want {
			t.Errorf("leader of %v = %q, want %q", tc.scores, got, tc.want)
		}
	}
}

func TestWordProblems(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings())
	h.ReadyFor = time.Minute
	_ = h.Start(id, jose)
	n := waitFor(t, h, id, "ready", stage(StageReady)).Turn.N
	_ = h.store.Close() // as if the file went away mid-game
	if err := h.NewWord(id, jose, n); !errors.Is(err, ErrWords) {
		t.Errorf("swapping a card: %v", err)
	}
	h.mu.Lock()
	h.beginTurn(h.rooms[id])
	word := h.rooms[id].turn.Word
	h.mu.Unlock()
	if word != "love" {
		t.Errorf("the game must go on with the spare card, got %q", word)
	}
	_ = h.End(id, jose)
	if err := h.Start(id, jose); !errors.Is(err, ErrWords) {
		t.Errorf("a new game needs its words: %v", err)
	}
	if v, _ := h.Room(id); v.Phase != Finished {
		t.Errorf("the room must stay as it was: %s", v.Phase)
	}
}

func TestStartMakesSureThereAreEnoughWordsInEveryonesDecks(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings()) // English
	h.ReadyFor = time.Minute
	ten := `{"1": ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]}`
	count := withWords(t, h, `{"en": `+ten+`, "es": `+ten+`, "pt": `+ten+`}`)
	_ = h.SetMyDecks(id, raissa, []string{"pt"})
	for _, lang := range []string{"en", "es", "pt"} {
		for range 9 {
			if _, err := h.store.DrawWord([]string{lang}, map[int64]bool{}, ""); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := h.Start(id, jose); err != nil {
		t.Fatal(err)
	}
	for lang, want := range map[string]int{"en": 9, "pt": 10, "es": 1} { // José has his first card; nobody has Spanish
		if got := count("SELECT count(*) FROM words WHERE used_at IS NULL AND lang = '" + lang + "'"); got != want {
			t.Errorf("%s: %d words available, want %d", lang, got, want)
		}
	}
}

func TestAGameEveryoneLeftEndsAndIsSaved(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: true, pass: true}, DefaultSettings())
	_, stop, _ := h.Watch(id, jose)
	_, stopWatching, _ := h.Watch(id, ana) // not a player, so the game doesn't go on for her
	defer stopWatching()
	h.HostGrace = 50 * time.Millisecond
	_ = h.Start(id, jose)
	n := waitFor(t, h, id, "singing", stage(StageSinging)).Turn.N
	_ = h.Submit(id, jose, n, []byte("x"), "audio/webm")
	stop()
	v := waitFor(t, h, id, "the game to end", func(v RoomView) bool { return v.Phase == Finished })
	if v.Winner != jose.Login {
		t.Errorf("the leader wins: %+v", v)
	}
	if len(v.Rounds) != 1 {
		t.Errorf("%d turns: none may start while it's unclear if anyone is coming back", len(v.Rounds))
	}
	if b := board(t, h); len(b.Standings) != 2 || b.Standings[0].Passed != 1 {
		t.Errorf("the turns that were played count: %+v", b.Standings)
	}
}

func TestAGameGoesOnWhenAPlayerComesBackInTime(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: true, pass: true}, DefaultSettings())
	h.HostGrace = 300 * time.Millisecond
	_, stop, _ := h.Watch(id, jose)
	_ = h.Start(id, jose)
	n := waitFor(t, h, id, "singing", stage(StageSinging)).Turn.N
	_ = h.Submit(id, jose, n, []byte("x"), "audio/webm")
	waitFor(t, h, id, "verdict", stage(StageVerdict))
	stop()
	time.Sleep(10 * h.VerdictFor)
	if v, _ := h.Room(id); v.Turn == nil || v.Turn.N != n || v.Turn.Stage != StageVerdict {
		t.Fatalf("with nobody there the game waits: %+v", v.Turn)
	}
	_, stop, _ = h.Watch(id, raissa)
	defer stop()
	v := waitFor(t, h, id, "the next turn", func(v RoomView) bool { return v.Turn != nil && v.Turn.N == n+1 })
	if len(v.Rounds) != 1 {
		t.Errorf("%d turns, want 1", len(v.Rounds))
	}
}

func TestRoomsShareNoWords(t *testing.T) {
	h := newTestHub(t, &fakeJudge{})
	h.ReadyFor = time.Minute
	seen := map[string]bool{}
	for i := range 20 {
		host := auth.User{Login: fmt.Sprintf("host%d@x", i), Name: "Host"}
		id, _ := h.Create(host, "", DefaultSettings())
		_ = h.Join(id, raissa)
		if err := h.Start(id, host); err != nil {
			t.Fatal(err)
		}
		h.mu.Lock()
		word := h.rooms[id].turn.Word
		h.mu.Unlock()
		if seen[word] {
			t.Fatalf("%q dealt in two rooms", word)
		}
		seen[word] = true
	}
}
