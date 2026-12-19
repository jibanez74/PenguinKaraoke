package rooms

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"strconv"
)

// Card is a dealt word.
type Card struct {
	Word   string
	Lang   string
	Points int
}

// Deck holds the built-in words: language → points → words.
type Deck struct {
	words map[string]map[int][]string
}

// tierWeight matches the browser: about half 1-pointers, a third 2s, 15% 3s.
var tierWeight = map[int]int{1: 50, 2: 35, 3: 15}

// LoadDeck parses the shared decks file (web/src/data/decks.json).
func LoadDeck(data []byte) (*Deck, error) {
	var raw map[string]map[string][]string
	if err := json.Unmarshal(data, &raw); err != nil {
		return nil, fmt.Errorf("decks: %w", err)
	}
	d := &Deck{words: map[string]map[int][]string{}}
	for lang, tiers := range raw {
		d.words[lang] = map[int][]string{}
		for k, words := range tiers {
			pts, err := strconv.Atoi(k)
			if err != nil || pts < 1 || pts > 3 {
				return nil, fmt.Errorf("decks: bad points %q in %s", k, lang)
			}
			d.words[lang][pts] = words
		}
	}
	return d, nil
}

// Draw deals a card from the given languages that hasn't come up in this room yet
// (used is updated), weighted by points. When every word has been used, it reshuffles.
func (d *Deck) Draw(langs []string, used map[string]bool, current string) Card {
	pool := func(skipUsed bool) map[int][]Card {
		out := map[int][]Card{}
		for _, l := range langs {
			for pts, words := range d.words[l] {
				for _, w := range words {
					key := l + ":" + w
					if w == current || (skipUsed && used[key]) {
						continue
					}
					out[pts] = append(out[pts], Card{Word: w, Lang: l, Points: pts})
				}
			}
		}
		return out
	}
	left := pool(true)
	if len(left) == 0 {
		clear(used)
		left = pool(false)
	}
	if len(left) == 0 {
		return Card{Word: "love", Lang: "en", Points: 1}
	}
	total := 0
	for pts := range left {
		total += tierWeight[pts]
	}
	roll := rand.IntN(total)
	tier := 0
	for _, pts := range []int{1, 2, 3} {
		if len(left[pts]) == 0 {
			continue
		}
		tier = pts
		if roll -= tierWeight[pts]; roll < 0 {
			break
		}
	}
	options := left[tier]
	c := options[rand.IntN(len(options))]
	used[c.Lang+":"+c.Word] = true
	return c
}
