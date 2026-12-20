// Package web embeds the front end and the word decks for the Go server.
package web

import _ "embed"

// DecksJSON is the built-in word decks: language → points ("1", "2", "3") → words.
//
//go:embed src/data/decks.json
var DecksJSON []byte
