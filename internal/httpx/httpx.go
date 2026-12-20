// Package httpx holds the small HTTP pieces the server, the rooms and the
// error pages share: JSON answers, JSON errors, and reading request bodies.
package httpx

import (
	"encoding/json"
	"io"
	"net/http"

	"github.com/jibanez74/PenguinKaraoke/internal/judge"
)

// JSON answers with v as JSON.
func JSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// Error answers with {"error": msg}, the shape every API error has.
func Error(w http.ResponseWriter, status int, msg string) {
	JSON(w, status, map[string]string{"error": msg})
}

// ReadJSON decodes a JSON body of at most maxBytes into v. On failure it has
// already answered 400 and returns false.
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
	Form  func(key string) string // the upload's other fields
}

// ReadRecording reads the "audio" file of a multipart upload, up to
// judge.MaxAudioBytes. On failure it has already answered 400 and returns false.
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
