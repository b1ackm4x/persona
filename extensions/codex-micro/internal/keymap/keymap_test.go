package keymap

import (
	"errors"
	"testing"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
)

func TestAllowlistsAndForbiddenActionBan(t *testing.T) {
	if len(SafeActionsCatalog) != 18 {
		t.Fatalf("expected exactly 18 safe read-only actions, got %d", len(SafeActionsCatalog))
	}
	if len(AllowedSettingsTargets) != 20 {
		t.Fatalf("expected 20 settings targets (19 Settings v2 + workbench), got %d", len(AllowedSettingsTargets))
	}
	if !IsAllowedSettingsTarget("workbench") || !IsAllowedSettingsTarget("interface-layout") || !IsAllowedSettingsTarget("background-ai") {
		t.Fatal("expected workbench, interface-layout, and background-ai in AllowedSettingsTargets")
	}

	bannedSamples := map[string]string{
		"card.approve":         ForbiddenApproveOrAnswerCard,
		"interaction.answer":   ForbiddenApproveOrAnswerCard,
		"message.send":         ForbiddenSendMessageOrSubmitDraft,
		"draft.submit":         ForbiddenSendMessageOrSubmitDraft,
		"conv.delete":          ForbiddenDeleteOrArchiveConversation,
		"conversation.archive": ForbiddenDeleteOrArchiveConversation,
		"agent.permission":     ForbiddenChangePermissionMode,
		"mode.bypass":          ForbiddenChangePermissionMode,
		"dom.keyboard_event":   ForbiddenSynthesizeKeyboardEvent,
		"input.synthesize":     ForbiddenSynthesizeKeyboardEvent,
	}

	dir := t.TempDir()
	store, err := OpenStore(dir)
	if err != nil {
		t.Fatalf("OpenStore: %v", err)
	}

	for actionID, wantCat := range bannedSamples {
		_, saveErr := store.SaveBinding(protocol.KeyACT07, KeyBinding{
			Tap: ActionSpec{Action: actionID},
		})
		var fb *ForbiddenActionError
		if !errors.As(saveErr, &fb) || fb.Category != wantCat {
			t.Fatalf("action %q: want ForbiddenActionError(%s), got %v", actionID, wantCat, saveErr)
		}
	}

	// Invalid settings target rejected.
	if _, err := store.SaveBinding(protocol.KeyACT12, KeyBinding{
		Tap: ActionSpec{Action: ActionNavSettings, Target: "nonexistent-tab"},
	}); !errors.Is(err, ErrInvalidSettingsTarget) {
		t.Fatalf("expected ErrInvalidSettingsTarget, got %v", err)
	}
}

func TestPersistenceUndoNoOpGuardAndImportExport(t *testing.T) {
	dir := t.TempDir()
	store, err := OpenStore(dir)
	if err != nil {
		t.Fatalf("OpenStore: %v", err)
	}

	// 1. Mutate ACT07 so an undo snapshot exists.
	changed, err := store.SaveBinding(protocol.KeyACT07, KeyBinding{
		Tap: ActionSpec{Action: ActionNavCommands},
	})
	if err != nil || !changed {
		t.Fatalf("SaveBinding changed=%v err=%v", changed, err)
	}

	// 2. Bulk ApplyAllSlotMode with already-matching preview_open MUST be a no-op
	//    so the ACT07 undo snapshot is NOT clobbered!
	noopChanged, err := store.ApplyAllSlotMode(SlotModePreviewOpen)
	if err != nil || noopChanged {
		t.Fatalf("expected no-op ApplyAllSlotMode(preview_open), got changed=%v err=%v", noopChanged, err)
	}

	// 3. Undo must restore ACT07 back to nav.persona!
	restored, err := store.Undo()
	if err != nil {
		t.Fatalf("Undo: %v", err)
	}
	if got := restored.Bindings[protocol.KeyACT07].Tap.Action; got != ActionNavPersona {
		t.Fatalf("expected ACT07 restored to %q, got %q", ActionNavPersona, got)
	}

	// 4. Bulk ApplyAllSlotMode(direct_open) mutates all 6 slots and persists across reopen.
	changed, err = store.ApplyAllSlotMode(SlotModeDirectOpen)
	if err != nil || !changed {
		t.Fatalf("ApplyAllSlotMode(direct_open): changed=%v err=%v", changed, err)
	}
	if err := store.AssignSlot(0, "mac-studio", "sess-alpha", "Release triage", true); err != nil {
		t.Fatalf("AssignSlot: %v", err)
	}

	reopened, err := OpenStore(dir)
	if err != nil {
		t.Fatalf("reopen store: %v", err)
	}
	st, _, _ := reopened.Snapshot()
	if mode := st.Bindings[protocol.KeyAG00].InferSlotMode(0); mode != SlotModeDirectOpen {
		t.Fatalf("expected persisted direct_open mode, got %s", mode)
	}
	if st.Slots[0].MachineID != "mac-studio" || st.Slots[0].SessionID != "sess-alpha" {
		t.Fatalf("expected persisted slot 0 assignment, got %+v", st.Slots[0])
	}

	// 5. Export + Import round-trip.
	exported, err := reopened.ExportJSON()
	if err != nil {
		t.Fatalf("ExportJSON: %v", err)
	}
	if _, err := reopened.ApplyPreset(PresetNavigation); err != nil {
		t.Fatalf("ApplyPreset: %v", err)
	}
	impChanged, err := reopened.ImportJSON(exported)
	if err != nil || !impChanged {
		t.Fatalf("ImportJSON: changed=%v err=%v", impChanged, err)
	}
}

func TestSixKeyRGBCalibrationStateMachine(t *testing.T) {
	store, err := OpenStore(t.TempDir())
	if err != nil {
		t.Fatalf("OpenStore: %v", err)
	}

	// Replica defaults to unverified; official defaults to verified.
	if store.EffectiveLightsVerified(true) {
		t.Fatal("replica must default to EffectiveLightsVerified=false before calibration")
	}
	if !store.EffectiveLightsVerified(false) {
		t.Fatal("official firmware must report EffectiveLightsVerified=true")
	}

	cal := store.StartCalibration()
	if !cal.Active || cal.Step != 0 {
		t.Fatalf("unexpected initial calibration state: %+v", cal)
	}

	// Reversed physical LED wiring: physical 0->slot 5, 1->slot 4, 2->slot 3, ...
	slot5, slot4, slot3 := 5, 4, 3
	if cal, err = store.AdvanceCalibration(&slot5, protocol.FirmwareReplica0146); err != nil || cal.CompletedSteps != 1 {
		t.Fatalf("step 0: cal=%+v err=%v", cal, err)
	}
	if cal, err = store.AdvanceCalibration(&slot4, protocol.FirmwareReplica0146); err != nil || cal.CompletedSteps != 2 {
		t.Fatalf("step 1: cal=%+v err=%v", cal, err)
	}
	if cal, err = store.AdvanceCalibration(&slot3, protocol.FirmwareReplica0146); err != nil || cal.CompletedSteps != 3 {
		t.Fatalf("step 2: cal=%+v err=%v", cal, err)
	}

	// Retry step 1 without losing confirmed steps 0 and 2!
	step1 := 1
	cal, err = store.RetryCalibrationStep(&step1)
	if err != nil {
		t.Fatalf("RetryCalibrationStep: %v", err)
	}
	if !cal.Confirmed[0] || cal.Confirmed[1] || !cal.Confirmed[2] || cal.CompletedSteps != 2 || cal.Step != 1 {
		t.Fatalf("retry step 1 must preserve steps 0 and 2: %+v", cal)
	}

	// Re-confirm step 1 and complete remaining steps 3, 4, 5.
	for _, logical := range []int{4, 2, 1, 0} {
		l := logical
		cal, err = store.AdvanceCalibration(&l, protocol.FirmwareReplica0146)
		if err != nil {
			t.Fatalf("advance logical=%d: %v", l, err)
		}
	}
	if cal.Active || cal.CompletedSteps != 6 {
		t.Fatalf("expected calibration completed after 6 steps, got %+v", cal)
	}
	if !store.EffectiveLightsVerified(true) {
		t.Fatal("replica must report EffectiveLightsVerified=true after all 6 steps confirmed")
	}
	st, _, _ := store.Snapshot()
	wantMap := [6]int{5, 4, 3, 2, 1, 0}
	if st.Lights.LEDMap != wantMap {
		t.Fatalf("LEDMap = %v, want %v", st.Lights.LEDMap, wantMap)
	}
}
