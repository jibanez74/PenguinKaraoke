package rooms

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
)

// Routes registers the multiplayer API. identify returns the signed-in user.
func (h *Hub) Routes(mux *http.ServeMux, identify func(*http.Request) (auth.User, bool)) {
	withUser := func(fn func(w http.ResponseWriter, r *http.Request, u auth.User)) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			u, ok := identify(r)
			if !ok {
				writeErr(w, http.StatusUnauthorized, "open the game through your Tailscale address to sign in")
				return
			}
			fn(w, r, u)
		}
	}
	turnN := func(r *http.Request) int {
		n, _ := strconv.Atoi(r.PathValue("n"))
		return n
	}

	// Who am I? Answers null (not an error) when there's no Tailscale identity.
	mux.HandleFunc("GET /api/me", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if u, ok := identify(r); ok {
			writeJSON(w, http.StatusOK, u)
			return
		}
		writeJSON(w, http.StatusOK, nil)
	})
	mux.HandleFunc("GET /api/rooms/events", withUser(func(w http.ResponseWriter, r *http.Request, _ auth.User) {
		sub, stop := h.WatchRooms()
		defer stop()
		stream(w, r, sub)
	}))
	mux.HandleFunc("POST /api/rooms", withUser(func(w http.ResponseWriter, r *http.Request, u auth.User) {
		var in struct {
			Name     string    `json:"name"`
			Settings *Settings `json:"settings"`
		}
		if !readJSON(w, r, &in) {
			return
		}
		s := DefaultSettings()
		if in.Settings != nil {
			s = *in.Settings
		}
		id, err := h.Create(u, in.Name, s)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"id": id})
	}))
	mux.HandleFunc("GET /api/rooms/{id}/events", withUser(func(w http.ResponseWriter, r *http.Request, u auth.User) {
		sub, stop, err := h.Watch(r.PathValue("id"), u)
		if err != nil {
			fail(w, err)
			return
		}
		defer stop()
		stream(w, r, sub)
	}))

	action := func(fn func(id string, u auth.User, r *http.Request) error) http.HandlerFunc {
		return withUser(func(w http.ResponseWriter, r *http.Request, u auth.User) {
			if err := fn(r.PathValue("id"), u, r); err != nil {
				fail(w, err)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		})
	}
	mux.HandleFunc("POST /api/rooms/{id}/join", action(func(id string, u auth.User, _ *http.Request) error { return h.Join(id, u) }))
	mux.HandleFunc("POST /api/rooms/{id}/leave", action(func(id string, u auth.User, _ *http.Request) error { return h.Leave(id, u) }))
	mux.HandleFunc("POST /api/rooms/{id}/start", action(func(id string, u auth.User, _ *http.Request) error { return h.Start(id, u) }))
	mux.HandleFunc("PUT /api/rooms/{id}/settings", withUser(func(w http.ResponseWriter, r *http.Request, u auth.User) {
		var s Settings
		if !readJSON(w, r, &s) {
			return
		}
		if err := h.UpdateSettings(r.PathValue("id"), u, s); err != nil {
			fail(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.HandleFunc("PUT /api/rooms/{id}/my-decks", withUser(func(w http.ResponseWriter, r *http.Request, u auth.User) {
		var in struct {
			Langs []string `json:"langs"`
		}
		if !readJSON(w, r, &in) {
			return
		}
		if err := h.SetMyDecks(r.PathValue("id"), u, in.Langs); err != nil {
			fail(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.HandleFunc("POST /api/rooms/{id}/turns/{n}/new-word", action(func(id string, u auth.User, r *http.Request) error { return h.NewWord(id, u, turnN(r)) }))
	mux.HandleFunc("POST /api/rooms/{id}/turns/{n}/done", action(func(id string, u auth.User, r *http.Request) error { return h.Done(id, u, turnN(r)) }))
	mux.HandleFunc("POST /api/rooms/{id}/turns/{n}/decide", withUser(func(w http.ResponseWriter, r *http.Request, u auth.User) {
		var in struct {
			Pass bool `json:"pass"`
		}
		if !readJSON(w, r, &in) {
			return
		}
		if err := h.Decide(r.PathValue("id"), u, turnN(r), in.Pass); err != nil {
			fail(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.HandleFunc("POST /api/rooms/{id}/turns/{n}/recording", withUser(func(w http.ResponseWriter, r *http.Request, u auth.User) {
		r.Body = http.MaxBytesReader(w, r.Body, judge.MaxAudioBytes+1<<20)
		if err := r.ParseMultipartForm(judge.MaxAudioBytes); err != nil {
			writeErr(w, http.StatusBadRequest, "could not read the recording")
			return
		}
		defer func() { _ = r.MultipartForm.RemoveAll() }()
		f, hdr, err := r.FormFile("audio")
		if err != nil {
			writeErr(w, http.StatusBadRequest, "missing audio")
			return
		}
		defer f.Close()
		audio, err := io.ReadAll(io.LimitReader(f, judge.MaxAudioBytes+1))
		if err != nil || len(audio) == 0 {
			writeErr(w, http.StatusBadRequest, "could not read the recording")
			return
		}
		if err := h.Submit(r.PathValue("id"), u, turnN(r), audio, hdr.Header.Get("Content-Type")); err != nil {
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
			log.Printf("speech: %v", err)
			writeErr(w, http.StatusBadGateway, err.Error())
			return
		}
		w.Header().Set("Content-Type", "audio/mpeg")
		w.Header().Set("Cache-Control", "private, max-age=600")
		_, _ = w.Write(audio)
	}))
}

// stream sends each new state as a Server-Sent Event until the client goes away.
func stream(w http.ResponseWriter, r *http.Request, sub *Sub) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeErr(w, http.StatusInternalServerError, "streaming not supported")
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

func fail(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		writeErr(w, http.StatusNotFound, err.Error())
	case errors.Is(err, ErrNotHost), errors.Is(err, ErrNotPlayer):
		writeErr(w, http.StatusForbidden, err.Error())
	case errors.Is(err, ErrLocked), errors.Is(err, ErrNotNow), errors.Is(err, ErrFull):
		writeErr(w, http.StatusConflict, err.Error())
	default:
		writeErr(w, http.StatusBadRequest, err.Error())
	}
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(v); err != nil {
		writeErr(w, http.StatusBadRequest, "bad request")
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
