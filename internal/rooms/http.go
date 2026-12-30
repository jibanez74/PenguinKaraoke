package rooms

import (
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/httpx"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
)

// Routes registers the multiplayer API. identify returns the signed-in user.
func (h *Hub) Routes(mux *http.ServeMux, identify func(*http.Request) (auth.User, bool)) {
	withUser := func(fn func(w http.ResponseWriter, r *http.Request, u auth.User)) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			u, ok := identify(r)
			if !ok {
				httpx.Error(w, http.StatusUnauthorized, "open the game through your Tailscale address to sign in")
				return
			}
			fn(w, r, u)
		}
	}
	turnN := func(r *http.Request) int {
		n, _ := strconv.Atoi(r.PathValue("n"))
		return n
	}

	// null, not 401: an error status would log a console error on every signed-out visit.
	mux.HandleFunc("GET /api/me", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if u, ok := identify(r); ok {
			httpx.JSON(w, http.StatusOK, u)
			return
		}
		httpx.JSON(w, http.StatusOK, nil)
	})
	mux.HandleFunc("GET /api/leaderboard", withUser(func(w http.ResponseWriter, r *http.Request, _ auth.User) {
		// The browser says when the month began, so it's the player's month and not the server's.
		since, err := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, "since must be a time in milliseconds")
			return
		}
		board, err := h.store.Leaderboard(time.UnixMilli(since))
		if err != nil {
			log.Printf("leaderboard: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "the leaderboard can't be read right now")
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		httpx.JSON(w, http.StatusOK, board)
	}))
	mux.HandleFunc("GET /api/rooms/events", withUser(func(w http.ResponseWriter, r *http.Request, _ auth.User) {
		sub, stop := h.WatchRooms()
		defer stop()
		stream(w, r, sub, h.closing)
	}))
	mux.HandleFunc("POST /api/rooms", withUser(func(w http.ResponseWriter, r *http.Request, u auth.User) {
		var in struct {
			Name     string    `json:"name"`
			Settings *Settings `json:"settings"`
		}
		if !httpx.ReadJSON(w, r, maxBody, &in) {
			return
		}
		s := DefaultSettings()
		if in.Settings != nil {
			s = *in.Settings
		}
		id, err := h.Create(u, in.Name, s)
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, err.Error())
			return
		}
		httpx.JSON(w, http.StatusCreated, map[string]string{"id": id})
	}))
	// A browser can't tell why its live stream was refused, so it asks here whether the room is gone.
	mux.HandleFunc("GET /api/rooms/{id}", withUser(func(w http.ResponseWriter, r *http.Request, _ auth.User) {
		v, err := h.Room(r.PathValue("id"))
		if err != nil {
			fail(w, err)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		httpx.JSON(w, http.StatusOK, v)
	}))
	mux.HandleFunc("GET /api/rooms/{id}/events", withUser(func(w http.ResponseWriter, r *http.Request, u auth.User) {
		sub, stop, err := h.Watch(r.PathValue("id"), u)
		if err != nil {
			fail(w, err)
			return
		}
		defer stop()
		stream(w, r, sub, h.closing)
	}))

	action := func(fn func(id string, u auth.User, r *http.Request) error) http.HandlerFunc {
		return withUser(func(w http.ResponseWriter, r *http.Request, u auth.User) {
			answer(w, fn(r.PathValue("id"), u, r))
		})
	}
	mux.HandleFunc("POST /api/rooms/{id}/join", action(func(id string, u auth.User, _ *http.Request) error { return h.Join(id, u) }))
	mux.HandleFunc("POST /api/rooms/{id}/leave", action(func(id string, u auth.User, _ *http.Request) error { return h.Leave(id, u) }))
	mux.HandleFunc("POST /api/rooms/{id}/start", action(func(id string, u auth.User, _ *http.Request) error { return h.Start(id, u) }))
	mux.HandleFunc("POST /api/rooms/{id}/end", action(func(id string, u auth.User, _ *http.Request) error { return h.End(id, u) }))
	mux.HandleFunc("POST /api/rooms/{id}/remove", withUser(withBody(func(r *http.Request, u auth.User, in struct {
		Login string `json:"login"`
	}) error {
		return h.Remove(r.PathValue("id"), u, in.Login)
	})))
	mux.HandleFunc("PUT /api/rooms/{id}/settings", withUser(withBody(func(r *http.Request, u auth.User, s Settings) error {
		return h.UpdateSettings(r.PathValue("id"), u, s)
	})))
	mux.HandleFunc("PUT /api/rooms/{id}/my-decks", withUser(withBody(func(r *http.Request, u auth.User, in struct {
		Langs []string `json:"langs"`
	}) error {
		return h.SetMyDecks(r.PathValue("id"), u, in.Langs)
	})))
	mux.HandleFunc("POST /api/rooms/{id}/turns/{n}/new-word", action(func(id string, u auth.User, r *http.Request) error { return h.NewWord(id, u, turnN(r)) }))
	mux.HandleFunc("POST /api/rooms/{id}/turns/{n}/done", action(func(id string, u auth.User, r *http.Request) error { return h.Done(id, u, turnN(r)) }))
	mux.HandleFunc("POST /api/rooms/{id}/turns/{n}/decide", withUser(withBody(func(r *http.Request, u auth.User, in struct {
		Pass bool `json:"pass"`
	}) error {
		return h.Decide(r.PathValue("id"), u, turnN(r), in.Pass)
	})))
	mux.HandleFunc("POST /api/rooms/{id}/turns/{n}/recording", withUser(func(w http.ResponseWriter, r *http.Request, u auth.User) {
		rec, ok := httpx.ReadRecording(w, r)
		if !ok {
			return
		}
		if err := h.Submit(r.PathValue("id"), u, turnN(r), rec.Audio, rec.MIME); err != nil {
			fail(w, err)
			return
		}
		w.WriteHeader(http.StatusAccepted)
	}))
	mux.HandleFunc("GET /api/rooms/{id}/turns/{n}/speech", withUser(func(w http.ResponseWriter, r *http.Request, _ auth.User) {
		audio, err := h.Speech(r.Context(), r.PathValue("id"), turnN(r))
		if err != nil {
			if errors.Is(err, ErrNotFound) || errors.Is(err, ErrNotNow) {
				fail(w, err)
				return
			}
			httpx.UpstreamError(r.Context(), w, "speech", err, judge.SpeakFailed)
			return
		}
		w.Header().Set("Content-Type", "audio/mpeg")
		w.Header().Set("Cache-Control", "private, max-age=600")
		_, _ = w.Write(audio)
	}))
}

func stream(w http.ResponseWriter, r *http.Request, sub *Sub, closing <-chan struct{}) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		httpx.Error(w, http.StatusInternalServerError, "streaming not supported")
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	flusher.Flush()
	ping := time.NewTicker(20 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-closing:
			return
		case msg := <-sub.C:
			if _, err := fmt.Fprintf(w, "data: %s\n\n", msg); err != nil {
				return
			}
			flusher.Flush()
		case <-ping.C:
			if _, err := io.WriteString(w, ": ping\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

// withBody handles an action that takes a JSON body.
func withBody[T any](fn func(r *http.Request, u auth.User, in T) error) func(http.ResponseWriter, *http.Request, auth.User) {
	return func(w http.ResponseWriter, r *http.Request, u auth.User) {
		var in T
		if httpx.ReadJSON(w, r, maxBody, &in) {
			answer(w, fn(r, u, in))
		}
	}
}

// answer ends an action that has nothing to send back.
func answer(w http.ResponseWriter, err error) {
	if err != nil {
		fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func fail(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		httpx.Error(w, http.StatusNotFound, err.Error())
	case errors.Is(err, ErrNotHost), errors.Is(err, ErrNotPlayer):
		httpx.Error(w, http.StatusForbidden, err.Error())
	case errors.Is(err, ErrLocked), errors.Is(err, ErrNotNow), errors.Is(err, ErrFull):
		httpx.Error(w, http.StatusConflict, err.Error())
	case errors.Is(err, ErrWords):
		httpx.Error(w, http.StatusInternalServerError, err.Error())
	default:
		httpx.Error(w, http.StatusBadRequest, err.Error())
	}
}

const maxBody = 16 << 10
