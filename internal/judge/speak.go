package judge

import (
	"context"
	"errors"
	"io"
	"strings"

	"github.com/jibanez74/PenguinKaraoke/internal/strutil"
)

// SpeakConfig is the text-to-speech setup for the judge's voice.
type SpeakConfig struct {
	Config
	Voice string
}

// Speak turns the judge's line into MP3 audio. The caller must close the reader.
func Speak(ctx context.Context, cfg SpeakConfig, text string) (io.ReadCloser, error) {
	if cfg.APIKey == "" {
		return nil, errors.New("OPENAI_API_KEY is not set")
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return nil, errors.New("nothing to say")
	}
	text = strutil.Truncate(text, 400)
	return post(ctx, cfg.Config, "/audio/speech", map[string]any{
		"model":           cfg.Model,
		"voice":           cfg.Voice,
		"input":           text,
		"instructions":    "Speak like an upbeat, playful game-show judge announcing a result. Match the language of the text.",
		"response_format": "mp3",
	})
}
