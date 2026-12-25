package hubapp

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/keymap"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/rgb"
)

// Client Surface Bridge v1 protocol constants (matching PR #1 web/src/lib/client-surface-bridge.ts).
const (
	ClientSurfaceCommandEvent    = "client_surface_command"
	ClientSurfaceProtocolVersion = 1
	PreviewDefaultTTLMS          = 4500
	PreviewNoticeTTLMS           = 3000

	limitPreviewTitle       = 120
	limitPreviewSubtitle    = 160
	limitPreviewBadge       = 40
	limitPreviewSlotLabel   = 24
	limitPreviewActionLabel = 40

	WorkbenchExtensionPath = "/extension/codex-micro/codex-micro"
)

// ClientSurfaceNavigate carries a validated SPA path for kind=="navigate".
type ClientSurfaceNavigate struct {
	Path string `json:"path"`
}

// ClientSurfaceShortcut carries one of the 13 read-only shortcut IDs for kind=="shortcut".
type ClientSurfaceShortcut struct {
	ID string `json:"id"`
}

// ClientSurfacePreview carries bounded text and metadata for kind=="preview.show".
type ClientSurfacePreview struct {
	Title       string `json:"title"`
	Subtitle    string `json:"subtitle,omitempty"`
	Status      string `json:"status,omitempty"`
	Badge       string `json:"badge,omitempty"`
	SlotLabel   string `json:"slot_label,omitempty"`
	ActionLabel string `json:"action_label,omitempty"`
	OpenPath    string `json:"open_path,omitempty"`
	TTLMS       int    `json:"ttl_ms,omitempty"`
}

// ClientSurfaceCommand is the v1 payload sent to hub.APIBroadcast("client_surface_command", ...).
type ClientSurfaceCommand struct {
	Version       int                    `json:"version"`
	OpID          string                 `json:"op_id,omitempty"`
	Kind          string                 `json:"kind"`
	TargetManager string                 `json:"target_manager,omitempty"`
	Navigate      *ClientSurfaceNavigate `json:"navigate,omitempty"`
	Shortcut      *ClientSurfaceShortcut `json:"shortcut,omitempty"`
	Preview       *ClientSurfacePreview  `json:"preview,omitempty"`
}

// ActionShortcutID maps each shortcut-backed keymap action to the exact PR #1 ALLOWED_SHORTCUT_IDS entry.
var actionToShortcutID = map[string]string{
	keymap.ActionNavPersona:          "persona",
	keymap.ActionNavJump:             "jump",
	keymap.ActionNavCommands:         "commands",
	keymap.ActionNavPrevTab:          "prev-tab",
	keymap.ActionNavNextTab:          "next-tab",
	keymap.ActionNavPrevRow:          "prev-row",
	keymap.ActionNavNextRow:          "next-row",
	keymap.ActionPageFocusInput:      "focus-input",
	keymap.ActionPageFocusCard:       "focus-card",
	keymap.ActionPageRightPanel:      "right-panel",
	keymap.ActionPageLeftSidebar:     "left-sidebar",
	keymap.ActionPageTerminalChat:    "terminal-chat",
}

// ResolvedSlot is the live view of one of the 6 physical conversation keys.
type ResolvedSlot struct {
	Slot       int            `json:"slot"`
	Key        string         `json:"key"`
	Mode       string         `json:"mode"`
	MachineID  string         `json:"machine_id,omitempty"`
	SessionID  string         `json:"session_id,omitempty"`
	Title      string         `json:"title,omitempty"`
	Subtitle   string         `json:"subtitle,omitempty"`
	Pinned     bool           `json:"pinned"`
	AutoFilled bool           `json:"auto_filled"`
	Status     rgb.SlotStatus `json:"status"`
	RGB        [3]uint8       `json:"rgb"`
	OpenPath   string         `json:"open_path,omitempty"`
}

func buildSessionOpenPath(machineID, sessionID string) string {
	if !keymap.ValidRouteSegment(machineID) || !keymap.ValidRouteSegment(sessionID) {
		return ""
	}
	return "/persona/" + machineID + "/" + sessionID
}

func buildSettingsPath(target string) string {
	target = strings.TrimSpace(target)
	if target == "workbench" {
		return WorkbenchExtensionPath
	}
	if target == "" || !keymap.IsAllowedSettingsTarget(target) {
		target = "general"
	}
	return "/settings?tab=" + target
}

func statusBadgeText(st rgb.SlotStatus) string {
	switch st {
	case rgb.StatusNeedsYou:
		return "Needs you"
	case rgb.StatusBlocked:
		return "Blocked"
	case rgb.StatusWorking:
		return "Working"
	case rgb.StatusUnread:
		return "Unread"
	case rgb.StatusIdle:
		return "Idle"
	case rgb.StatusOffline, rgb.StatusMissing:
		return "Offline"
	default:
		return "Unbound"
	}
}

func previewAllowedStatus(st rgb.SlotStatus) string {
	switch st {
	case rgb.StatusNeedsYou, rgb.StatusBlocked, rgb.StatusWorking, rgb.StatusUnread, rgb.StatusIdle, rgb.StatusUnbound, rgb.StatusOffline:
		return string(st)
	case rgb.StatusMissing:
		return string(rgb.StatusOffline)
	default:
		return string(rgb.StatusUnbound)
	}
}

func clipCleanRunes(s string, maxRunes int) string {
	// Collapse control chars/newlines to spaces as required by normalizeClientSurfacePreview.
	var b strings.Builder
	lastSpace := false
	for _, r := range s {
		if r < 0x20 || (r >= 0x7f && r <= 0x9f) || r == '\n' || r == '\r' || r == '\t' {
			if !lastSpace {
				b.WriteByte(' ')
				lastSpace = true
			}
			continue
		}
		lastSpace = r == ' '
		b.WriteRune(r)
	}
	cleaned := strings.TrimSpace(b.String())
	if utf8.RuneCountInString(cleaned) <= maxRunes {
		return cleaned
	}
	runes := []rune(cleaned)
	if maxRunes <= 1 {
		return string(runes[:max(maxRunes, 0)])
	}
	return strings.TrimSpace(string(runes[:maxRunes-1])) + "\u2026"
}

func buildSlotPreviewCommand(opID, manager string, slot ResolvedSlot) ClientSurfaceCommand {
	slotLabel := clipCleanRunes(fmt.Sprintf("Slot %d \u00b7 %s", slot.Slot+1, slot.Key), limitPreviewSlotLabel)
	if slot.OpenPath == "" {
		return ClientSurfaceCommand{
			Version:       ClientSurfaceProtocolVersion,
			OpID:          opID,
			Kind:          "preview.show",
			TargetManager: manager,
			Preview: &ClientSurfacePreview{
				Title:       clipCleanRunes(fmt.Sprintf("Slot %d is not bound", slot.Slot+1), limitPreviewTitle),
				Subtitle:    clipCleanRunes("Open Codex Micro Workbench to assign a conversation.", limitPreviewSubtitle),
				Status:      string(rgb.StatusUnbound),
				Badge:       "Unbound",
				SlotLabel:   slotLabel,
				ActionLabel: "Double-press to configure",
				OpenPath:    WorkbenchExtensionPath,
				TTLMS:       PreviewDefaultTTLMS,
			},
		}
	}

	title := clipCleanRunes(slot.Title, limitPreviewTitle)
	if title == "" {
		title = clipCleanRunes(slot.SessionID, limitPreviewTitle)
	}
	subtitle := clipCleanRunes(slot.Subtitle, limitPreviewSubtitle)
	if subtitle == "" {
		subtitle = clipCleanRunes(slot.MachineID, limitPreviewSubtitle)
	}
	actionLabel := "Double-press to open"
	if slot.Mode == string(keymap.SlotModeDirectOpen) {
		actionLabel = "Press to open"
	}

	return ClientSurfaceCommand{
		Version:       ClientSurfaceProtocolVersion,
		OpID:          opID,
		Kind:          "preview.show",
		TargetManager: manager,
		Preview: &ClientSurfacePreview{
			Title:       title,
			Subtitle:    subtitle,
			Status:      previewAllowedStatus(slot.Status),
			Badge:       clipCleanRunes(statusBadgeText(slot.Status), limitPreviewBadge),
			SlotLabel:   slotLabel,
			ActionLabel: clipCleanRunes(actionLabel, limitPreviewActionLabel),
			OpenPath:    slot.OpenPath,
			TTLMS:       PreviewDefaultTTLMS,
		},
	}
}
