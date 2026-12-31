package judge

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
)

// Config holds what the judge needs to reach the model.
type Config struct {
	APIKey  string
	BaseURL string
	Model   string
	Effort  string // empty means the model default
	HTTP    *http.Client
}

var errNoKey = errors.New("OPENAI_API_KEY is not set")

func (c Config) url(path string) string { return strings.TrimRight(c.BaseURL, "/") + path }

func (c Config) authorization() string { return "Bearer " + c.APIKey }

// ask sends the model one question and reads its answer, JSON in the shape of schema, into dst.
func ask(ctx context.Context, cfg Config, instructions string, input any, name string, schema json.RawMessage, dst any) error {
	if cfg.APIKey == "" {
		return errNoKey
	}
	body := map[string]any{
		"model":        cfg.Model,
		"instructions": instructions,
		"input":        input,
		"text": map[string]any{"format": map[string]any{
			"type": "json_schema", "name": name, "strict": true, "schema": schema,
		}},
		"max_output_tokens": 4000,
		"store":             false,
	}
	if cfg.Effort != "" {
		body["reasoning"] = map[string]any{"effort": cfg.Effort}
	}
	raw, err := post(ctx, cfg, "/responses", body)
	if err != nil {
		return err
	}
	defer func() { _ = raw.Close() }()

	var res struct {
		Status string `json:"status"`
		Error  *struct {
			Message string `json:"message"`
		} `json:"error"`
		Output []struct {
			Type    string `json:"type"`
			Content []struct {
				Type    string `json:"type"`
				Text    string `json:"text"`
				Refusal string `json:"refusal"`
			} `json:"content"`
		} `json:"output"`
	}
	if err := json.NewDecoder(raw).Decode(&res); err != nil {
		return fmt.Errorf("reading model response: %w", err)
	}
	if res.Error != nil && res.Error.Message != "" {
		return errors.New(res.Error.Message)
	}
	for _, item := range res.Output {
		if item.Type != "message" {
			continue
		}
		for _, c := range item.Content {
			switch c.Type {
			case "output_text":
				if err := json.Unmarshal([]byte(c.Text), dst); err != nil {
					return fmt.Errorf("model returned unreadable JSON: %w", err)
				}
				return nil
			case "refusal":
				return fmt.Errorf("model declined: %s", c.Refusal)
			}
		}
	}
	if res.Status == "incomplete" {
		return errors.New("model ran out of output tokens before answering")
	}
	return errors.New("model gave no answer")
}

func post(ctx context.Context, cfg Config, path string, body any) (io.ReadCloser, error) {
	buf, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.url(path), bytes.NewReader(buf))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", cfg.authorization())
	req.Header.Set("Content-Type", "application/json")
	hc := cfg.HTTP
	if hc == nil {
		hc = &http.Client{Timeout: Timeout}
	}
	resp, err := hc.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode/100 != 2 {
		return nil, apiError(resp)
	}
	return resp.Body, nil
}

// apiError reads and closes a refused request's answer.
func apiError(resp *http.Response) error {
	defer func() { _ = resp.Body.Close() }()
	msg, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	var e struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(msg, &e) == nil && e.Error.Message != "" {
		return fmt.Errorf("OpenAI %d: %s", resp.StatusCode, e.Error.Message)
	}
	return fmt.Errorf("OpenAI %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
}
