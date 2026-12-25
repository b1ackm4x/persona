package protocol

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestEncodeAndDecodeMultiFrameSetLights(t *testing.T) {
	colors := [6][3]uint8{
		{230, 138, 0},
		{220, 38, 38},
		{37, 99, 235},
		{16, 163, 127},
		{36, 40, 48},
		{0, 0, 0},
	}
	entries := BuildLightEntries(colors, nil)
	if entries[0].C != (230<<16)|(138<<8)|0 || entries[0].B != 1 || entries[0].E != 1 {
		t.Fatalf("unexpected slot 0 entry: %+v", entries[0])
	}
	if entries[5].C != 0 || entries[5].B != 0 || entries[5].E != 0 {
		t.Fatalf("expected off entry for slot 5, got %+v", entries[5])
	}

	frames, err := EncodeSetLights(42, entries)
	if err != nil {
		t.Fatalf("EncodeSetLights: %v", err)
	}
	if len(frames) < 4 {
		t.Fatalf("expected multi-chunk frames for 6-LED JSON-RPC request, got %d", len(frames))
	}
	for i, f := range frames {
		if f[0] != Channel {
			t.Fatalf("frame %d channel = %d, want %d", i, f[0], Channel)
		}
		if f[1] == 0 || int(f[1]) > PayloadBytes {
			t.Fatalf("frame %d invalid payload length %d", i, f[1])
		}
	}

	dec := NewDecoder()
	var got []IncomingMessage
	for _, f := range frames {
		got = append(got, dec.Feed(f)...)
	}
	if len(got) != 1 {
		t.Fatalf("expected 1 reassembled message, got %d", len(got))
	}
	if got[0].ID == nil || *got[0].ID != 42 || got[0].Method != MethodSetLights {
		t.Fatalf("unexpected reassembled message: %+v", got[0])
	}
}

func TestBuildLightEntriesWithCalibrationMap(t *testing.T) {
	colors := [6][3]uint8{
		{255, 0, 0},
		{0, 255, 0},
	}
	// Logical slot 0 wired to physical LED 5; logical slot 1 wired to physical LED 2.
	ledMap := [6]int{5, 2, 0, 1, 3, 4}
	entries := BuildLightEntries(colors, &ledMap)
	if entries[5].C != 0xFF0000 || entries[5].ID != 5 {
		t.Fatalf("expected physical LED 5 to hold logical slot 0 red, got %+v", entries[5])
	}
	if entries[2].C != 0x00FF00 || entries[2].ID != 2 {
		t.Fatalf("expected physical LED 2 to hold logical slot 1 green, got %+v", entries[2])
	}
}

func TestDeviceStatusOfficialAndReplicaParsing(t *testing.T) {
	for _, fw := range []string{FirmwareOfficial041, FirmwareOfficial061, FirmwareOfficial063} {
		if !IsOfficialFirmware(fw) || IsReplicaFirmware(fw, "Codex Micro") {
			t.Fatalf("firmware %q should be classified as official", fw)
		}
	}
	if !IsReplicaFirmware(FirmwareReplica0146, "Codex Micro") {
		t.Fatal("0.1.46-ai-micro-idf-nimble must be classified as replica")
	}
	if !IsReplicaFirmware("", "Project2077") {
		t.Fatal("Project2077 product must be classified as replica")
	}

	dsBool, err := ParseDeviceStatusResult(json.RawMessage(`{"version":"0.6.3","profile_index":1,"layer_index":2,"battery":94,"is_charging":true}`))
	if err != nil {
		t.Fatalf("ParseDeviceStatusResult bool: %v", err)
	}
	if dsBool.Version != "0.6.3" || dsBool.Battery != 94 || !dsBool.IsCharging || dsBool.ProfileIndex != 1 || dsBool.LayerIndex != 2 {
		t.Fatalf("unexpected parsed status: %+v", dsBool)
	}

	dsInt, err := ParseDeviceStatusResult(json.RawMessage(`{"version":"0.1.46-ai-micro-idf-nimble","profile_index":0,"layer_index":0,"battery":78,"is_charging":1}`))
	if err != nil {
		t.Fatalf("ParseDeviceStatusResult numeric is_charging: %v", err)
	}
	if !dsInt.IsCharging || dsInt.Battery != 78 {
		t.Fatalf("unexpected replica status: %+v", dsInt)
	}
}

func TestHIDEventsPreservationAndPulseReleaseFilter(t *testing.T) {
	lines := strings.Join([]string{
		`{"method":"v.oai.hid","params":{"k":"AG00","act":1}}`,
		`{"method":"v.oai.hid","params":{"k":"AG00","act":2}}`,
		`{"method":"v.oai.hid","params":{"k":"AG00","act":0}}`,
		`{"method":"v.oai.hid","params":{"k":"ENC_CW","act":1}}`,
		`{"method":"v.oai.hid","params":{"k":"ENC_CW","act":0}}`,
		`{"method":"v.oai.hid","params":{"k":"ENC_CCW","act":1}}`,
		`{"method":"v.oai.hid","params":{"k":"ENC_CCW","act":0}}`,
		`{"method":"v.oai.hid","params":{"k":"ENC_CLK","act":1}}`,
		`{"method":"v.oai.hid","params":{"k":"ENC_CLK","act":0}}`,
		`{"method":"v.oai.hid","params":{"k":"JOY_NE","act":2,"x":1,"y":-1}}`,
	}, "\r\n") + "\r\n"

	dec := NewDecoder()
	var msgs []IncomingMessage
	raw := []byte(lines)
	for off := 0; off < len(raw); off += PayloadBytes {
		end := min(off+PayloadBytes, len(raw))
		var frame [ReportBytes]byte
		frame[0] = Channel
		frame[1] = uint8(end - off)
		copy(frame[2:], raw[off:end])
		msgs = append(msgs, dec.Feed(frame)...)
	}

	if dec.SuppressedPulseReleases() != 2 {
		t.Fatalf("expected 2 suppressed pulse act=0 releases, got %d", dec.SuppressedPulseReleases())
	}
	if len(msgs) != 8 {
		t.Fatalf("expected 8 preserved key events, got %d", len(msgs))
	}

	// Verify act=2 hold-repeat on AG00 was NOT folded to reset.
	if msgs[1].Key.K != "AG00" || msgs[1].Key.Act != ActHoldRepeat {
		t.Fatalf("expected AG00 act=2 preserved, got %+v", msgs[1].Key)
	}
	// Verify ENC_CLK press and release are both preserved.
	if msgs[5].Key.K != "ENC_CLK" || msgs[5].Key.Act != ActPress || msgs[6].Key.K != "ENC_CLK" || msgs[6].Key.Act != ActRelease {
		t.Fatalf("expected ENC_CLK press+release preserved, got %+v / %+v", msgs[5].Key, msgs[6].Key)
	}
	// Verify unknown key + extra keys are preserved verbatim.
	unknown := msgs[7].Key
	if unknown.K != "JOY_NE" || unknown.Act != 2 || unknown.ExtraKeys["x"] != 1 || unknown.ExtraKeys["y"] != -1 {
		t.Fatalf("expected unknown key and extra keys preserved, got %+v", unknown)
	}
}

func TestRelaxedLightAckValidation(t *testing.T) {
	id := int64(2)
	validCases := []IncomingMessage{
		{Kind: MessageResponse, ID: &id, Method: MethodSetLights, Result: json.RawMessage(`{"ok":1}`)},
		{Kind: MessageResponse, ID: &id, Method: MethodSetLights, Result: json.RawMessage(`{"ok":true}`)},
		{Kind: MessageResponse, ID: &id, Result: json.RawMessage(`true`)}, // Project2077 replica bare bool!
		{Kind: MessageResponse, ID: &id, Result: json.RawMessage(`1`)},
		{Kind: MessageResponse, ID: &id, Result: json.RawMessage(`{"ok":1}`)},
		{Kind: MessageResponse, ID: &id, Result: json.RawMessage(`{}`)},
	}
	for i, tc := range validCases {
		if err := ValidateLightAck(tc); err != nil {
			t.Errorf("valid case %d rejected: %v", i, err)
		}
	}

	invalidCases := []IncomingMessage{
		{Kind: MessageResponse, ID: &id, Result: json.RawMessage(`false`)},
		{Kind: MessageResponse, ID: &id, Result: json.RawMessage(`0`)},
		{Kind: MessageResponse, ID: &id, Result: json.RawMessage(`{"ok":0}`)},
		{Kind: MessageResponse, ID: &id, Result: json.RawMessage(`{"ok":false}`)},
		{Kind: MessageResponse, ID: &id, Err: &RPCError{Code: -32000, Message: "led busy"}},
		{Kind: MessageResponse, ID: &id, Method: "other.method", Result: json.RawMessage(`true`)},
	}
	for i, tc := range invalidCases {
		if err := ValidateLightAck(tc); err == nil {
			t.Errorf("invalid case %d unexpectedly passed", i)
		}
	}
}

func TestDecoderOverflowRecovery(t *testing.T) {
	dec := NewDecoder()
	noise := strings.Repeat("A", MaxLineBytes+200) + "\r\n" + `{"id":9,"result":true}` + "\r\n"
	raw := []byte(noise)
	var msgs []IncomingMessage
	for off := 0; off < len(raw); off += PayloadBytes {
		end := min(off+PayloadBytes, len(raw))
		var frame [ReportBytes]byte
		frame[0] = Channel
		frame[1] = uint8(end - off)
		copy(frame[2:], raw[off:end])
		msgs = append(msgs, dec.Feed(frame)...)
	}
	if len(msgs) != 1 || msgs[0].ID == nil || *msgs[0].ID != 9 {
		t.Fatalf("expected clean recovery after oversized line, got %+v", msgs)
	}
}
