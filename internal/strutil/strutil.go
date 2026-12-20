// Package strutil holds a text helper several packages share.
package strutil

import "unicode/utf8"

// Truncate cuts s to n runes, so accented letters stay whole.
func Truncate(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}
