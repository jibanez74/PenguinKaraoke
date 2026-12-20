// Package rooms runs multiplayer game rooms: a lobby where the host sets the
// rules, then turns where each player sings on their own device, the AI judge
// rules, and everyone gets the verdict live.
//
// All state is in memory and guarded by one mutex; rooms disappear when the
// server restarts. Clients follow a room over Server-Sent Events (see http.go).
package rooms

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/jibanez74/PenguinKaraoke/internal/strutil"
	"strings"
	"sync"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
)

// Phases of a room.
const (
	Lobby    = "lobby"    // open: players join, host sets the rules
	Playing  = "playing"  // locked: nobody can join until the game ends
	Finished = "finished" // open again: host can play again with the same rules
)

// Stages of a turn.
const (
	StageReady    = "ready"    // a few seconds to get ready; the word is hidden
	StageSinging  = "singing"  // the singer's timer is running
	StageSending  = "sending"  // time's up, waiting for the singer's recording to arrive
	StageJudging  = "judging"  // the AI judge is listening
	StageDeciding = "deciding" // no AI judge (or it failed): the host decides
	StageVerdict  = "verdict"  // everyone sees and hears the result
)

// Limits that keep one server's rooms, and its memory, in bounds.
const (
	MaxPlayers      = 12  // in one room
	MaxRooms        = 100 // on the whole server
	MaxRoomsPerUser = 5   // hosted by one person at a time
	maxRounds       = 100
	maxRoomName     = 40
	keepSpeech      = 3 // spoken verdicts kept per room (latest turns)
)

// Judge is the AI judge as the hub needs it.
type Judge interface {
	Available() bool
	Judge(ctx context.Context, r judge.Request) (*judge.Verdict, error)
	Speak(ctx context.Context, text string) ([]byte, error)
}

// Settings are the host's rules for the room.
type Settings struct {
	Langs     []string `json:"langs"`
	Secs      int      `json:"secs"`
	Target    int      `json:"target"`
	JudgeLang string   `json:"judgeLang"`
}

// DefaultSettings match the one-device game.
func DefaultSettings() Settings {
	return Settings{Langs: []string{"en"}, Secs: 60, Target: 15, JudgeLang: "en"}
}

// cleanLangs keeps known deck languages, once each, in a fixed order.
func cleanLangs(langs []string) []string {
	var out []string
	for _, want := range []string{"en", "es", "pt"} {
		for _, l := range langs {
			if l == want {
				out = append(out, l)
				break
			}
		}
	}
	return out
}

func (s Settings) validate() (Settings, error) {
	out := Settings{Langs: cleanLangs(s.Langs), Secs: s.Secs, Target: s.Target, JudgeLang: s.JudgeLang}
	if len(out.Langs) == 0 {
		return s, errors.New("pick at least one word deck")
	}
	switch out.Secs {
	case 30, 45, 60, 90, 120:
	default:
		return s, errors.New("time per card must be 30, 45, 60, 90 or 120 seconds")
	}
	switch out.Target {
	case 0, 10, 15, 20, 30:
	default:
		return s, errors.New("play to must be 10, 15, 20 or 30 points, or no limit")
	}
	switch out.JudgeLang {
	case "en", "es", "pt":
	default:
		return s, errors.New("the judge speaks English, Spanish or Portuguese")
	}
	return out, nil
}

// Player is someone in a room.
type Player struct {
	auth.User
	Score int `json:"score"`
	// Langs are the decks for this player's own turns; empty means the room's.
	Langs  []string `json:"langs,omitempty"`
	online int
}

// Round is a finished turn.
type Round struct {
	N      int    `json:"n"`
	Singer string `json:"singer"`
	Word   string `json:"word"`
	Lang   string `json:"lang"`
	Points int    `json:"points"`
	Pass   bool   `json:"pass"`
	Missed bool   `json:"missed"` // no recording: the singer dropped off or never sent one
	Song   string `json:"song,omitempty"`
	Artist string `json:"artist,omitempty"`
}

// Turn is the turn in progress.
type Turn struct {
	N       int            `json:"n"`
	Singer  string         `json:"singer"`
	Word    string         `json:"word"`
	Lang    string         `json:"lang"`
	Points  int            `json:"points"`
	Stage   string         `json:"stage"`
	EndsAt  int64          `json:"endsAt,omitempty"` // unix ms; when the current stage ends on its own
	Skipped bool           `json:"skipped"`          // the one free new word was used
	Verdict *judge.Verdict `json:"verdict,omitempty"`
	Pass    bool           `json:"pass"`
	Missed  bool           `json:"missed"`
	Note    string         `json:"note,omitempty"`
}

type room struct {
	id, name, host string
	created        time.Time
	idleSince      time.Time // when the last person stopped watching (zero while someone is)
	phase          string
	settings       Settings
	players        []*Player
	turn           *Turn
	rounds         []Round
	winner         string
	next           int // index of the next singer
	used           map[string]bool
	subs           map[*Sub]bool
	speech         map[int]*speechJob
}

type speechJob struct {
	done  chan struct{}
	audio []byte
	err   error
}

// Hub owns every room.
type Hub struct {
	mu        sync.Mutex
	rooms     map[string]*room
	lobbySubs map[*Sub]bool
	deck      *Deck
	judge     Judge

	// Timings, shorter in tests.
	ReadyFor   time.Duration // get-ready pause before the timer starts
	GraceFor   time.Duration // how long to wait for a recording after time's up
	VerdictFor time.Duration // how long the verdict stays up before the next turn
	JudgeFor   time.Duration // timeout for one judge call
	IdleFor    time.Duration // rooms nobody has looked at for this long are removed
	Second     time.Duration // length of one second of singing time (tests speed it up)
	now        func() time.Time
}

// NewHub creates an empty hub.
func NewHub(deck *Deck, j Judge) *Hub {
	return &Hub{
		rooms:      map[string]*room{},
		lobbySubs:  map[*Sub]bool{},
		deck:       deck,
		judge:      j,
		ReadyFor:   3 * time.Second,
		GraceFor:   15 * time.Second,
		VerdictFor: 10 * time.Second,
		JudgeFor:   judge.Timeout,
		IdleFor:    30 * time.Minute,
		Second:     time.Second,
		now:        time.Now,
	}
}

// Errors returned to clients.
var (
	ErrNotFound  = errors.New("that room doesn't exist (any more)")
	ErrNotHost   = errors.New("only the host can do that")
	ErrLocked    = errors.New("the game has started: you can join when it's over")
	ErrNotPlayer = errors.New("you're not a player in this room")
	ErrFull      = fmt.Errorf("the room is full (%d players)", MaxPlayers)
	ErrNotNow    = errors.New("that can't be done right now")
)

func newID() string {
	const letters = "abcdefghjkmnpqrstuvwxyz23456789" // no look-alikes
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = letters[int(b[i])%len(letters)]
	}
	return string(b)
}

func (r *room) player(login string) *Player {
	for _, p := range r.players {
		if p.Login == login {
			return p
		}
	}
	return nil
}

func cleanName(s string) string {
	return strutil.Truncate(strings.Join(strings.Fields(s), " "), maxRoomName)
}

// Create makes a room hosted by u, who joins it.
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
	h.rooms[id] = &room{
		id: id, name: name, host: u.Login, created: now, idleSince: now, phase: Lobby, settings: s,
		players: []*Player{{User: u}}, used: map[string]bool{}, subs: map[*Sub]bool{}, speech: map[int]*speechJob{},
	}
	h.changed(h.rooms[id])
	return id, nil
}

func (h *Hub) get(id string) (*room, error) {
	r := h.rooms[id]
	if r == nil {
		return nil, ErrNotFound
	}
	return r, nil
}

// Join adds u to the room; only while it's not mid-game.
func (h *Hub) Join(id string, u auth.User) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.get(id)
	if err != nil {
		return err
	}
	if p := r.player(u.Login); p != nil {
		p.User = u // pick up a new name or picture
		h.changed(r)
		return nil
	}
	if r.phase == Playing {
		return ErrLocked
	}
	if len(r.players) >= MaxPlayers {
		return ErrFull
	}
	p := &Player{User: u}
	for s := range r.subs {
		if s.login == u.Login {
			p.online++
		}
	}
	r.players = append(r.players, p)
	h.changed(r)
	return nil
}

// Leave removes u. Mid-game nobody leaves: a player who drops off stays in and
// their turns count as misses.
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
	kept := r.players[:0]
	for _, p := range r.players {
		if p.Login != u.Login {
			kept = append(kept, p)
		}
	}
	r.players = kept
	if len(r.players) == 0 {
		h.remove(r)
		return nil
	}
	if r.host == u.Login {
		r.host = r.players[0].Login // the longest-standing player takes over
	}
	h.changed(r)
	return nil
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
	if r.host != u.Login {
		return ErrNotHost
	}
	if r.phase == Playing {
		return ErrLocked
	}
	r.settings = s
	h.changed(r)
	return nil
}

// langsFor is the decks a player's cards come from: their own pick, or the room's.
func (r *room) langsFor(p *Player) []string {
	if p != nil && len(p.Langs) > 0 {
		return p.Langs
	}
	return r.settings.Langs
}

// SetMyDecks picks the languages for u's own turns (empty: the room's decks).
// Any player can change their own, between games.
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

// Start begins a game with everyone in the room; host only. Also used for
// "play again", which keeps the same rules.
func (h *Hub) Start(id string, u auth.User) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.get(id)
	if err != nil {
		return err
	}
	if r.host != u.Login {
		return ErrNotHost
	}
	if r.phase == Playing {
		return ErrNotNow
	}
	if len(r.players) < 2 {
		return errors.New("you need at least 2 players to start")
	}
	for _, p := range r.players {
		p.Score = 0
	}
	r.phase, r.rounds, r.winner, r.next, r.turn = Playing, nil, "", 0, nil
	r.speech = map[int]*speechJob{}
	h.beginTurn(r)
	return nil
}

// beginTurn deals the next singer a card. Caller holds the lock.
func (h *Hub) beginTurn(r *room) {
	n := 1
	if r.turn != nil {
		n = r.turn.N + 1
	}
	singer := r.players[r.next%len(r.players)]
	r.next = (r.next + 1) % len(r.players)
	c := h.deck.Draw(r.langsFor(singer), r.used, "")
	r.turn = &Turn{N: n, Singer: singer.Login, Word: c.Word, Lang: c.Lang, Points: c.Points, Stage: StageReady}
	h.stage(r, StageReady, h.ReadyFor)
	h.changed(r)
}

// stage moves the turn to a stage that ends on its own after d (0 = no timer).
func (h *Hub) stage(r *room, stage string, d time.Duration) {
	t := r.turn
	t.Stage = stage
	t.EndsAt = 0
	if d <= 0 {
		return
	}
	t.EndsAt = h.now().Add(d).UnixMilli()
	id, n := r.id, t.N
	time.AfterFunc(d, func() { h.timeout(id, n, stage) })
}

// timeout runs when a timed stage ends, unless the turn has moved on.
func (h *Hub) timeout(id string, n int, stage string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.rooms[id]
	if r == nil || r.phase != Playing || r.turn == nil || r.turn.N != n || r.turn.Stage != stage {
		return
	}
	switch stage {
	case StageReady:
		h.stage(r, StageSinging, time.Duration(r.settings.Secs)*h.Second)
	case StageSinging:
		singer := r.player(r.turn.Singer)
		switch {
		case singer == nil || singer.online == 0:
			h.miss(r, "dropped off")
		case !h.judge.Available():
			h.stage(r, StageDeciding, 0)
		default:
			h.stage(r, StageSending, h.GraceFor)
		}
	case StageSending:
		h.miss(r, "no recording arrived")
	case StageVerdict:
		h.advance(r)
	}
	h.changed(r)
}

// miss ends the turn with no points.
func (h *Hub) miss(r *room, why string) {
	t := r.turn
	t.Missed, t.Pass, t.Note = true, false, why
	h.score(r)
}

// score records the turn and shows the verdict. Caller holds the lock.
func (h *Hub) score(r *room) {
	t := r.turn
	if p := r.player(t.Singer); p != nil && t.Pass {
		p.Score += t.Points
	}
	round := Round{N: t.N, Singer: t.Singer, Word: t.Word, Lang: t.Lang, Points: t.Points, Pass: t.Pass, Missed: t.Missed}
	if t.Verdict != nil {
		round.Song, round.Artist = t.Verdict.Song, t.Verdict.Artist
	}
	r.rounds = append([]Round{round}, r.rounds...)
	if len(r.rounds) > maxRounds {
		r.rounds = r.rounds[:maxRounds]
	}
	h.stage(r, StageVerdict, h.VerdictFor)
}

// advance ends the game if someone reached the target, else starts the next turn.
func (h *Hub) advance(r *room) {
	if r.settings.Target > 0 {
		best := (*Player)(nil)
		for _, p := range r.players {
			if p.Score >= r.settings.Target && (best == nil || p.Score > best.Score) {
				best = p
			}
		}
		if best != nil {
			r.phase, r.winner, r.turn = Finished, best.Login, nil
			return
		}
	}
	h.beginTurn(r)
}

func (h *Hub) singerTurn(id string, u auth.User, n int) (*room, error) {
	r, err := h.get(id)
	if err != nil {
		return nil, err
	}
	if r.phase != Playing || r.turn == nil || r.turn.N != n {
		return nil, ErrNotNow
	}
	if r.turn.Singer != u.Login {
		return nil, errors.New("it's not your turn")
	}
	return r, nil
}

// NewWord swaps the card once per turn; singer only.
func (h *Hub) NewWord(id string, u auth.User, n int) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.singerTurn(id, u, n)
	if err != nil {
		return err
	}
	t := r.turn
	if t.Skipped || (t.Stage != StageReady && t.Stage != StageSinging) {
		return ErrNotNow
	}
	c := h.deck.Draw(r.langsFor(r.player(t.Singer)), r.used, t.Word)
	t.Word, t.Lang, t.Points, t.Skipped = c.Word, c.Lang, c.Points, true
	h.changed(r)
	return nil
}

// Done ends the singer's turn early without a recording (no AI judge: the host decides).
func (h *Hub) Done(id string, u auth.User, n int) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.singerTurn(id, u, n)
	if err != nil {
		return err
	}
	if r.turn.Stage != StageSinging || h.judge.Available() {
		return ErrNotNow
	}
	h.stage(r, StageDeciding, 0)
	h.changed(r)
	return nil
}

// Submit takes the singer's recording and sends it to the judge.
func (h *Hub) Submit(id string, u auth.User, n int, audio []byte, mimeType string) error {
	h.mu.Lock()
	r, err := h.singerTurn(id, u, n)
	if err != nil {
		h.mu.Unlock()
		return err
	}
	t := r.turn
	if t.Stage != StageSinging && t.Stage != StageSending {
		h.mu.Unlock()
		return ErrNotNow
	}
	if !h.judge.Available() {
		h.stage(r, StageDeciding, 0)
		h.changed(r)
		h.mu.Unlock()
		return nil
	}
	singer := r.player(u.Login)
	req := judge.Request{Audio: audio, MIME: mimeType, Word: t.Word, WordLang: t.Lang, JudgeLang: r.settings.JudgeLang, Singer: singer.Name, Points: t.Points}
	h.stage(r, StageJudging, 0)
	h.changed(r)
	h.mu.Unlock()

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), h.JudgeFor)
		defer cancel()
		v, err := h.judge.Judge(ctx, req)
		h.mu.Lock()
		defer h.mu.Unlock()
		r := h.rooms[id]
		if r == nil || r.phase != Playing || r.turn == nil || r.turn.N != n || r.turn.Stage != StageJudging {
			return
		}
		if err != nil {
			r.turn.Note = "The judge couldn't rule (" + err.Error() + "). The host decides this one."
			h.stage(r, StageDeciding, 0)
		} else {
			r.turn.Verdict, r.turn.Pass = v, v.Pass
			h.score(r)
		}
		h.changed(r)
	}()
	return nil
}

// Decide is the host's call when there's no AI judge (or it failed).
func (h *Hub) Decide(id string, u auth.User, n int, pass bool) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.get(id)
	if err != nil {
		return err
	}
	if r.host != u.Login {
		return ErrNotHost
	}
	if r.phase != Playing || r.turn == nil || r.turn.N != n || r.turn.Stage != StageDeciding {
		return ErrNotNow
	}
	r.turn.Pass = pass
	h.score(r)
	h.changed(r)
	return nil
}

// Speech returns the judge's verdict as audio, generated once per turn and shared by everyone.
func (h *Hub) Speech(ctx context.Context, id string, n int) ([]byte, error) {
	h.mu.Lock()
	r, err := h.get(id)
	if err != nil {
		h.mu.Unlock()
		return nil, err
	}
	var text string
	if r.turn != nil && r.turn.N == n && r.turn.Verdict != nil {
		text = r.turn.Verdict.Say
	}
	job := r.speech[n]
	if job == nil {
		if text == "" {
			h.mu.Unlock()
			return nil, ErrNotNow
		}
		job = &speechJob{done: make(chan struct{})}
		r.speech[n] = job
		for old := range r.speech {
			if old <= n-keepSpeech {
				delete(r.speech, old) // only recent verdicts are ever replayed
			}
		}
		go func() {
			c, cancel := context.WithTimeout(context.Background(), judge.SpeakTimeout)
			defer cancel()
			job.audio, job.err = h.judge.Speak(c, text)
			close(job.done)
		}()
	}
	h.mu.Unlock()
	select {
	case <-job.done:
		return job.audio, job.err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

/* ---------- views ---------- */

// PlayerView is a player as clients see them.
type PlayerView struct {
	auth.User
	Score  int      `json:"score"`
	Langs  []string `json:"langs,omitempty"` // their own decks; empty means the room's
	Online bool     `json:"online"`
}

// RoomView is everything a client needs to draw a room.
type RoomView struct {
	ID        string       `json:"id"`
	Name      string       `json:"name"`
	Host      string       `json:"host"`
	Phase     string       `json:"phase"`
	Settings  Settings     `json:"settings"`
	Players   []PlayerView `json:"players"`
	Turn      *Turn        `json:"turn,omitempty"`
	Rounds    []Round      `json:"rounds"`
	Winner    string       `json:"winner,omitempty"`
	Judge     bool         `json:"judge"`
	ServerNow int64        `json:"serverNow"`
}

// Summary is a room on the dashboard.
type Summary struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	HostName string   `json:"hostName"`
	Phase    string   `json:"phase"`
	Players  []string `json:"players"`
	Created  int64    `json:"created"`
}

func (h *Hub) view(r *room) RoomView {
	v := RoomView{ID: r.id, Name: r.name, Host: r.host, Phase: r.phase, Settings: r.settings, Rounds: r.rounds, Winner: r.winner, Judge: h.judge.Available(), ServerNow: h.now().UnixMilli()}
	if v.Rounds == nil {
		v.Rounds = []Round{}
	}
	for _, p := range r.players {
		v.Players = append(v.Players, PlayerView{User: p.User, Score: p.Score, Langs: p.Langs, Online: p.online > 0})
	}
	if r.turn != nil {
		t := *r.turn
		if t.Stage == StageReady {
			t.Word, t.Lang = "", "" // revealed when the timer starts
		}
		v.Turn = &t
	}
	return v
}

func (h *Hub) summaries() []Summary {
	list := make([]Summary, 0, len(h.rooms))
	for _, r := range h.rooms {
		s := Summary{ID: r.id, Name: r.name, Phase: r.phase, Created: r.created.UnixMilli(), Players: []string{}}
		for _, p := range r.players {
			s.Players = append(s.Players, p.Name)
			if p.Login == r.host {
				s.HostName = p.Name
			}
		}
		list = append(list, s)
	}
	// Open rooms first, newest first.
	order := map[string]int{Lobby: 0, Finished: 1, Playing: 2}
	for i := 1; i < len(list); i++ {
		for j := i; j > 0; j-- {
			a, b := list[j-1], list[j]
			if order[a.Phase] < order[b.Phase] || (order[a.Phase] == order[b.Phase] && a.Created >= b.Created) {
				break
			}
			list[j-1], list[j] = b, a
		}
	}
	return list
}

// Room returns the current view of a room.
func (h *Hub) Room(id string) (RoomView, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.get(id)
	if err != nil {
		return RoomView{}, err
	}
	return h.view(r), nil
}

// Rooms lists every room for the dashboard.
func (h *Hub) Rooms() []Summary {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.summaries()
}

/* ---------- live updates ---------- */

// Sub is one open event stream. C carries the latest state as JSON; if the
// client is slow, older states are dropped, never queued.
type Sub struct {
	C     chan []byte
	login string
	room  *room
}

func send(s *Sub, msg []byte) {
	select {
	case <-s.C: // drop the stale one
	default:
	}
	select {
	case s.C <- msg:
	default:
	}
}

// changed pushes the room to its watchers and the room list to the dashboard. Caller holds the lock.
func (h *Hub) changed(r *room) {
	if msg, err := json.Marshal(h.view(r)); err == nil {
		for s := range r.subs {
			send(s, msg)
		}
	}
	h.lobbyChanged()
}

func (h *Hub) lobbyChanged() {
	if len(h.lobbySubs) == 0 {
		return
	}
	if msg, err := json.Marshal(h.summaries()); err == nil {
		for s := range h.lobbySubs {
			send(s, msg)
		}
	}
}

// WatchRooms streams the dashboard's room list.
func (h *Hub) WatchRooms() (*Sub, func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	s := &Sub{C: make(chan []byte, 1)}
	h.lobbySubs[s] = true
	if msg, err := json.Marshal(h.summaries()); err == nil {
		send(s, msg)
	}
	return s, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		delete(h.lobbySubs, s)
	}
}

// Watch streams a room. While it's open, the user counts as online in the room.
func (h *Hub) Watch(id string, u auth.User) (*Sub, func(), error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.get(id)
	if err != nil {
		return nil, nil, err
	}
	s := &Sub{C: make(chan []byte, 1), login: u.Login, room: r}
	r.subs[s] = true
	r.idleSince = time.Time{}
	if p := r.player(u.Login); p != nil {
		p.online++
	}
	h.changed(r)
	return s, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		delete(r.subs, s)
		if len(r.subs) == 0 {
			r.idleSince = h.now()
		}
		if p := r.player(u.Login); p != nil && p.online > 0 {
			p.online--
		}
		if h.rooms[r.id] == r {
			h.changed(r)
		}
	}, nil
}

func (h *Hub) remove(r *room) {
	delete(h.rooms, r.id)
	gone, _ := json.Marshal(map[string]bool{"gone": true})
	for s := range r.subs {
		send(s, gone)
	}
	h.lobbyChanged()
}

// Sweep removes rooms nobody has been watching for IdleFor, including games
// everyone walked away from (their turns would otherwise time out forever).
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
