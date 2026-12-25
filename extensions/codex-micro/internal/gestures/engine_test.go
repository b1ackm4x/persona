package gestures

import (
	"sync"
	"testing"
	"time"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
)

type fakeClock struct {
	mu     sync.Mutex
	now    time.Time
	timers []*fakeTimer
}

type fakeTimer struct {
	clock   *fakeClock
	due     time.Time
	fn      func()
	stopped bool
	fired   bool
}

func (ft *fakeTimer) Stop() bool {
	ft.clock.mu.Lock()
	defer ft.clock.mu.Unlock()
	wasPending := !ft.stopped && !ft.fired
	ft.stopped = true
	return wasPending
}

func newFakeClock() *fakeClock {
	return &fakeClock{now: time.Date(2026, 12, 25, 4, 0, 0, 0, time.UTC)}
}

func (fc *fakeClock) Now() time.Time {
	fc.mu.Lock()
	defer fc.mu.Unlock()
	return fc.now
}

func (fc *fakeClock) AfterFunc(d time.Duration, fn func()) Timer {
	fc.mu.Lock()
	defer fc.mu.Unlock()
	ft := &fakeTimer{
		clock: fc,
		due:   fc.now.Add(d),
		fn:    fn,
	}
	fc.timers = append(fc.timers, ft)
	return ft
}

func (fc *fakeClock) Advance(d time.Duration) {
	target := fc.Now().Add(d)
	for {
		fc.mu.Lock()
		var next *fakeTimer
		for _, t := range fc.timers {
			if !t.stopped && !t.fired && !t.due.After(target) {
				if next == nil || t.due.Before(next.due) {
					next = t
				}
			}
		}
		if next == nil {
			fc.now = target
			fc.mu.Unlock()
			return
		}
		fc.now = next.due
		next.fired = true
		fn := next.fn
		fc.mu.Unlock()
		fn()
	}
}

func TestTapOnlyFiresAtZeroLatency(t *testing.T) {
	clk := newFakeClock()
	var got []EmittedGesture
	eng := New(func(key string) BindingProfile {
		return BindingProfile{Tap: "nav.jump"}
	}, func(g EmittedGesture) {
		got = append(got, g)
	}, WithClock(clk.Now), WithAfterFunc(clk.AfterFunc))

	t0 := clk.Now()
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyACT07, Act: protocol.ActPress})
	if len(got) != 1 || got[0].Gesture != GestureTap || got[0].ActionID != "nav.jump" || !got[0].At.Equal(t0) {
		t.Fatalf("expected immediate 0ms tap on press, got %+v", got)
	}

	// Repeat and release must be suppressed.
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyACT07, Act: protocol.ActHoldRepeat})
	clk.Advance(500 * time.Millisecond)
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyACT07, Act: protocol.ActRelease})
	if len(got) != 1 {
		t.Fatalf("expected repeat and release suppressed, got %+v", got)
	}
}

func TestOptimisticPreviewAndDoubleUpgradeWithin240ms(t *testing.T) {
	clk := newFakeClock()
	var got []EmittedGesture
	eng := New(func(key string) BindingProfile {
		return BindingProfile{Tap: "slot.preview", Double: "slot.open"}
	}, func(g EmittedGesture) {
		got = append(got, g)
	}, WithClock(clk.Now), WithAfterFunc(clk.AfterFunc))

	// First press -> immediate 0ms optimistic slot.preview.
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyAG00, Act: protocol.ActPress})
	if len(got) != 1 || got[0].ActionID != "slot.preview" || !got[0].Optimistic {
		t.Fatalf("expected 0ms optimistic slot.preview, got %+v", got)
	}
	clk.Advance(60 * time.Millisecond)
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyAG00, Act: protocol.ActRelease})

	// Second press at 160ms (within 240ms) -> upgrades to slot.open without re-triggering preview.
	clk.Advance(100 * time.Millisecond)
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyAG00, Act: protocol.ActPress})
	if len(got) != 2 || got[1].Gesture != GestureDouble || got[1].ActionID != "slot.open" || !got[1].UpgradedFromTap {
		t.Fatalf("expected upgraded slot.open on second press within 240ms, got %+v", got)
	}
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyAG00, Act: protocol.ActRelease})

	// After window expiry (>240ms), another press starts a fresh preview.
	clk.Advance(300 * time.Millisecond)
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyAG00, Act: protocol.ActPress})
	if len(got) != 3 || got[2].ActionID != "slot.preview" {
		t.Fatalf("expected fresh slot.preview after double window, got %+v", got)
	}
}

func TestHoldFiresOnceAt400msAndSuppressesRepeats(t *testing.T) {
	clk := newFakeClock()
	var got []EmittedGesture
	eng := New(func(key string) BindingProfile {
		return BindingProfile{Tap: "attention.next_global", Hold: "attention.next_bound"}
	}, func(g EmittedGesture) {
		got = append(got, g)
	}, WithClock(clk.Now), WithAfterFunc(clk.AfterFunc))

	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyACT06, Act: protocol.ActPress})
	clk.Advance(200 * time.Millisecond)
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyACT06, Act: protocol.ActHoldRepeat})
	if len(got) != 0 {
		t.Fatalf("must not fire before 400ms: %+v", got)
	}

	clk.Advance(200 * time.Millisecond) // t = 400ms
	if len(got) != 1 || got[0].Gesture != GestureHold || got[0].ActionID != "attention.next_bound" {
		t.Fatalf("expected hold fired once at 400ms, got %+v", got)
	}

	// Further firmware act=2 repeats and act=0 release must be suppressed.
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyACT06, Act: protocol.ActHoldRepeat})
	clk.Advance(150 * time.Millisecond)
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyACT06, Act: protocol.ActRelease})
	if len(got) != 1 {
		t.Fatalf("expected repeats and release suppressed after hold, got %+v", got)
	}

	// Short tap (<400ms) on the same hold-capable key fires tap on release.
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyACT06, Act: protocol.ActPress})
	clk.Advance(120 * time.Millisecond)
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyACT06, Act: protocol.ActRelease})
	clk.Advance(500 * time.Millisecond)
	if len(got) != 2 || got[1].Gesture != GestureTap || got[1].ActionID != "attention.next_global" {
		t.Fatalf("expected short press+release to emit tap, got %+v", got)
	}
}

func TestRotaryEncoderTicksFireImmediately(t *testing.T) {
	clk := newFakeClock()
	var got []EmittedGesture
	eng := New(func(key string) BindingProfile {
		switch key {
		case protocol.KeyENCCW:
			return BindingProfile{Tap: "nav.next_row"}
		case protocol.KeyENCCCW:
			return BindingProfile{Tap: "nav.prev_row"}
		case protocol.KeyENCCLK:
			return BindingProfile{Tap: "nav.jump"}
		default:
			return BindingProfile{}
		}
	}, func(g EmittedGesture) {
		got = append(got, g)
	}, WithClock(clk.Now), WithAfterFunc(clk.AfterFunc))

	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyENCCW, Act: protocol.ActPress})
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyENCCCW, Act: protocol.ActPress})
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyENCCLK, Act: protocol.ActPress})
	eng.HandleKey(protocol.KeyEvent{K: protocol.KeyENCCLK, Act: protocol.ActRelease})

	if len(got) != 3 || got[0].ActionID != "nav.next_row" || got[1].ActionID != "nav.prev_row" || got[2].ActionID != "nav.jump" {
		t.Fatalf("unexpected rotary encoder gestures: %+v", got)
	}
}
