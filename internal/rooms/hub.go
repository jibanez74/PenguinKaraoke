// Package rooms runs multiplayer game rooms, in memory, behind one mutex.
// The words come from the database, and finished games are saved to it.
package rooms

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/store"
	"github.com/jibanez74/PenguinKaraoke/internal/strutil"
)

// Phases of a room.
const (
	Lobby    = "lobby"
	Playing  = "playing"
	Finished = "finished"
)

// Stages of a turn.
const (
	StageReady    = "ready"
	StageSinging  = "singing"
	StageSending  = "sending"
	StageJudging  = "judging"
	StageDeciding = "deciding"
	StageVerdict  = "verdict"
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
	// Langs are this player's own decks; empty means the room's.
	Langs  []string `json:"langs,omitempty"`
	online int
	// offlineSince is when their last stream closed; zero if they never opened one.
	offlineSince time.Time
}

// Round is a finished turn.
type Round struct {
	N      int    `json:"n"`
	Singer string `json:"singer"`
	Word   string `json:"word"`
	Lang   string `json:"lang"`
	Points int    `json:"points"`
	Pass   bool   `json:"pass"`
	Missed bool   `json:"missed"`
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
	EndsAt  int64          `json:"endsAt,omitempty"` // unix ms
	Skipped bool           `json:"skipped"`
	Verdict *judge.Verdict `json:"verdict,omitempty"`
	Pass    bool           `json:"pass"`
	Missed  bool           `json:"missed"`
	Note    string         `json:"note,omitempty"`
}

type room struct {
	id, name, host string
	created        time.Time
	idleSince      time.Time // zero while someone is watching
	phase          string
	settings       Settings
	players        []*Player
	turn           *Turn
	turns          int // never restarts, so late requests and timers from an ended game can't match a new turn
	rounds         []Round
	winner         string
	next           int
	dealt          map[int64]bool // the words this game has had
	started        time.Time
	log            []store.Turn // every turn of this game, oldest first; rounds keeps only the latest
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
		JudgeFor:   judge.Timeout,
		DecideFor:  time.Minute,
		HostGrace:  20 * time.Second,
		IdleFor:    30 * time.Minute,
		Second:     time.Second,
		SaveRetry:  3 * time.Second,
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
	ErrWords     = errors.New("the words can't be read from the database right now: try again")
)

func newID() string {
	const letters = "abcdefghjkmnpqrstuvwxyz23456789" // no look-alikes (0/o, 1/l/i)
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
	h.rooms[id] = &room{
		id: id, name: name, host: u.Login, created: now, idleSince: now, phase: Lobby, settings: s,
		players: []*Player{{User: u}}, dealt: map[int64]bool{}, subs: map[*Sub]bool{}, speech: map[int]*speechJob{},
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
		r.host = r.players[0].Login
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

func (r *room) langsFor(p *Player) []string {
	if p != nil && len(p.Langs) > 0 {
		return p.Langs
	}
	return r.settings.Langs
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

// Start begins a game (or plays again with the same rules); host only.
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
	decks := make([][]string, 0, len(r.players))
	for _, p := range r.players {
		decks = append(decks, r.langsFor(p))
	}
	if err := h.store.PrepareWords(decks); err != nil {
		return wordsError(err)
	}
	for _, p := range r.players {
		p.Score = 0
	}
	r.dealt, r.log, r.started = map[int64]bool{}, nil, h.now()
	r.phase, r.rounds, r.winner, r.next, r.turn = Playing, nil, "", 0, nil
	r.speech = map[int]*speechJob{}
	h.beginTurn(r)
	return nil
}

// wordsError keeps the database's own errors in the log.
func wordsError(err error) error {
	if errors.Is(err, store.ErrNoWords) {
		return err
	}
	log.Printf("words: %v", err)
	return ErrWords
}

// hostGone is whether the host has been offline too long for a refresh or a signal blip.
func (h *Hub) hostGone(r *room) bool {
	p := r.player(r.host)
	return p == nil || (p.online == 0 && h.now().Sub(p.offlineSince) >= h.HostGrace)
}

// End stops the game early; a turn without a verdict doesn't count. It's the host's call.
// Once the host is gone it's any player's, who becomes the host so the room can go on.
func (h *Hub) End(id string, u auth.User) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.get(id)
	if err != nil {
		return err
	}
	if r.player(u.Login) == nil {
		return ErrNotPlayer
	}
	if r.host != u.Login && !h.hostGone(r) {
		return ErrNotHost
	}
	if r.phase != Playing {
		return ErrNotNow
	}
	r.host = u.Login
	r.phase, r.winner, r.turn = Finished, r.leader(), nil
	h.save(r, true)
	h.changed(r)
	return nil
}

// leader is the login with the highest score, or "" if it's a tie or nobody has scored.
func (r *room) leader() string {
	best, login := 0, ""
	for _, p := range r.players {
		switch {
		case p.Score > best:
			best, login = p.Score, p.Login
		case p.Score == best:
			login = ""
		}
	}
	return login
}

// Caller holds the lock.
func (h *Hub) beginTurn(r *room) {
	r.turns++
	singer := r.players[r.next%len(r.players)]
	r.next = (r.next + 1) % len(r.players)
	c, err := h.store.DrawWord(r.langsFor(singer), r.dealt, "")
	if err != nil {
		log.Printf("words: dealing the spare card: %v", err)
		c = store.Card{Word: "love", Lang: "en", Points: 1}
	}
	r.turn = &Turn{N: r.turns, Singer: singer.Login, Word: c.Word, Lang: c.Lang, Points: c.Points, Stage: StageReady}
	h.stage(r, StageReady, h.ReadyFor)
	h.changed(r)
}

// stage moves the turn on; it times out after d (0 = no timer).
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

// timeout is a no-op if the turn has moved on since the timer was set.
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
			h.stage(r, StageDeciding, h.DecideFor)
		default:
			h.stage(r, StageSending, h.GraceFor)
		}
	case StageSending:
		h.miss(r, "no recording arrived")
	case StageDeciding:
		h.miss(r, "the host didn't decide")
	case StageVerdict:
		h.advance(r)
	}
	h.changed(r)
}

func (h *Hub) miss(r *room, why string) {
	t := r.turn
	t.Missed, t.Pass, t.Note = true, false, why
	h.score(r)
}

// Caller holds the lock.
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
	h.logTurn(r)
	h.stage(r, StageVerdict, h.VerdictFor)
}

func (h *Hub) logTurn(r *room) {
	t := r.turn
	done := store.Turn{Player: t.Singer, Word: t.Word, Lang: t.Lang, Points: t.Points, NewWord: t.Skipped, Result: store.Fail, DecidedBy: store.ByHost, Ended: h.now()}
	if t.Pass {
		done.Result = store.Pass
	}
	if t.Missed {
		done.Result, done.DecidedBy = store.Missed, ""
	}
	if t.Verdict != nil {
		done.DecidedBy, done.Song, done.Artist = store.ByJudge, t.Verdict.Song, t.Verdict.Artist
	}
	r.log = append(r.log, done)
}

// save stores the game that just finished, in the background, unless no turn did. Caller holds the lock.
func (h *Hub) save(r *room, early bool) {
	if h.stopped || len(r.log) == 0 {
		return
	}
	g := store.Game{
		Room: r.name, Host: r.host, Winner: r.winner, Started: r.started, Ended: h.now(),
		Langs: r.settings.Langs, Secs: r.settings.Secs, Target: r.settings.Target, EndedEarly: early, Turns: r.log,
	}
	for _, p := range r.players {
		g.Players = append(g.Players, store.GamePlayer{User: p.User, Score: p.Score})
	}
	h.saving.Go(func() { h.saveGame(g) })
}

// saveGame tries until it works, in case someone editing the database has it locked, or the server stops.
func (h *Hub) saveGame(g store.Game) {
	for pause := h.SaveRetry; ; pause = min(2*pause, time.Minute) {
		// Checked before trying, so there's always one try after the server starts to stop.
		last := false
		select {
		case <-h.closing:
			last = true
		default:
		}
		err := h.store.SaveGame(g)
		if err == nil {
			return
		}
		if last {
			log.Printf("the game in %q was not saved: %v", g.Room, err)
			return
		}
		log.Printf("the game in %q isn't saved yet: %v", g.Room, err)
		select {
		case <-time.After(pause):
		case <-h.closing:
		}
	}
}

// FinishSaving waits for finished games to be saved. Games that finish later aren't.
func (h *Hub) FinishSaving() {
	h.mu.Lock()
	h.stopped = true
	h.mu.Unlock()
	h.saving.Wait()
}

// playersGone is whether every player is offline, and since when. People only watching don't count:
// they can't play, or end the game.
func (r *room) playersGone() (since time.Time, gone bool) {
	since = r.started // for players who never opened the room
	for _, p := range r.players {
		if p.online > 0 {
			return time.Time{}, false
		}
		if p.offlineSince.After(since) {
			since = p.offlineSince
		}
	}
	return since, true
}

// advance goes on after a verdict: to a win, the next turn, or the end of a game all the players left.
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
			h.save(r, false)
			return
		}
	}
	// No player is there: more turns would only use up words and count as misses.
	if since, gone := r.playersGone(); gone {
		if wait := h.HostGrace - h.now().Sub(since); wait > 0 {
			h.stage(r, StageVerdict, wait) // then look again
			return
		}
		r.phase, r.winner, r.turn = Finished, r.leader(), nil
		h.save(r, true)
		return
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

// NewWord swaps the card, once per turn; singer only.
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
	c, err := h.store.DrawWord(r.langsFor(r.player(t.Singer)), r.dealt, t.Word)
	if err != nil {
		return wordsError(err)
	}
	t.Word, t.Lang, t.Points, t.Skipped = c.Word, c.Lang, c.Points, true
	h.changed(r)
	return nil
}

// Done ends the turn early when there's no AI judge; the host then decides.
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
	h.stage(r, StageDeciding, h.DecideFor)
	h.changed(r)
	return nil
}

// Submit sends the singer's recording to the judge.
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
		h.stage(r, StageDeciding, h.DecideFor)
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
			h.stage(r, StageDeciding, h.DecideFor)
		} else {
			r.turn.Verdict, r.turn.Pass = v, v.Pass
			h.score(r)
		}
		h.changed(r)
	}()
	return nil
}

// Decide is the host's verdict when there's no AI judge, or it failed.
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

// Speech is the spoken verdict, generated once per turn for everyone.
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
				delete(r.speech, old)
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

// PlayerView is a player as clients see them.
type PlayerView struct {
	auth.User
	Score  int      `json:"score"`
	Langs  []string `json:"langs,omitempty"`
	Online bool     `json:"online"`
}

// RoomView is everything a client needs to draw a room.
type RoomView struct {
	ID        string       `json:"id"`
	Name      string       `json:"name"`
	Host      string       `json:"host"`
	HostGone  bool         `json:"hostGone"`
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
	v := RoomView{ID: r.id, Name: r.name, Host: r.host, HostGone: h.hostGone(r), Phase: r.phase, Settings: r.settings, Rounds: r.rounds, Winner: r.winner, Judge: h.judge.Available(), ServerNow: h.now().UnixMilli()}
	if v.Rounds == nil {
		v.Rounds = []Round{}
	}
	for _, p := range r.players {
		v.Players = append(v.Players, PlayerView{User: p.User, Score: p.Score, Langs: p.Langs, Online: p.online > 0})
	}
	if r.turn != nil {
		t := *r.turn
		if t.Stage == StageReady {
			t.Word, t.Lang = "", "" // hidden until the timer starts, so nobody gets a head start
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

// Room is the current view of a room.
func (h *Hub) Room(id string) (RoomView, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.get(id)
	if err != nil {
		return RoomView{}, err
	}
	return h.view(r), nil
}

// Sub is one event stream. A slow client gets the latest state; older ones are dropped, not queued.
type Sub struct {
	C     chan []byte
	login string
	room  *room
}

func send(s *Sub, msg []byte) {
	select {
	case <-s.C:
	default:
	}
	select {
	case s.C <- msg:
	default:
	}
}

// Caller holds the lock.
func (h *Hub) changed(r *room) {
	if msg, err := json.Marshal(h.view(r)); err == nil {
		for s := range r.subs {
			send(s, msg)
		}
	}
	h.lobbyChanged()
}

func (h *Hub) refresh(r *room) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.rooms[r.id] == r && r.phase == Playing {
		h.changed(r)
	}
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

// WatchRooms streams the room list.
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

// Watch streams a room; the user counts as online while it's open.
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
			if p.online == 0 {
				p.offlineSince = h.now()
				time.AfterFunc(h.HostGrace, func() { h.refresh(r) }) // hostGone may have changed
			}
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

// Close ends every live stream, so a server shutting down isn't held open by them. Safe to call twice.
func (h *Hub) Close() {
	h.closeOnce.Do(func() { close(h.closing) })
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
