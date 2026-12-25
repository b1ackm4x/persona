// Package keymap persists and validates Keymap v2 in data_dir/keymap.json:
//   - Closed allowlist of 18 safe read-only actions across Conversations, Navigation, and Page
//   - Runtime ban on 5 forbidden categories (approve/answer card, send message/submit draft,
//     delete/archive conversation, change permission mode, synthesize KeyboardEvent)
//   - 20-entry nav.settings target allowlist (19 Settings v2 categories + "workbench")
//   - Presets ("conversations", "navigation"), per-slot and bulk slot-mode switching with
//     no-op guard, single-step atomic undo snapshot, validated JSON import/export, and
//     6-key RGB calibration state machine.
package keymap

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/gestures"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
)

// SchemaVersion is the persisted keymap format version.
const SchemaVersion = 2

// SlotCount is the number of RGB conversation slots (AG00..AG05).
const SlotCount = 6

// MaxBindings caps the number of custom key entries in State.Bindings.
const MaxBindings = 64

// Presets supported by Keymap v2.
const (
	PresetConversations = "conversations"
	PresetNavigation    = "navigation"
	PresetCustom        = "custom"
)

// SlotMode controls single-press vs double-press behavior on conversation slot keys.
type SlotMode string

const (
	SlotModePreviewOpen SlotMode = "preview_open"
	SlotModeDirectOpen  SlotMode = "direct_open"
	SlotModeCustom      SlotMode = "custom"
)

// Valid reports whether m is a assignable preset slot mode.
func (m SlotMode) Valid() bool {
	return m == SlotModePreviewOpen || m == SlotModeDirectOpen
}

// Closed allowlist of 18 safe read-only action IDs.
const (
	// Conversations (6)
	ActionSlotPreview         = "slot.preview"
	ActionSlotOpen            = "slot.open"
	ActionNavPersona          = "nav.persona"
	ActionAttentionNextGlobal = "attention.next_global"
	ActionAttentionNextBound  = "attention.next_bound"
	ActionConvNewDraft        = "conv.new_draft"

	// Navigation (7)
	ActionNavJump     = "nav.jump"
	ActionNavCommands = "nav.commands"
	ActionNavPrevTab  = "nav.prev_tab"
	ActionNavNextTab  = "nav.next_tab"
	ActionNavPrevRow  = "nav.prev_row"
	ActionNavNextRow  = "nav.next_row"
	ActionNavSettings = "nav.settings"

	// Page (5)
	ActionPageFocusInput   = "page.focus_input"
	ActionPageFocusCard    = "page.focus_card"
	ActionPageRightPanel   = "page.right_panel"
	ActionPageLeftSidebar  = "page.left_sidebar"
	ActionPageTerminalChat = "page.terminal_chat"
)

// Five explicitly banned action categories enforced at runtime.
const (
	ForbiddenApproveOrAnswerCard         = "approve_or_answer_card"
	ForbiddenSendMessageOrSubmitDraft    = "send_message_or_submit_draft"
	ForbiddenDeleteOrArchiveConversation = "delete_or_archive_conversation"
	ForbiddenChangePermissionMode        = "change_permission_mode"
	ForbiddenSynthesizeKeyboardEvent     = "synthesize_keyboard_event"
)

// ForbiddenCategories lists all 5 banned action categories in deterministic order.
var ForbiddenCategories = []string{
	ForbiddenApproveOrAnswerCard,
	ForbiddenSendMessageOrSubmitDraft,
	ForbiddenDeleteOrArchiveConversation,
	ForbiddenChangePermissionMode,
	ForbiddenSynthesizeKeyboardEvent,
}

// ActionMeta describes one safe read-only action for UI discovery and validation.
type ActionMeta struct {
	ID          string `json:"id"`
	Group       string `json:"group"`
	Label       string `json:"label"`
	Description string `json:"description"`
	NeedsSlot   bool   `json:"needs_slot,omitempty"`
	NeedsTarget bool   `json:"needs_target,omitempty"`
}

// SafeActionsCatalog lists the closed 18-action allowlist in workbench display order.
var SafeActionsCatalog = []ActionMeta{
	{ID: ActionSlotPreview, Group: "conversations", Label: "Preview Slot Conversation", Description: "Show the floating status preview overlay for the target conversation slot.", NeedsSlot: true},
	{ID: ActionSlotOpen, Group: "conversations", Label: "Open Slot Conversation", Description: "Navigate directly to the target conversation slot.", NeedsSlot: true},
	{ID: ActionNavPersona, Group: "conversations", Label: "Open Persona Assistant", Description: "Jump to the main Persona Assistant conversation."},
	{ID: ActionAttentionNextGlobal, Group: "conversations", Label: "Next Attention (All)", Description: "Jump to the next conversation needing attention across all active sessions."},
	{ID: ActionAttentionNextBound, Group: "conversations", Label: "Next Attention (Slots 1-6)", Description: "Jump to the next conversation needing attention among the 6 keypad slots."},
	{ID: ActionConvNewDraft, Group: "conversations", Label: "New Conversation Draft", Description: "Open the Persona Assistant view and focus the message input without sending."},

	{ID: ActionNavJump, Group: "navigation", Label: "Quick Jump", Description: "Toggle the quick jump palette."},
	{ID: ActionNavCommands, Group: "navigation", Label: "Command Palette", Description: "Open the read-only command palette."},
	{ID: ActionNavPrevTab, Group: "navigation", Label: "Previous Tab", Description: "Switch to the previous workspace tab."},
	{ID: ActionNavNextTab, Group: "navigation", Label: "Next Tab", Description: "Switch to the next workspace tab."},
	{ID: ActionNavPrevRow, Group: "navigation", Label: "Previous Conversation Row", Description: "Move selection to the previous row in the current list."},
	{ID: ActionNavNextRow, Group: "navigation", Label: "Next Conversation Row", Description: "Move selection to the next row in the current list."},
	{ID: ActionNavSettings, Group: "navigation", Label: "Open Settings / Workbench", Description: "Navigate to a specific Settings v2 category or the Codex Micro Workbench.", NeedsTarget: true},

	{ID: ActionPageFocusInput, Group: "page", Label: "Focus Message Input", Description: "Move keyboard focus to the conversation message composer without submitting."},
	{ID: ActionPageFocusCard, Group: "page", Label: "Focus Waiting Card", Description: "Scroll to and focus the active waiting card without approving or answering it."},
	{ID: ActionPageRightPanel, Group: "page", Label: "Toggle Right Panel", Description: "Show or hide the right detail panel."},
	{ID: ActionPageLeftSidebar, Group: "page", Label: "Toggle Left Sidebar", Description: "Show or hide the left navigation sidebar."},
	{ID: ActionPageTerminalChat, Group: "page", Label: "Toggle Terminal / Chat View", Description: "Switch between terminal and chat presentation on agent sessions."},
}

var allowedActionsByID = func() map[string]ActionMeta {
	m := make(map[string]ActionMeta, len(SafeActionsCatalog))
	for _, a := range SafeActionsCatalog {
		m[a.ID] = a
	}
	return m
}()

// AllowedSettingsTargets lists the 20 permitted nav.settings targets:
// all 19 Settings v2 categories plus "workbench".
var AllowedSettingsTargets = []string{
	"general",
	"appearance",
	"interface-layout",
	"notifications",
	"shortcuts",
	"assistant",
	"memory",
	"knowledge",
	"automation",
	"safety",
	"background-ai",
	"models",
	"agents",
	"repositories",
	"skills",
	"integrations",
	"devices",
	"hub",
	"labs",
	"workbench",
}

var allowedSettingsSet = func() map[string]struct{} {
	m := make(map[string]struct{}, len(AllowedSettingsTargets))
	for _, t := range AllowedSettingsTargets {
		m[t] = struct{}{}
	}
	return m
}()

var safeRouteSegRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)
var safeKeyCodeRe = regexp.MustCompile(`^[A-Z0-9_]{2,24}$`)

// Validation and state errors.
var (
	ErrInvalidAction         = errors.New("keymap: invalid action")
	ErrInvalidKey            = errors.New("keymap: invalid key code")
	ErrInvalidSlot           = errors.New("keymap: slot index must be 0..5")
	ErrInvalidSlotMode       = errors.New("keymap: invalid slot mode")
	ErrInvalidPreset         = errors.New("keymap: invalid preset")
	ErrInvalidSettingsTarget = errors.New("keymap: invalid nav.settings target")
	ErrTooManyBindings       = errors.New("keymap: bindings count exceeds maximum of 64")
	ErrNothingToUndo         = errors.New("keymap: no undo snapshot available")
	ErrCalibrationInactive   = errors.New("keymap: RGB calibration is not active")
)

// ForbiddenActionError is returned when an action falls into one of the 5 banned categories.
type ForbiddenActionError struct {
	Action   string
	Category string
}

func (e *ForbiddenActionError) Error() string {
	return fmt.Sprintf("keymap: action %q is forbidden (%s)", e.Action, e.Category)
}

func (e *ForbiddenActionError) Unwrap() error { return ErrInvalidAction }

// ClassifyForbiddenAction checks whether rawAction belongs to one of the 5 banned categories.
func ClassifyForbiddenAction(rawAction string) (string, bool) {
	lower := strings.ToLower(strings.TrimSpace(rawAction))
	if lower == "" {
		return "", false
	}
	if _, allowed := allowedActionsByID[lower]; allowed {
		return "", false
	}
	hasAny := func(tokens ...string) bool {
		for _, tok := range tokens {
			if strings.Contains(lower, tok) {
				return true
			}
		}
		return false
	}
	switch {
	case hasAny("approve", "reject_card", "answer", "decide", "confirm_card", "interaction."):
		return ForbiddenApproveOrAnswerCard, true
	case hasAny("send", "submit", "post_message", "reply"):
		return ForbiddenSendMessageOrSubmitDraft, true
	case hasAny("delete", "remove", "archive", "trash", "purge"):
		return ForbiddenDeleteOrArchiveConversation, true
	case hasAny("permission", "bypass", "yolo", "auto_approve", "trust_mode"):
		return ForbiddenChangePermissionMode, true
	case hasAny("keyboard", "keyevent", "key_event", "keydown", "keyup", "keypress", "synthesize", "send_keys", "type_text"):
		return ForbiddenSynthesizeKeyboardEvent, true
	default:
		return "", false
	}
}

// IsAllowedAction reports whether id is in the 18-entry safe action allowlist.
func IsAllowedAction(id string) bool {
	_, ok := allowedActionsByID[id]
	return ok
}

// IsAllowedSettingsTarget reports whether target is in the 20-entry nav.settings allowlist.
func IsAllowedSettingsTarget(target string) bool {
	_, ok := allowedSettingsSet[target]
	return ok
}

// ValidRouteSegment reports whether seg is safe for /persona/<mid>/<sid> URL segments.
func ValidRouteSegment(seg string) bool {
	return seg != "new" && safeRouteSegRe.MatchString(seg)
}

// ActionSpec binds one gesture (tap, double, or hold) to a safe read-only action.
type ActionSpec struct {
	Action string `json:"action"`
	Slot   *int   `json:"slot,omitempty"`
	Target string `json:"target,omitempty"`
}

// IsZero reports whether the gesture slot is unbound.
func (a ActionSpec) IsZero() bool {
	return strings.TrimSpace(a.Action) == ""
}

// Equal compares two ActionSpec values semantically.
func (a ActionSpec) Equal(other ActionSpec) bool {
	if a.Action != other.Action || a.Target != other.Target {
		return false
	}
	if (a.Slot == nil) != (other.Slot == nil) {
		return false
	}
	if a.Slot != nil && *a.Slot != *other.Slot {
		return false
	}
	return true
}

func (a ActionSpec) clone() ActionSpec {
	out := a
	if a.Slot != nil {
		v := *a.Slot
		out.Slot = &v
	}
	return out
}

// NormalizeAndValidate validates an ActionSpec against the 18-action allowlist,
// 5 forbidden categories, slot bounds, and 20 settings targets.
func (a ActionSpec) NormalizeAndValidate(defaultSlot int) (ActionSpec, error) {
	act := strings.TrimSpace(a.Action)
	if act == "" {
		return ActionSpec{}, nil
	}
	if cat, forbidden := ClassifyForbiddenAction(act); forbidden {
		return ActionSpec{}, &ForbiddenActionError{Action: act, Category: cat}
	}
	meta, ok := allowedActionsByID[act]
	if !ok {
		return ActionSpec{}, fmt.Errorf("%w: %q is not in the 18 safe read-only actions", ErrInvalidAction, act)
	}

	out := ActionSpec{Action: act}
	if meta.NeedsSlot {
		slot := defaultSlot
		if a.Slot != nil {
			slot = *a.Slot
		}
		if slot < 0 || slot >= SlotCount {
			return ActionSpec{}, ErrInvalidSlot
		}
		out.Slot = &slot
	}

	if meta.NeedsTarget {
		target := strings.TrimSpace(a.Target)
		if target == "" {
			target = "general"
		}
		if !IsAllowedSettingsTarget(target) {
			return ActionSpec{}, fmt.Errorf("%w: %q", ErrInvalidSettingsTarget, target)
		}
		out.Target = target
	} else if strings.TrimSpace(a.Target) != "" {
		return ActionSpec{}, fmt.Errorf("%w: action %q does not accept a target", ErrInvalidAction, act)
	}
	return out, nil
}

// KeyBinding holds the tap, double, and hold actions for one physical key.
type KeyBinding struct {
	Tap    ActionSpec `json:"tap,omitempty"`
	Double ActionSpec `json:"double,omitempty"`
	Hold   ActionSpec `json:"hold,omitempty"`
}

// Equal reports whether two KeyBindings are identical.
func (b KeyBinding) Equal(other KeyBinding) bool {
	return b.Tap.Equal(other.Tap) && b.Double.Equal(other.Double) && b.Hold.Equal(other.Hold)
}

func (b KeyBinding) clone() KeyBinding {
	return KeyBinding{
		Tap:    b.Tap.clone(),
		Double: b.Double.clone(),
		Hold:   b.Hold.clone(),
	}
}

// GestureProfile projects KeyBinding into gestures.BindingProfile.
func (b KeyBinding) GestureProfile() gestures.BindingProfile {
	return gestures.BindingProfile{
		Tap:    b.Tap.Action,
		Double: b.Double.Action,
		Hold:   b.Hold.Action,
	}
}

// InferSlotMode inspects a conversation slot key's binding to determine its SlotMode.
func (b KeyBinding) InferSlotMode(slot int) SlotMode {
	if b.Hold.IsZero() &&
		b.Tap.Action == ActionSlotPreview && slotMatches(b.Tap.Slot, slot) &&
		b.Double.Action == ActionSlotOpen && slotMatches(b.Double.Slot, slot) {
		return SlotModePreviewOpen
	}
	if b.Hold.IsZero() && b.Double.IsZero() &&
		b.Tap.Action == ActionSlotOpen && slotMatches(b.Tap.Slot, slot) {
		return SlotModeDirectOpen
	}
	return SlotModeCustom
}

func slotMatches(ptr *int, want int) bool {
	return ptr == nil || *ptr == want
}

func slotPtr(v int) *int {
	return &v
}

// SlotBindingForMode constructs the canonical KeyBinding for a conversation slot and mode.
func SlotBindingForMode(slot int, mode SlotMode) (KeyBinding, error) {
	if slot < 0 || slot >= SlotCount {
		return KeyBinding{}, ErrInvalidSlot
	}
	switch mode {
	case SlotModePreviewOpen:
		return KeyBinding{
			Tap:    ActionSpec{Action: ActionSlotPreview, Slot: slotPtr(slot)},
			Double: ActionSpec{Action: ActionSlotOpen, Slot: slotPtr(slot)},
		}, nil
	case SlotModeDirectOpen:
		return KeyBinding{
			Tap: ActionSpec{Action: ActionSlotOpen, Slot: slotPtr(slot)},
		}, nil
	default:
		return KeyBinding{}, ErrInvalidSlotMode
	}
}

// SlotAssignment binds one of the 6 physical conversation slots to a Persona session.
type SlotAssignment struct {
	Slot      int    `json:"slot"`
	MachineID string `json:"machine_id,omitempty"`
	SessionID string `json:"session_id,omitempty"`
	Title     string `json:"title,omitempty"`
	Pinned    bool   `json:"pinned,omitempty"`
}

// IsBound reports whether the slot has an explicit (machine_id, session_id) pair.
func (s SlotAssignment) IsBound() bool {
	return s.MachineID != "" && s.SessionID != ""
}

// LightsConfig stores persisted RGB settings and replica LED calibration status.
type LightsConfig struct {
	Enabled          bool   `json:"enabled"`
	Brightness       int    `json:"brightness"`
	Verified         bool   `json:"verified"`
	VerifiedFirmware string `json:"verified_firmware,omitempty"`
	LEDMap           [6]int `json:"led_map"`
}

// CalibrationState tracks an interactive 6-key RGB calibration session in memory.
type CalibrationState struct {
	Active         bool    `json:"active"`
	Step           int     `json:"step"`
	Confirmed      [6]bool `json:"confirmed"`
	WorkingLEDMap  [6]int  `json:"working_led_map"`
	CompletedSteps int     `json:"completed_steps"`
}

// State is the persisted Keymap v2 document in data_dir/keymap.json.
type State struct {
	Version       int                   `json:"version"`
	ActivePreset  string                `json:"active_preset"`
	AutoFillSlots bool                  `json:"auto_fill_slots"`
	Lights        LightsConfig          `json:"lights"`
	Slots         [6]SlotAssignment     `json:"slots"`
	Bindings      map[string]KeyBinding `json:"bindings"`
}

func (s State) clone() State {
	cp := s
	cp.Bindings = make(map[string]KeyBinding, len(s.Bindings))
	for k, v := range s.Bindings {
		cp.Bindings[k] = v.clone()
	}
	return cp
}

func (s State) bindingsEqual(other State) bool {
	if s.ActivePreset != other.ActivePreset || len(s.Bindings) != len(other.Bindings) {
		return false
	}
	for k, v := range s.Bindings {
		ov, ok := other.Bindings[k]
		if !ok || !v.Equal(ov) {
			return false
		}
	}
	return true
}

// DefaultState returns the factory Keymap v2 state (Conversations preset, LightsVerified=false).
func DefaultState() State {
	var slots [6]SlotAssignment
	for i := range SlotCount {
		slots[i] = SlotAssignment{Slot: i}
	}
	return State{
		Version:       SchemaVersion,
		ActivePreset:  PresetConversations,
		AutoFillSlots: true,
		Lights: LightsConfig{
			Enabled:    true,
			Brightness: 80,
			Verified:   false, // Defaults false on replica until all 6 calibration steps are confirmed.
			LEDMap:     [6]int{0, 1, 2, 3, 4, 5},
		},
		Slots:    slots,
		Bindings: PresetBindings(PresetConversations),
	}
}

// PresetBindings returns a fresh binding table for "conversations" or "navigation".
func PresetBindings(preset string) map[string]KeyBinding {
	out := make(map[string]KeyBinding, len(protocol.AllKnownKeys))
	for slot := range SlotCount {
		b, _ := SlotBindingForMode(slot, SlotModePreviewOpen)
		out[protocol.ConversationKeys[slot]] = b
	}
	switch preset {
	case PresetNavigation:
		out[protocol.KeyACT06] = KeyBinding{Tap: ActionSpec{Action: ActionNavJump}}
		out[protocol.KeyACT07] = KeyBinding{Tap: ActionSpec{Action: ActionNavCommands}}
		out[protocol.KeyACT08] = KeyBinding{Tap: ActionSpec{Action: ActionNavPrevTab}}
		out[protocol.KeyACT09] = KeyBinding{Tap: ActionSpec{Action: ActionNavNextTab}}
		out[protocol.KeyACT10] = KeyBinding{Tap: ActionSpec{Action: ActionPageLeftSidebar}}
		out[protocol.KeyACT11] = KeyBinding{Tap: ActionSpec{Action: ActionPageRightPanel}}
		out[protocol.KeyACT12] = KeyBinding{
			Tap:  ActionSpec{Action: ActionPageTerminalChat},
			Hold: ActionSpec{Action: ActionNavSettings, Target: "workbench"},
		}
		out[protocol.KeyENCCW] = KeyBinding{Tap: ActionSpec{Action: ActionNavNextTab}}
		out[protocol.KeyENCCCW] = KeyBinding{Tap: ActionSpec{Action: ActionNavPrevTab}}
		out[protocol.KeyENCCLK] = KeyBinding{Tap: ActionSpec{Action: ActionPageFocusInput}}

	default: // PresetConversations
		out[protocol.KeyACT06] = KeyBinding{
			Tap:  ActionSpec{Action: ActionAttentionNextGlobal},
			Hold: ActionSpec{Action: ActionAttentionNextBound},
		}
		out[protocol.KeyACT07] = KeyBinding{Tap: ActionSpec{Action: ActionNavPersona}}
		out[protocol.KeyACT08] = KeyBinding{Tap: ActionSpec{Action: ActionConvNewDraft}}
		out[protocol.KeyACT09] = KeyBinding{Tap: ActionSpec{Action: ActionPageFocusCard}}
		out[protocol.KeyACT10] = KeyBinding{Tap: ActionSpec{Action: ActionPageFocusInput}}
		out[protocol.KeyACT11] = KeyBinding{
			Tap:  ActionSpec{Action: ActionPageRightPanel},
			Hold: ActionSpec{Action: ActionPageLeftSidebar},
		}
		out[protocol.KeyACT12] = KeyBinding{
			Tap:  ActionSpec{Action: ActionNavSettings, Target: "workbench"},
			Hold: ActionSpec{Action: ActionNavCommands},
		}
		out[protocol.KeyENCCW] = KeyBinding{Tap: ActionSpec{Action: ActionNavNextRow}}
		out[protocol.KeyENCCCW] = KeyBinding{Tap: ActionSpec{Action: ActionNavPrevRow}}
		out[protocol.KeyENCCLK] = KeyBinding{Tap: ActionSpec{Action: ActionNavJump}}
	}
	return out
}

// Store manages persisted Keymap v2 state, single-step atomic undo, and 6-key RGB calibration.
type Store struct {
	mu           sync.RWMutex
	path         string
	fresh        bool
	state        State
	undoSnapshot *State
	calibration  CalibrationState
}

// OpenStore loads data_dir/keymap.json if present, or initializes DefaultState.
func OpenStore(dataDir string) (*Store, error) {
	s := &Store{
		fresh: true,
		state: DefaultState(),
	}
	if strings.TrimSpace(dataDir) != "" {
		if err := os.MkdirAll(dataDir, 0o700); err != nil {
			return nil, fmt.Errorf("keymap: create data dir: %w", err)
		}
		s.path = filepath.Join(dataDir, "keymap.json")
		raw, err := os.ReadFile(s.path)
		switch {
		case errors.Is(err, os.ErrNotExist):
			s.fresh = true
			if err := s.persistLocked(); err != nil {
				return nil, err
			}
		case err != nil:
			return nil, fmt.Errorf("keymap: read keymap.json: %w", err)
		case len(bytes.TrimSpace(raw)) == 0:
			s.fresh = false
			if err := s.persistLocked(); err != nil {
				return nil, err
			}
		default:
			loaded, parseErr := validateAndNormalizeState(raw)
			if parseErr != nil {
				return nil, fmt.Errorf("keymap: invalid persisted keymap.json: %w", parseErr)
			}
			s.state = loaded
			s.fresh = false
		}
	}
	return s, nil
}

// IsFresh reports whether OpenStore created a new keymap.json rather than loading an existing file from disk.
func (s *Store) IsFresh() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.fresh
}

// Snapshot returns an immutable copy of current keymap state, undo availability, and calibration status.
func (s *Store) Snapshot() (State, bool, CalibrationState) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state.clone(), s.undoSnapshot != nil, s.calibration
}

// EffectiveLightsVerified reports whether RGB status LEDs are verified for the attached device.
// When Lights.Verified is false, lights are enabled automatically ONLY when device.status has
// confirmed an official firmware version on a non-replica unit; unknown/empty firmware (such as
// a BLE replica named "Codex Micro" before device.status completes) and replica firmwares stay
// false until all 6 calibration steps are confirmed.
func (s *Store) EffectiveLightsVerified(isReplica bool, firmwareVersion string) bool {
	s.mu.RLock()
	verified := s.state.Lights.Verified
	s.mu.RUnlock()
	if verified {
		return true
	}
	return !isReplica && protocol.IsOfficialFirmware(firmwareVersion)
}

// LookupGestureProfile returns the gestures.BindingProfile for a physical key.
func (s *Store) LookupGestureProfile(key string) gestures.BindingProfile {
	s.mu.RLock()
	defer s.mu.RUnlock()
	b, ok := s.state.Bindings[key]
	if !ok {
		return gestures.BindingProfile{}
	}
	return b.GestureProfile()
}

// ResolveGesture returns the bound ActionSpec for (key, gesture).
func (s *Store) ResolveGesture(key string, g gestures.GestureKind) (ActionSpec, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	b, ok := s.state.Bindings[key]
	if !ok {
		return ActionSpec{}, false
	}
	var spec ActionSpec
	switch g {
	case gestures.GestureTap:
		spec = b.Tap
	case gestures.GestureDouble:
		spec = b.Double
	case gestures.GestureHold:
		spec = b.Hold
	}
	if spec.IsZero() {
		return ActionSpec{}, false
	}
	return spec.clone(), true
}

// ApplyConfigDefaults synchronizes manifest configuration defaults (lights_enabled, brightness)
// when first initialized without clobbering calibrated LED mappings.
func (s *Store) ApplyConfigDefaults(lightsEnabled bool, brightness int) error {
	brightness = clampBrightness(brightness)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state.Lights.Enabled == lightsEnabled && s.state.Lights.Brightness == brightness {
		return nil
	}
	s.state.Lights.Enabled = lightsEnabled
	s.state.Lights.Brightness = brightness
	return s.persistLocked()
}

// SaveBinding validates and updates one key's binding, recording an atomic undo snapshot if changed.
func (s *Store) SaveBinding(key string, binding KeyBinding) (bool, error) {
	key = strings.TrimSpace(key)
	if !validKeyCode(key) {
		return false, fmt.Errorf("%w: %q", ErrInvalidKey, key)
	}
	defaultSlot, isSlot := protocol.SlotIndexForKey(key)
	if !isSlot {
		defaultSlot = 0
	}
	norm, err := normalizeKeyBinding(key, binding, defaultSlot)
	if err != nil {
		return false, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.state.Bindings[key]; !exists && len(s.state.Bindings) >= MaxBindings {
		return false, fmt.Errorf("%w (got %d)", ErrTooManyBindings, len(s.state.Bindings)+1)
	}
	cur := s.state.Bindings[key]
	if cur.Equal(norm) {
		return false, nil
	}
	prev := s.state.clone()
	s.state.Bindings[key] = norm
	s.state.ActivePreset = PresetCustom
	if err := s.persistLocked(); err != nil {
		s.state = prev
		return false, err
	}
	s.undoSnapshot = &prev
	return true, nil
}

// ApplyPreset switches the key bindings to "conversations" or "navigation" while keeping slot assignments.
// If bindings and preset already match, it is a no-op and preserves the existing undo snapshot.
func (s *Store) ApplyPreset(preset string) (bool, error) {
	preset = strings.TrimSpace(preset)
	if preset != PresetConversations && preset != PresetNavigation {
		return false, fmt.Errorf("%w: %q", ErrInvalidPreset, preset)
	}
	nextBindings := PresetBindings(preset)

	s.mu.Lock()
	defer s.mu.Unlock()
	candidate := s.state.clone()
	candidate.ActivePreset = preset
	candidate.Bindings = nextBindings
	if s.state.bindingsEqual(candidate) {
		return false, nil
	}
	prev := s.state.clone()
	s.state = candidate
	if err := s.persistLocked(); err != nil {
		s.state = prev
		return false, err
	}
	s.undoSnapshot = &prev
	return true, nil
}

// SetSlotMode switches one conversation slot key (0..5) between "preview_open" and "direct_open".
// No-op if already matching so undo snapshot is never clobbered.
func (s *Store) SetSlotMode(slot int, mode SlotMode) (bool, error) {
	next, err := SlotBindingForMode(slot, mode)
	if err != nil {
		return false, err
	}
	key := protocol.ConversationKeys[slot]

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state.Bindings[key].Equal(next) {
		return false, nil
	}
	prev := s.state.clone()
	s.state.Bindings[key] = next
	if err := s.persistLocked(); err != nil {
		s.state = prev
		return false, err
	}
	s.undoSnapshot = &prev
	return true, nil
}

// ApplyAllSlotMode bulk-applies "preview_open" or "direct_open" across all 6 conversation keys.
// If all 6 slots already match mode, it returns (false, nil) without touching undoSnapshot!
func (s *Store) ApplyAllSlotMode(mode SlotMode) (bool, error) {
	if !mode.Valid() {
		return false, ErrInvalidSlotMode
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	changed := false
	nextState := s.state.clone()
	for slot := range SlotCount {
		b, err := SlotBindingForMode(slot, mode)
		if err != nil {
			return false, err
		}
		key := protocol.ConversationKeys[slot]
		if !nextState.Bindings[key].Equal(b) {
			nextState.Bindings[key] = b
			changed = true
		}
	}
	if !changed {
		return false, nil
	}
	prev := s.state.clone()
	s.state = nextState
	if err := s.persistLocked(); err != nil {
		s.state = prev
		return false, err
	}
	s.undoSnapshot = &prev
	return true, nil
}

// Undo atomically restores the single-step pre-mutation keymap snapshot.
func (s *Store) Undo() (State, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.undoSnapshot == nil {
		return State{}, ErrNothingToUndo
	}
	restored := s.undoSnapshot.clone()
	// Preserve live hardware calibration & lights config if only bindings were undone,
	// while restoring bindings, preset, and slots from the snapshot.
	restored.Lights = s.state.Lights
	prev := s.state
	s.state = restored
	if err := s.persistLocked(); err != nil {
		s.state = prev
		return State{}, err
	}
	s.undoSnapshot = nil
	return s.state.clone(), nil
}

// SetLightsConfig updates lights_enabled, brightness (10..100), and/or auto_fill_slots.
func (s *Store) SetLightsConfig(enabled *bool, brightness *int, autoFill *bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	prev := s.state.clone()
	if enabled != nil {
		s.state.Lights.Enabled = *enabled
	}
	if brightness != nil {
		if *brightness < 10 || *brightness > 100 {
			return errors.New("keymap: brightness must be between 10 and 100")
		}
		s.state.Lights.Brightness = *brightness
	}
	if autoFill != nil {
		s.state.AutoFillSlots = *autoFill
	}
	if err := s.persistLocked(); err != nil {
		s.state = prev
		return err
	}
	return nil
}

// AssignSlot binds or clears one conversation slot (0..5). Passing empty machineID & sessionID clears it.
func (s *Store) AssignSlot(slot int, machineID, sessionID, title string, pinned bool) error {
	if slot < 0 || slot >= SlotCount {
		return ErrInvalidSlot
	}
	machineID = strings.TrimSpace(machineID)
	sessionID = strings.TrimSpace(sessionID)
	title = strings.TrimSpace(title)
	if (machineID == "") != (sessionID == "") {
		return errors.New("keymap: machine_id and session_id must both be set or both be empty")
	}
	if machineID != "" && (!ValidRouteSegment(machineID) || !ValidRouteSegment(sessionID)) {
		return errors.New("keymap: invalid machine_id or session_id segment")
	}
	if len([]rune(title)) > 120 {
		r := []rune(title)
		title = string(r[:120])
	}
	if machineID == "" {
		pinned = false
		title = ""
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	prev := s.state.clone()
	s.state.Slots[slot] = SlotAssignment{
		Slot:      slot,
		MachineID: machineID,
		SessionID: sessionID,
		Title:     title,
		Pinned:    pinned,
	}
	if err := s.persistLocked(); err != nil {
		s.state = prev
		return err
	}
	return nil
}

// ClearAllSlots atomically resets all 6 conversation slots to unbound.
// If at least one slot was non-empty, it persists the cleared state and records
// an atomic undo snapshot; if all slots are already empty, it is a no-op.
func (s *Store) ClearAllSlots() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	changed := false
	for i := range SlotCount {
		sl := s.state.Slots[i]
		if sl.MachineID != "" || sl.SessionID != "" || sl.Title != "" || sl.Pinned {
			changed = true
			break
		}
	}
	if !changed {
		return nil
	}
	prev := s.state.clone()
	for i := range SlotCount {
		s.state.Slots[i] = SlotAssignment{Slot: i}
	}
	if err := s.persistLocked(); err != nil {
		s.state = prev
		return err
	}
	prevCopy := prev
	s.undoSnapshot = &prevCopy
	return nil
}

// StartCalibration begins the 6-key RGB LED verification and mapping flow at physical LED 0.
func (s *Store) StartCalibration() CalibrationState {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calibration = CalibrationState{
		Active:         true,
		Step:           0,
		WorkingLEDMap:  [6]int{-1, -1, -1, -1, -1, -1},
		CompletedSteps: 0,
	}
	return s.calibration
}

// AdvanceCalibration confirms the current calibration step (physical LED index = cal.Step),
// associating it with logicalSlot (defaults to cal.Step if nil). Once all 6 steps are confirmed,
// calibration completes, Lights.Verified becomes true, and LEDMap is persisted.
func (s *Store) AdvanceCalibration(logicalSlot *int, firmwareVersion string) (CalibrationState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.calibration.Active {
		return CalibrationState{}, ErrCalibrationInactive
	}
	step := s.calibration.Step
	targetLogical := step
	if logicalSlot != nil {
		targetLogical = *logicalSlot
	}
	if targetLogical < 0 || targetLogical >= SlotCount {
		return s.calibration, ErrInvalidSlot
	}

	// Ensure no other confirmed step already claimed targetLogical for a different physical LED.
	for l := range SlotCount {
		if l != targetLogical && s.calibration.WorkingLEDMap[l] == step {
			s.calibration.WorkingLEDMap[l] = -1
		}
	}
	if existingPhys := s.calibration.WorkingLEDMap[targetLogical]; existingPhys >= 0 && existingPhys != step {
		if s.calibration.Confirmed[existingPhys] {
			return s.calibration, fmt.Errorf("keymap: slot %d already assigned to physical LED %d", targetLogical+1, existingPhys)
		}
	}

	s.calibration.WorkingLEDMap[targetLogical] = step
	s.calibration.Confirmed[step] = true
	s.calibration.CompletedSteps = countConfirmed(s.calibration.Confirmed)

	// Advance to the next unconfirmed step, if any.
	nextStep := -1
	for i := 1; i <= SlotCount; i++ {
		cand := (step + i) % SlotCount
		if !s.calibration.Confirmed[cand] {
			nextStep = cand
			break
		}
	}
	if nextStep >= 0 {
		s.calibration.Step = nextStep
		return s.calibration, nil
	}

	// All 6 physical LEDs confirmed! Finalize permutation and persist verified=true.
	finalMap := s.calibration.WorkingLEDMap
	if !protocol.ValidLEDMap(finalMap) {
		finalMap = [6]int{0, 1, 2, 3, 4, 5}
	}
	prev := s.state.clone()
	s.state.Lights.Verified = true
	s.state.Lights.VerifiedFirmware = strings.TrimSpace(firmwareVersion)
	s.state.Lights.LEDMap = finalMap
	if err := s.persistLocked(); err != nil {
		s.state = prev
		return s.calibration, err
	}
	done := CalibrationState{
		Active:         false,
		Step:           SlotCount - 1,
		Confirmed:      [6]bool{true, true, true, true, true, true},
		WorkingLEDMap:  finalMap,
		CompletedSteps: SlotCount,
	}
	s.calibration = done
	return done, nil
}

// RetryCalibrationStep re-selects the current (or specified 0..5) calibration step to re-flash
// its physical LED without discarding earlier confirmed steps.
func (s *Store) RetryCalibrationStep(step *int) (CalibrationState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.calibration.Active {
		return CalibrationState{}, ErrCalibrationInactive
	}
	target := s.calibration.Step
	if step != nil {
		if *step < 0 || *step >= SlotCount {
			return s.calibration, ErrInvalidSlot
		}
		target = *step
		// Clear only the retried step if it had been confirmed, preserving all earlier steps!
		if s.calibration.Confirmed[target] {
			s.calibration.Confirmed[target] = false
			for l := range SlotCount {
				if s.calibration.WorkingLEDMap[l] == target {
					s.calibration.WorkingLEDMap[l] = -1
				}
			}
			s.calibration.CompletedSteps = countConfirmed(s.calibration.Confirmed)
		}
	}
	s.calibration.Step = target
	return s.calibration, nil
}

// CancelCalibration aborts an active calibration session without altering saved LightsVerified state.
func (s *Store) CancelCalibration() CalibrationState {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calibration = CalibrationState{}
	return s.calibration
}

// ExportJSON serializes the current Keymap v2 state as formatted JSON.
func (s *Store) ExportJSON() ([]byte, error) {
	s.mu.RLock()
	st := s.state.clone()
	s.mu.RUnlock()
	return json.MarshalIndent(st, "", "  ")
}

// ImportJSON strictly validates an imported Keymap v2 JSON payload and applies it atomically,
// recording a single-step undo snapshot if it differs from current state.
func (s *Store) ImportJSON(raw []byte) (bool, error) {
	if len(raw) > 256<<10 {
		return false, errors.New("keymap: import JSON exceeds 256 KiB")
	}
	imported, err := validateAndNormalizeState(raw)
	if err != nil {
		return false, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if statesEqual(s.state, imported) {
		return false, nil
	}
	prev := s.state.clone()
	s.state = imported
	if err := s.persistLocked(); err != nil {
		s.state = prev
		return false, err
	}
	s.undoSnapshot = &prev
	return true, nil
}

func statesEqual(a, b State) bool {
	return a.Version == b.Version &&
		a.ActivePreset == b.ActivePreset &&
		a.AutoFillSlots == b.AutoFillSlots &&
		a.Lights == b.Lights &&
		a.Slots == b.Slots &&
		a.bindingsEqual(b)
}

func countConfirmed(c [6]bool) int {
	n := 0
	for _, ok := range c {
		if ok {
			n++
		}
	}
	return n
}

func validKeyCode(key string) bool {
	if slices.Contains(protocol.AllKnownKeys[:], key) {
		return true
	}
	return safeKeyCodeRe.MatchString(key)
}

func normalizeKeyBinding(key string, b KeyBinding, defaultSlot int) (KeyBinding, error) {
	if protocol.IsPulseKey(key) && (!b.Double.IsZero() || !b.Hold.IsZero()) {
		return KeyBinding{}, fmt.Errorf("%w: rotary pulse key %q supports tap action only", ErrInvalidAction, key)
	}
	tap, err := b.Tap.NormalizeAndValidate(defaultSlot)
	if err != nil {
		return KeyBinding{}, err
	}
	dbl, err := b.Double.NormalizeAndValidate(defaultSlot)
	if err != nil {
		return KeyBinding{}, err
	}
	hold, err := b.Hold.NormalizeAndValidate(defaultSlot)
	if err != nil {
		return KeyBinding{}, err
	}
	return KeyBinding{Tap: tap, Double: dbl, Hold: hold}, nil
}

func validateAndNormalizeState(raw []byte) (State, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	var in State
	if err := dec.Decode(&in); err != nil {
		return State{}, err
	}
	if in.Version != SchemaVersion {
		return State{}, fmt.Errorf("unsupported keymap version %d (want %d)", in.Version, SchemaVersion)
	}
	switch in.ActivePreset {
	case "", PresetConversations, PresetNavigation, PresetCustom:
		if in.ActivePreset == "" {
			in.ActivePreset = PresetCustom
		}
	default:
		return State{}, fmt.Errorf("%w: %q", ErrInvalidPreset, in.ActivePreset)
	}
	in.Lights.Brightness = clampBrightness(in.Lights.Brightness)
	if !protocol.ValidLEDMap(in.Lights.LEDMap) {
		in.Lights.LEDMap = [6]int{0, 1, 2, 3, 4, 5}
	}

	for i := range SlotCount {
		sl := in.Slots[i]
		sl.Slot = i
		sl.MachineID = strings.TrimSpace(sl.MachineID)
		sl.SessionID = strings.TrimSpace(sl.SessionID)
		sl.Title = strings.TrimSpace(sl.Title)
		if (sl.MachineID == "") != (sl.SessionID == "") {
			return State{}, fmt.Errorf("slot %d must set both machine_id and session_id or neither", i)
		}
		if sl.MachineID != "" && (!ValidRouteSegment(sl.MachineID) || !ValidRouteSegment(sl.SessionID)) {
			return State{}, fmt.Errorf("slot %d has invalid machine_id or session_id", i)
		}
		in.Slots[i] = sl
	}

	if len(in.Bindings) > MaxBindings {
		return State{}, fmt.Errorf("%w (got %d)", ErrTooManyBindings, len(in.Bindings))
	}
	normBindings := make(map[string]KeyBinding, max(len(in.Bindings), len(protocol.AllKnownKeys)))
	// Seed defaults for standard keys only when bindings map is nil; otherwise preserve explicit unbound keys.
	if in.Bindings == nil {
		maps.Copy(normBindings, PresetBindings(PresetConversations))
	} else {
		for k, b := range in.Bindings {
			k = strings.TrimSpace(k)
			if !validKeyCode(k) {
				return State{}, fmt.Errorf("%w: %q", ErrInvalidKey, k)
			}
			defSlot, isSlot := protocol.SlotIndexForKey(k)
			if !isSlot {
				defSlot = 0
			}
			nb, err := normalizeKeyBinding(k, b, defSlot)
			if err != nil {
				return State{}, fmt.Errorf("key %s: %w", k, err)
			}
			normBindings[k] = nb
		}
	}
	in.Bindings = normBindings
	return in, nil
}

func clampBrightness(v int) int {
	if v == 0 {
		return 80
	}
	if v < 10 {
		return 10
	}
	if v > 100 {
		return 100
	}
	return v
}

func (s *Store) persistLocked() error {
	if s.path == "" {
		return nil
	}
	raw, err := json.MarshalIndent(s.state, "", "  ")
	if err != nil {
		return fmt.Errorf("keymap: marshal state: %w", err)
	}
	raw = append(raw, '\n')

	dir := filepath.Dir(s.path)
	tmp, err := os.CreateTemp(dir, ".keymap.json.tmp.*")
	if err != nil {
		return fmt.Errorf("keymap: create temp file: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()

	if _, err := tmp.Write(raw); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("keymap: write temp file: %w", err)
	}
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("keymap: chmod temp file: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("keymap: sync temp file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("keymap: close temp file: %w", err)
	}
	if err := os.Rename(tmpName, s.path); err != nil {
		return fmt.Errorf("keymap: atomic rename: %w", err)
	}
	cleanup = false
	return nil
}
