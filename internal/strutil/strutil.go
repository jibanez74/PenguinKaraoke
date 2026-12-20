// Package strutil has the one text helper several packages need.
package strutil

import "unicode/utf8"

// Truncate cuts s to at most n characters (runes, so accents stay whole).
func Truncate(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}
