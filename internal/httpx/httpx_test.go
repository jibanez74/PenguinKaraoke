package httpx

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"strings"
	"testing"
)

func TestErrorShape(t *testing.T) {
	w := httptest.NewRecorder()
	Error(w, http.StatusConflict, "the game has started")
	var got map[string]string
	if w.Code != http.StatusConflict || w.Header().Get("Content-Type") != "application/json" ||
		json.Unmarshal(w.Body.Bytes(), &got) != nil || got["error"] != "the game has started" {
		t.Errorf("got %d %q %q", w.Code, w.Header().Get("Content-Type"), w.Body.String())
	}
}

func TestReadJSON(t *testing.T) {
	var v struct{ Name string }
	w := httptest.NewRecorder()
	if !ReadJSON(w, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"name":"Raissa"}`)), 1<<10, &v) || v.Name != "Raissa" {
		t.Errorf("good body: %+v", v)
	}
	for name, body := range map[string]string{"not JSON": "{", "too big": `{"name":"` + strings.Repeat("a", 2000) + `"}`} {
		w = httptest.NewRecorder()
		if ReadJSON(w, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)), 1<<10, &v) || w.Code != http.StatusBadRequest {
			t.Errorf("%s: accepted, or answered %d", name, w.Code)
		}
	}
}

func upload(t *testing.T, audio []byte, fields map[string]string) *http.Request {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for k, v := range fields {
		_ = mw.WriteField(k, v)
	}
	if audio != nil {
		h := textproto.MIMEHeader{}
		h.Set("Content-Disposition", `form-data; name="audio"; filename="clip.webm"`)
		h.Set("Content-Type", "audio/webm")
		part, err := mw.CreatePart(h)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = part.Write(audio)
	}
	_ = mw.Close()
	r := httptest.NewRequest(http.MethodPost, "/", &buf)
	r.Header.Set("Content-Type", mw.FormDataContentType())
	return r
}

func TestReadRecording(t *testing.T) {
	w := httptest.NewRecorder()
	rec, ok := ReadRecording(w, upload(t, []byte("la la la"), map[string]string{"word": "corazón"}))
	if !ok || string(rec.Audio) != "la la la" || rec.MIME != "audio/webm" || rec.Form("word") != "corazón" {
		t.Errorf("good upload: ok=%v %+v", ok, rec)
	}
	for name, r := range map[string]*http.Request{
		"no audio":    upload(t, nil, map[string]string{"word": "x"}),
		"empty audio": upload(t, []byte{}, nil),
		"not a form":  httptest.NewRequest(http.MethodPost, "/", strings.NewReader("hi")),
	} {
		w = httptest.NewRecorder()
		if _, ok := ReadRecording(w, r); ok || w.Code != http.StatusBadRequest {
			t.Errorf("%s: accepted, or answered %d", name, w.Code)
		}
	}
}
