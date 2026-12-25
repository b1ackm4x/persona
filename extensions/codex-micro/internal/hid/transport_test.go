package hid

import (
	"context"
	"errors"
	"testing"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
)

func TestHasTopLevelApplicationUsage(t *testing.T) {
	// Standard boot keyboard HID report descriptor: UsagePage 0x01 (Generic Desktop), Usage 0x06 (Keyboard).
	bootKeyboardDesc := []byte{
		0x05, 0x01, // Usage Page (Generic Desktop)
		0x09, 0x06, // Usage (Keyboard)
		0xA1, 0x01, // Collection (Application)
		0x85, 0x01, //   Report ID (1)
		0x75, 0x08, //   Report Size (8)
		0x95, 0x08, //   Report Count (8)
		0x81, 0x02, //   Input (Data,Var,Abs)
		0xC0, // End Collection
	}
	if HasTopLevelApplicationUsage(bootKeyboardDesc, protocol.UsagePage, protocol.Usage) {
		t.Fatal("boot keyboard descriptor must not match vendor 0xFF00/0x01")
	}

	// Codex Micro vendor HID descriptor: UsagePage 0xFF00 (2-byte little-endian 0x00, 0xFF), Usage 0x01, Application Collection.
	vendorDesc := []byte{
		0x06, 0x00, 0xFF, // Usage Page (Vendor Defined 0xFF00)
		0x09, 0x01, // Usage (0x01)
		0xA1, 0x01, // Collection (Application)
		0x85, 0x06, //   Report ID (6)
		0x09, 0x02, //   Usage (0x02)
		0x75, 0x08, //   Report Size (8)
		0x95, 0x3F, //   Report Count (63)
		0x81, 0x02, //   Input (Data,Var,Abs)
		0x09, 0x02, //   Usage (0x02)
		0x91, 0x02, //   Output (Data,Var,Abs)
		0xC0, // End Collection
	}
	if !HasTopLevelApplicationUsage(vendorDesc, protocol.UsagePage, protocol.Usage) {
		t.Fatal("vendor 0xFF00/0x01 descriptor must match")
	}

	// Multi-collection BLE HOGP descriptor (Keyboard + Long Item + Vendor 0xFF00/0x01).
	compositeBLE := append([]byte{}, bootKeyboardDesc...)
	compositeBLE = append(compositeBLE, 0xFE, 0x02, 0xF0, 0xAA, 0xBB) // Long item (skipped)
	compositeBLE = append(compositeBLE, vendorDesc...)
	if !HasTopLevelApplicationUsage(compositeBLE, protocol.UsagePage, protocol.Usage) {
		t.Fatal("multi-collection descriptor containing vendor 0xFF00/0x01 must match")
	}

	// Truncated descriptor must fail closed without panicking.
	if HasTopLevelApplicationUsage([]byte{0x06, 0x00}, protocol.UsagePage, protocol.Usage) {
		t.Fatal("truncated descriptor must return false")
	}
}

func TestNormalizeInputReportAndTransportKind(t *testing.T) {
	var raw64 [64]byte
	raw64[0] = protocol.ReportID
	raw64[1] = protocol.Channel
	raw64[2] = 4
	copy(raw64[3:], "test")

	frame, ok := NormalizeInputReport(raw64[:], 0)
	if !ok || frame[0] != protocol.Channel || frame[1] != 4 || string(frame[2:6]) != "test" {
		t.Fatalf("expected 64-byte report normalized cleanly, ok=%v frame=%v", ok, frame[:8])
	}

	// 63-byte body when macOS IOKit passes reportID=6 out-of-band.
	frame63, ok := NormalizeInputReport(raw64[1:], protocol.ReportID)
	if !ok || frame63 != frame {
		t.Fatalf("expected 63-byte report with reportID=6 normalized identically")
	}

	// Wrong report ID (keyboard report 1) rejected.
	if _, ok := NormalizeInputReport(raw64[1:], 1); ok {
		t.Fatal("reportID=1 must be rejected")
	}

	if got := NormalizeTransportKind("BluetoothLowEnergy"); got != TransportBLE {
		t.Fatalf("NormalizeTransportKind(BluetoothLowEnergy) = %q, want ble", got)
	}
	if got := NormalizeTransportKind("USB"); got != TransportUSB {
		t.Fatalf("NormalizeTransportKind(USB) = %q, want usb", got)
	}
}

func TestMockTransportLifecycle(t *testing.T) {
	m := NewMockTransport(DeviceInfo{Product: "Project2077", Transport: TransportUSB})
	if err := m.Open(context.Background()); err != nil {
		t.Fatalf("Open: %v", err)
	}
	var outFrame [protocol.ReportBytes]byte
	outFrame[0] = protocol.Channel
	outFrame[1] = 2
	if err := m.WriteReport(outFrame); err != nil {
		t.Fatalf("WriteReport: %v", err)
	}
	if len(m.WrittenReports()) != 1 {
		t.Fatalf("expected 1 written report, got %d", len(m.WrittenReports()))
	}

	m.SetWriteError(errors.New("simulated write failure"))
	if err := m.WriteReport(outFrame); err == nil {
		t.Fatal("expected injected write error")
	}

	m.PushLine(`{"id":1,"result":true}`)
	ev := <-m.Events()
	if ev.Err != nil || ev.Frame[0] != protocol.Channel {
		t.Fatalf("unexpected incoming event: %+v", ev)
	}
	if err := m.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
}
