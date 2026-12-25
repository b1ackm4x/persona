package rgb

import (
	"testing"
	"time"
)

func TestFiveTierPrioritiesAndExactBaseColors(t *testing.T) {
	if BaseColor(StatusNeedsYou) != [3]uint8{230, 138, 0} ||
		BaseColor(StatusBlocked) != [3]uint8{220, 38, 38} ||
		BaseColor(StatusWorking) != [3]uint8{37, 99, 235} ||
		BaseColor(StatusUnread) != [3]uint8{16, 163, 127} ||
		BaseColor(StatusIdle) != [3]uint8{36, 40, 48} ||
		BaseColor(StatusUnbound) != [3]uint8{0, 0, 0} ||
		BaseColor(StatusOffline) != [3]uint8{0, 0, 0} ||
		BaseColor(StatusMissing) != [3]uint8{0, 0, 0} {
		t.Fatal("base RGB color table mismatch")
	}

	if !(Priority(StatusNeedsYou) > Priority(StatusBlocked) &&
		Priority(StatusBlocked) > Priority(StatusWorking) &&
		Priority(StatusWorking) > Priority(StatusUnread) &&
		Priority(StatusUnread) > Priority(StatusIdle) &&
		Priority(StatusIdle) > Priority(StatusUnbound)) {
		t.Fatal("5-tier priority ordering violated")
	}
}

func TestDowngradeHoldKeyFlashAndCalibrationOverride(t *testing.T) {
	eng := New()
	now := time.Date(2026, 12, 25, 4, 0, 0, 0, time.UTC)

	// 1. Initial working state at 100% brightness.
	out := eng.Evaluate(EvalInput{
		Slots:      [6]SlotStatus{StatusWorking, StatusNeedsYou, StatusBlocked, StatusUnread, StatusIdle, StatusUnbound},
		Enabled:    true,
		Brightness: 100,
	}, now)
	if out.Colors[0] != ColorWorking || out.Colors[1] != ColorNeedsYou || out.Colors[5] != ColorOff {
		t.Fatalf("unexpected initial colors: %+v", out.Colors)
	}

	// 2. Transient drop working -> idle on slot 0 must hold working color for 800ms from dropAt.
	dropAt := now.Add(400 * time.Millisecond)
	outHold := eng.Evaluate(EvalInput{
		Slots:      [6]SlotStatus{StatusIdle, StatusNeedsYou, StatusBlocked, StatusUnread, StatusIdle, StatusUnbound},
		Enabled:    true,
		Brightness: 100,
	}, dropAt)
	if outHold.Colors[0] != ColorWorking || outHold.NextWake <= 0 {
		t.Fatalf("expected working color held at dropAt (+400ms), got %+v (wake=%v)", outHold.Colors[0], outHold.NextWake)
	}

	outStillHeld := eng.Evaluate(EvalInput{
		Slots:      [6]SlotStatus{StatusIdle, StatusNeedsYou, StatusBlocked, StatusUnread, StatusIdle, StatusUnbound},
		Enabled:    true,
		Brightness: 100,
	}, dropAt.Add(DowngradeHold-time.Millisecond))
	if outStillHeld.Colors[0] != ColorWorking || outStillHeld.NextWake <= 0 {
		t.Fatalf("expected working color still held 1ms before DowngradeHold, got %+v (wake=%v)", outStillHeld.Colors[0], outStillHeld.NextWake)
	}

	// At dropAt + 800ms, downgrade completes to idle.
	outDropped := eng.Evaluate(EvalInput{
		Slots:      [6]SlotStatus{StatusIdle, StatusNeedsYou, StatusBlocked, StatusUnread, StatusIdle, StatusUnbound},
		Enabled:    true,
		Brightness: 100,
	}, dropAt.Add(DowngradeHold))
	if outDropped.Colors[0] != ColorIdle {
		t.Fatalf("expected downgrade to idle at dropAt+800ms, got %+v", outDropped.Colors[0])
	}

	// 3. Key press flash overrides slot 0 with [235, 242, 255] for 220ms.
	flashStart := dropAt.Add(DowngradeHold + 200*time.Millisecond)
	eng.TriggerFlash(0, flashStart)
	outFlash := eng.Evaluate(EvalInput{
		Slots:      [6]SlotStatus{StatusIdle},
		Enabled:    true,
		Brightness: 100,
	}, flashStart.Add(100*time.Millisecond))
	if outFlash.Colors[0] != FlashColor {
		t.Fatalf("expected flash color %v, got %v", FlashColor, outFlash.Colors[0])
	}
	outAfterFlash := eng.Evaluate(EvalInput{
		Slots:      [6]SlotStatus{StatusIdle},
		Enabled:    true,
		Brightness: 100,
	}, flashStart.Add(FlashDuration))
	if outAfterFlash.Colors[0] != ColorIdle {
		t.Fatalf("expected idle color restored after 220ms flash, got %v", outAfterFlash.Colors[0])
	}

	// 4. Single-LED calibration override lights only physical step 3.
	outCal := eng.Evaluate(EvalInput{
		Slots:             [6]SlotStatus{StatusNeedsYou, StatusNeedsYou, StatusNeedsYou, StatusNeedsYou, StatusNeedsYou, StatusNeedsYou},
		Enabled:           false, // Calibration lights active LED even before normal lights are enabled/verified!
		Brightness:        100,
		CalibrationActive: true,
		CalibrationStep:   3,
	}, flashStart.Add(time.Second))
	for i := range 6 {
		if i == 3 && outCal.Colors[i] != CalibrationColor {
			t.Fatalf("calibration step 3 not lit: %v", outCal.Colors)
		}
		if i != 3 && outCal.Colors[i] != ColorOff {
			t.Fatalf("non-target LED %d lit during calibration: %v", i, outCal.Colors)
		}
	}
}
