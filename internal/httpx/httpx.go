// Package httpx holds the HTTP helpers the server, the rooms and the error pages share.
package httpx

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"

	"github.com/jibanez74/PenguinKaraoke/internal/judge"
)

// JSON writes v as the answer.
func JSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// Error answers {"error": msg}, the shape of every API error.
func Error(w http.ResponseWriter, status int, msg string) {
	JSON(w, status, map[string]string{"error": msg})
}

// UpstreamError answers a failed call to OpenAI. The details can hold account information, so only the log gets them.
func UpstreamError(ctx context.Context, w http.ResponseWriter, what string, err error, msg string) {
	log.Printf("%s: %v", what, err)
	status := http.StatusBadGateway
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		status = http.StatusGatewayTimeout
	}
	Error(w, status, msg)
}

// ReadJSON decodes the body into v. On failure it has already answered 400.
func ReadJSON(w http.ResponseWriter, r *http.Request, maxBytes int64, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBytes)).Decode(v); err != nil {
		Error(w, http.StatusBadRequest, "bad request")
		return false
	}
	return true
}

// Recording is a singer's clip from a multipart upload.
type Recording struct {
	Audio []byte
	MIME  string
	Form  func(key string) string
}

// ReadRecording reads the "audio" file of an upload. On failure it has already answered 400.
func ReadRecording(w http.ResponseWriter, r *http.Request) (Recording, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, judge.MaxAudioBytes+1<<20)
	if err := r.ParseMultipartForm(judge.MaxAudioBytes); err != nil {
		Error(w, http.StatusBadRequest, "could not read the recording")
		return Recording{}, false
	}
	defer func() { _ = r.MultipartForm.RemoveAll() }()
	f, hdr, err := r.FormFile("audio")
	if err != nil {
		Error(w, http.StatusBadRequest, "missing audio")
		return Recording{}, false
	}
	defer func() { _ = f.Close() }()
	audio, err := io.ReadAll(io.LimitReader(f, judge.MaxAudioBytes+1))
	if err != nil || len(audio) == 0 {
		Error(w, http.StatusBadRequest, "could not read the recording")
		return Recording{}, false
	}
	return Recording{Audio: audio, MIME: hdr.Header.Get("Content-Type"), Form: r.FormValue}, true
}
