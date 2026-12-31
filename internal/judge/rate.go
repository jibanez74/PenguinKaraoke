package judge

import (
	"context"
	"encoding/json"
	"errors"
)

// Rating is how hard a word is to find in a song: 1 easy, 2 medium, 3 hard.
type Rating struct {
	Word   string `json:"word"`
	Points int    `json:"points"`
}

const rateInstructions = `You set the point value of word cards for a party game where players must sing a line of a real song containing the word.
Only the exact word counts, not a plural, another tense or any other form of it.
Rate each word by how hard it is to think of a song with it in the lyrics:
1 = easy, the word is in countless well-known songs (love, night, baby, corazón, saudade).
2 = medium, a handful of well-known songs come to mind with some thought (coffee, Tuesday, highway, tequila).
3 = hard, few well-known songs use it and most people would struggle (calculator, dinosaur, refrigerator, paraguas).
Consider songs in any language, especially the language the word is written in. Return every word exactly as given, in the same order.`

// Rate scores the difficulty of the players' own words.
func Rate(ctx context.Context, cfg Config, words []string) ([]Rating, error) {
	if cfg.APIKey == "" {
		return nil, errors.New("OPENAI_API_KEY is not set")
	}
	if len(words) == 0 {
		return nil, nil
	}
	list, _ := json.Marshal(words)
	body := map[string]any{
		"model":        cfg.Model,
		"instructions": rateInstructions,
		"input":        "Words: " + string(list),
		"text": map[string]any{"format": map[string]any{
			"type": "json_schema", "name": "ratings", "strict": true,
			"schema": map[string]any{
				"type": "object", "additionalProperties": false, "required": []string{"ratings"},
				"properties": map[string]any{"ratings": map[string]any{
					"type": "array",
					"items": map[string]any{
						"type": "object", "additionalProperties": false, "required": []string{"word", "points"},
						"properties": map[string]any{
							"word":   map[string]any{"type": "string"},
							"points": map[string]any{"type": "integer", "enum": []int{1, 2, 3}},
						},
					},
				}},
			},
		}},
		"max_output_tokens": 4000,
		"store":             false,
	}
	if cfg.Effort != "" {
		body["reasoning"] = map[string]any{"effort": cfg.Effort}
	}
	var out struct {
		Ratings []Rating `json:"ratings"`
	}
	if err := respond(ctx, cfg, body, &out); err != nil {
		return nil, err
	}
	// The model can return words we didn't ask about, or invalid points.
	asked := map[string]bool{}
	for _, w := range words {
		asked[w] = true
	}
	res := make([]Rating, 0, len(out.Ratings))
	for _, r := range out.Ratings {
		if asked[r.Word] && r.Points >= 1 && r.Points <= 3 {
			res = append(res, r)
		}
	}
	return res, nil
}
