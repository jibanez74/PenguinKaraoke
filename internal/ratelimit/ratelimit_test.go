package ratelimit

import (
	"strconv"
	"testing"
	"time"
)

func clocked(burst int, every time.Duration) (*Limiter, func(time.Duration)) {
	t := time.Date(2026, 12, 28, 20, 0, 0, 0, time.UTC)
	l := New(burst, every)
	l.now = func() time.Time { return t }
	return l, func(d time.Duration) { t = t.Add(d) }
}

func TestBurstThenSteadyRate(t *testing.T) {
	l, tick := clocked(3, 10*time.Second)
	for i := range 3 {
		if ok, _ := l.Allow("jose"); !ok {
			t.Fatalf("call %d of the burst refused", i+1)
		}
	}
	if ok, wait := l.Allow("jose"); ok || wait != 10*time.Second {
		t.Fatalf("4th call: ok=%v wait=%v, want refused for 10s", ok, wait)
	}
	tick(4 * time.Second)
	if ok, wait := l.Allow("jose"); ok || wait != 6*time.Second {
		t.Fatalf("4s later: ok=%v wait=%v, want refused for 6s more", ok, wait)
	}
	tick(6 * time.Second)
	if ok, _ := l.Allow("jose"); !ok {
		t.Fatal("one call per interval should be allowed")
	}
	if ok, _ := l.Allow("jose"); ok {
		t.Fatal("refused calls must not build up allowance")
	}
	tick(time.Hour)
	for i := range 3 {
		if ok, _ := l.Allow("jose"); !ok {
			t.Fatalf("after a long rest, call %d of a full burst refused", i+1)
		}
	}
}

func TestKeysAreSeparate(t *testing.T) {
	l, _ := clocked(1, time.Minute)
	if ok, _ := l.Allow("jose"); !ok {
		t.Fatal("jose refused")
	}
	if ok, _ := l.Allow("raissa"); !ok {
		t.Fatal("raissa refused because of jose")
	}
	if ok, _ := l.Allow("jose"); ok {
		t.Fatal("jose allowed twice")
	}
}

func TestForgetsIdleKeys(t *testing.T) {
	l, tick := clocked(1, time.Second)
	for i := range 1025 {
		l.Allow(strconv.Itoa(i))
	}
	tick(2 * time.Second)
	l.Allow("one more")
	if len(l.full) != 1 {
		t.Fatalf("%d keys kept, want only the one still waiting", len(l.full))
	}
}
