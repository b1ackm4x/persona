package keymap

import (
	"encoding/json"
	"errors"
	"fmt"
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
	if !IsAllowedSettingsTarget("workbench") || !IsAllowedSettingsTarget("labs") || !IsAllowedSettingsTarget("interface-layout") || !IsAllowedSettingsTarget("background-ai") {
		t.Fatal("expected workbench, labs, interface-layout, and background-ai in AllowedSettingsTargets")
	}
	if IsAllowedSettingsTarget("about") {
		t.Fatal("legacy target \"about\" must not be in AllowedSettingsTargets")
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
	if !store.IsFresh() {
		t.Fatal("expected IsFresh()=true when keymap.json did not previously exist")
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

	// Valid "labs" target accepted; legacy "about" and unknown targets rejected.
	if _, err := store.SaveBinding(protocol.KeyACT12, KeyBinding{
		Tap: ActionSpec{Action: ActionNavSettings, Target: "labs"},
	}); err != nil {
		t.Fatalf("expected nav.settings target \"labs\" accepted, got %v", err)
	}
	if _, err := store.SaveBinding(protocol.KeyACT12, KeyBinding{
		Tap: ActionSpec{Action: ActionNavSettings, Target: "about"},
	}); !errors.Is(err, ErrInvalidSettingsTarget) {
		t.Fatalf("expected ErrInvalidSettingsTarget for \"about\", got %v", err)
	}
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
	if !store.IsFresh() {
		t.Fatal("expected IsFresh()=true when keymap.json did not previously exist")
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
	if reopened.IsFresh() {
		t.Fatal("expected IsFresh()=false when reopening existing keymap.json")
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

	// Replica and unknown/empty BLE firmware default to unverified; confirmed official firmware is verified.
	if store.EffectiveLightsVerified(true, protocol.FirmwareReplica0146) {
		t.Fatal("replica must default to EffectiveLightsVerified=false before calibration")
	}
	if store.EffectiveLightsVerified(false, "") {
		t.Fatal("BLE device with empty firmware version must report EffectiveLightsVerified=false before device.status")
	}
	if !store.EffectiveLightsVerified(false, protocol.FirmwareOfficial063) {
		t.Fatal("confirmed official 0.6.3 firmware must report EffectiveLightsVerified=true")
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
	if !store.EffectiveLightsVerified(true, protocol.FirmwareReplica0146) {
		t.Fatal("replica must report EffectiveLightsVerified=true after all 6 steps confirmed")
	}
	if !store.EffectiveLightsVerified(false, "") {
		t.Fatal("calibrated unit must report EffectiveLightsVerified=true even before device.status completes")
	}
	st, _, _ := store.Snapshot()
	wantMap := [6]int{5, 4, 3, 2, 1, 0}
	if st.Lights.LEDMap != wantMap {
		t.Fatalf("LEDMap = %v, want %v", st.Lights.LEDMap, wantMap)
	}
}

func TestBindingsCountCapOnImportAndSave(t *testing.T) {
	store, err := OpenStore(t.TempDir())
	if err != nil {
		t.Fatalf("OpenStore: %v", err)
	}

	makePayload := func(n int) []byte {
		st := DefaultState()
		st.Bindings = make(map[string]KeyBinding, n)
		for i := range n {
			key := fmt.Sprintf("KEY_%02d", i)
			st.Bindings[key] = KeyBinding{Tap: ActionSpec{Action: ActionNavPersona}}
		}
		raw, err := json.Marshal(st)
		if err != nil {
			t.Fatalf("Marshal: %v", err)
		}
		return raw
	}

	// Exactly 64 bindings succeeds.
	if _, err := store.ImportJSON(makePayload(MaxBindings)); err != nil {
		t.Fatalf("expected %d bindings accepted, got %v", MaxBindings, err)
	}

	// Adding a 65th distinct key via SaveBinding is rejected.
	if _, err := store.SaveBinding("KEY_EXTRA_65", KeyBinding{Tap: ActionSpec{Action: ActionNavJump}}); !errors.Is(err, ErrTooManyBindings) {
		t.Fatalf("expected ErrTooManyBindings on 65th SaveBinding, got %v", err)
	}

	// Importing 65 bindings is rejected.
	if _, err := store.ImportJSON(makePayload(MaxBindings + 1)); !errors.Is(err, ErrTooManyBindings) {
		t.Fatalf("expected ErrTooManyBindings on 65-entry ImportJSON, got %v", err)
	}
}

func TestClearAllSlotsAtomicPersistenceAndUndo(t *testing.T) {
	dir := t.TempDir()
	store, err := OpenStore(dir)
	if err != nil {
		t.Fatalf("OpenStore: %v", err)
	}

	// Mutate a key binding first so an undo snapshot exists; ClearAllSlots on already-empty
	// slots must be a no-op and must not clobber the existing undo snapshot.
	if changed, err := store.SaveBinding(protocol.KeyACT07, KeyBinding{
		Tap: ActionSpec{Action: ActionNavCommands},
	}); err != nil || !changed {
		t.Fatalf("SaveBinding: changed=%v err=%v", changed, err)
	}
	if err := store.ClearAllSlots(); err != nil {
		t.Fatalf("ClearAllSlots on empty slots: %v", err)
	}
	if restored, err := store.Undo(); err != nil || restored.Bindings[protocol.KeyACT07].Tap.Action != ActionNavPersona {
		t.Fatalf("no-op ClearAllSlots clobbered undo snapshot: restored=%+v err=%v", restored, err)
	}

	// Pin 3 distinct slots.
	if err := store.AssignSlot(0, "mac-studio", "sess-1", "Slot One", true); err != nil {
		t.Fatalf("AssignSlot(0): %v", err)
	}
	if err := store.AssignSlot(2, "mac-studio", "sess-3", "Slot Three", true); err != nil {
		t.Fatalf("AssignSlot(2): %v", err)
	}
	if err := store.AssignSlot(5, "linux-box", "sess-6", "Slot Six", true); err != nil {
		t.Fatalf("AssignSlot(5): %v", err)
	}

	// Atomically clear all slots.
	if err := store.ClearAllSlots(); err != nil {
		t.Fatalf("ClearAllSlots: %v", err)
	}
	st, canUndo, _ := store.Snapshot()
	if !canUndo {
		t.Fatal("expected canUndo=true after ClearAllSlots cleared pinned slots")
	}
	for i := range SlotCount {
		if st.Slots[i] != (SlotAssignment{Slot: i}) {
			t.Fatalf("expected slot %d cleared, got %+v", i, st.Slots[i])
		}
	}

	// Verify cleared state persisted to disk.
	reopened, err := OpenStore(dir)
	if err != nil {
		t.Fatalf("reopen store: %v", err)
	}
	reopenedSt, _, _ := reopened.Snapshot()
	for i := range SlotCount {
		if reopenedSt.Slots[i] != (SlotAssignment{Slot: i}) {
			t.Fatalf("expected persisted slot %d cleared, got %+v", i, reopenedSt.Slots[i])
		}
	}

	// Undo restores all 3 previously pinned slots atomically.
	undone, err := store.Undo()
	if err != nil {
		t.Fatalf("Undo after ClearAllSlots: %v", err)
	}
	if !undone.Slots[0].Pinned || undone.Slots[0].SessionID != "sess-1" ||
		!undone.Slots[2].Pinned || undone.Slots[2].SessionID != "sess-3" ||
		!undone.Slots[5].Pinned || undone.Slots[5].SessionID != "sess-6" {
		t.Fatalf("Undo failed to restore cleared slots: %+v", undone.Slots)
	}
}
