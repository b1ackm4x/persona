//go:build darwin

package hid

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

const darwinInputMonitoringSettingsURL = "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"

var (
	darwinOpenCommandRunner = func(ctx context.Context, args ...string) error {
		return exec.CommandContext(ctx, "/usr/bin/open", args...).Run()
	}
	darwinPrivacyAccessRequester = func() bool {
		lib, err := loadDarwinLib()
		if err != nil || lib == nil || lib.ioHIDRequestAccess == nil {
			return false
		}
		_ = lib.ioHIDRequestAccess(kIOHIDRequestTypeListenEvent)
		return true
	}
)

// PrivacyProgramPath resolves the validated local macOS application bundle or node binary
// reported in PERSONA_NODE_PRIVACY_PROGRAM for Input Monitoring guidance and Finder reveal.
func PrivacyProgramPath() (programPath string, displayName string) {
	return resolvePrivacyProgram(os.Getenv("PERSONA_NODE_PRIVACY_PROGRAM"), os.Stat)
}

func resolvePrivacyProgram(raw string, statFn func(string) (os.FileInfo, error)) (programPath string, displayName string) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || !filepath.IsAbs(trimmed) {
		return "", ""
	}
	cleaned := filepath.Clean(trimmed)
	if !filepath.IsAbs(cleaned) || cleaned == "/" {
		return "", ""
	}
	if statFn == nil {
		statFn = os.Stat
	}
	if _, err := statFn(cleaned); err != nil {
		return "", ""
	}

	if idx := strings.Index(cleaned, ".app/Contents/"); idx > 0 {
		appPath := cleaned[:idx+len(".app")]
		if _, err := statFn(appPath); err != nil {
			return "", ""
		}
		name := strings.TrimSuffix(filepath.Base(appPath), ".app")
		if name == "" || name == "." || name == "/" {
			return "", ""
		}
		return appPath, name
	}

	if strings.HasSuffix(cleaned, ".app") {
		name := strings.TrimSuffix(filepath.Base(cleaned), ".app")
		if name == "" || name == "." || name == "/" {
			return "", ""
		}
		return cleaned, name
	}

	base := filepath.Base(cleaned)
	if base == "" || base == "." || base == "/" {
		return "", ""
	}
	return cleaned, base
}

// OpenPrivacySettings triggers macOS Input Monitoring registration (best-effort), opens the
// System Settings Input Monitoring pane, and reveals the validated privacy program in Finder.
func OpenPrivacySettings(ctx context.Context) (PrivacyAssistResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	programPath, displayName := PrivacyProgramPath()
	res := PrivacyAssistResult{
		Supported:      true,
		PrivacyProgram: programPath,
		DisplayName:    displayName,
	}

	if darwinPrivacyAccessRequester != nil && darwinPrivacyAccessRequester() {
		res.Prompted = true
	}

	runner := darwinOpenCommandRunner
	if runner == nil {
		return res, fmt.Errorf("hid: open command runner unavailable")
	}

	openErr := runner(ctx, darwinInputMonitoringSettingsURL)
	if openErr == nil {
		res.SettingsOpened = true
	}

	if programPath != "" {
		if err := runner(ctx, "-R", programPath); err == nil {
			res.ProgramRevealed = true
		}
	}

	if !res.SettingsOpened && openErr != nil {
		return res, fmt.Errorf("hid: open macOS Input Monitoring settings: %w", openErr)
	}
	return res, nil
}
