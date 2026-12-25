package hubapp

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/gestures"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/hid"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/nodehid"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/rgb"
	"github.com/nwverse/persona/sdk/go/ext"
	"github.com/nwverse/persona/sdk/go/wire"
)

type mockBroadcaster struct {
	mu           sync.Mutex
	broadcasts   []ClientSurfaceCommand
	invalidates  []string
	ledCalls     []nodehid.SetLEDsParams
	testCalls    []nodehid.TestLEDParams
	reconnects   int
	privacyOpens int
	lastMachine  string
}

func (m *mockBroadcaster) APIBroadcast(_ context.Context, event string, payload any) error {
	if event != ClientSurfaceCommandEvent {
		return nil
	}
	raw, _ := json.Marshal(payload)
	var cmd ClientSurfaceCommand
	_ = json.Unmarshal(raw, &cmd)
	m.mu.Lock()
	m.broadcasts = append(m.broadcasts, cmd)
	m.mu.Unlock()
	return nil
}

func (m *mockBroadcaster) Invalidate(contribution string) error {
	m.mu.Lock()
	m.invalidates = append(m.invalidates, contribution)
	m.mu.Unlock()
	return nil
}

func (m *mockBroadcaster) CallNode(_ context.Context, machine string, method string, params, out any) error {
	raw, _ := json.Marshal(params)
	m.mu.Lock()
	defer m.mu.Unlock()
	m.lastMachine = machine
	switch method {
	case "hid." + nodehid.MethodOpenPrivacySettings:
		m.privacyOpens++
		if dst, ok := out.(*hid.PrivacyAssistResult); ok {
			*dst = hid.PrivacyAssistResult{
				Supported:       true,
				Prompted:        true,
				SettingsOpened:  true,
				ProgramRevealed: true,
				PrivacyProgram:  "/Applications/Persona Link.app",
				DisplayName:     "Persona Link",
			}
		}
	case "hid." + nodehid.MethodSetLEDs:
		var p nodehid.SetLEDsParams
		_ = json.Unmarshal(raw, &p)
		m.ledCalls = append(m.ledCalls, p)
		if dst, ok := out.(*nodehid.LEDWriteResult); ok {
			*dst = nodehid.LEDWriteResult{OK: true, Acked: true}
		}
	case "hid." + nodehid.MethodTestLED:
		var p nodehid.TestLEDParams
		_ = json.Unmarshal(raw, &p)
		m.testCalls = append(m.testCalls, p)
		if dst, ok := out.(*nodehid.LEDWriteResult); ok {
			*dst = nodehid.LEDWriteResult{OK: true, Acked: true}
		}
	case "hid." + nodehid.MethodReconnect, "hid." + nodehid.MethodStatus:
		if method == "hid."+nodehid.MethodReconnect {
			m.reconnects++
		}
		if dst, ok := out.(*nodehid.DeviceStateSnapshot); ok {
			*dst = nodehid.DeviceStateSnapshot{
				Connected:       true,
				Transport:       "usb",
				Product:         "Codex Micro",
				FirmwareVersion: protocol.FirmwareOfficial063,
				Battery:         95,
				IsCharging:      true,
			}
		}
	}
	return nil
}

func (m *mockBroadcaster) takeBroadcasts() []ClientSurfaceCommand {
	m.mu.Lock()
	defer m.mu.Unlock()
	cp := append([]ClientSurfaceCommand(nil), m.broadcasts...)
	m.broadcasts = nil
	return cp
}

func (m *mockBroadcaster) lastLEDs() (nodehid.SetLEDsParams, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.ledCalls) == 0 {
		return nodehid.SetLEDsParams{}, false
	}
	return m.ledCalls[len(m.ledCalls)-1], true
}

func sendNodeEvent(t *testing.T, ctrl *Controller, machine, event string, payload any) {
	t.Helper()
	pRaw, _ := json.Marshal(payload)
	envRaw, _ := json.Marshal(map[string]any{
		"machine_id": machine,
		"event":      event,
		"params":     json.RawMessage(pRaw),
	})
	if _, err := ctrl.HandleNodeNamespace(context.Background(), "event", envRaw); err != nil {
		t.Fatalf("HandleNodeNamespace(%s): %v", event, err)
	}
}

func TestControllerEndToEndEventsBroadcastAndLEDProjection(t *testing.T) {
	now := time.Date(2026, 12, 25, 4, 15, 0, 0, time.UTC)
	var clockMu sync.Mutex
	nowFn := func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return now
	}
	advance := func(d time.Duration) {
		clockMu.Lock()
		now = now.Add(d)
		clockMu.Unlock()
	}

	b100 := 100
	on := true
	hub := &mockBroadcaster{}
	ctrl, err := NewController(Options{
		ExtensionID:   "codex-micro",
		Version:       "0.1.0",
		DataDir:       t.TempDir(),
		Locale:        "en",
		TargetManager: "assistant",
		Config: ManifestConfig{
			Machines:      []string{"mac-studio"},
			LightsEnabled: &on,
			Brightness:    &b100,
		},
		Hub:         hub,
		Now:         nowFn,
		GestureOpts: []gestures.Option{gestures.WithClock(nowFn)},
	})
	if err != nil {
		t.Fatalf("NewController: %v", err)
	}
	_ = ctrl.Store().ApplyConfigDefaults(true, 100)

	// Connect official firmware 0.6.3 over BLE.
	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventDeviceState, nodehid.DeviceStateSnapshot{
		Connected:       true,
		Transport:       "ble",
		Product:         "Codex Micro",
		FirmwareVersion: protocol.FirmwareOfficial063,
		Battery:         92,
	})

	// Feed live sessions + pending interaction -> slots auto-fill and push 5-tier RGB LEDs!
	ctrl.ApplySessionSnapshot(context.Background(), []HubSession{
		{MachineID: "mac-studio", SessionID: "sess-wait", Title: "Deploy approval", Status: "working"},
		{MachineID: "mac-studio", SessionID: "sess-err", Title: "Broken build", TurnError: "compile error"},
		{MachineID: "mac-studio", SessionID: "sess-work", Title: "Feature implementation", Status: "working"},
		{MachineID: "mac-studio", SessionID: "sess-idle", Title: "Docs draft", Status: "idle"},
	}, []HubInteraction{
		{ID: "int-1", MachineID: "mac-studio", SessionID: "sess-wait", Summary: "Approve staging deploy?"},
	})

	leds, ok := hub.lastLEDs()
	if !ok {
		t.Fatal("expected hid.set_leds pushed to node")
	}
	// Slot 0 = needs_you [230,138,0], Slot 1 = blocked [220,38,38], Slot 2 = working [37,99,235], Slot 3 = idle [36,40,48].
	if leds.Entries[0].C != protocol.RGBToPacked(rgb.ColorNeedsYou) ||
		leds.Entries[1].C != protocol.RGBToPacked(rgb.ColorBlocked) ||
		leds.Entries[2].C != protocol.RGBToPacked(rgb.ColorWorking) ||
		leds.Entries[3].C != protocol.RGBToPacked(rgb.ColorIdle) ||
		leds.Entries[4].C != 0 {
		t.Fatalf("unexpected 5-tier packed LED entries: %+v", leds.Entries)
	}

	// Single press AG00 -> immediate 0ms preview.show for /persona/mac-studio/sess-wait (ttl_ms: 4500).
	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventKey, nodehid.KeyEventNotice{K: protocol.KeyAG00, Act: protocol.ActPress})
	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventKey, nodehid.KeyEventNotice{K: protocol.KeyAG00, Act: protocol.ActRelease})

	cmds := hub.takeBroadcasts()
	if len(cmds) != 1 || cmds[0].Kind != "preview.show" || cmds[0].Preview == nil ||
		cmds[0].Preview.OpenPath != "/persona/mac-studio/sess-wait" || cmds[0].Preview.TTLMS != 4500 ||
		cmds[0].Preview.Status != "needs_you" {
		t.Fatalf("unexpected AG00 single-press broadcast: %+v", cmds)
	}

	// Second press AG00 within 240ms -> upgrades to preview.dismiss + navigate /persona/mac-studio/sess-wait!
	advance(120 * time.Millisecond)
	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventKey, nodehid.KeyEventNotice{K: protocol.KeyAG00, Act: protocol.ActPress})
	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventKey, nodehid.KeyEventNotice{K: protocol.KeyAG00, Act: protocol.ActRelease})

	cmds = hub.takeBroadcasts()
	if len(cmds) != 2 || cmds[0].Kind != "preview.dismiss" || cmds[1].Kind != "navigate" ||
		cmds[1].Navigate == nil || cmds[1].Navigate.Path != "/persona/mac-studio/sess-wait" {
		t.Fatalf("expected preview.dismiss + navigate on double-press upgrade, got %+v", cmds)
	}

	// Action keys: ACT07 (nav.persona), ACT08 (conv.new_draft), ENC_CW (nav.next_row).
	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventKey, nodehid.KeyEventNotice{K: protocol.KeyACT07, Act: protocol.ActPress})
	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventKey, nodehid.KeyEventNotice{K: protocol.KeyACT08, Act: protocol.ActPress})
	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventKey, nodehid.KeyEventNotice{K: protocol.KeyENCCW, Act: protocol.ActPress})
	cmds = hub.takeBroadcasts()
	// ACT07 -> shortcut("persona"), ACT08 -> immediate navigate("/persona") (with delayed focus-input), ENC_CW -> shortcut("next-row").
	if len(cmds) != 3 ||
		cmds[0].Shortcut == nil || cmds[0].Shortcut.ID != "persona" ||
		cmds[1].Navigate == nil || cmds[1].Navigate.Path != "/persona" ||
		cmds[2].Shortcut == nil || cmds[2].Shortcut.ID != "next-row" {
		t.Fatalf("unexpected immediate action key broadcasts: %+v", cmds)
	}

	// After NewDraftFocusDelay (60ms), shortcut("focus-input") is dispatched asynchronously.
	deadline := time.Now().Add(500 * time.Millisecond)
	var delayed []ClientSurfaceCommand
	for time.Now().Before(deadline) {
		delayed = append(delayed, hub.takeBroadcasts()...)
		if len(delayed) >= 1 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if len(delayed) != 1 || delayed[0].Shortcut == nil || delayed[0].Shortcut.ID != "focus-input" {
		t.Fatalf("expected delayed shortcut(\"focus-input\"), got %+v", delayed)
	}

	// Hub event agent.finished transitions sess-work -> unread [16, 163, 127].
	advance(time.Second) // past 800ms downgrade hold
	_, _ = ctrl.HandleHubEvent(context.Background(), "agent.finished", json.RawMessage(`{"machine_id":"mac-studio","session_id":"sess-work","title":"Feature implementation"}`))
	advance(time.Second)
	_, _ = ctrl.HandleHubEvent(context.Background(), "agent.changed", json.RawMessage(`{"machine_id":"mac-studio","session_id":"sess-work"}`))
	leds, _ = hub.lastLEDs()
	// sess-wait (5), sess-err (4), sess-work is now unread (2), sess-idle (1).
	if leds.Entries[2].C != protocol.RGBToPacked(rgb.ColorUnread) {
		t.Fatalf("expected slot 2 unread color 0x%06x, got 0x%06x", protocol.RGBToPacked(rgb.ColorUnread), leds.Entries[2].C)
	}

	// GET /api/v1/codex-micro/status returns sanitized HTTP 200 JSON.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/codex-micro/status", nil)
	ctrl.HTTPHandler().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/codex-micro/status status=%d", rec.Code)
	}
	var pub PublicStatusResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &pub); err != nil || !pub.OK || !pub.Connected || pub.Transport != "ble" {
		t.Fatalf("unexpected status response: err=%v pub=%+v", err, pub)
	}
}

func TestAll15BundleActionsAndWorkbenchQuery(t *testing.T) {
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
	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventDeviceState, nodehid.DeviceStateSnapshot{
		Connected:       true,
		Transport:       "usb",
		Product:         "Project2077",
		FirmwareVersion: protocol.FirmwareReplica0146,
		IsReplica:       true,
	})

	callAction := func(action, paramsJSON string) *wire.UIBundleActionResult {
		t.Helper()
		res, actErr := ctrl.DispatchUIAction(context.Background(), &ext.UIRequest{
			UIParams: wire.UIParams{
				Contribution: "codex-micro",
				Action:       action,
				Params:       wire.WebBundleValue(paramsJSON),
			},
		})
		if actErr != nil {
			t.Fatalf("ui.action %s(%s) failed: %v", action, paramsJSON, actErr)
		}
		return res
	}

	// 0. ui.query workbench_state (replica starts unverified).
	qRes, err := ctrl.BundleQuery(context.Background(), &ext.QueryRequest{
		UIQueryParams: wire.UIQueryParams{
			Contribution: "codex-micro",
			Query:        QueryWorkbenchState,
			Locale:       "en",
		},
	})
	if err != nil {
		t.Fatalf("BundleQuery workbench_state: %v", err)
	}
	var wb WorkbenchState
	if err := json.Unmarshal(qRes.Data, &wb); err != nil {
		t.Fatalf("unmarshal workbench_state: %v", err)
	}
	if len(wb.SafeActions) != 18 || len(wb.SettingsTargets) != 20 || len(wb.Keys) != 16 || wb.Lights.EffectiveVerified {
		t.Fatalf("unexpected initial workbench_state: actions=%d targets=%d keys=%d verified=%v",
			len(wb.SafeActions), len(wb.SettingsTargets), len(wb.Keys), wb.Lights.EffectiveVerified)
	}

	// 1. save_binding (and verify forbidden action is rejected!)
	callAction(ActionSaveBinding, `{"key":"ACT09","binding":{"tap":{"action":"nav.settings","target":"agents"}}}`)
	if _, badErr := ctrl.DispatchUIAction(context.Background(), &ext.UIRequest{
		UIParams: wire.UIParams{
			Contribution: "codex-micro",
			Action:       ActionSaveBinding,
			Params:       wire.WebBundleValue(`{"key":"ACT09","binding":{"tap":{"action":"message.send"}}}`),
		},
	}); badErr == nil {
		t.Fatal("expected forbidden message.send rejected by save_binding")
	}

	// 2. apply_preset
	callAction(ActionApplyPreset, `{"preset":"navigation"}`)

	// 3. set_slot_mode
	callAction(ActionSetSlotMode, `{"slot":0,"mode":"direct_open"}`)

	// 4. apply_all_slot_mode
	callAction(ActionApplyAllSlotMode, `{"mode":"direct_open"}`)

	// 5. undo_keymap
	callAction(ActionUndoKeymap, `{}`)

	// 6. set_lights_config
	callAction(ActionSetLightsConfig, `{"enabled":true,"brightness":70,"auto_fill_slots":true}`)

	// 7. assign_slot
	callAction(ActionAssignSlot, `{"slot":0,"machine_id":"mac-studio","session_id":"sess-1","title":"Main work","pinned":true}`)

	// 8..11. start_calibration -> advance -> retry -> cancel -> full 6-step completion
	callAction(ActionStartCalibration, `{}`)
	callAction(ActionAdvanceCalibration, `{"logical_slot":0}`)
	callAction(ActionRetryCalibrationStep, `{"step":0}`)
	callAction(ActionCancelCalibration, `{}`)

	callAction(ActionStartCalibration, `{}`)
	for i := range 6 {
		callAction(ActionAdvanceCalibration, `{"logical_slot":`+string(rune('0'+i))+`}`)
	}

	// 12. test_led
	callAction(ActionTestLED, `{"led_id":2,"color":[37,99,235],"duration_ms":100}`)

	// 13. reconnect_device
	callAction(ActionReconnectDevice, `{}`)

	// 14 & 15. export_keymap -> import_keymap
	expRes := callAction(ActionExportKeymap, `{}`)
	var expPayload struct {
		KeymapJSON string `json:"keymap_json"`
	}
	if err := json.Unmarshal(expRes.Data, &expPayload); err != nil || expPayload.KeymapJSON == "" {
		t.Fatalf("export_keymap invalid payload: %s", string(expRes.Data))
	}
	impBody, _ := json.Marshal(map[string]any{"keymap_json": expPayload.KeymapJSON})
	callAction(ActionImportKeymap, string(impBody))

	// Also verify declarative fallback Render & Action work cleanly on "codex-micro".
	declRes := callAction(DeclActionTogglePreset, "")
	if declRes.View == nil || len(declRes.View.Sections) < 3 {
		t.Fatalf("expected declarative View from %s, got %+v", DeclActionTogglePreset, declRes)
	}

	hub.mu.Lock()
	invCount := len(hub.invalidates)
	hub.mu.Unlock()
	if invCount == 0 {
		t.Fatal("expected hub.Invalidate(\"codex-micro\") called on state mutations")
	}
}

func TestSettingsLabsTargetAndBLEUnverifiedFirmwareGate(t *testing.T) {
	if got := buildSettingsPath("labs"); got != "/settings?tab=labs" {
		t.Fatalf("buildSettingsPath(labs) = %q, want /settings?tab=labs", got)
	}
	if got := buildSettingsPath("workbench"); got != WorkbenchExtensionPath {
		t.Fatalf("buildSettingsPath(workbench) = %q, want %s", got, WorkbenchExtensionPath)
	}

	b100 := 100
	on := true
	hub := &mockBroadcaster{}
	ctrl, err := NewController(Options{
		ExtensionID: "codex-micro",
		Version:     "0.1.0",
		DataDir:     t.TempDir(),
		Locale:      "en",
		Config: ManifestConfig{
			Machines:      []string{"mac-studio"},
			LightsEnabled: &on,
			Brightness:    &b100,
		},
		Hub: hub,
	})
	if err != nil {
		t.Fatalf("NewController: %v", err)
	}

	// Reject legacy "about" target and accept "labs".
	if _, err := ctrl.DispatchUIAction(context.Background(), &ext.UIRequest{
		UIParams: wire.UIParams{
			Contribution: "codex-micro",
			Action:       ActionSaveBinding,
			Params:       wire.WebBundleValue(`{"key":"ACT12","binding":{"tap":{"action":"nav.settings","target":"about"}}}`),
		},
	}); err == nil {
		t.Fatal("expected nav.settings target \"about\" to be rejected")
	}
	if _, err := ctrl.DispatchUIAction(context.Background(), &ext.UIRequest{
		UIParams: wire.UIParams{
			Contribution: "codex-micro",
			Action:       ActionSaveBinding,
			Params:       wire.WebBundleValue(`{"key":"ACT12","binding":{"tap":{"action":"nav.settings","target":"labs"}}}`),
		},
	}); err != nil {
		t.Fatalf("expected nav.settings target \"labs\" accepted, got %v", err)
	}

	ctrl.ApplySessionSnapshot(context.Background(), []HubSession{
		{MachineID: "mac-studio", SessionID: "sess-1", Title: "Review", Status: "working"},
	}, nil)

	// 1. BLE device named "Codex Micro" connects BEFORE device.status (empty FirmwareVersion):
	//    must NOT light uncalibrated LEDs!
	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventDeviceState, nodehid.DeviceStateSnapshot{
		Connected:       true,
		Transport:       "ble",
		Product:         "Codex Micro",
		FirmwareVersion: "",
		IsReplica:       false,
	})
	if wb := ctrl.BuildWorkbenchState("en"); wb.Lights.EffectiveVerified {
		t.Fatal("BLE Codex Micro with empty firmware version must keep EffectiveVerified=false")
	}
	leds, ok := hub.lastLEDs()
	if !ok {
		t.Fatal("expected initial all-off LED sync on connect")
	}
	for i, e := range leds.Entries {
		if e.C != 0 {
			t.Fatalf("slot %d lit before firmware verification: %+v", i, leds.Entries)
		}
	}

	// 2. If device.status reveals replica firmware 0.1.46-ai-micro-idf-nimble, LEDs remain unverified & off.
	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventDeviceState, nodehid.DeviceStateSnapshot{
		Connected:       true,
		Transport:       "ble",
		Product:         "Codex Micro",
		FirmwareVersion: protocol.FirmwareReplica0146,
		IsReplica:       true,
	})
	if wb := ctrl.BuildWorkbenchState("en"); wb.Lights.EffectiveVerified {
		t.Fatal("BLE replica 0.1.46-ai-micro-idf-nimble must keep EffectiveVerified=false until calibrated")
	}

	// 3. Once device.status confirms official firmware 0.6.3 on a non-replica unit, LEDs light automatically.
	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventDeviceState, nodehid.DeviceStateSnapshot{
		Connected:       true,
		Transport:       "ble",
		Product:         "Codex Micro",
		FirmwareVersion: protocol.FirmwareOfficial063,
		IsReplica:       false,
	})
	if wb := ctrl.BuildWorkbenchState("en"); !wb.Lights.EffectiveVerified {
		t.Fatal("confirmed official 0.6.3 firmware must set EffectiveVerified=true")
	}
	leds, _ = hub.lastLEDs()
	if leds.Entries[0].C == 0 {
		t.Fatalf("expected slot 0 lit after confirming official firmware 0.6.3, got %+v", leds.Entries)
	}
}

func TestUnreadSessionStateClassificationAndUnreadLatchReset(t *testing.T) {
	now := time.Date(2026, 12, 25, 5, 0, 0, 0, time.UTC)
	var clockMu sync.Mutex
	nowFn := func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return now
	}
	advance := func(d time.Duration) {
		clockMu.Lock()
		now = now.Add(d)
		clockMu.Unlock()
	}

	b100 := 100
	on := true
	hub := &mockBroadcaster{}
	ctrl, err := NewController(Options{
		ExtensionID: "codex-micro",
		Version:     "0.1.0",
		DataDir:     t.TempDir(),
		Locale:      "en",
		Config: ManifestConfig{
			Machines:      []string{"mac-studio"},
			LightsEnabled: &on,
			Brightness:    &b100,
		},
		Hub: hub,
		Now: nowFn,
	})
	if err != nil {
		t.Fatalf("NewController: %v", err)
	}
	_ = ctrl.Store().ApplyConfigDefaults(true, 100)

	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventDeviceState, nodehid.DeviceStateSnapshot{
		Connected:       true,
		Transport:       "usb",
		Product:         "Codex Micro",
		FirmwareVersion: protocol.FirmwareOfficial063,
	})

	// 1. Existing session with State=="unread" (and Unread==false) must classify as StatusUnread.
	ctrl.ApplySessionSnapshot(context.Background(), []HubSession{
		{MachineID: "mac-studio", SessionID: "sess-a", Title: "Alpha", State: "unread", Status: "idle"},
		{MachineID: "mac-studio", SessionID: "sess-b", Title: "Beta", State: "idle", Status: "idle"},
	}, nil)

	leds, ok := hub.lastLEDs()
	if !ok || leds.Entries[0].C != protocol.RGBToPacked(rgb.ColorUnread) {
		t.Fatalf("expected sess-a State=unread -> ColorUnread, got %+v", leds.Entries)
	}

	// 2. agent.finished latches sess-b to unread immediately.
	_, _ = ctrl.HandleHubEvent(context.Background(), "agent.finished", json.RawMessage(`{"machine_id":"mac-studio","session_id":"sess-b"}`))
	leds, _ = hub.lastLEDs()
	if leds.Entries[1].C != protocol.RGBToPacked(rgb.ColorUnread) {
		t.Fatalf("expected sess-b latched to ColorUnread, got %+v", leds.Entries)
	}

	// 3. Subsequent snapshot after user reads both conversations on Web/iOS/Mac (state: "idle")
	//    must clear unreadLatch and downgrade both slots back to ColorIdle after DowngradeHold!
	advance(200 * time.Millisecond)
	ctrl.ApplySessionSnapshot(context.Background(), []HubSession{
		{MachineID: "mac-studio", SessionID: "sess-a", Title: "Alpha", State: "idle", Status: "idle"},
		{MachineID: "mac-studio", SessionID: "sess-b", Title: "Beta", State: "idle", Status: "idle"},
	}, nil)
	advance(rgb.DowngradeHold + 50*time.Millisecond)
	ctrl.ApplySessionSnapshot(context.Background(), []HubSession{
		{MachineID: "mac-studio", SessionID: "sess-a", Title: "Alpha", State: "idle", Status: "idle"},
		{MachineID: "mac-studio", SessionID: "sess-b", Title: "Beta", State: "idle", Status: "idle"},
	}, nil)

	leds, _ = hub.lastLEDs()
	if leds.Entries[0].C != protocol.RGBToPacked(rgb.ColorIdle) || leds.Entries[1].C != protocol.RGBToPacked(rgb.ColorIdle) {
		t.Fatalf("expected both read sessions cleared to ColorIdle, got %+v", leds.Entries)
	}
}

func TestConfigurePreservesSavedLightsConfigAndNewDraftContextCancel(t *testing.T) {
	dir := t.TempDir()

	// 1. Persist custom lights_enabled=false, brightness=45 in dir/keymap.json.
	first, err := NewController(Options{
		ExtensionID: "codex-micro",
		Version:     "0.1.0",
		DataDir:     dir,
	})
	if err != nil {
		t.Fatalf("NewController first: %v", err)
	}
	off := false
	b45 := 45
	if err := first.Store().SetLightsConfig(&off, &b45, nil); err != nil {
		t.Fatalf("SetLightsConfig: %v", err)
	}

	// 2. Simulate Hub restart calling Configure with default manifest config {lights_enabled: true, brightness: 80}.
	restarted, err := NewController(Options{
		ExtensionID: "codex-micro",
		Version:     "0.1.0",
	})
	if err != nil {
		t.Fatalf("NewController restarted: %v", err)
	}
	ctx1, cancel1 := context.WithCancel(context.Background())
	defer cancel1()
	initExisting := &ext.Init{
		InitializeParams: wire.InitializeParams{
			Protocol:  ext.Protocol,
			Extension: &wire.ExtensionInfo{ID: "codex-micro", Version: "0.1.0", DataDir: dir},
			Config:    json.RawMessage(`{"lights_enabled":true,"brightness":80}`),
		},
	}
	if err := restarted.Configure(ctx1, initExisting, nil); err != nil {
		t.Fatalf("Configure existing dir: %v", err)
	}
	cancel1()

	st, _, _ := restarted.Store().Snapshot()
	if st.Lights.Enabled || st.Lights.Brightness != 45 {
		t.Fatalf("Configure clobbered saved keymap.json lights: enabled=%v brightness=%d (want false / 45)",
			st.Lights.Enabled, st.Lights.Brightness)
	}

	// 3. Verify fresh DataDir WITHOUT prior keymap.json DOES seed defaults from manifest config.
	freshDir := t.TempDir()
	freshCtrl, err := NewController(Options{ExtensionID: "codex-micro", Version: "0.1.0"})
	if err != nil {
		t.Fatalf("NewController fresh: %v", err)
	}
	ctx2, cancel2 := context.WithCancel(context.Background())
	defer cancel2()
	initFresh := &ext.Init{
		InitializeParams: wire.InitializeParams{
			Protocol:  ext.Protocol,
			Extension: &wire.ExtensionInfo{ID: "codex-micro", Version: "0.1.0", DataDir: freshDir},
			Config:    json.RawMessage(`{"lights_enabled":false,"brightness":55}`),
		},
	}
	if err := freshCtrl.Configure(ctx2, initFresh, nil); err != nil {
		t.Fatalf("Configure fresh dir: %v", err)
	}
	cancel2()

	freshSt, _, _ := freshCtrl.Store().Snapshot()
	if freshSt.Lights.Enabled || freshSt.Lights.Brightness != 55 {
		t.Fatalf("expected fresh store seeded to false/55, got enabled=%v brightness=%d",
			freshSt.Lights.Enabled, freshSt.Lights.Brightness)
	}

	// 4. Verify conv.new_draft delayed focus-input respects controller context cancellation.
	ctx3, cancel3 := context.WithCancel(context.Background())
	hub := &mockBroadcaster{}
	cancelCtrl, err := NewController(Options{
		Context:     ctx3,
		ExtensionID: "codex-micro",
		Version:     "0.1.0",
		DataDir:     t.TempDir(),
		Config:      ManifestConfig{Machines: []string{"mac-studio"}},
		Hub:         hub,
	})
	if err != nil {
		t.Fatalf("NewController cancelCtrl: %v", err)
	}
	sendNodeEvent(t, cancelCtrl, "mac-studio", nodehid.EventKey, nodehid.KeyEventNotice{K: protocol.KeyACT08, Act: protocol.ActPress})
	cancel3() // Cancel before 60ms delay expires!
	time.Sleep(NewDraftFocusDelay + 30*time.Millisecond)

	cmds := hub.takeBroadcasts()
	if len(cmds) != 1 || cmds[0].Navigate == nil || cmds[0].Navigate.Path != "/persona" {
		t.Fatalf("expected only immediate navigate(\"/persona\") after ctx cancel, got %+v", cmds)
	}
}

func TestHandleHubEventUnknownTopicReturnsUnknownMethod(t *testing.T) {
	ctx := context.Background()
	b100 := 100
	on := true
	hub := &mockBroadcaster{}
	ctrl, err := NewController(Options{
		ExtensionID: "codex-micro",
		Version:     "0.1.0",
		DataDir:     t.TempDir(),
		Locale:      "en",
		Config: ManifestConfig{
			Machines:      []string{"mac-studio"},
			LightsEnabled: &on,
			Brightness:    &b100,
		},
		Hub: hub,
	})
	if err != nil {
		t.Fatalf("NewController: %v", err)
	}

	sendNodeEvent(t, ctrl, "mac-studio", nodehid.EventDeviceState, nodehid.DeviceStateSnapshot{
		Connected:       true,
		Transport:       "usb",
		Product:         "Codex Micro",
		FirmwareVersion: protocol.FirmwareOfficial063,
	})
	hub.mu.Lock()
	hub.ledCalls = nil
	hub.mu.Unlock()
	ctrl.mu.Lock()
	ctrl.lastSentEntries = nil
	ctrl.mu.Unlock()

	for _, topic := range []string{"nonexistent_method", "status"} {
		res, err := ctrl.HandleHubEvent(ctx, topic, json.RawMessage(`{}`))
		if res != nil {
			t.Fatalf("HandleHubEvent(%q) result = %#v, want nil", topic, res)
		}
		var extErr *ext.Error
		if !errors.As(err, &extErr) || extErr.Code != wire.ErrorCodeUnknownMethod {
			t.Fatalf("HandleHubEvent(%q) err = %v, want *ext.Error with code %q", topic, err, wire.ErrorCodeUnknownMethod)
		}
		hub.mu.Lock()
		ledCount := len(hub.ledCalls)
		hub.mu.Unlock()
		if ledCount != 0 {
			t.Fatalf("HandleHubEvent(%q) triggered %d LED pushes, want 0", topic, ledCount)
		}
		if got := len(ctrl.pollTriggerCh); got != 0 {
			t.Fatalf("HandleHubEvent(%q) queued %d poll triggers, want 0", topic, got)
		}
	}
}
