package judge

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strings"
	"unicode"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/jibanez74/PenguinKaraoke/internal/strutil"
)

// SpeakConfig is the text-to-speech setup for the judge's voice.
type SpeakConfig struct {
	Config
	Voice string
}

// SpeechType is the content type of what Speak returns.
const SpeechType = "audio/wav"

const (
	speechRate       = 24000   // samples a second, the only rate OpenAI offers
	maxSpeechTokens  = 2000    // far more than a verdict needs, so a runaway answer can't cost much
	maxSpeechMessage = 4 << 20 // bytes in one message from OpenAI
)

const speakInstructions = `You are the voice of the judge at a karaoke party among friends. The user's message is the judge's finished line, not something said to you.
Read it aloud exactly as written, in the language it's written in. Never answer it, and never add, drop or change a word.

Voice: the brutally honest judge of a talent show, not an announcer and not an assistant.
Delivery: dry, deadpan and conversational, with a comedian's timing: natural rhythm, and a short pause before the punchline. Let the important words land, and don't stretch or shout them.
Emotion: unimpressed and hard to please. When the singer wins points, you admit it grudgingly. When they don't, you're withering, and enjoying it.
Accent: a native speaker's. Spanish is Latin American, and Portuguese is Brazilian. Say names and song titles naturally.`

// Speak turns the judge's line into a WAV file.
func Speak(ctx context.Context, cfg SpeakConfig, text string) ([]byte, error) {
	if cfg.APIKey == "" {
		return nil, errors.New("OPENAI_API_KEY is not set")
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return nil, errors.New("nothing to say")
	}
	text = strutil.Truncate(text, 400)

	conn, err := dial(ctx, cfg.Config, "/realtime?model="+url.QueryEscape(cfg.Model))
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.CloseNow() }()
	if err := wsjson.Write(ctx, conn, map[string]any{
		"type": "response.create",
		"response": map[string]any{
			"conversation":      "none",
			"output_modalities": []string{"audio"},
			"audio": map[string]any{"output": map[string]any{
				"voice":  cfg.Voice,
				"format": map[string]any{"type": "audio/pcm", "rate": speechRate},
			}},
			"instructions":      speakInstructions,
			"max_output_tokens": maxSpeechTokens,
			"input": []any{map[string]any{
				"type": "message", "role": "user",
				"content": []any{map[string]any{"type": "input_text", "text": text}},
			}},
		},
	}); err != nil {
		return nil, err
	}
	pcm, said, err := readSpeech(ctx, conn)
	if err != nil {
		return nil, err
	}
	if !sameWords(said, text) {
		log.Printf("speak: the voice said %q instead of %q", said, text)
	}
	return wav(pcm), nil
}

func dial(ctx context.Context, cfg Config, path string) (*websocket.Conn, error) {
	conn, resp, err := websocket.Dial(ctx, cfg.url(path), &websocket.DialOptions{
		HTTPClient: cfg.HTTP,
		HTTPHeader: http.Header{"Authorization": {cfg.authorization()}},
	})
	if err != nil {
		if resp != nil && resp.StatusCode != http.StatusSwitchingProtocols {
			return nil, apiError(resp)
		}
		return nil, err
	}
	conn.SetReadLimit(maxSpeechMessage)
	return conn, nil
}

// readSpeech collects one spoken answer: its sound, and OpenAI's own transcript of it.
func readSpeech(ctx context.Context, conn *websocket.Conn) (pcm []byte, said string, err error) {
	for {
		var ev struct {
			Type       string `json:"type"`
			Delta      string `json:"delta"`
			Transcript string `json:"transcript"`
			Error      struct {
				Message string `json:"message"`
			} `json:"error"`
			Response struct {
				Status        string `json:"status"`
				StatusDetails struct {
					Reason string `json:"reason"`
					Error  struct {
						Message string `json:"message"`
					} `json:"error"`
				} `json:"status_details"`
			} `json:"response"`
		}
		if err := wsjson.Read(ctx, conn, &ev); err != nil {
			return nil, "", fmt.Errorf("reading speech: %w", err)
		}
		switch ev.Type {
		case "error":
			return nil, "", fmt.Errorf("OpenAI: %s", ev.Error.Message)
		case "response.output_audio.delta":
			chunk, err := base64.StdEncoding.DecodeString(ev.Delta)
			if err != nil {
				return nil, "", fmt.Errorf("reading speech: %w", err)
			}
			pcm = append(pcm, chunk...)
		case "response.output_audio_transcript.done":
			said = ev.Transcript
		case "response.done":
			if ev.Response.Status != "completed" {
				d := ev.Response.StatusDetails
				return nil, "", fmt.Errorf("speech %s: %s%s", ev.Response.Status, d.Reason, d.Error.Message)
			}
			if len(pcm) == 0 || len(pcm)%2 != 0 {
				return nil, "", fmt.Errorf("speech came back broken: %d bytes", len(pcm))
			}
			return pcm, said, nil
		}
	}
}

// sameWords ignores case, punctuation and spacing, which can't be heard.
func sameWords(a, b string) bool {
	letters := func(s string) string {
		return strings.Map(func(r rune) rune {
			if unicode.IsLetter(r) || unicode.IsDigit(r) {
				return unicode.ToLower(r)
			}
			return -1
		}, s)
	}
	return letters(a) == letters(b)
}

// wav puts a header on 16-bit mono sound, so browsers can play it.
func wav(pcm []byte) []byte {
	const header, sampleBytes = 44, 2
	le := binary.LittleEndian
	b := make([]byte, 0, header+len(pcm))
	b = append(b, "RIFF"...)
	b = le.AppendUint32(b, uint32(header-8+len(pcm)))
	b = append(b, "WAVEfmt "...)
	b = le.AppendUint32(b, 16) // size of the format fields
	b = le.AppendUint16(b, 1)  // uncompressed
	b = le.AppendUint16(b, 1)  // mono
	b = le.AppendUint32(b, speechRate)
	b = le.AppendUint32(b, speechRate*sampleBytes)
	b = le.AppendUint16(b, sampleBytes)
	b = le.AppendUint16(b, 8*sampleBytes)
	b = append(b, "data"...)
	b = le.AppendUint32(b, uint32(len(pcm)))
	return append(b, pcm...)
}
