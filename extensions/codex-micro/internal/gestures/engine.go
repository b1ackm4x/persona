// Package gestures implements the zero-latency gesture recognizer for Codex Micro:
//   - Tap-only keys fire immediately on press (0ms latency) and suppress release.
//   - Default conversation keys (tap="slot.preview", double="slot.open", no hold)
//     fire optimistic slot.preview at 0ms on first press and upgrade to slot.open
//     if pressed again within DoubleWindow (240ms) without re-triggering preview.
//   - Hold keys fire once at HoldDuration (400ms) and suppress firmware act=2 repeats
//     and act=0 release.
//   - Rotary encoder inputs fire immediately on tick/press.
package gestures

import (
	"sync"
	"time"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
)

// Timing constants for multi-press and hold detection.
const (
	DoubleWindow = 240 * time.Millisecond
	HoldDuration = 400 * time.Millisecond
)

// GestureKind identifies a recognized physical gesture.
type GestureKind string

const (
	GestureTap    GestureKind = "tap"
	GestureDouble GestureKind = "double"
	GestureHold   GestureKind = "hold"
)

// BindingProfile summarizes which gesture slots are bound on a physical key.
type BindingProfile struct {
	Tap    string `json:"tap,omitempty"`
	Double string `json:"double,omitempty"`
	Hold   string `json:"hold,omitempty"`
}

// LookupFunc returns the current BindingProfile for a physical key code.
type LookupFunc func(key string) BindingProfile

// EmittedGesture is a recognized gesture ready for action dispatch.
type EmittedGesture struct {
	Key             string      `json:"key"`
	Gesture         GestureKind `json:"gesture"`
	ActionID        string      `json:"action_id"`
	Optimistic      bool        `json:"optimistic,omitempty"`
	UpgradedFromTap bool        `json:"upgraded_from_tap,omitempty"`
	At              time.Time   `json:"at"`
}

// Timer abstracts a cancellable one-shot timer for deterministic testing.
type Timer interface {
	Stop() bool
}

// AfterFunc schedules fn after d and returns its Timer handle.
type AfterFunc func(d time.Duration, fn func()) Timer

type stdTimer struct{ t *time.Timer }

func (s stdTimer) Stop() bool { return s.t.Stop() }

func defaultAfterFunc(d time.Duration, fn func()) Timer {
	return stdTimer{t: time.AfterFunc(d, fn)}
}

type keyState struct {
	down                 bool
	holdFired            bool
	consumed             bool
	firstPressAt         time.Time
	optimisticWindowOpen bool
	waitingSecondTap     bool
	pendingTapAction     string
	doubleTimer          Timer
	holdTimer            Timer
	token                uint64
}

// Engine tracks per-key gesture state and emits recognized gestures via callback.
type Engine struct {
	mu        sync.Mutex
	lookup    LookupFunc
	onEmit    func(EmittedGesture)
	now       func() time.Time
	afterFunc AfterFunc
	keys      map[string]*keyState
}

// Option customizes an Engine's clock or timer factory.
type Option func(*Engine)

// WithClock overrides time.Now for deterministic unit tests.
func WithClock(now func() time.Time) Option {
	return func(e *Engine) {
		if now != nil {
			e.now = now
		}
	}
}

// WithAfterFunc overrides time.AfterFunc for deterministic unit tests.
func WithAfterFunc(af AfterFunc) Option {
	return func(e *Engine) {
		if af != nil {
			e.afterFunc = af
		}
	}
}

// New constructs a gesture Engine.
func New(lookup LookupFunc, onEmit func(EmittedGesture), opts ...Option) *Engine {
	e := &Engine{
		lookup:    lookup,
		onEmit:    onEmit,
		now:       time.Now,
		afterFunc: defaultAfterFunc,
		keys:      make(map[string]*keyState),
	}
	for _, opt := range opts {
		if opt != nil {
			opt(e)
		}
	}
	return e
}

// Reset cancels all pending timers and clears per-key state (e.g. on device disconnect).
func (e *Engine) Reset() {
	e.mu.Lock()
	for _, st := range e.keys {
		st.token++
		if st.doubleTimer != nil {
			st.doubleTimer.Stop()
			st.doubleTimer = nil
		}
		if st.holdTimer != nil {
			st.holdTimer.Stop()
			st.holdTimer = nil
		}
	}
	clear(e.keys)
	e.mu.Unlock()
}

// HandleKey processes one raw key transition (act=1 press, act=2 repeat, act=0 release)
// and synchronously invokes onEmit for immediate gestures.
func (e *Engine) HandleKey(ev protocol.KeyEvent) {
	if ev.K == "" {
		return
	}
	var profile BindingProfile
	if e.lookup != nil {
		profile = e.lookup(ev.K)
	}

	var emitted []EmittedGesture
	e.mu.Lock()
	now := e.now()
	st := e.stateFor(ev.K)

	switch {
	// 1. Rotary pulse ticks (ENC_CW, ENC_CCW) fire immediately on press.
	case protocol.IsPulseKey(ev.K):
		if ev.Act == protocol.ActPress && profile.Tap != "" {
			emitted = append(emitted, EmittedGesture{
				Key:      ev.K,
				Gesture:  GestureTap,
				ActionID: profile.Tap,
				At:       now,
			})
		}

	// 2. Unbound key: track down/up cleanly without timers.
	case profile.Tap == "" && profile.Double == "" && profile.Hold == "":
		if ev.Act == protocol.ActPress {
			st.down = true
		} else if ev.Act == protocol.ActRelease {
			st.down = false
		}

	// 3. Tap-only key (no double and no hold): 0ms press dispatch, suppress repeat & release.
	case profile.Tap != "" && profile.Double == "" && profile.Hold == "":
		switch ev.Act {
		case protocol.ActPress:
			if !st.down {
				st.down = true
				emitted = append(emitted, EmittedGesture{
					Key:      ev.K,
					Gesture:  GestureTap,
					ActionID: profile.Tap,
					At:       now,
				})
			}
		case protocol.ActRelease:
			st.down = false
		}

	// 4. Optimistic conversation slot key (tap="slot.preview", double!= "", no hold):
	//    0ms optimistic preview on first press, clean upgrade to double within 240ms.
	case profile.Tap == "slot.preview" && profile.Double != "" && profile.Hold == "":
		switch ev.Act {
		case protocol.ActPress:
			if st.down {
				break
			}
			st.down = true
			if st.optimisticWindowOpen && now.Sub(st.firstPressAt) <= DoubleWindow {
				st.token++
				st.optimisticWindowOpen = false
				if st.doubleTimer != nil {
					st.doubleTimer.Stop()
					st.doubleTimer = nil
				}
				emitted = append(emitted, EmittedGesture{
					Key:             ev.K,
					Gesture:         GestureDouble,
					ActionID:        profile.Double,
					UpgradedFromTap: true,
					At:              now,
				})
				break
			}
			st.token++
			tok := st.token
			st.firstPressAt = now
			st.optimisticWindowOpen = true
			if st.doubleTimer != nil {
				st.doubleTimer.Stop()
			}
			keyCode := ev.K
			st.doubleTimer = e.afterFunc(DoubleWindow, func() {
				e.expireOptimisticWindow(keyCode, tok)
			})
			emitted = append(emitted, EmittedGesture{
				Key:        ev.K,
				Gesture:    GestureTap,
				ActionID:   profile.Tap,
				Optimistic: true,
				At:         now,
			})
		case protocol.ActRelease:
			st.down = false
		}

	// 5. General multi-gesture key (hold-enabled and/or non-optimistic double-tap).
	default:
		switch ev.Act {
		case protocol.ActPress:
			if st.down {
				break
			}
			st.down = true
			st.holdFired = false

			if st.waitingSecondTap && profile.Double != "" && now.Sub(st.firstPressAt) <= DoubleWindow {
				st.token++
				st.waitingSecondTap = false
				st.pendingTapAction = ""
				st.consumed = true
				if st.doubleTimer != nil {
					st.doubleTimer.Stop()
					st.doubleTimer = nil
				}
				if st.holdTimer != nil {
					st.holdTimer.Stop()
					st.holdTimer = nil
				}
				emitted = append(emitted, EmittedGesture{
					Key:      ev.K,
					Gesture:  GestureDouble,
					ActionID: profile.Double,
					At:       now,
				})
				break
			}

			st.consumed = false
			st.waitingSecondTap = false
			st.pendingTapAction = ""
			st.firstPressAt = now
			st.token++
			tok := st.token

			if st.holdTimer != nil {
				st.holdTimer.Stop()
				st.holdTimer = nil
			}
			if profile.Hold != "" {
				keyCode := ev.K
				holdAction := profile.Hold
				st.holdTimer = e.afterFunc(HoldDuration, func() {
					e.fireHold(keyCode, tok, holdAction)
				})
			}

		case protocol.ActHoldRepeat:
			// Firmware act=2 repeats are always suppressed; hold fires once via HoldDuration timer.

		case protocol.ActRelease:
			if !st.down {
				break
			}
			st.down = false
			if st.holdTimer != nil {
				st.holdTimer.Stop()
				st.holdTimer = nil
			}
			if st.holdFired || st.consumed {
				st.consumed = false
				break
			}

			if profile.Double != "" {
				rem := DoubleWindow - now.Sub(st.firstPressAt)
				if rem <= 0 {
					if profile.Tap != "" {
						emitted = append(emitted, EmittedGesture{
							Key:      ev.K,
							Gesture:  GestureTap,
							ActionID: profile.Tap,
							At:       now,
						})
					}
					break
				}
				st.token++
				tok := st.token
				st.waitingSecondTap = true
				st.pendingTapAction = profile.Tap
				keyCode := ev.K
				if st.doubleTimer != nil {
					st.doubleTimer.Stop()
				}
				st.doubleTimer = e.afterFunc(rem, func() {
					e.fireDeferredTap(keyCode, tok)
				})
				break
			}

			if profile.Tap != "" {
				emitted = append(emitted, EmittedGesture{
					Key:      ev.K,
					Gesture:  GestureTap,
					ActionID: profile.Tap,
					At:       now,
				})
			}
		}
	}
	e.mu.Unlock()

	if e.onEmit != nil {
		for _, g := range emitted {
			e.onEmit(g)
		}
	}
}

func (e *Engine) stateFor(key string) *keyState {
	st, ok := e.keys[key]
	if !ok {
		st = &keyState{}
		e.keys[key] = st
	}
	return st
}

func (e *Engine) expireOptimisticWindow(key string, token uint64) {
	e.mu.Lock()
	if st, ok := e.keys[key]; ok && st.token == token {
		st.optimisticWindowOpen = false
		st.doubleTimer = nil
	}
	e.mu.Unlock()
}

func (e *Engine) fireHold(key string, token uint64, actionID string) {
	var emit *EmittedGesture
	e.mu.Lock()
	if st, ok := e.keys[key]; ok && st.token == token && st.down && !st.holdFired && !st.consumed {
		st.holdFired = true
		st.waitingSecondTap = false
		st.pendingTapAction = ""
		st.holdTimer = nil
		g := EmittedGesture{
			Key:      key,
			Gesture:  GestureHold,
			ActionID: actionID,
			At:       e.now(),
		}
		emit = &g
	}
	e.mu.Unlock()
	if emit != nil && e.onEmit != nil {
		e.onEmit(*emit)
	}
}

func (e *Engine) fireDeferredTap(key string, token uint64) {
	var emit *EmittedGesture
	e.mu.Lock()
	if st, ok := e.keys[key]; ok && st.token == token && st.waitingSecondTap {
		st.waitingSecondTap = false
		st.doubleTimer = nil
		act := st.pendingTapAction
		st.pendingTapAction = ""
		if act != "" {
			g := EmittedGesture{
				Key:      key,
				Gesture:  GestureTap,
				ActionID: act,
				At:       e.now(),
			}
			emit = &g
		}
	}
	e.mu.Unlock()
	if emit != nil && e.onEmit != nil {
		e.onEmit(*emit)
	}
}
