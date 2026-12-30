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
	joined         int // how many players there have been, which numbers them
	turn           *Turn
	turns          int // never restarts, so late requests and timers from an ended game can't match a new turn
	rounds         []Round
	winner         int          // a player's ID; 0 for nobody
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
	ID    int // tells players apart in this room, so their logins needn't be sent
	Score int
	// Langs are this player's own decks; empty means the room's.
	Langs  []string
	online int
	// offlineSince is when their last stream closed, or when they joined if they never opened one.
	offlineSince time.Time
}

// Round is a finished turn.
type Round struct {
	N      int    `json:"n"`
	Singer int    `json:"singer"`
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

// add gives a new player the room's next number.
func (r *room) add(u auth.User) *Player {
	r.joined++
	p := &Player{User: u, ID: r.joined}
	r.players = append(r.players, p)
	return p
}

// byID is nil if the player has left.
func (r *room) byID(id int) *Player {
	for _, p := range r.players {
		if p.ID == id {
			return p
		}
	}
	return nil
}

// idOf is 0 for someone who isn't a player.
func (r *room) idOf(login string) int {
	if p := r.player(login); p != nil {
		return p.ID
	}
	return 0
}

func (r *room) langsFor(p *Player) []string {
	if p != nil && len(p.Langs) > 0 {
		return p.Langs
	}
	return r.settings.Langs
}

// leader is the ID of the player with the highest score, or 0 if it's a tie or nobody has scored.
func (r *room) leader() int {
	best, id := 0, 0
	for _, p := range r.players {
		switch {
		case p.Score > best:
			best, id = p.Score, p.ID
		case p.Score == best:
			id = 0
		}
	}
	return id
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
