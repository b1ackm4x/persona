package hubapp

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"time"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/hid"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/keymap"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/nodehid"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
	"github.com/nwverse/persona/sdk/go/ext"
	"github.com/nwverse/persona/sdk/go/wire"
)

// Privileged web_bundle query and action names on UI contribution "codex-micro".
const (
	QueryWorkbenchState = "workbench_state"

	ActionSaveBinding          = "save_binding"
	ActionApplyPreset          = "apply_preset"
	ActionSetSlotMode          = "set_slot_mode"
	ActionApplyAllSlotMode     = "apply_all_slot_mode"
	ActionUndoKeymap           = "undo_keymap"
	ActionSetLightsConfig      = "set_lights_config"
	ActionAssignSlot           = "assign_slot"
	ActionStartCalibration     = "start_calibration"
	ActionAdvanceCalibration   = "advance_calibration"
	ActionRetryCalibrationStep = "retry_calibration_step"
	ActionCancelCalibration    = "cancel_calibration"
	ActionTestLED              = "test_led"
	ActionReconnectDevice      = "reconnect_device"
	ActionOpenPrivacySettings  = "open_privacy_settings"
	ActionImportKeymap         = "import_keymap"
	ActionExportKeymap         = "export_keymap"
)

// WorkbenchLightsView summarizes persisted + hardware-derived RGB state for workbench_state.
type WorkbenchLightsView struct {
	Enabled           bool   `json:"enabled"`
	Brightness        int    `json:"brightness"`
	Verified          bool   `json:"verified"`
	EffectiveVerified bool   `json:"effective_verified"`
	VerifiedFirmware  string `json:"verified_firmware,omitempty"`
	LEDMap            [6]int `json:"led_map"`
}

// WorkbenchKeyView describes one of the 16 physical inputs and its current Keymap v2 binding.
type WorkbenchKeyView struct {
	Key      string            `json:"key"`
	Kind     string            `json:"kind"` // "slot" | "action" | "encoder"
	Slot     *int              `json:"slot,omitempty"`
	SlotMode string            `json:"slot_mode,omitempty"`
	Binding  keymap.KeyBinding `json:"binding"`
}

// WorkbenchSessionOption is a live session entry for the workbench's slot assignment picker.
type WorkbenchSessionOption struct {
	MachineID string `json:"machine_id"`
	SessionID string `json:"session_id"`
	Title     string `json:"title"`
	Status    string `json:"status"`
	Assistant bool   `json:"assistant,omitempty"`
}

// WorkbenchState is the complete payload returned by ui.query "workbench_state".
type WorkbenchState struct {
	ExtensionID       string                      `json:"extension_id"`
	Version           string                      `json:"version"`
	Locale            string                      `json:"locale"`
	MachineID         string                      `json:"machine_id"`
	Device            nodehid.DeviceStateSnapshot `json:"device"`
	ActivePreset      string                      `json:"active_preset"`
	AutoFillSlots     bool                        `json:"auto_fill_slots"`
	CanUndo           bool                        `json:"can_undo"`
	Lights            WorkbenchLightsView         `json:"lights"`
	Calibration       keymap.CalibrationState     `json:"calibration"`
	Slots             [6]ResolvedSlot             `json:"slots"`
	Keys              []WorkbenchKeyView          `json:"keys"`
	AvailableSessions []WorkbenchSessionOption    `json:"available_sessions"`
	SafeActions       []keymap.ActionMeta         `json:"safe_actions"`
	SettingsTargets   []string                    `json:"settings_targets"`
	Presets           []string                    `json:"presets"`
}

func normalizeBundleLocale(raw string) string {
	lower := strings.ToLower(strings.TrimSpace(raw))
	switch {
	case strings.HasPrefix(lower, "zh"):
		return "zh-Hans"
	case strings.HasPrefix(lower, "ja"):
		return "ja"
	default:
		return "en"
	}
}

func decodeBundleParams(raw []byte, dst any) error {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		trimmed = []byte("{}")
	}
	if trimmed[0] != '{' {
		return &ext.Error{Code: "invalid_params", Message: "params must be a JSON object"}
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return &ext.Error{Code: "invalid_params", Message: err.Error()}
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return &ext.Error{Code: "invalid_params", Message: "unexpected trailing JSON data"}
	}
	return nil
}

func mapKeymapErr(err error) error {
	if err == nil {
		return nil
	}
	var coded *ext.Error
	if errors.As(err, &coded) {
		return coded
	}
	var forbidden *keymap.ForbiddenActionError
	if errors.As(err, &forbidden) {
		return &ext.Error{Code: "forbidden_action", Message: forbidden.Error()}
	}
	if errors.Is(err, keymap.ErrNothingToUndo) {
		return &ext.Error{Code: "nothing_to_undo", Message: err.Error()}
	}
	if errors.Is(err, keymap.ErrCalibrationInactive) {
		return &ext.Error{Code: "calibration_inactive", Message: err.Error()}
	}
	return &ext.Error{Code: "invalid_params", Message: err.Error()}
}

func bundleResult(data any, toast string) (*wire.UIBundleActionResult, error) {
	raw, err := json.Marshal(data)
	if err != nil {
		return nil, err
	}
	return &wire.UIBundleActionResult{Data: raw, Toast: toast}, nil
}

// BundleQuery handles read-only ui.query requests ("workbench_state") on "codex-micro".
func (c *Controller) BundleQuery(_ context.Context, r *ext.QueryRequest) (*wire.UIQueryResult, error) {
	if r.Query != QueryWorkbenchState {
		return nil, &ext.Error{Code: "unknown_query", Message: "unknown query: " + r.Query}
	}
	var empty struct{}
	if err := decodeBundleParams(r.Params, &empty); err != nil {
		return nil, err
	}
	st := c.BuildWorkbenchState(r.Locale)
	raw, err := json.Marshal(st)
	if err != nil {
		return nil, err
	}
	return &wire.UIQueryResult{Data: raw}, nil
}

// BuildWorkbenchState assembles the complete snapshot for ui.query "workbench_state".
func (c *Controller) BuildWorkbenchState(reqLocale string) WorkbenchState {
	c.mu.RLock()
	locale := normalizeBundleLocale(cmp.Or(reqLocale, c.locale, "zh-Hans"))
	machine := c.cfg.SelectedMachine()
	dev := c.device
	slots := c.resolvedSlots
	kmState, canUndo, cal := c.store.Snapshot()
	effVerified := c.store.EffectiveLightsVerified(dev.IsReplica, dev.FirmwareVersion)

	options := make([]WorkbenchSessionOption, 0, len(c.sessions))
	for _, s := range c.sessions {
		if !keymap.ValidRouteSegment(s.MachineID) || !keymap.ValidRouteSegment(s.SessionID) {
			continue
		}
		st, _, _ := c.classifySessionLocked(sessionKey{MachineID: s.MachineID, SessionID: s.SessionID})
		options = append(options, WorkbenchSessionOption{
			MachineID: s.MachineID,
			SessionID: s.SessionID,
			Title:     cmp.Or(strings.TrimSpace(s.Title), s.SessionID),
			Status:    string(st),
			Assistant: s.Assistant,
		})
	}
	c.mu.RUnlock()

	keys := make([]WorkbenchKeyView, 0, len(protocol.AllKnownKeys))
	for _, code := range protocol.AllKnownKeys {
		b := kmState.Bindings[code]
		kv := WorkbenchKeyView{
			Key:     code,
			Kind:    "action",
			Binding: b,
		}
		if slotIdx, isSlot := protocol.SlotIndexForKey(code); isSlot {
			s := slotIdx
			kv.Kind = "slot"
			kv.Slot = &s
			kv.SlotMode = string(b.InferSlotMode(slotIdx))
		} else if code == protocol.KeyENCCW || code == protocol.KeyENCCCW || code == protocol.KeyENCCLK {
			kv.Kind = "encoder"
		}
		keys = append(keys, kv)
	}

	return WorkbenchState{
		ExtensionID:   c.extID,
		Version:       c.version,
		Locale:        locale,
		MachineID:     machine,
		Device:        dev,
		ActivePreset:  kmState.ActivePreset,
		AutoFillSlots: kmState.AutoFillSlots,
		CanUndo:       canUndo,
		Lights: WorkbenchLightsView{
			Enabled:           kmState.Lights.Enabled,
			Brightness:        kmState.Lights.Brightness,
			Verified:          kmState.Lights.Verified,
			EffectiveVerified: effVerified,
			VerifiedFirmware:  kmState.Lights.VerifiedFirmware,
			LEDMap:            kmState.Lights.LEDMap,
		},
		Calibration:       cal,
		Slots:             slots,
		Keys:              keys,
		AvailableSessions: options,
		SafeActions:       keymap.SafeActionsCatalog,
		SettingsTargets:   keymap.AllowedSettingsTargets,
		Presets:           []string{keymap.PresetConversations, keymap.PresetNavigation},
	}
}

// DispatchUIAction serves both declarative fallback button taps (when rendered as a declarative
// nav_page in PR #2A) and all 16 privileged web_bundle RPC actions on "codex-micro".
func (c *Controller) DispatchUIAction(ctx context.Context, r *ext.UIRequest) (*wire.UIBundleActionResult, error) {
	if isDeclarativeAction(r.Action) {
		toast, err := c.runDeclarativeAction(ctx, r)
		if err != nil {
			return nil, mapKeymapErr(err)
		}
		view, err := c.RenderDeclarative(ctx, r)
		if err != nil {
			return nil, err
		}
		return &wire.UIBundleActionResult{View: view, Toast: toast}, nil
	}

	switch r.Action {
	case ActionSaveBinding:
		var p struct {
			Key     string            `json:"key"`
			Binding keymap.KeyBinding `json:"binding"`
		}
		if err := decodeBundleParams(r.Params, &p); err != nil {
			return nil, err
		}
		changed, err := c.store.SaveBinding(p.Key, p.Binding)
		if err != nil {
			return nil, mapKeymapErr(err)
		}
		if changed {
			c.syncAfterMutation(ctx)
		}
		st, canUndo, _ := c.store.Snapshot()
		return bundleResult(map[string]any{
			"changed":       changed,
			"can_undo":      canUndo,
			"active_preset": st.ActivePreset,
		}, "")

	case ActionApplyPreset:
		var p struct {
			Preset string `json:"preset"`
		}
		if err := decodeBundleParams(r.Params, &p); err != nil {
			return nil, err
		}
		changed, err := c.store.ApplyPreset(p.Preset)
		if err != nil {
			return nil, mapKeymapErr(err)
		}
		if changed {
			c.syncAfterMutation(ctx)
		}
		st, canUndo, _ := c.store.Snapshot()
		return bundleResult(map[string]any{
			"changed":       changed,
			"can_undo":      canUndo,
			"active_preset": st.ActivePreset,
		}, "")

	case ActionSetSlotMode:
		var p struct {
			Slot int             `json:"slot"`
			Mode keymap.SlotMode `json:"mode"`
		}
		if err := decodeBundleParams(r.Params, &p); err != nil {
			return nil, err
		}
		changed, err := c.store.SetSlotMode(p.Slot, p.Mode)
		if err != nil {
			return nil, mapKeymapErr(err)
		}
		if changed {
			c.syncAfterMutation(ctx)
		}
		_, canUndo, _ := c.store.Snapshot()
		return bundleResult(map[string]any{
			"changed":  changed,
			"can_undo": canUndo,
			"slot":     p.Slot,
			"mode":     p.Mode,
		}, "")

	case ActionApplyAllSlotMode:
		var p struct {
			Mode keymap.SlotMode `json:"mode"`
		}
		if err := decodeBundleParams(r.Params, &p); err != nil {
			return nil, err
		}
		changed, err := c.store.ApplyAllSlotMode(p.Mode)
		if err != nil {
			return nil, mapKeymapErr(err)
		}
		if changed {
			c.syncAfterMutation(ctx)
		}
		_, canUndo, _ := c.store.Snapshot()
		return bundleResult(map[string]any{
			"changed":  changed,
			"can_undo": canUndo,
			"mode":     p.Mode,
		}, "")

	case ActionUndoKeymap:
		var empty struct{}
		if err := decodeBundleParams(r.Params, &empty); err != nil {
			return nil, err
		}
		restored, err := c.store.Undo()
		if err != nil {
			return nil, mapKeymapErr(err)
		}
		c.syncAfterMutation(ctx)
		_, canUndo, _ := c.store.Snapshot()
		return bundleResult(map[string]any{
			"restored":      true,
			"can_undo":      canUndo,
			"active_preset": restored.ActivePreset,
		}, "")

	case ActionSetLightsConfig:
		var p struct {
			Enabled       *bool `json:"enabled"`
			Brightness    *int  `json:"brightness"`
			AutoFillSlots *bool `json:"auto_fill_slots"`
		}
		if err := decodeBundleParams(r.Params, &p); err != nil {
			return nil, err
		}
		if p.Enabled == nil && p.Brightness == nil && p.AutoFillSlots == nil {
			return nil, &ext.Error{Code: "invalid_params", Message: "at least one of enabled, brightness, or auto_fill_slots is required"}
		}
		if err := c.store.SetLightsConfig(p.Enabled, p.Brightness, p.AutoFillSlots); err != nil {
			return nil, mapKeymapErr(err)
		}
		c.syncAfterMutation(ctx)
		st, _, _ := c.store.Snapshot()
		return bundleResult(map[string]any{
			"enabled":         st.Lights.Enabled,
			"brightness":      st.Lights.Brightness,
			"auto_fill_slots": st.AutoFillSlots,
		}, "")

	case ActionAssignSlot:
		var p struct {
			Slot      *int   `json:"slot"`
			MachineID string `json:"machine_id"`
			SessionID string `json:"session_id"`
			Title     string `json:"title"`
			Pinned    *bool  `json:"pinned"`
			ClearAll  bool   `json:"clear_all"`
		}
		if err := decodeBundleParams(r.Params, &p); err != nil {
			return nil, err
		}
		if p.ClearAll {
			if p.Slot != nil || strings.TrimSpace(p.MachineID) != "" || strings.TrimSpace(p.SessionID) != "" || strings.TrimSpace(p.Title) != "" || p.Pinned != nil {
				return nil, &ext.Error{Code: "invalid_params", Message: "clear_all cannot be combined with single-slot parameters"}
			}
			if err := c.store.ClearAllSlots(); err != nil {
				return nil, mapKeymapErr(err)
			}
			c.syncAfterMutation(ctx)
			return bundleResult(map[string]any{
				"cleared_all": true,
			}, "")
		}
		slot := 0
		if p.Slot != nil {
			slot = *p.Slot
		}
		pinned := p.MachineID != "" && (p.Pinned == nil || *p.Pinned)
		if err := c.store.AssignSlot(slot, p.MachineID, p.SessionID, p.Title, pinned); err != nil {
			return nil, mapKeymapErr(err)
		}
		c.syncAfterMutation(ctx)
		return bundleResult(map[string]any{
			"slot":       slot,
			"machine_id": strings.TrimSpace(p.MachineID),
			"session_id": strings.TrimSpace(p.SessionID),
			"pinned":     pinned,
		}, "")

	case ActionStartCalibration:
		var empty struct{}
		if err := decodeBundleParams(r.Params, &empty); err != nil {
			return nil, err
		}
		cal := c.store.StartCalibration()
		c.forceCalibrationLEDSync(ctx)
		return bundleResult(cal, "")

	case ActionAdvanceCalibration:
		var p struct {
			LogicalSlot *int `json:"logical_slot"`
		}
		if err := decodeBundleParams(r.Params, &p); err != nil {
			return nil, err
		}
		c.mu.RLock()
		fw := c.device.FirmwareVersion
		c.mu.RUnlock()
		cal, err := c.store.AdvanceCalibration(p.LogicalSlot, fw)
		if err != nil {
			return nil, mapKeymapErr(err)
		}
		c.forceCalibrationLEDSync(ctx)
		st, _, _ := c.store.Snapshot()
		return bundleResult(map[string]any{
			"calibration":     cal,
			"lights_verified": st.Lights.Verified,
			"led_map":         st.Lights.LEDMap,
		}, "")

	case ActionRetryCalibrationStep:
		var p struct {
			Step *int `json:"step"`
		}
		if err := decodeBundleParams(r.Params, &p); err != nil {
			return nil, err
		}
		cal, err := c.store.RetryCalibrationStep(p.Step)
		if err != nil {
			return nil, mapKeymapErr(err)
		}
		c.forceCalibrationLEDSync(ctx)
		return bundleResult(cal, "")

	case ActionCancelCalibration:
		var empty struct{}
		if err := decodeBundleParams(r.Params, &empty); err != nil {
			return nil, err
		}
		cal := c.store.CancelCalibration()
		c.forceCalibrationLEDSync(ctx)
		return bundleResult(cal, "")

	case ActionTestLED:
		var p nodehid.TestLEDParams
		if err := decodeBundleParams(r.Params, &p); err != nil {
			return nil, err
		}
		res, err := c.callNodeTestLED(ctx, p)
		if err != nil {
			return nil, mapKeymapErr(err)
		}
		return bundleResult(res, "")

	case ActionReconnectDevice:
		var empty struct{}
		if err := decodeBundleParams(r.Params, &empty); err != nil {
			return nil, err
		}
		st, err := c.callNodeReconnect(ctx)
		if err != nil {
			return nil, mapKeymapErr(err)
		}
		return bundleResult(st, "")

	case ActionOpenPrivacySettings:
		var empty struct{}
		if err := decodeBundleParams(r.Params, &empty); err != nil {
			return nil, err
		}
		res, err := c.callNodeOpenPrivacySettings(ctx)
		if err != nil {
			return nil, mapKeymapErr(err)
		}
		return bundleResult(res, "")

	case ActionImportKeymap:
		var p struct {
			KeymapJSON string          `json:"keymap_json"`
			Keymap     json.RawMessage `json:"keymap"`
		}
		if err := decodeBundleParams(r.Params, &p); err != nil {
			return nil, err
		}
		var raw []byte
		switch {
		case strings.TrimSpace(p.KeymapJSON) != "":
			raw = []byte(p.KeymapJSON)
		case len(bytes.TrimSpace(p.Keymap)) > 0:
			raw = p.Keymap
		default:
			return nil, &ext.Error{Code: "invalid_params", Message: "keymap_json or keymap object is required"}
		}
		changed, err := c.store.ImportJSON(raw)
		if err != nil {
			return nil, mapKeymapErr(err)
		}
		if changed {
			c.syncAfterMutation(ctx)
		}
		st, canUndo, _ := c.store.Snapshot()
		return bundleResult(map[string]any{
			"changed":       changed,
			"can_undo":      canUndo,
			"active_preset": st.ActivePreset,
		}, "")

	case ActionExportKeymap:
		var empty struct{}
		if err := decodeBundleParams(r.Params, &empty); err != nil {
			return nil, err
		}
		exported, err := c.store.ExportJSON()
		if err != nil {
			return nil, err
		}
		return bundleResult(map[string]any{
			"keymap_json": string(exported),
		}, "")

	default:
		return nil, &ext.Error{Code: "unknown_action", Message: "unknown ui.action: " + r.Action}
	}
}

func (c *Controller) syncAfterMutation(ctx context.Context) {
	c.mu.Lock()
	c.gestureEngine.Reset()
	c.lastSentEntries = nil
	push := c.recomputeSlotsAndLEDsLocked(c.now())
	hub := c.hub
	c.mu.Unlock()

	if push != nil {
		c.pushLEDsToNode(ctx, *push, false)
	}
	if hub != nil {
		_ = hub.Invalidate("codex-micro")
	}
}

func (c *Controller) forceCalibrationLEDSync(ctx context.Context) {
	c.mu.Lock()
	c.lastSentEntries = nil
	push := c.recomputeSlotsAndLEDsLocked(c.now())
	hub := c.hub
	c.mu.Unlock()

	if push != nil {
		c.pushLEDsToNode(ctx, *push, true)
	}
	if hub != nil {
		_ = hub.Invalidate("codex-micro")
	}
}

func (c *Controller) callNodeTestLED(ctx context.Context, p nodehid.TestLEDParams) (nodehid.LEDWriteResult, error) {
	c.mu.RLock()
	machine := c.cfg.SelectedMachine()
	hub := c.hub
	c.mu.RUnlock()
	if machine == "" || hub == nil {
		return nodehid.LEDWriteResult{OK: false, ErrorCode: "no_machine", Message: "no host computer selected"}, nil
	}
	cctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	var out nodehid.LEDWriteResult
	if err := hub.CallNode(cctx, machine, "hid."+nodehid.MethodTestLED, p, &out); err != nil {
		return nodehid.LEDWriteResult{OK: false, ErrorCode: "node_call_failed", Message: err.Error()}, nil
	}
	return out, nil
}

func (c *Controller) callNodeReconnect(ctx context.Context) (nodehid.DeviceStateSnapshot, error) {
	c.mu.RLock()
	machine := c.cfg.SelectedMachine()
	hub := c.hub
	c.mu.RUnlock()
	if machine == "" || hub == nil {
		return nodehid.DeviceStateSnapshot{Connected: false, Transport: "unknown", LastError: "no host computer selected"}, nil
	}
	cctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	var st nodehid.DeviceStateSnapshot
	if err := hub.CallNode(cctx, machine, "hid."+nodehid.MethodReconnect, struct{}{}, &st); err != nil {
		return nodehid.DeviceStateSnapshot{Connected: false, Transport: "unknown", LastError: err.Error()}, nil
	}
	c.applyDeviceState(ctx, st)
	return st, nil
}

func (c *Controller) callNodeOpenPrivacySettings(ctx context.Context) (hid.PrivacyAssistResult, error) {
	c.mu.RLock()
	machine := c.cfg.SelectedMachine()
	hub := c.hub
	c.mu.RUnlock()
	if machine == "" {
		return hid.PrivacyAssistResult{}, &ext.Error{
			Code:    "no_machine_selected",
			Message: "no host computer selected",
		}
	}
	if hub == nil {
		return hid.PrivacyAssistResult{}, &ext.Error{
			Code:    "node_call_failed",
			Message: "hub unavailable",
		}
	}
	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var out hid.PrivacyAssistResult
	if err := hub.CallNode(cctx, machine, "hid."+nodehid.MethodOpenPrivacySettings, map[string]any{}, &out); err != nil {
		return hid.PrivacyAssistResult{}, &ext.Error{
			Code:    "node_call_failed",
			Message: err.Error(),
		}
	}
	return out, nil
}
