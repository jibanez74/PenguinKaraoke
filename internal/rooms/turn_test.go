package rooms

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/judge"
)

func TestTurnsJudgeAndWin(t *testing.T) {
	j := &fakeJudge{available: true, pass: true}
	h, id := lobby(t, j, Settings{Langs: []string{"en"}, Secs: 30, Target: 10, JudgeLang: "en"})
	_, stop1, _ := h.Watch(id, jose)
	defer stop1()
	_, stop2, _ := h.Watch(id, raissa)
	defer stop2()
	_ = h.Start(id, jose)

	v := waitFor(t, h, id, "first turn ready", stage(StageReady))
	if v.Turn.Singer != joseID || v.Turn.Word != "" {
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
	if v.Turn.Singer != raissaID {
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
	if v.Phase != Finished || v.Winner == 0 {
		t.Fatalf("someone should have won: %+v", v)
	}
	for _, p := range v.Players {
		if p.ID == v.Winner && p.Score < 10 {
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
	waitFor(t, h, id, "Raissa's turn", func(v RoomView) bool { return v.Turn != nil && v.Turn.Singer == raissaID })
}

func TestLongGoneSingerMissesWithoutWaiting(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: true, pass: true}, DefaultSettings())
	h.Second, h.HostGrace = time.Minute, 0
	_, stop, _ := h.Watch(id, raissa)
	defer stop()
	_ = h.Start(id, jose)
	if v := waitFor(t, h, id, "José's turn to be over", stage(StageVerdict)); v.Turn.Note != "dropped off" || !v.Turn.Missed {
		t.Fatalf("got %+v", v.Turn)
	}
	waitFor(t, h, id, "Raissa to sing", func(v RoomView) bool {
		return v.Turn != nil && v.Turn.Singer == raissaID && v.Turn.Stage == StageSinging
	})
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

func TestHostDecidesWhenTheSingerHasNoRecording(t *testing.T) {
	j := &fakeJudge{available: true, pass: true}
	h, id := lobby(t, j, DefaultSettings())
	_ = h.Start(id, jose)
	waitFor(t, h, id, "singing", stage(StageSinging))
	if err := h.Done(id, jose, 1); err != nil {
		t.Fatal(err)
	}
	v, _ := h.Room(id)
	if v.Turn.Stage != StageDeciding || v.Turn.Note == "" {
		t.Fatalf("the host decides, and the note says why: %+v", v.Turn)
	}
	if err := h.Submit(id, jose, 1, []byte("x"), "audio/webm"); !errors.Is(err, ErrNotNow) {
		t.Fatalf("too late for a recording, got %v", err)
	}
	if err := h.Decide(id, jose, 1, true); err != nil || j.calls != 0 {
		t.Fatalf("decide: %v, judge calls: %d", err, j.calls)
	}
}

func TestAnyPlayerDecidesOnceTheHostIsGone(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings())
	h.HostGrace = 100 * time.Millisecond
	sub, stop, _ := h.Watch(id, raissa)
	defer stop()
	_, stopHost, _ := h.Watch(id, jose)
	_ = h.Start(id, jose)
	waitFor(t, h, id, "singing", stage(StageSinging))
	_ = h.Done(id, jose, 1)
	stopHost()
	if err := h.Decide(id, raissa, 1, true); !errors.Is(err, ErrNotHost) {
		t.Fatalf("a blip doesn't hand over the decision, got %v", err)
	}
	toldHostIsGone(t, sub)
	if err := h.Decide(id, ana, 1, true); !errors.Is(err, ErrNotPlayer) {
		t.Fatalf("visitors can't decide, got %v", err)
	}
	if err := h.Decide(id, raissa, 1, true); err != nil {
		t.Fatal(err)
	}
	if v, _ := h.Room(id); v.Host != raissaID || v.Players[0].Score == 0 {
		t.Fatalf("José scores, and Raissa hosts now: %+v", v)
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
	if v.Turn.Note == "" || strings.Contains(v.Turn.Note, "rate limited") {
		t.Fatalf("the note says the judge couldn't rule, and the details stay in the log: %q", v.Turn.Note)
	}
}

func TestTheJudgeGetsTimeToFinishTalking(t *testing.T) {
	for name, tc := range map[string]struct {
		judged bool
		want   time.Duration
	}{
		"the judge ruled": {true, 3 * time.Minute},
		"the host ruled":  {false, time.Minute},
	} {
		t.Run(name, func(t *testing.T) {
			h, id := lobby(t, &fakeJudge{available: tc.judged}, DefaultSettings())
			h.VerdictFor, h.SpeechFor = time.Minute, 2*time.Minute
			_, stop, _ := h.Watch(id, jose)
			defer stop()
			_ = h.Start(id, jose)
			waitFor(t, h, id, "singing", stage(StageSinging))
			if tc.judged {
				_ = h.Submit(id, jose, 1, []byte("x"), "audio/webm")
			} else {
				_ = h.Done(id, jose, 1)
				_ = h.Decide(id, jose, 1, true)
			}
			v := waitFor(t, h, id, "the verdict", stage(StageVerdict))
			if left := time.Until(time.UnixMilli(v.Turn.EndsAt)); left > tc.want || left < tc.want-30*time.Second {
				t.Errorf("the verdict stays up for %v, want %v", left, tc.want)
			}
		})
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
	if v.Turn.Singer != joseID || v.Turn.N == old {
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
