package rooms

import (
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/store"
)

// Phases of a room.
const (
	Lobby    = "lobby"
	Playing  = "playing"
	Finished = "finished"
)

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
	results        []PlayerView // of the game that just finished: its players can leave, and others join
	next           int
	dealt          map[int64]bool // the words this game has had
	started        time.Time
	log            []store.Turn // every turn of this game, oldest first; rounds keeps only the latest
	subs           map[*Sub]bool
	speech         map[int]*speechJob
}

// Player is someone in a room.
type Player struct {
	auth.User
	Score int `json:"score"`
	// Langs are this player's own decks; empty means the room's.
	Langs  []string `json:"langs,omitempty"`
	online int
	// offlineSince is when their last stream closed, or when they joined if they never opened one.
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

func (r *room) player(login string) *Player {
	for _, p := range r.players {
		if p.Login == login {
			return p
		}
	}
	return nil
}

func (r *room) langsFor(p *Player) []string {
	if p != nil && len(p.Langs) > 0 {
		return p.Langs
	}
	return r.settings.Langs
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
