package hubapp

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/nwverse/persona/sdk/go/ext"
	"github.com/nwverse/persona/sdk/go/wire"
)

func TestAssignSlotClearAllMutualExclusionUnknownFieldsAndUndo(t *testing.T) {
	hub := &mockBroadcaster{}
	ctrl, err := NewController(Options{
		ExtensionID: "codex-micro",
		Version:     "0.1.0",
		DataDir:     t.TempDir(),
		Locale:      "en",
		Config:      ManifestConfig{Machines: []string{"mac-studio"}},
		Hub:         hub,
	})
	if err != nil {
		t.Fatalf("NewController: %v", err)
	}

	dispatch := func(action, paramsJSON string) (*wire.UIBundleActionResult, error) {
		return ctrl.DispatchUIAction(context.Background(), &ext.UIRequest{
			UIParams: wire.UIParams{
				Contribution: "codex-micro",
				Action:       action,
				Params:       wire.WebBundleValue(paramsJSON),
			},
		})
	}

	// Pin multiple slots via single-slot ActionAssignSlot.
	for _, raw := range []string{
		`{"slot":0,"machine_id":"mac-studio","session_id":"sess-a","title":"Alpha","pinned":true}`,
		`{"slot":2,"machine_id":"mac-studio","session_id":"sess-b","title":"Beta","pinned":true}`,
		`{"slot":4,"machine_id":"mac-studio","session_id":"sess-c","title":"Gamma","pinned":true}`,
	} {
		if _, err := dispatch(ActionAssignSlot, raw); err != nil {
			t.Fatalf("assign_slot(%s): %v", raw, err)
		}
	}

	// Reject conflicting single-slot parameters when clear_all is true.
	for _, bad := range []string{
		`{"clear_all":true,"slot":1}`,
		`{"clear_all":true,"slot":0}`,
		`{"clear_all":true,"machine_id":"mac-studio"}`,
		`{"clear_all":true,"session_id":"sess-a"}`,
		`{"clear_all":true,"title":"Alpha"}`,
		`{"clear_all":true,"pinned":false}`,
		`{"clear_all":true,"unknown_field":123}`,
	} {
		_, err := dispatch(ActionAssignSlot, bad)
		if err == nil {
			t.Fatalf("expected assign_slot(%s) to fail, got nil", bad)
		}
		var coded *ext.Error
		if !errors.As(err, &coded) || coded.Code != "invalid_params" {
			t.Fatalf("assign_slot(%s): want ext.Error(invalid_params), got %v", bad, err)
		}
	}

	// Atomic clear_all succeeds in one RPC and sets can_undo=true.
	res, err := dispatch(ActionAssignSlot, `{"clear_all":true}`)
	if err != nil {
		t.Fatalf("assign_slot clear_all: %v", err)
	}
	var out struct {
		ClearedAll bool `json:"cleared_all"`
	}
	if err := json.Unmarshal(res.Data, &out); err != nil || !out.ClearedAll {
		t.Fatalf("unexpected clear_all result: %s (err=%v)", string(res.Data), err)
	}

	wb := ctrl.BuildWorkbenchState("en")
	if !wb.CanUndo {
		t.Fatal("expected CanUndo=true after clear_all cleared 3 pinned slots")
	}
	for i, sl := range wb.Slots {
		if sl.Pinned || sl.MachineID != "" || sl.SessionID != "" {
			t.Fatalf("expected slot %d cleared in workbench_state, got %+v", i, sl)
		}
	}

	// Undo restores all 3 pinned slots atomically.
	if _, err := dispatch(ActionUndoKeymap, `{}`); err != nil {
		t.Fatalf("undo_keymap after clear_all: %v", err)
	}
	wbRestored := ctrl.BuildWorkbenchState("en")
	if !wbRestored.Slots[0].Pinned || wbRestored.Slots[0].SessionID != "sess-a" ||
		!wbRestored.Slots[2].Pinned || wbRestored.Slots[2].SessionID != "sess-b" ||
		!wbRestored.Slots[4].Pinned || wbRestored.Slots[4].SessionID != "sess-c" {
		t.Fatalf("expected undo_keymap to restore all 3 pinned slots, got %+v", wbRestored.Slots)
	}
}
