package rooms

import (
	"log"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/store"
)

func (h *Hub) logTurn(r *room) {
	t := r.turn
	done := store.Turn{Player: r.byID(t.Singer).Login, Word: t.Word, Lang: t.Lang, Points: t.Points, NewWord: t.Skipped, Result: store.Fail, DecidedBy: store.ByHost, Ended: h.now()}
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
		Room: r.name, Host: r.host, Started: r.started, Ended: h.now(),
		Langs: r.settings.Langs, Secs: r.settings.Secs, Target: r.settings.Target, EndedEarly: early, Turns: r.log,
	}
	for _, p := range r.players {
		g.Players = append(g.Players, store.GamePlayer{User: p.User, Score: p.Score})
		if p.ID == r.winner {
			g.Winner = p.Login
		}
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
