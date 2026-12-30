package rooms

import (
	"errors"
)

// Settings are the host's rules for the room.
type Settings struct {
	Langs     []string `json:"langs"`
	Secs      int      `json:"secs"`
	Target    int      `json:"target"`
	JudgeLang string   `json:"judgeLang"`
}

// DefaultSettings match the one-device game.
func DefaultSettings() Settings {
	return Settings{Langs: []string{"en"}, Secs: 60, Target: 15, JudgeLang: "en"}
}

func (s Settings) validate() (Settings, error) {
	out := Settings{Langs: cleanLangs(s.Langs), Secs: s.Secs, Target: s.Target, JudgeLang: s.JudgeLang}
	if len(out.Langs) == 0 {
		return s, errors.New("pick at least one word deck")
	}
	switch out.Secs {
	case 30, 45, 60, 90, 120:
	default:
		return s, errors.New("time per card must be 30, 45, 60, 90 or 120 seconds")
	}
	switch out.Target {
	case 0, 10, 15, 20, 30:
	default:
		return s, errors.New("play to must be 10, 15, 20 or 30 points, or no limit")
	}
	switch out.JudgeLang {
	case "en", "es", "pt":
	default:
		return s, errors.New("the judge speaks English, Spanish or Portuguese")
	}
	return out, nil
}

func cleanLangs(langs []string) []string {
	var out []string
	for _, want := range []string{"en", "es", "pt"} {
		for _, l := range langs {
			if l == want {
				out = append(out, l)
				break
			}
		}
	}
	return out
}
