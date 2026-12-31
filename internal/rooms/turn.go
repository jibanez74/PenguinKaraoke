package rooms

import (
	"context"
	"errors"
	"log"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/store"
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

// Turn is the turn in progress.
type Turn struct {
	N       int            `json:"n"`
	Singer  int            `json:"singer"`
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
	r.turn = &Turn{N: r.turns, Singer: singer.ID, Word: c.Word, Lang: c.Lang, Points: c.Points, Stage: StageReady}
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
		if h.gone(r.byID(r.turn.Singer)) {
			h.miss(r, "dropped off") // nobody has to wait out their whole turn
			break
		}
		h.stage(r, StageSinging, time.Duration(r.settings.Secs)*h.Second)
	case StageSinging:
		singer := r.byID(r.turn.Singer)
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
	if p := r.byID(t.Singer); p != nil && t.Pass {
		p.Score += t.Points
	}
	wait := h.VerdictFor
	round := Round{N: t.N, Singer: t.Singer, Word: t.Word, Lang: t.Lang, Points: t.Points, Pass: t.Pass, Missed: t.Missed}
	if t.Verdict != nil {
		round.Song, round.Artist = t.Verdict.Song, t.Verdict.Artist
		wait += h.SpeechFor
	}
	r.rounds = append([]Round{round}, r.rounds...)
	if len(r.rounds) > maxRounds {
		r.rounds = r.rounds[:maxRounds]
	}
	h.logTurn(r)
	h.stage(r, StageVerdict, wait)
}

func (h *Hub) singerTurn(id string, u auth.User, n int) (*room, error) {
	r, err := h.get(id)
	if err != nil {
		return nil, err
	}
	if r.phase != Playing || r.turn == nil || r.turn.N != n {
		return nil, ErrNotNow
	}
	if r.turn.Singer != r.idOf(u.Login) {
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
	c, err := h.store.DrawWord(r.langsFor(r.byID(t.Singer)), r.dealt, t.Word)
	if err != nil {
		return wordsError(err)
	}
	t.Word, t.Lang, t.Points, t.Skipped = c.Word, c.Lang, c.Points, true
	h.changed(r)
	return nil
}

// Done ends the turn early without a recording, because there's no AI judge or the singer's mic
// doesn't work; the host then decides.
func (h *Hub) Done(id string, u auth.User, n int) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	r, err := h.singerTurn(id, u, n)
	if err != nil {
		return err
	}
	if r.turn.Stage != StageSinging {
		return ErrNotNow
	}
	if h.judge.Available() {
		r.turn.Note = "There's no recording for the judge. The host decides this one."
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
			log.Printf("rooms: judge: %v", err)
			r.turn.Note = "The judge couldn't rule on this one. The host decides."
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
	if err := h.mayHost(r, u); err != nil {
		return err
	}
	if r.phase != Playing || r.turn == nil || r.turn.N != n || r.turn.Stage != StageDeciding {
		return ErrNotNow
	}
	r.host, r.turn.Pass = u.Login, pass
	h.score(r)
	h.changed(r)
	return nil
}

type speechJob struct {
	done  chan struct{}
	audio []byte
	err   error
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
