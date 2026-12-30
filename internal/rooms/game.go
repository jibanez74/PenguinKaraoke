package rooms

import (
	"errors"
	"log"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/store"
)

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

// hostGone is whether the host has been offline too long for a refresh or a signal blip.
func (h *Hub) hostGone(r *room) bool {
	p := r.player(r.host)
	return p == nil || (p.online == 0 && h.now().Sub(p.offlineSince) >= h.HostGrace)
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
