// Package rgb implements the 5-tier conversation status RGB color engine:
//   - Priority 5: needs_you [230, 138, 0]
//   - Priority 4: blocked   [220, 38, 38]
//   - Priority 3: working   [37, 99, 235]
//   - Priority 2: unread    [16, 163, 127]
//   - Priority 1: idle      [36, 40, 48]
//   - Priority 0: unbound / offline / missing [0, 0, 0]
//
// Features brightness scaling (10..100), 800ms downgrade hold against transient
// idle flicker, 220ms [235, 242, 255] key-press flash, and single-LED calibration override.
package rgb

import (
	"sync"
	"time"
)

// Timing constants for anti-flicker downgrade hold and key acknowledgement flash.
const (
	DowngradeHold = 800 * time.Millisecond
	FlashDuration = 220 * time.Millisecond
)

// SlotStatus represents the derived attention/activity tier of a conversation slot.
type SlotStatus string

const (
	StatusNeedsYou SlotStatus = "needs_you"
	StatusBlocked  SlotStatus = "blocked"
	StatusWorking  SlotStatus = "working"
	StatusUnread   SlotStatus = "unread"
	StatusIdle     SlotStatus = "idle"
	StatusUnbound  SlotStatus = "unbound"
	StatusOffline  SlotStatus = "offline"
	StatusMissing  SlotStatus = "missing"
)

// Exact unscaled base RGB tuples.
var (
	ColorNeedsYou    = [3]uint8{230, 138, 0}
	ColorBlocked     = [3]uint8{220, 38, 38}
	ColorWorking     = [3]uint8{37, 99, 235}
	ColorUnread      = [3]uint8{16, 163, 127}
	ColorIdle        = [3]uint8{36, 40, 48}
	ColorOff         = [3]uint8{0, 0, 0}
	FlashColor       = [3]uint8{235, 242, 255}
	CalibrationColor = [3]uint8{235, 242, 255}
)

// Priority returns the 0..5 tier priority for anti-flicker comparison.
func Priority(st SlotStatus) int {
	switch st {
	case StatusNeedsYou:
		return 5
	case StatusBlocked:
		return 4
	case StatusWorking:
		return 3
	case StatusUnread:
		return 2
	case StatusIdle:
		return 1
	default:
		return 0
	}
}

// BaseColor returns the unscaled RGB tuple for a SlotStatus.
func BaseColor(st SlotStatus) [3]uint8 {
	switch st {
	case StatusNeedsYou:
		return ColorNeedsYou
	case StatusBlocked:
		return ColorBlocked
	case StatusWorking:
		return ColorWorking
	case StatusUnread:
		return ColorUnread
	case StatusIdle:
		return ColorIdle
	default:
		return ColorOff
	}
}

// ScaleBrightness scales an RGB tuple by brightness percentage (clamped 10..100).
// Non-zero input colors remain non-zero at minimum brightness 10%.
func ScaleBrightness(c [3]uint8, brightness int) [3]uint8 {
	if c == ColorOff {
		return ColorOff
	}
	if brightness < 10 {
		brightness = 10
	}
	if brightness > 100 {
		brightness = 100
	}
	var out [3]uint8
	for i := range 3 {
		if c[i] == 0 {
			continue
		}
		scaled := (int(c[i])*brightness + 50) / 100
		if scaled < 1 {
			scaled = 1
		}
		if scaled > 255 {
			scaled = 255
		}
		out[i] = uint8(scaled)
	}
	return out
}

type slotHold struct {
	displayed      SlotStatus
	pending        SlotStatus
	downgradeUntil time.Time
	flashUntil     time.Time
}

// EvalInput supplies the desired inputs for one RGB frame evaluation.
type EvalInput struct {
	Slots             [6]SlotStatus
	Enabled           bool
	Brightness        int
	CalibrationActive bool
	CalibrationStep   int // physical LED index 0..5 when CalibrationActive is true
}

// EvalOutput carries the computed 6 RGB colors and optional next wakeup delay
// when a flash or downgrade hold is currently pending expiration.
type EvalOutput struct {
	Colors           [6][3]uint8
	EffectiveStatus  [6]SlotStatus
	CalibrationFrame bool
	NextWake         time.Duration
}

// Engine maintains stateful downgrade-hold and key-flash timers across 6 slots.
type Engine struct {
	mu    sync.Mutex
	slots [6]slotHold
}

// New constructs a new 6-slot RGB state engine.
func New() *Engine {
	var e Engine
	for i := range 6 {
		e.slots[i] = slotHold{
			displayed: StatusUnbound,
			pending:   StatusUnbound,
		}
	}
	return &e
}

// TriggerFlash triggers a 220ms [235, 242, 255] visual press acknowledgement on slot 0..5.
func (e *Engine) TriggerFlash(slot int, now time.Time) {
	if slot < 0 || slot >= 6 {
		return
	}
	e.mu.Lock()
	e.slots[slot].flashUntil = now.Add(FlashDuration)
	e.mu.Unlock()
}

// Evaluate computes the current 6-LED colors at timestamp now and reports the shortest
// duration until a pending flash or 800ms downgrade hold expires (0 if steady-state).
func (e *Engine) Evaluate(in EvalInput, now time.Time) EvalOutput {
	e.mu.Lock()
	defer e.mu.Unlock()

	brightness := in.Brightness
	if brightness == 0 {
		brightness = 80
	}

	// Single-LED override during interactive 6-key RGB calibration:
	// outputs directly in physical LED order 0..5 so the active physical LED lights up.
	if in.CalibrationActive {
		var out EvalOutput
		out.CalibrationFrame = true
		if in.CalibrationStep >= 0 && in.CalibrationStep < 6 {
			out.Colors[in.CalibrationStep] = ScaleBrightness(CalibrationColor, brightness)
		}
		return out
	}

	var out EvalOutput
	var earliest time.Time

	trackWake := func(deadline time.Time) {
		if deadline.After(now) && (earliest.IsZero() || deadline.Before(earliest)) {
			earliest = deadline
		}
	}

	for i := range 6 {
		target := in.Slots[i]
		sh := &e.slots[i]

		targetPrio := Priority(target)
		dispPrio := Priority(sh.displayed)

		switch {
		// Immediate clear when user explicitly unbinds a slot.
		case target == StatusUnbound:
			sh.displayed = StatusUnbound
			sh.pending = StatusUnbound
			sh.downgradeUntil = time.Time{}

		// Immediate upgrade (or lateral update within the same priority tier).
		case targetPrio >= dispPrio:
			sh.displayed = target
			sh.pending = target
			sh.downgradeUntil = time.Time{}

		// Priority drop: hold previous higher-priority tier for 800ms before downgrading.
		default:
			if sh.downgradeUntil.IsZero() {
				sh.pending = target
				sh.downgradeUntil = now.Add(DowngradeHold)
			} else {
				sh.pending = target
			}
			if !now.Before(sh.downgradeUntil) {
				sh.displayed = sh.pending
				sh.downgradeUntil = time.Time{}
			} else {
				trackWake(sh.downgradeUntil)
			}
		}

		out.EffectiveStatus[i] = sh.displayed

		if !in.Enabled {
			out.Colors[i] = ColorOff
			continue
		}

		if !sh.flashUntil.IsZero() {
			if now.Before(sh.flashUntil) {
				out.Colors[i] = ScaleBrightness(FlashColor, brightness)
				trackWake(sh.flashUntil)
				continue
			}
			sh.flashUntil = time.Time{}
		}

		out.Colors[i] = ScaleBrightness(BaseColor(sh.displayed), brightness)
	}

	if !earliest.IsZero() {
		out.NextWake = earliest.Sub(now)
		if out.NextWake < time.Millisecond {
			out.NextWake = time.Millisecond
		}
	}
	return out
}
