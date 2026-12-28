// Package ratelimit allows each key a burst of calls, then one more per interval.
package ratelimit

import (
	"sync"
	"time"
)

// Limiter is safe for concurrent use. The zero value is not usable; call New.
type Limiter struct {
	every time.Duration
	burst int
	now   func() time.Time

	mu sync.Mutex
	// full is when each key's allowance is back to a full burst (the GCRA "theoretical arrival time").
	full map[string]time.Time
}

// New allows burst calls at once per key, then one more every interval.
func New(burst int, every time.Duration) *Limiter {
	return &Limiter{every: every, burst: burst, now: time.Now, full: map[string]time.Time{}}
}

// Allow records a call for key if it's within the limit. If not, it returns how long until one is.
func (l *Limiter) Allow(key string) (ok bool, retryAfter time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	full := l.full[key]
	if full.Before(now) {
		full = now
	}
	if wait := full.Sub(now) - l.every*time.Duration(l.burst-1); wait > 0 {
		return false, wait
	}
	l.full[key] = full.Add(l.every)
	if len(l.full) > 1024 {
		l.forget(now)
	}
	return true, 0
}

// forget drops keys back at a full allowance, which is the same as never having been seen.
func (l *Limiter) forget(now time.Time) {
	for k, full := range l.full {
		if !full.After(now) {
			delete(l.full, k)
		}
	}
}
