package rooms

import (
	"encoding/json"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
)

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
				h.offline(r, p)
			}
		}
		if h.rooms[r.id] == r {
			h.changed(r)
		}
	}, nil
}

// offline notes when p went offline, and tells the room once that's long enough to count as gone. Caller holds the lock.
func (h *Hub) offline(r *room, p *Player) {
	p.offlineSince = h.now()
	time.AfterFunc(h.HostGrace, func() { h.refresh(r) })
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

// Caller holds the lock.
func (h *Hub) changed(r *room) {
	v := h.view(r)
	for s := range r.subs {
		v.You = r.idOf(s.login)
		if msg, err := json.Marshal(v); err == nil {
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

func (h *Hub) refresh(r *room) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.rooms[r.id] == r {
		h.changed(r)
	}
}
