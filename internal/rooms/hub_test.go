package rooms

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/store"
	"github.com/jibanez74/PenguinKaraoke/internal/testutil"
	"github.com/jibanez74/PenguinKaraoke/web"
)

type fakeJudge struct {
	mu        sync.Mutex
	available bool
	pass      bool
	err       error
	calls     int
	speaks    int
}

func (f *fakeJudge) Available() bool { return f.available }
func (f *fakeJudge) Judge(_ context.Context, r judge.Request) (*judge.Verdict, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	return &judge.Verdict{Sang: true, WordFound: f.pass, RealSong: true, Pass: f.pass, Song: "Song", Say: r.Singer + " did it"}, nil
}
func (f *fakeJudge) Speak(context.Context, string) ([]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.speaks++
	return []byte("mp3"), nil
}

var (
	jose   = auth.User{Login: "jose@example.com", Name: "José"}
	raissa = auth.User{Login: "raissa@example.com", Name: "Raissa"}
	ana    = auth.User{Login: "ana@example.com", Name: "Ana"}
)

func newTestHub(t *testing.T, j *fakeJudge) *Hub {
	t.Helper()
	h := NewHub(testutil.Store(t), j)
	t.Cleanup(h.FinishSaving) // before the database closes
	h.ReadyFor, h.GraceFor, h.VerdictFor, h.Second, h.SaveRetry = 5*time.Millisecond, 30*time.Millisecond, 10*time.Millisecond, time.Millisecond, time.Millisecond
	return h
}

// lobby makes a hub with a room that José hosts and Raissa has joined.
func lobby(t *testing.T, j *fakeJudge, s Settings) (*Hub, string) {
	t.Helper()
	h := newTestHub(t, j)
	id, err := h.Create(jose, "", s)
	if err != nil {
		t.Fatal(err)
	}
	if err := h.Join(id, raissa); err != nil {
		t.Fatal(err)
	}
	return h, id
}

func singerOf(v RoomView) auth.User {
	if v.Turn != nil && v.Turn.Singer == raissa.Login {
		return raissa
	}
	return jose
}

func waitFor(t *testing.T, h *Hub, id string, what string, cond func(RoomView) bool) RoomView {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		v, err := h.Room(id)
		if err == nil && cond(v) {
			return v
		}
		time.Sleep(2 * time.Millisecond)
	}
	v, _ := h.Room(id)
	b, _ := json.MarshalIndent(v, "", " ")
	t.Fatalf("timed out waiting for %s; room is %s", what, b)
	return v
}

func stage(s string) func(RoomView) bool {
	return func(v RoomView) bool { return v.Turn != nil && v.Turn.Stage == s }
}

func TestLobbyHostAndLock(t *testing.T) {
	h := newTestHub(t, &fakeJudge{available: true, pass: true})
	id, err := h.Create(jose, "  Friday   night  ", DefaultSettings())
	if err != nil {
		t.Fatal(err)
	}
	v, _ := h.Room(id)
	if v.Name != "Friday night" || v.Host != jose.Login || len(v.Players) != 1 {
		t.Fatalf("new room: %+v", v)
	}
	if err := h.Start(id, jose); err == nil {
		t.Fatal("a game needs 2 players")
	}
	if err := h.Join(id, raissa); err != nil {
		t.Fatal(err)
	}
	if err := h.UpdateSettings(id, raissa, Settings{Langs: []string{"es"}, Secs: 30, Target: 10, JudgeLang: "es"}); !errors.Is(err, ErrNotHost) {
		t.Fatalf("only the host sets rules, got %v", err)
	}
	if err := h.UpdateSettings(id, jose, Settings{Langs: []string{"es", "pt"}, Secs: 30, Target: 10, JudgeLang: "pt"}); err != nil {
		t.Fatal(err)
	}
	if err := h.UpdateSettings(id, jose, Settings{Langs: nil, Secs: 30, Target: 10, JudgeLang: "pt"}); err == nil {
		t.Fatal("no decks must be rejected")
	}
	if err := h.Start(id, raissa); !errors.Is(err, ErrNotHost) {
		t.Fatalf("only the host starts, got %v", err)
	}
	if err := h.Start(id, jose); err != nil {
		t.Fatal(err)
	}
	if err := h.Join(id, ana); !errors.Is(err, ErrLocked) {
		t.Fatalf("joining mid-game must fail, got %v", err)
	}
	if err := h.Leave(id, raissa); !errors.Is(err, ErrLocked) {
		t.Fatalf("nobody leaves mid-game, got %v", err)
	}
}

func TestTurnsJudgeAndWin(t *testing.T) {
	j := &fakeJudge{available: true, pass: true}
	h, id := lobby(t, j, Settings{Langs: []string{"en"}, Secs: 30, Target: 10, JudgeLang: "en"})
	_, stop1, _ := h.Watch(id, jose)
	defer stop1()
	_, stop2, _ := h.Watch(id, raissa)
	defer stop2()
	_ = h.Start(id, jose)

	v := waitFor(t, h, id, "first turn ready", stage(StageReady))
	if v.Turn.Singer != jose.Login || v.Turn.Word != "" {
		t.Fatalf("José goes first and the word stays hidden while getting ready: %+v", v.Turn)
	}
	if err := h.Submit(id, raissa, 1, []byte("x"), "audio/webm"); err == nil {
		t.Fatal("only the singer can submit")
	}
	v = waitFor(t, h, id, "singing", stage(StageSinging))
	if v.Turn.Word == "" || v.Turn.Points < 1 {
		t.Fatalf("word revealed when singing starts: %+v", v.Turn)
	}
	if err := h.NewWord(id, jose, 1); err != nil {
		t.Fatal(err)
	}
	if err := h.NewWord(id, jose, 1); err == nil {
		t.Fatal("only one new word per turn")
	}
	if err := h.Submit(id, jose, 1, []byte("x"), "audio/webm"); err != nil {
		t.Fatal(err)
	}
	v = waitFor(t, h, id, "verdict", stage(StageVerdict))
	if !v.Turn.Pass || v.Players[0].Score != v.Turn.Points || len(v.Rounds) != 1 {
		t.Fatalf("José should score: %+v %+v", v.Turn, v.Players)
	}

	for range 3 {
		if _, err := h.Speech(context.Background(), id, 1); err != nil {
			t.Fatal(err)
		}
	}
	if j.speaks != 1 {
		t.Fatalf("speech generated %d times, want 1", j.speaks)
	}

	v = waitFor(t, h, id, "Raissa's turn", func(v RoomView) bool { return v.Turn != nil && v.Turn.N == 2 })
	if v.Turn.Singer != raissa.Login {
		t.Fatalf("turns alternate: %+v", v.Turn)
	}

	for n := 2; n < 40; n++ {
		v = waitFor(t, h, id, "next turn or win", func(v RoomView) bool {
			return v.Phase == Finished || (v.Turn != nil && v.Turn.N == n && v.Turn.Stage == StageSinging)
		})
		if v.Phase == Finished {
			break
		}
		singer := singerOf(v)
		if err := h.Submit(id, singer, n, []byte("x"), "audio/webm"); err != nil {
			t.Fatal(err)
		}
	}
	if v.Phase != Finished || v.Winner == "" {
		t.Fatalf("someone should have won: %+v", v)
	}
	for _, p := range v.Players {
		if p.Login == v.Winner && p.Score < 10 {
			t.Fatalf("winner below target: %+v", p)
		}
	}

	if err := h.Join(id, ana); err != nil {
		t.Fatalf("joining after the game: %v", err)
	}
	if err := h.Start(id, jose); err != nil {
		t.Fatal(err)
	}
	v, _ = h.Room(id)
	if v.Phase != Playing || len(v.Players) != 3 || v.Settings.Target != 10 || len(v.Rounds) != 0 {
		t.Fatalf("play again: %+v", v)
	}
	for _, p := range v.Players {
		if p.Score != 0 {
			t.Fatalf("scores reset: %+v", p)
		}
	}
}

func TestDroppedPlayerMisses(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: true, pass: true}, DefaultSettings())
	_, stop, _ := h.Watch(id, raissa) // only Raissa is connected; José's phone died
	defer stop()
	_ = h.Start(id, jose)
	v := waitFor(t, h, id, "José's turn to end", stage(StageVerdict))
	if !v.Turn.Missed || v.Turn.Pass || v.Players[0].Score != 0 || v.Turn.Note != "dropped off" {
		t.Fatalf("offline singer gets a miss: %+v", v.Turn)
	}
	waitFor(t, h, id, "Raissa's turn", func(v RoomView) bool { return v.Turn != nil && v.Turn.Singer == raissa.Login })
}

func TestOnlineButNoRecordingMisses(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: true, pass: true}, DefaultSettings())
	_, stop, _ := h.Watch(id, jose)
	defer stop()
	_ = h.Start(id, jose)
	waitFor(t, h, id, "waiting for the recording", stage(StageSending))
	v := waitFor(t, h, id, "miss", stage(StageVerdict))
	if !v.Turn.Missed || v.Turn.Note != "no recording arrived" {
		t.Fatalf("got %+v", v.Turn)
	}
}

func TestHostDecidesWithoutJudge(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: false}, DefaultSettings())
	_, stop, _ := h.Watch(id, jose)
	defer stop()
	_ = h.Start(id, jose)
	waitFor(t, h, id, "singing", stage(StageSinging))
	if err := h.Done(id, jose, 1); err != nil {
		t.Fatal(err)
	}
	waitFor(t, h, id, "host decides", stage(StageDeciding))
	if err := h.Decide(id, raissa, 1, true); !errors.Is(err, ErrNotHost) {
		t.Fatalf("only the host decides, got %v", err)
	}
	if err := h.Decide(id, jose, 1, true); err != nil {
		t.Fatal(err)
	}
	v := waitFor(t, h, id, "verdict", stage(StageVerdict))
	if !v.Turn.Pass || v.Players[0].Score == 0 {
		t.Fatalf("got %+v", v)
	}
}

func TestJudgeErrorFallsBackToHost(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: true, err: errors.New("rate limited")}, DefaultSettings())
	_, stop, _ := h.Watch(id, jose)
	defer stop()
	_ = h.Start(id, jose)
	waitFor(t, h, id, "singing", stage(StageSinging))
	_ = h.Submit(id, jose, 1, []byte("x"), "audio/webm")
	v := waitFor(t, h, id, "host decides", stage(StageDeciding))
	if v.Turn.Note == "" {
		t.Fatal("the note should say why")
	}
}

func TestHostLeavesLobbyAndEmptyRoomGoes(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings())
	_ = h.Leave(id, jose)
	v, _ := h.Room(id)
	if v.Host != raissa.Login {
		t.Fatalf("host passes on: %+v", v)
	}
	_ = h.Leave(id, raissa)
	if _, err := h.Room(id); !errors.Is(err, ErrNotFound) {
		t.Fatal("empty room should be removed")
	}
}

func TestDashboardStream(t *testing.T) {
	h := newTestHub(t, &fakeJudge{})
	sub, stop := h.WatchRooms()
	defer stop()
	<-sub.C
	id, _ := h.Create(jose, "Karaoke", DefaultSettings())
	var list []Summary
	if err := json.Unmarshal(<-sub.C, &list); err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].ID != id || list[0].HostName != "José" || list[0].Phase != Lobby {
		t.Fatalf("dashboard: %+v", list)
	}
}

func TestAbandonedGameIsCleanedUp(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: true, pass: true}, DefaultSettings())
	h.IdleFor = 80 * time.Millisecond
	_, stop, _ := h.Watch(id, jose)
	_ = h.Start(id, jose)
	stop() // everyone closes their phones; turns keep timing out as misses
	time.Sleep(400 * time.Millisecond)
	h.Sweep()
	if _, err := h.Room(id); !errors.Is(err, ErrNotFound) {
		v, _ := h.Room(id)
		t.Fatalf("abandoned game still running after %d rounds", len(v.Rounds))
	}
}

func TestRoomLimits(t *testing.T) {
	h := newTestHub(t, &fakeJudge{})
	for i := range MaxRoomsPerUser {
		if _, err := h.Create(jose, strconv.Itoa(i), DefaultSettings()); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := h.Create(jose, "one too many", DefaultSettings()); err == nil {
		t.Fatal("per-person room limit not enforced")
	}
	if _, err := h.Create(raissa, "", DefaultSettings()); err != nil {
		t.Fatalf("someone else can still create: %v", err)
	}
}

func TestWatchedLobbyIsKept(t *testing.T) {
	h := newTestHub(t, &fakeJudge{})
	h.IdleFor = 20 * time.Millisecond
	id, _ := h.Create(jose, "", DefaultSettings())
	_, stop, _ := h.Watch(id, raissa)
	time.Sleep(60 * time.Millisecond)
	h.Sweep()
	if _, err := h.Room(id); err != nil {
		t.Fatal("a room someone is looking at must stay")
	}
	stop()
	time.Sleep(60 * time.Millisecond)
	h.Sweep()
	if _, err := h.Room(id); !errors.Is(err, ErrNotFound) {
		t.Fatal("room should go once nobody has looked at it for a while")
	}
}

// Many people creating, joining, watching and leaving at once: run with -race.
func TestConcurrentUse(t *testing.T) {
	h := newTestHub(t, &fakeJudge{available: true, pass: true})
	id, _ := h.Create(jose, "", DefaultSettings())
	var wg sync.WaitGroup
	for i := range 40 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			u := auth.User{Login: fmt.Sprintf("p%d@x", i), Name: fmt.Sprintf("P%d", i)}
			sub, stop, err := h.Watch(id, u)
			if err != nil {
				return
			}
			_ = h.Join(id, u)
			wsub, wstop := h.WatchRooms()
			select {
			case <-sub.C:
			case <-time.After(time.Second):
			}
			<-wsub.C
			_ = h.Leave(id, u)
			wstop()
			stop()
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		_ = h.Join(id, raissa)
		_ = h.Start(id, jose)
		for range 50 {
			v, _ := h.Room(id)
			if v.Turn != nil {
				_ = h.Submit(id, jose, v.Turn.N, []byte("x"), "audio/webm")
				_ = h.NewWord(id, jose, v.Turn.N)
			}
			time.Sleep(time.Millisecond)
		}
	}()
	wg.Wait()
	h.Sweep()
}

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

func TestUndecidedTurnIsAMiss(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: false}, DefaultSettings())
	h.DecideFor, h.VerdictFor = 20*time.Millisecond, 300*time.Millisecond
	_, stopGuest, _ := h.Watch(id, raissa)
	defer stopGuest()
	_, stop, _ := h.Watch(id, jose)
	_ = h.Start(id, jose)
	waitFor(t, h, id, "singing", stage(StageSinging))
	_ = h.Done(id, jose, 1)
	stop() // the host's phone dies while everyone waits for their call
	v := waitFor(t, h, id, "the turn to time out", stage(StageVerdict))
	if !v.Turn.Missed || v.Turn.Pass || v.Turn.Note != "the host didn't decide" {
		t.Fatalf("got %+v", v.Turn)
	}
	waitFor(t, h, id, "the next turn", func(v RoomView) bool { return v.Turn != nil && v.Turn.N == 2 })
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
	for deadline := time.After(3 * time.Second); ; {
		var v RoomView
		select {
		case msg := <-sub.C:
			_ = json.Unmarshal(msg, &v)
		case <-deadline:
			t.Fatal("players are never told the host is gone")
		}
		if v.HostGone {
			break
		}
	}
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

// slowJudge answers only when told to.
type slowJudge struct {
	fakeJudge
	answer, answered chan struct{}
}

func (s *slowJudge) Judge(context.Context, judge.Request) (*judge.Verdict, error) {
	<-s.answer
	defer close(s.answered)
	return &judge.Verdict{Pass: true}, nil
}

func TestNothingFromAnEndedGameReachesTheNext(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings())
	j := &slowJudge{fakeJudge{available: true}, make(chan struct{}), make(chan struct{})}
	h.judge, h.Second = j, time.Second
	_, stop, _ := h.Watch(id, jose)
	defer stop()
	_ = h.Start(id, jose)
	old := waitFor(t, h, id, "singing", stage(StageSinging)).Turn.N
	if err := h.Submit(id, jose, old, []byte("x"), "audio/webm"); err != nil {
		t.Fatal(err)
	}
	_ = h.End(id, jose)
	_ = h.Start(id, jose)
	v := waitFor(t, h, id, "singing again", stage(StageSinging))
	if v.Turn.Singer != jose.Login || v.Turn.N == old {
		t.Fatalf("same singer, but a turn number of its own: %+v", v.Turn)
	}
	h.timeout(id, old, StageSinging) // as the first game's timer would
	if err := h.Submit(id, jose, old, []byte("late"), "audio/webm"); !errors.Is(err, ErrNotNow) {
		t.Fatalf("a late upload must be refused, got %v", err)
	}
	h.mu.Lock()
	h.stage(h.rooms[id], StageJudging, 0) // where a late verdict would do harm
	h.mu.Unlock()
	close(j.answer)
	<-j.answered
	time.Sleep(20 * time.Millisecond)
	if v, _ := h.Room(id); v.Turn.Stage != StageJudging || len(v.Rounds) != 0 {
		t.Fatalf("the old verdict landed in the new game: %+v", v.Turn)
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

// withWords gives the hub a database with these words, and returns a way to count things in it.
func withWords(t *testing.T, h *Hub, decks string) func(query string) int {
	t.Helper()
	path := filepath.Join(t.TempDir(), "karaoke.db")
	st, err := store.Open(path, []byte(decks))
	if err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = errors.Join(db.Close(), st.Close()) })
	h.store = st
	return func(query string) int {
		t.Helper()
		var n int
		if err := db.QueryRow(query).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
}

// playAndEnd plays a game where the host passes every turn, then ends it.
func playAndEnd(t *testing.T, h *Hub, id string, turns int) {
	t.Helper()
	if err := h.Start(id, jose); err != nil {
		t.Fatal(err)
	}
	for range turns {
		v := waitFor(t, h, id, "singing", stage(StageSinging))
		if err := h.Done(id, singerOf(v), v.Turn.N); err != nil {
			t.Fatal(err)
		}
		if err := h.Decide(id, jose, v.Turn.N, true); err != nil {
			t.Fatal(err)
		}
	}
	if err := h.End(id, jose); err != nil {
		t.Fatal(err)
	}
	h.saving.Wait()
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

func TestANewWordIsNeverTheOneBeingSwapped(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings())
	h.ReadyFor = time.Minute
	withWords(t, h, `{"en": {"1": ["a", "b"]}}`)
	for range 12 {
		_ = h.Start(id, jose)
		h.mu.Lock()
		first, n := h.rooms[id].turn.Word, h.rooms[id].turn.N
		h.rooms[id].dealt = map[int64]bool{} // as after the whole group has been dealt
		h.mu.Unlock()
		if _, err := h.store.DrawWord([]string{"en"}, map[int64]bool{}, first); err != nil { // another room has the other word
			t.Fatal(err)
		}
		if err := h.NewWord(id, jose, n); err != nil {
			t.Fatal(err)
		}
		h.mu.Lock()
		second := h.rooms[id].turn.Word
		h.mu.Unlock()
		if second == first {
			t.Fatalf("swapped %q for itself", first)
		}
		_ = h.End(id, jose)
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
