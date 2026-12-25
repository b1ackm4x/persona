//go:build !darwin

package hid

import "context"

// PrivacyProgramPath returns empty values on non-macOS platforms.
func PrivacyProgramPath() (programPath string, displayName string) {
	return "", ""
}

// OpenPrivacySettings reports that macOS Input Monitoring assist is unsupported on this platform.
func OpenPrivacySettings(_ context.Context) (PrivacyAssistResult, error) {
	return PrivacyAssistResult{Supported: false}, nil
}
