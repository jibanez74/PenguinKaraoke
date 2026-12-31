// Package rooms runs multiplayer game rooms, in memory, behind one mutex.
// The words come from the database, and finished games are saved to it.
package rooms

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/store"
	"github.com/jibanez74/PenguinKaraoke/internal/strutil"
)

// Limits that keep memory bounded.
const (
	MaxPlayers      = 12
	MaxRooms        = 100
	MaxRoomsPerUser = 5
	maxRounds       = 100
	maxRoomName     = 40
	keepSpeech      = 3
)

// Errors returned to clients.
var (
	ErrNotFound  = errors.New("that room doesn't exist (any more)")
	ErrNotHost   = errors.New("only the host can do that")
	ErrLocked    = errors.New("the game has started: you can join when it's over")
	ErrNotPlayer = errors.New("you're not a player in this room")
	ErrFull      = fmt.Errorf("the room is full (%d players)", MaxPlayers)
	ErrNotNow    = errors.New("that can't be done right now")
	ErrWords     = errors.New("the words can't be read from the database right now: try again")
)

// Judge is the AI judge as the hub needs it.
type Judge interface {
	Available() bool
	Judge(ctx context.Context, r judge.Request) (*judge.Verdict, error)
	Speak(ctx context.Context, text string) ([]byte, error)
}

// Hub owns every room.
type Hub struct {
	mu        sync.Mutex
	rooms     map[string]*room
	lobbySubs map[*Sub]bool
	store     *store.Store
	judge     Judge
	saving    sync.WaitGroup
	stopped   bool // no more games are saved
	closing   chan struct{}
	closeOnce sync.Once

	// Timings, shortened in tests.
	ReadyFor   time.Duration
	GraceFor   time.Duration
	VerdictFor time.Duration
	SpeechFor  time.Duration // on top of VerdictFor, for the judge to finish talking
	JudgeFor   time.Duration
	DecideFor  time.Duration
	HostGrace  time.Duration
	IdleFor    time.Duration
	Second     time.Duration
	SaveRetry  time.Duration
	now        func() time.Time
}

// NewHub creates an empty hub.
func NewHub(st *store.Store, j Judge) *Hub {
	return &Hub{
		rooms:      map[string]*room{},
		lobbySubs:  map[*Sub]bool{},
		store:      st,
		judge:      j,
		closing:    make(chan struct{}),
		ReadyFor:   3 * time.Second,
		GraceFor:   15 * time.Second,
		VerdictFor: 10 * time.Second,
		SpeechFor:  6 * time.Second,
		JudgeFor:   judge.Timeout,
		DecideFor:  time.Minute,
		HostGrace:  20 * time.Second,
		IdleFor:    30 * time.Minute,
		Second:     time.Second,
		SaveRetry:  3 * time.Second,
		now:        time.Now,
	}
}

func (h *Hub) get(id string) (*room, error) {
	r := h.rooms[id]
	if r == nil {
		return nil, ErrNotFound
	}
	return r, nil
}

// Create makes a room hosted by u.
func (h *Hub) Create(u auth.User, name string, s Settings) (string, error) {
	s, err := s.validate()
	if err != nil {
		return "", err
	}
	name = cleanName(name)
	if name == "" {
		name = u.Name + "'s room"
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.rooms) >= MaxRooms {
		return "", errors.New("the server has too many rooms open: join one, or try again later")
	}
	hosting := 0
	for _, r := range h.rooms {
		if r.host == u.Login {
			hosting++
		}
	}
	if hosting >= MaxRoomsPerUser {
		return "", fmt.Errorf("you're already hosting %d rooms: close one first", MaxRoomsPerUser)
	}
	id := newID()
	for h.rooms[id] != nil {
		id = newID()
	}
	now := h.now()
	r := &room{
		id: id, name: name, host: u.Login, created: now, idleSince: now, phase: Lobby, settings: s,
		dealt: map[int64]bool{}, subs: map[*Sub]bool{}, speech: map[int]*speechJob{},
	}
	h.rooms[id] = r
	h.offline(r, r.add(u)) // until they open its stream
	h.changed(r)
	return id, nil
}

func newID() string {
	const letters = "abcdefghjkmnpqrstuvwxyz23456789" // no look-alikes (0/o, 1/l/i)
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = letters[int(b[i])%len(letters)]
	}
	return string(b)
}

func cleanName(s string) string {
	return strutil.Truncate(strings.Join(strings.Fields(s), " "), maxRoomName)
}

// Join adds u to the room, unless a game is running.
func (h *Hub) Join(id string, u auth.User) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.get(id)
	if err != nil {
		return err
	}
	if p := r.player(u.Login); p != nil {
		p.User = u
		h.changed(r)
		return nil
	}
	if r.phase == Playing {
		return ErrLocked
	}
	if len(r.players) >= MaxPlayers {
		return ErrFull
	}
	p := r.add(u)
	h.offline(r, p)
	for s := range r.subs {
		if s.login == u.Login {
			p.online++
		}
	}
	h.changed(r)
	return nil
}

// Leave removes u. Not allowed mid-game: a dropped player stays in and misses their turns.
func (h *Hub) Leave(id string, u auth.User) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.get(id)
	if err != nil {
		return err
	}
	if r.phase == Playing {
		return ErrLocked
	}
	h.dropPlayer(r, r.idOf(u.Login))
	return nil
}

// Remove takes out a player who went away without leaving; host only, between games.
func (h *Hub) Remove(id string, u auth.User, player int) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.get(id)
	if err != nil {
		return err
	}
	if err := h.mayHost(r, u); err != nil {
		return err
	}
	if r.phase == Playing {
		return ErrLocked
	}
	if p := r.byID(player); p != nil && p.online > 0 {
		return errors.New("only players who are offline can be removed")
	}
	r.host = u.Login
	h.dropPlayer(r, player)
	return nil
}

// dropPlayer takes a player out of the room, which goes with its last player. Caller holds the lock.
func (h *Hub) dropPlayer(r *room, id int) {
	r.players = slices.DeleteFunc(r.players, func(p *Player) bool { return p.ID == id })
	if len(r.players) == 0 {
		h.remove(r)
		return
	}
	if r.player(r.host) == nil {
		r.host = r.players[0].Login
	}
	h.changed(r)
}

// UpdateSettings changes the rules; host only, between games.
func (h *Hub) UpdateSettings(id string, u auth.User, s Settings) error {
	s, err := s.validate()
	if err != nil {
		return err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.get(id)
	if err != nil {
		return err
	}
	if err := h.mayHost(r, u); err != nil {
		return err
	}
	if r.phase == Playing {
		return ErrLocked
	}
	r.host, r.settings = u.Login, s
	h.changed(r)
	return nil
}

// SetMyDecks sets the decks for u's own turns, between games.
func (h *Hub) SetMyDecks(id string, u auth.User, langs []string) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.get(id)
	if err != nil {
		return err
	}
	p := r.player(u.Login)
	if p == nil {
		return ErrNotPlayer
	}
	if r.phase == Playing {
		return ErrLocked
	}
	p.Langs = cleanLangs(langs)
	h.changed(r)
	return nil
}

func (h *Hub) remove(r *room) {
	delete(h.rooms, r.id)
	gone, _ := json.Marshal(map[string]bool{"gone": true})
	for s := range r.subs {
		send(s, gone)
	}
	h.lobbyChanged()
}

// Sweep removes rooms nobody has watched for IdleFor. Abandoned games need it:
// their turns would otherwise keep timing out forever.
func (h *Hub) Sweep() {
	h.mu.Lock()
	defer h.mu.Unlock()
	cutoff := h.now().Add(-h.IdleFor)
	for _, r := range h.rooms {
		if len(r.subs) == 0 && !r.idleSince.IsZero() && r.idleSince.Before(cutoff) {
			h.remove(r)
		}
	}
}

// Close ends every live stream, so a server shutting down isn't held open by them. Safe to call twice.
func (h *Hub) Close() {
	h.closeOnce.Do(func() { close(h.closing) })
}
