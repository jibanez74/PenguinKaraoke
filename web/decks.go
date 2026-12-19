// Package web holds the front end. This file lets the Go server use the same
// word decks as the browser (src/data/decks.json).
package web

import _ "embed"

// DecksJSON is the built-in word decks: language → points ("1", "2", "3") → words.
//
//go:embed src/data/decks.json
var DecksJSON []byte
