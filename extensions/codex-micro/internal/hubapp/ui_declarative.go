package hubapp

import (
	"cmp"
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/keymap"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/nodehid"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/rgb"
	"github.com/nwverse/persona/sdk/go/ext"
	"github.com/nwverse/persona/sdk/go/wire"
)

// Declarative fallback action IDs (prefixed so they never collide with the 15 web_bundle RPC actions).
const (
	DeclActionTogglePreset = "decl.toggle_preset"
	DeclActionReconnect    = "decl.reconnect"
	DeclActionTestLED      = "decl.test_led"
	DeclActionRefresh      = "decl.refresh"
)

//go:embed locales.json
var rawLocalesJSON []byte

type uiStrings struct {
	Title            string `json:"title"`
	SecDevice        string `json:"sec_device"`
	SecSlots         string `json:"sec_slots"`
	SecActions       string `json:"sec_actions"`
	NotConfigured    string `json:"not_configured"`
	NotConfiguredSub string `json:"not_configured_sub"`
	Connected        string `json:"connected"`
	Disconnected     string `json:"disconnected"`
	TransportLabel   string `json:"transport_label"`
	BatteryLabel     string `json:"battery_label"`
	ChargingSuffix   string `json:"charging_suffix"`
	PresetLabel      string `json:"preset_label"`
	PresetConv       string `json:"preset_conv"`
	PresetNav        string `json:"preset_nav"`
	PresetCustom     string `json:"preset_custom"`
	LightsLabel      string `json:"lights_label"`
	LightsOn         string `json:"lights_on"`
	LightsUnverified string `json:"lights_unverified"`
	LightsOff        string `json:"lights_off"`
	SlotUnbound      string `json:"slot_unbound"`
	BtnTogglePreset  string `json:"btn_toggle_preset"`
	BtnTestLED       string `json:"btn_test_led"`
	BtnReconnect     string `json:"btn_reconnect"`
	BtnRefresh       string `json:"btn_refresh"`
	ToastPreset      string `json:"toast_preset"`
	ToastReconnect   string `json:"toast_reconnect"`
	ToastLEDTested   string `json:"toast_led_tested"`
	ToastLEDFailed   string `json:"toast_led_failed"`
}

var localeCatalog = func() map[string]uiStrings {
	var out map[string]uiStrings
	if err := json.Unmarshal(rawLocalesJSON, &out); err != nil {
		panic(fmt.Errorf("hubapp: invalid embedded locales.json: %w", err))
	}
	return out
}()

func stringsForLocale(raw string) uiStrings {
	key := normalizeBundleLocale(raw)
	if tr, ok := localeCatalog[key]; ok {
		return tr
	}
	return localeCatalog["en"]
}

func isDeclarativeAction(action string) bool {
	switch action {
	case DeclActionTogglePreset, DeclActionReconnect, DeclActionTestLED, DeclActionRefresh:
		return true
	default:
		return false
	}
}

// RenderDeclarative renders the clean cross-platform fallback View for iOS, Android, and older hubs.
func (c *Controller) RenderDeclarative(_ context.Context, r *ext.UIRequest) (*wire.View, error) {
	c.mu.RLock()
	locale := cmp.Or(r.Locale, c.locale, "zh-Hans")
	machine := c.cfg.SelectedMachine()
	dev := c.device
	slots := c.resolvedSlots
	kmState, _, _ := c.store.Snapshot()
	verified := c.store.EffectiveLightsVerified(dev.IsReplica, dev.FirmwareVersion)
	c.mu.RUnlock()

	tr := stringsForLocale(locale)
	v := &wire.View{
		Title:        tr.Title,
		RefreshAfter: 30,
	}

	// Section 1: Connection, transport (USB/BLE), battery, firmware, and RGB status.
	var devItems []wire.Component
	if machine == "" {
		devItems = append(devItems,
			wire.Component{
				Type:     wire.ComponentRow,
				Title:    tr.NotConfigured,
				Subtitle: tr.NotConfiguredSub,
				Badge:    &wire.Badge{Text: tr.Disconnected, Tone: wire.ToneCaution},
			},
		)
	} else {
		connBadge := &wire.Badge{Text: tr.Disconnected, Tone: wire.ToneNeutral}
		if dev.Connected {
			connBadge = &wire.Badge{Text: tr.Connected, Tone: wire.TonePositive}
		}
		prodTitle := cmp.Or(dev.Product, "Codex Micro")
		subParts := []string{machine}
		if dev.FirmwareVersion != "" {
			subParts = append(subParts, "FW "+dev.FirmwareVersion)
		}
		if !dev.Connected && dev.LastError != "" {
			subParts = append(subParts, dev.LastError)
		}
		devItems = append(devItems, wire.Component{
			Type:     wire.ComponentRow,
			Title:    prodTitle,
			Subtitle: strings.Join(subParts, " - "),
			Badge:    connBadge,
		})

		transportDisplay := strings.ToUpper(cmp.Or(dev.Transport, "unknown"))
		devItems = append(devItems, wire.Component{
			Type:     wire.ComponentRow,
			Title:    tr.TransportLabel,
			Subtitle: transportDisplay,
		})

		if dev.Connected && dev.Battery > 0 {
			batText := fmt.Sprintf("%d%%", dev.Battery)
			if dev.IsCharging {
				batText += tr.ChargingSuffix
			}
			devItems = append(devItems, wire.Component{
				Type:     wire.ComponentRow,
				Title:    tr.BatteryLabel,
				Subtitle: batText,
			})
		}
	}

	presetTitle := tr.PresetCustom
	switch kmState.ActivePreset {
	case keymap.PresetConversations:
		presetTitle = tr.PresetConv
	case keymap.PresetNavigation:
		presetTitle = tr.PresetNav
	}
	devItems = append(devItems, wire.Component{
		Type:     wire.ComponentRow,
		Title:    tr.PresetLabel,
		Subtitle: presetTitle,
	})

	lightsSub := fmt.Sprintf("%s (%d%%)", tr.LightsOn, kmState.Lights.Brightness)
	lightsTone := wire.TonePositive
	if !kmState.Lights.Enabled {
		lightsSub = tr.LightsOff
		lightsTone = wire.ToneNeutral
	} else if !verified {
		lightsSub = tr.LightsUnverified
		lightsTone = wire.ToneCaution
	}
	devItems = append(devItems, wire.Component{
		Type:  wire.ComponentRow,
		Title: tr.LightsLabel,
		Badge: &wire.Badge{Text: lightsSub, Tone: lightsTone},
	})
	v.Sections = append(v.Sections, wire.Section{Title: tr.SecDevice, Items: devItems})

	// Section 2: 6 conversation slots.
	slotItems := make([]wire.Component, 0, keymap.SlotCount)
	for _, sl := range slots {
		rowTitle := fmt.Sprintf("%s - %s", sl.Key, cmp.Or(sl.Title, tr.SlotUnbound))
		rowSub := sl.Subtitle
		if sl.MachineID != "" && sl.SessionID != "" && rowSub == "" {
			rowSub = sl.MachineID
		}
		row := wire.Component{
			Type:     wire.ComponentRow,
			Title:    clipCleanRunes(rowTitle, 160),
			Subtitle: clipCleanRunes(rowSub, 160),
			Badge:    slotStatusBadge(sl.Status),
		}
		if sl.MachineID != "" && sl.SessionID != "" && keymap.ValidRouteSegment(sl.MachineID) && keymap.ValidRouteSegment(sl.SessionID) {
			row.Action = &wire.Action{
				ID:   fmt.Sprintf("open_slot_%d", sl.Slot),
				Open: fmt.Sprintf("persona://session/%s/%s", sl.MachineID, sl.SessionID),
			}
		}
		slotItems = append(slotItems, row)
	}
	v.Sections = append(v.Sections, wire.Section{Title: tr.SecSlots, Items: slotItems})

	// Section 3: Quick action buttons.
	v.Sections = append(v.Sections, wire.Section{
		Title: tr.SecActions,
		Items: []wire.Component{
			{Type: wire.ComponentButton, Title: tr.BtnTogglePreset, Action: &wire.Action{ID: DeclActionTogglePreset}},
			{Type: wire.ComponentButton, Title: tr.BtnTestLED, Action: &wire.Action{ID: DeclActionTestLED}},
			{Type: wire.ComponentButton, Title: tr.BtnReconnect, Action: &wire.Action{ID: DeclActionReconnect}},
			{Type: wire.ComponentButton, Title: tr.BtnRefresh, Action: &wire.Action{ID: DeclActionRefresh}},
		},
	})
	return v, nil
}

// DeclarativeAction handles declarative button actions and returns a refreshed View.
func (c *Controller) DeclarativeAction(ctx context.Context, r *ext.UIRequest) (*wire.ActionResult, error) {
	toast, err := c.runDeclarativeAction(ctx, r)
	if err != nil {
		return nil, err
	}
	view, err := c.RenderDeclarative(ctx, r)
	if err != nil {
		return nil, err
	}
	return &wire.ActionResult{View: view, Toast: toast}, nil
}

func (c *Controller) runDeclarativeAction(ctx context.Context, r *ext.UIRequest) (string, error) {
	c.mu.RLock()
	locale := cmp.Or(r.Locale, c.locale, "zh-Hans")
	c.mu.RUnlock()
	tr := stringsForLocale(locale)

	switch r.Action {
	case DeclActionTogglePreset:
		st, _, _ := c.store.Snapshot()
		next := keymap.PresetNavigation
		if st.ActivePreset == keymap.PresetNavigation {
			next = keymap.PresetConversations
		}
		if _, err := c.store.ApplyPreset(next); err != nil {
			return "", err
		}
		c.syncAfterMutation(ctx)
		return tr.ToastPreset, nil

	case DeclActionReconnect:
		_, _ = c.callNodeReconnect(ctx)
		c.RefreshSessions(ctx)
		return tr.ToastReconnect, nil

	case DeclActionTestLED:
		res, _ := c.callNodeTestLED(ctx, nodehid.TestLEDParams{
			Color:      [3]uint8{37, 99, 235},
			DurationMS: 800,
		})
		if res.OK {
			return tr.ToastLEDTested, nil
		}
		return tr.ToastLEDFailed, nil

	case DeclActionRefresh:
		c.probeNodeStatus(ctx)
		c.RefreshSessions(ctx)
		return "", nil
	}
	return "", nil
}

func slotStatusBadge(st rgb.SlotStatus) *wire.Badge {
	switch st {
	case rgb.StatusNeedsYou:
		return &wire.Badge{Text: "Needs you", Tone: wire.ToneCaution}
	case rgb.StatusBlocked:
		return &wire.Badge{Text: "Blocked", Tone: wire.ToneDanger}
	case rgb.StatusWorking:
		return &wire.Badge{Text: "Working", Tone: wire.TonePositive}
	case rgb.StatusUnread:
		return &wire.Badge{Text: "Unread", Tone: wire.TonePositive}
	case rgb.StatusIdle:
		return &wire.Badge{Text: "Idle", Tone: wire.ToneNeutral}
	case rgb.StatusOffline, rgb.StatusMissing:
		return &wire.Badge{Text: "Offline", Tone: wire.ToneNeutral}
	default:
		return &wire.Badge{Text: "Unbound", Tone: wire.ToneNeutral}
	}
}
