// Package hid provides a pure-Go (CGO_ENABLED=0) native HID transport for
// Codex Micro over USB HID and Bluetooth LE HID (HOGP) on Linux and macOS,
// plus a deterministic MockTransport for unit and integration tests.
package hid

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
)

// Transport medium identifiers.
const (
	TransportUSB     = "usb"
	TransportBLE     = "ble"
	TransportMock    = "mock"
	TransportUnknown = "unknown"
)

// Standard transport errors.
var (
	ErrDeviceNotFound      = errors.New("hid: codex micro device not found")
	ErrPermissionDenied    = errors.New("hid: input monitoring permission required")
	ErrTransportClosed     = errors.New("hid: transport closed")
	ErrUnsupportedPlatform = errors.New("hid: unsupported platform")
)

// PrivacyAssistResult reports what OpenPrivacySettings performed on the local node.
type PrivacyAssistResult struct {
	Supported       bool   `json:"supported"`
	Prompted        bool   `json:"prompted"`
	SettingsOpened  bool   `json:"settings_opened"`
	ProgramRevealed bool   `json:"program_revealed"`
	PrivacyProgram  string `json:"privacy_program,omitempty"`
	DisplayName     string `json:"display_name,omitempty"`
}

// DeviceInfo describes an opened Codex Micro HID interface.
type DeviceInfo struct {
	Path      string `json:"path,omitempty"`
	Product   string `json:"product,omitempty"`
	Serial    string `json:"serial,omitempty"`
	Transport string `json:"transport"`
	VendorID  uint16 `json:"vendor_id"`
	ProductID uint16 `json:"product_id"`
	UsagePage uint16 `json:"usage_page"`
	Usage     uint16 `json:"usage"`
}

// RawEvent carries either one 63-byte Report 6 body or a fatal transport read error.
type RawEvent struct {
	Frame      [protocol.ReportBytes]byte
	ReceivedAt time.Time
	Err        error
}

// Transport abstracts platform-native HID report I/O for Codex Micro.
type Transport interface {
	Open(ctx context.Context) error
	Close() error
	WriteReport(frame [protocol.ReportBytes]byte) error
	Events() <-chan RawEvent
	Info() DeviceInfo
}

// Factory constructs a fresh Transport instance for each connection attempt.
type Factory func() Transport

// NormalizeTransportKind maps OS transport strings ("USB", "Bluetooth", "BluetoothLowEnergy")
// into canonical "usb", "ble", or "unknown" values.
func NormalizeTransportKind(raw string) string {
	lower := strings.ToLower(strings.TrimSpace(raw))
	switch {
	case lower == "usb" || strings.Contains(lower, "usb"):
		return TransportUSB
	case lower == "ble" || strings.Contains(lower, "bluetooth") || strings.Contains(lower, "bt"):
		return TransportBLE
	case lower == "mock":
		return TransportMock
	default:
		return TransportUnknown
	}
}

// NormalizeInputReport extracts the 63-byte Report 6 payload from either a 64-byte
// ReportID-prefixed buffer ([0x06, 63 bytes...]) or a 63-byte report body when
// the OS supplies reportID=6 out-of-band. Reports for other report IDs return false.
func NormalizeInputReport(raw []byte, reportID uint8) ([protocol.ReportBytes]byte, bool) {
	var out [protocol.ReportBytes]byte
	if reportID != 0 && reportID != protocol.ReportID {
		return out, false
	}
	if len(raw) >= protocol.WireReportBytes && raw[0] == protocol.ReportID {
		copy(out[:], raw[1:protocol.WireReportBytes])
		return out, true
	}
	if len(raw) == protocol.ReportBytes {
		if reportID == protocol.ReportID || (reportID == 0 && raw[0] == protocol.Channel && int(raw[1]) <= protocol.PayloadBytes) {
			copy(out[:], raw)
			return out, true
		}
	}
	return out, false
}

// MockTransport is a deterministic in-memory Transport for unit and integration tests.
type MockTransport struct {
	sendMu   sync.RWMutex
	mu       sync.Mutex
	info     DeviceInfo
	openErr  error
	writeErr error
	opened   bool
	closed   bool
	events   chan RawEvent
	done     chan struct{}
	written  [][protocol.ReportBytes]byte
	onWrite  func(frame [protocol.ReportBytes]byte) error
}

// NewMockTransport creates a MockTransport with default Codex Micro USB metadata.
func NewMockTransport(info DeviceInfo) *MockTransport {
	if info.VendorID == 0 {
		info.VendorID = protocol.VendorID
	}
	if info.ProductID == 0 {
		info.ProductID = protocol.ProductID
	}
	if info.UsagePage == 0 {
		info.UsagePage = protocol.UsagePage
	}
	if info.Usage == 0 {
		info.Usage = protocol.Usage
	}
	if info.Transport == "" {
		info.Transport = TransportMock
	}
	if info.Product == "" {
		info.Product = "Codex Micro"
	}
	return &MockTransport{
		info:   info,
		events: make(chan RawEvent, 128),
		done:   make(chan struct{}),
	}
}

// SetOpenError configures an error returned by Open.
func (m *MockTransport) SetOpenError(err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.openErr = err
}

// SetWriteError configures an error returned by WriteReport.
func (m *MockTransport) SetWriteError(err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.writeErr = err
}

// SetOnWrite registers an optional hook invoked on each WriteReport call.
func (m *MockTransport) SetOnWrite(fn func(frame [protocol.ReportBytes]byte) error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.onWrite = fn
}

// Open marks the mock transport open.
func (m *MockTransport) Open(ctx context.Context) error {
	if ctx != nil {
		if err := ctx.Err(); err != nil {
			return err
		}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.openErr != nil {
		return m.openErr
	}
	if m.closed {
		m.events = make(chan RawEvent, 128)
		m.done = make(chan struct{})
		m.closed = false
	}
	m.opened = true
	return nil
}

// Close closes the mock transport and its event stream idempotently.
func (m *MockTransport) Close() error {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return nil
	}
	m.closed = true
	m.opened = false
	ev := m.events
	done := m.done
	close(done)
	m.mu.Unlock()

	m.sendMu.Lock()
	close(ev)
	m.sendMu.Unlock()
	return nil
}

// WriteReport appends frame to the recorded output log and runs any write hook.
func (m *MockTransport) WriteReport(frame [protocol.ReportBytes]byte) error {
	m.mu.Lock()
	if !m.opened || m.closed {
		m.mu.Unlock()
		return ErrTransportClosed
	}
	if m.writeErr != nil {
		err := m.writeErr
		m.mu.Unlock()
		return err
	}
	m.written = append(m.written, frame)
	hook := m.onWrite
	m.mu.Unlock()
	if hook != nil {
		return hook(frame)
	}
	return nil
}

// Events returns the incoming report channel.
func (m *MockTransport) Events() <-chan RawEvent {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.events
}

// Info returns the configured DeviceInfo.
func (m *MockTransport) Info() DeviceInfo {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.info
}

// PushFrame injects an incoming 63-byte HID report frame.
func (m *MockTransport) PushFrame(frame [protocol.ReportBytes]byte) bool {
	m.sendMu.RLock()
	defer m.sendMu.RUnlock()

	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return false
	}
	ev := m.events
	done := m.done
	m.mu.Unlock()

	select {
	case ev <- RawEvent{Frame: frame, ReceivedAt: time.Now()}:
		return true
	case <-done:
		return false
	}
}

// PushLine encodes a raw JSON-RPC line into 63-byte Channel 2 chunks and injects them.
func (m *MockTransport) PushLine(jsonLine string) {
	raw := []byte(strings.TrimRight(jsonLine, "\r\n") + "\r\n")
	for off := 0; off < len(raw); off += protocol.PayloadBytes {
		end := min(off+protocol.PayloadBytes, len(raw))
		chunk := raw[off:end]
		var frame [protocol.ReportBytes]byte
		frame[0] = protocol.Channel
		frame[1] = uint8(len(chunk))
		copy(frame[2:2+len(chunk)], chunk)
		m.PushFrame(frame)
	}
}

// PushError injects a transport read error (simulating physical unplug).
func (m *MockTransport) PushError(err error) {
	m.sendMu.RLock()
	defer m.sendMu.RUnlock()

	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return
	}
	ev := m.events
	done := m.done
	m.mu.Unlock()

	select {
	case ev <- RawEvent{Err: err, ReceivedAt: time.Now()}:
	case <-done:
	}
}

// WrittenReports returns a copy of all frames written so far.
func (m *MockTransport) WrittenReports() [][protocol.ReportBytes]byte {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([][protocol.ReportBytes]byte, len(m.written))
	copy(out, m.written)
	return out
}
