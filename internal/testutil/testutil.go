// Package testutil holds helpers shared by tests in several packages.
package testutil

import (
	"bytes"
	"io"
	"mime/multipart"
	"net/textproto"
	"testing"
)

// Upload builds a multipart body like the browser's recording upload. A nil
// audio leaves the file out.
func Upload(t testing.TB, audio []byte, fields map[string]string) (body io.Reader, contentType string) {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for k, v := range fields {
		if err := mw.WriteField(k, v); err != nil {
			t.Fatal(err)
		}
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
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	return &buf, mw.FormDataContentType()
}
