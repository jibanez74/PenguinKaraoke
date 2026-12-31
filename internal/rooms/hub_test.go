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
)

type fakeJudge struct {
	mu        sync.Mutex
	available bool
	pass      bool
	err       error
	calls     int
	speaks    int
	speakErr  error
}

func (f *fakeJudge) Available() bool { return f.available }

func (f *fakeJudge) Judge(_ context.Context, r judge.Request) (*judge.Verdict, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	return &judge.Verdict{Song: "Song", Sang: true, FullLine: true, WordFound: f.pass, RealSong: true, LyricsMatch: true, Pass: f.pass, Say: r.Singer + " did it"}, nil
}

func (f *fakeJudge) Speak(context.Context, string) ([]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.speaks++
	return []byte("sound"), f.speakErr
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
	h.ReadyFor, h.GraceFor, h.VerdictFor, h.SpeechFor, h.Second, h.SaveRetry = 5*time.Millisecond, 30*time.Millisecond, 10*time.Millisecond, 0, time.Millisecond, time.Millisecond
	return h
}

// The players in a lobby, numbered in the order they join; Ana only if her test lets her in.
const joseID, raissaID, anaID = 1, 2, 3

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
	if v.Turn != nil && v.Turn.Singer == raissaID {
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

// toldHostIsGone waits until a room's stream says that the host is gone.
func toldHostIsGone(t *testing.T, sub *Sub) {
	t.Helper()
	for deadline := time.After(3 * time.Second); ; {
		var v RoomView
		select {
		case msg := <-sub.C:
			_ = json.Unmarshal(msg, &v)
		case <-deadline:
			t.Fatal("players are never told the host is gone")
		}
		if v.HostGone {
			return
		}
	}
}

func stage(s string) func(RoomView) bool {
	return func(v RoomView) bool { return v.Turn != nil && v.Turn.Stage == s }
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

func TestLobbyHostAndLock(t *testing.T) {
	h := newTestHub(t, &fakeJudge{available: true, pass: true})
	id, err := h.Create(jose, "  Friday   night  ", DefaultSettings())
	if err != nil {
		t.Fatal(err)
	}
	v, _ := h.Room(id)
	if v.Name != "Friday night" || v.Host != joseID || len(v.Players) != 1 {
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

func TestHostLeavesLobbyAndEmptyRoomGoes(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings())
	_ = h.Leave(id, jose)
	v, _ := h.Room(id)
	if v.Host != raissaID {
		t.Fatalf("host passes on: %+v", v)
	}
	_ = h.Leave(id, raissa)
	if _, err := h.Room(id); !errors.Is(err, ErrNotFound) {
		t.Fatal("empty room should be removed")
	}
}

func TestAnyPlayerRunsTheRoomOnceTheHostIsGone(t *testing.T) {
	for name, act := range map[string]func(h *Hub, id string, u auth.User) error{
		"start":           func(h *Hub, id string, u auth.User) error { return h.Start(id, u) },
		"change rules":    func(h *Hub, id string, u auth.User) error { return h.UpdateSettings(id, u, DefaultSettings()) },
		"remove the host": func(h *Hub, id string, u auth.User) error { return h.Remove(id, u, joseID) },
	} {
		t.Run(name, func(t *testing.T) {
			h, id := lobby(t, &fakeJudge{}, DefaultSettings())
			h.HostGrace = 100 * time.Millisecond
			sub, stop, _ := h.Watch(id, raissa)
			defer stop()
			_, stopHost, _ := h.Watch(id, jose)
			stopHost()
			if err := act(h, id, raissa); !errors.Is(err, ErrNotHost) {
				t.Fatalf("a refresh or a blip doesn't hand over the room, got %v", err)
			}
			toldHostIsGone(t, sub)
			if err := act(h, id, ana); !errors.Is(err, ErrNotPlayer) {
				t.Fatalf("visitors can't, got %v", err)
			}
			if err := act(h, id, raissa); err != nil {
				t.Fatal(err)
			}
			if v, _ := h.Room(id); v.Host != raissaID {
				t.Fatalf("whoever does it becomes the host: %+v", v)
			}
		})
	}
}

func TestAHostWhoNeverOpensTheRoomIsGoneToo(t *testing.T) {
	h := newTestHub(t, &fakeJudge{})
	h.HostGrace = 100 * time.Millisecond
	id, err := h.Create(jose, "Friday", DefaultSettings())
	if err != nil {
		t.Fatal(err)
	}
	_ = h.Join(id, raissa)
	sub, stop, _ := h.Watch(id, raissa)
	defer stop()
	toldHostIsGone(t, sub)
}

func TestEachViewerIsToldWhichPlayerTheyAre(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings())
	for _, tc := range []struct {
		u    auth.User
		want int
	}{{jose, joseID}, {raissa, raissaID}, {ana, 0}} {
		sub, stop, _ := h.Watch(id, tc.u)
		var v RoomView
		_ = json.Unmarshal(<-sub.C, &v)
		if v.You != tc.want {
			t.Errorf("%s is told %d, want %d", tc.u.Name, v.You, tc.want)
		}
		stop()
	}
}

func TestRemovingPlayers(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings())
	_ = h.Join(id, ana)
	_, stop, _ := h.Watch(id, raissa)
	defer stop()
	if err := h.Remove(id, raissa, anaID); !errors.Is(err, ErrNotHost) {
		t.Fatalf("only the host can, got %v", err)
	}
	if err := h.Remove(id, jose, raissaID); err == nil {
		t.Fatal("someone who's here can't be removed")
	}
	if err := h.Remove(id, jose, anaID); err != nil {
		t.Fatal(err)
	}
	if v, _ := h.Room(id); len(v.Players) != 2 || v.Players[1].ID != raissaID {
		t.Fatalf("only Ana goes: %+v", v.Players)
	}
	_ = h.Join(id, ana)
	_ = h.Start(id, jose)
	if err := h.Remove(id, jose, anaID); !errors.Is(err, ErrLocked) {
		t.Fatalf("not during a game, got %v", err)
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
