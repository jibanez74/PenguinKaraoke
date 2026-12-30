package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/httpx"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/ratelimit"
	"github.com/jibanez74/PenguinKaraoke/internal/strutil"
)

func (s *server) health(w http.ResponseWriter, _ *http.Request) {
	httpx.JSON(w, http.StatusOK, map[string]any{"judge": s.judge.APIKey != "", "tts": s.tts.APIKey != "", "model": s.judge.Model})
}

// words is every word, for the one-device game, which also works signed out.
func (s *server) words(w http.ResponseWriter, _ *http.Request) {
	decks, err := s.store.Decks()
	if err != nil {
		log.Printf("words: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "the words can't be read right now")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httpx.JSON(w, http.StatusOK, decks)
}

// upstreamError answers a failed call to OpenAI. The details can hold account information, so only the log gets them.
func upstreamError(ctx context.Context, w http.ResponseWriter, what string, err error, msg string) {
	log.Printf("%s: %v", what, err)
	status := http.StatusBadGateway
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		status = http.StatusGatewayTimeout
	}
	httpx.Error(w, status, msg)
}

const maxWordRunes = 60

func (s *server) handleJudge(w http.ResponseWriter, r *http.Request) {
	rec, ok := httpx.ReadRecording(w, r)
	if !ok {
		return
	}
	word := strings.TrimSpace(rec.Form("word"))
	if word == "" || utf8.RuneCountInString(word) > maxWordRunes {
		httpx.Error(w, http.StatusBadRequest, "missing or too long word")
		return
	}
	points, _ := strconv.Atoi(strings.TrimSpace(rec.Form("points"))) // the judge clamps it to 1-3
	ctx, cancel := context.WithTimeout(r.Context(), judge.Timeout)
	defer cancel()
	v, err := judge.Judge(ctx, s.judge, judge.Request{
		Audio:     rec.Audio,
		MIME:      rec.MIME,
		Word:      word,
		WordLang:  rec.Form("wordLang"),
		JudgeLang: rec.Form("judgeLang"),
		Singer:    strutil.Truncate(strings.TrimSpace(rec.Form("singer")), 30),
		Points:    points,
	})
	if err != nil {
		upstreamError(ctx, w, "judge", err, "the judge can't be reached right now")
		return
	}
	httpx.JSON(w, http.StatusOK, v)
}

func (s *server) handleRate(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Words []string `json:"words"`
	}
	if !httpx.ReadJSON(w, r, 64<<10, &in) {
		return
	}
	words := make([]string, 0, len(in.Words))
	seen := map[string]bool{}
	for _, w := range in.Words {
		w = strings.TrimSpace(w)
		if w != "" && utf8.RuneCountInString(w) <= maxWordRunes && !seen[w] && len(words) < 100 {
			seen[w] = true
			words = append(words, w)
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	ratings, err := judge.Rate(ctx, s.judge, words)
	if err != nil {
		upstreamError(ctx, w, "rate", err, "the words can't be rated right now")
		return
	}
	if ratings == nil {
		ratings = []judge.Rating{}
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"ratings": ratings})
}

func (s *server) handleSpeak(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Text string `json:"text"`
	}
	if !httpx.ReadJSON(w, r, 8<<10, &in) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), judge.SpeakTimeout)
	defer cancel()
	audio, err := judge.Speak(ctx, s.tts, in.Text)
	if err != nil {
		upstreamError(ctx, w, "speak", err, "the judge's voice isn't available right now")
		return
	}
	defer func() { _ = audio.Close() }()
	w.Header().Set("Content-Type", "audio/mpeg")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = io.Copy(w, audio)
}

// paidLimits cap each player's calls that cost OpenAI credits. A real game needs about one
// judging and one spoken verdict per turn, and a turn lasts at least 30 seconds.
// Room turns go through the hub, which allows one recording per turn, so they need no limit here.
type paidLimits struct{ judge, rate, speak *ratelimit.Limiter }

func newPaidLimits() paidLimits {
	return paidLimits{
		judge: ratelimit.New(6, 10*time.Second),
		rate:  ratelimit.New(5, 20*time.Second),
		speak: ratelimit.New(12, 5*time.Second),
	}
}

func limited(l *ratelimit.Limiter, identify func(*http.Request) (auth.User, bool), what string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		key := "" // everyone without a Tailscale identity shares one allowance
		if u, ok := identify(r); ok {
			key = u.Login
		}
		if ok, wait := l.Allow(key); !ok {
			secs := int(math.Ceil(wait.Seconds()))
			w.Header().Set("Retry-After", strconv.Itoa(secs))
			httpx.Error(w, http.StatusTooManyRequests, fmt.Sprintf("too many %s requests from you just now, so try again in %d seconds", what, secs))
			return
		}
		next(w, r)
	}
}
