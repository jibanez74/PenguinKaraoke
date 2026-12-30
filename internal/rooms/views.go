package rooms

import (
	"github.com/jibanez74/PenguinKaraoke/internal/auth"
)

// PlayerView is a player as clients see them.
type PlayerView struct {
	ID int `json:"id"`
	auth.User
	Score  int      `json:"score"`
	Langs  []string `json:"langs,omitempty"`
	Online bool     `json:"online"`
}

// RoomView is everything a client needs to draw a room. Host, You, Winner and singers are player IDs.
type RoomView struct {
	ID        string       `json:"id"`
	Name      string       `json:"name"`
	Host      int          `json:"host"`
	You       int          `json:"you,omitempty"` // whoever this is sent to, if they're a player
	HostGone  bool         `json:"hostGone"`
	Phase     string       `json:"phase"`
	Settings  Settings     `json:"settings"`
	Players   []PlayerView `json:"players"`
	Turn      *Turn        `json:"turn,omitempty"`
	Rounds    []Round      `json:"rounds"`
	Winner    int          `json:"winner,omitempty"`
	Results   []PlayerView `json:"results,omitempty"` // the finished game's players and scores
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

func (r *room) playerViews() []PlayerView {
	views := make([]PlayerView, 0, len(r.players))
	for _, p := range r.players {
		views = append(views, PlayerView{ID: p.ID, User: p.User, Score: p.Score, Langs: p.Langs, Online: p.online > 0})
	}
	return views
}

func (h *Hub) view(r *room) RoomView {
	v := RoomView{ID: r.id, Name: r.name, Host: r.idOf(r.host), HostGone: h.hostGone(r), Phase: r.phase, Settings: r.settings, Rounds: r.rounds, Winner: r.winner, Results: r.results, Players: r.playerViews(), Judge: h.judge.Available(), ServerNow: h.now().UnixMilli()}
	if v.Rounds == nil {
		v.Rounds = []Round{}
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
