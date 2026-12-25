// Package protocol implements the Codex Micro USB and Bluetooth LE HID
// JSON-RPC framing, status/LED commands, and replica firmware quirks.
package protocol

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
)

// Hardware HID identifiers and channel framing constants.
const (
	VendorID        uint16 = 0x303A
	ProductID       uint16 = 0x8360
	UsagePage       uint16 = 0xFF00
	Usage           uint16 = 0x01
	ReportID        uint8  = 6
	ReportBytes     int    = 63
	WireReportBytes int    = 64 // 1-byte ReportID (0x06) + 63-byte report body
	Channel         uint8  = 2
	PayloadBytes    int    = 61
	MaxLineBytes    int    = 8192
)

// JSON-RPC method names spoken over HID Report 6 channel 2.
const (
	MethodDeviceStatus = "device.status"
	MethodSetLights    = "v.oai.thstatus"
	MethodHIDEvent     = "v.oai.hid"
)

// Key action transition codes reported by v.oai.hid.
const (
	ActRelease    = 0
	ActPress      = 1
	ActHoldRepeat = 2
)

// Physical key codes on the Codex Micro keypad and rotary encoder.
const (
	KeyAG00   = "AG00"
	KeyAG01   = "AG01"
	KeyAG02   = "AG02"
	KeyAG03   = "AG03"
	KeyAG04   = "AG04"
	KeyAG05   = "AG05"
	KeyACT06  = "ACT06"
	KeyACT07  = "ACT07"
	KeyACT08  = "ACT08"
	KeyACT09  = "ACT09"
	KeyACT10  = "ACT10"
	KeyACT11  = "ACT11"
	KeyACT12  = "ACT12"
	KeyENCCW  = "ENC_CW"
	KeyENCCCW = "ENC_CCW"
	KeyENCCLK = "ENC_CLK"
)

// ConversationKeys are the 6 RGB-backlit conversation slot keys in slot order 0..5.
var ConversationKeys = [6]string{
	KeyAG00, KeyAG01, KeyAG02, KeyAG03, KeyAG04, KeyAG05,
}

// ActionKeys are the 7 non-slot function keys.
var ActionKeys = [7]string{
	KeyACT06, KeyACT07, KeyACT08, KeyACT09, KeyACT10, KeyACT11, KeyACT12,
}

// EncoderKeys are the rotary encoder clockwise, counter-clockwise, and click inputs.
var EncoderKeys = [3]string{
	KeyENCCW, KeyENCCCW, KeyENCCLK,
}

// AllKnownKeys lists all 16 standard physical inputs in workbench display order.
var AllKnownKeys = [16]string{
	KeyAG00, KeyAG01, KeyAG02, KeyAG03, KeyAG04, KeyAG05,
	KeyACT06, KeyACT07, KeyACT08, KeyACT09, KeyACT10, KeyACT11, KeyACT12,
	KeyENCCW, KeyENCCCW, KeyENCCLK,
}

// Known official and replica firmware versions observed on hardware.
const (
	FirmwareOfficial041 = "0.4.1"
	FirmwareOfficial061 = "0.6.1"
	FirmwareOfficial063 = "0.6.3"
	FirmwareReplica0146 = "0.1.46-ai-micro-idf-nimble"
)

var officialFirmwares = []string{
	FirmwareOfficial041,
	FirmwareOfficial061,
	FirmwareOfficial063,
}

// SlotIndexForKey returns the 0..5 conversation slot index for AG00..AG05.
func SlotIndexForKey(code string) (int, bool) {
	for i, k := range ConversationKeys {
		if k == code {
			return i, true
		}
	}
	return -1, false
}

// IsPulseKey reports whether a key code represents an instantaneous rotary tick
// whose synthetic act=0 release event should be filtered without affecting normal switches.
func IsPulseKey(code string) bool {
	return code == KeyENCCW || code == KeyENCCCW
}

// IsOfficialFirmware reports whether version matches an official Codex Micro release.
func IsOfficialFirmware(version string) bool {
	v := strings.TrimSpace(version)
	return slices.Contains(officialFirmwares, v)
}

// IsReplicaFirmware reports whether firmware version or USB/BLE product string
// identifies a community/replica unit (such as Project2077 / 0.1.46-ai-micro-idf-nimble).
func IsReplicaFirmware(version, product string) bool {
	lv := strings.ToLower(strings.TrimSpace(version))
	lp := strings.ToLower(strings.TrimSpace(product))
	if strings.Contains(lv, "ai-micro") || strings.Contains(lv, "nimble") {
		return true
	}
	if strings.Contains(lp, "project2077") {
		return true
	}
	if lv != "" && !IsOfficialFirmware(version) && strings.HasPrefix(lv, "0.1.") {
		return true
	}
	return false
}

// OutgoingRequest is a JSON-RPC request frame before chunking.
type OutgoingRequest struct {
	Method string `json:"method"`
	Params any    `json:"params"`
	ID     int64  `json:"id"`
}

// EncodeRequest marshals a JSON-RPC request with CRLF terminator and splits it
// into 63-byte HID Report 6 bodies: [Channel=2, payloadLen, ...payload, 0-padding].
func EncodeRequest(id int64, method string, params any) ([][ReportBytes]byte, error) {
	method = strings.TrimSpace(method)
	if method == "" {
		return nil, errors.New("protocol: method is required")
	}
	if params == nil {
		params = map[string]any{}
	}
	raw, err := json.Marshal(OutgoingRequest{
		Method: method,
		Params: params,
		ID:     id,
	})
	if err != nil {
		return nil, fmt.Errorf("protocol: marshal %s: %w", method, err)
	}
	line := make([]byte, 0, len(raw)+2)
	line = append(line, raw...)
	line = append(line, '\r', '\n')
	if len(line) > MaxLineBytes {
		return nil, fmt.Errorf("protocol: encoded %s line (%d bytes) exceeds %d", method, len(line), MaxLineBytes)
	}

	numFrames := (len(line) + PayloadBytes - 1) / PayloadBytes
	frames := make([][ReportBytes]byte, 0, numFrames)
	for offset := 0; offset < len(line); offset += PayloadBytes {
		end := min(offset+PayloadBytes, len(line))
		chunk := line[offset:end]
		var frame [ReportBytes]byte
		frame[0] = Channel
		frame[1] = uint8(len(chunk))
		copy(frame[2:2+len(chunk)], chunk)
		frames = append(frames, frame)
	}
	return frames, nil
}

// EncodeDeviceStatus encodes a device.status request.
func EncodeDeviceStatus(id int64) ([][ReportBytes]byte, error) {
	return EncodeRequest(id, MethodDeviceStatus, map[string]any{})
}

// LightEntry is one element of the 6-LED v.oai.thstatus parameter array.
type LightEntry struct {
	ID int `json:"id"`
	C  int `json:"c"`
	B  int `json:"b"`
	E  int `json:"e"`
	S  int `json:"s"`
	SK int `json:"sk"`
	SA int `json:"sa"`
}

// RGBToPacked packs an [R, G, B] tuple into a 24-bit integer (r<<16)|(g<<8)|b.
func RGBToPacked(rgb [3]uint8) int {
	return (int(rgb[0]) << 16) | (int(rgb[1]) << 8) | int(rgb[2])
}

// ValidLEDMap reports whether m is a valid permutation of physical LED indices 0..5.
func ValidLEDMap(m [6]int) bool {
	var seen [6]bool
	for _, idx := range m {
		if idx < 0 || idx >= 6 || seen[idx] {
			return false
		}
		seen[idx] = true
	}
	return true
}

// BuildLightEntries converts 6 logical slot RGB colors into 6 hardware LightEntry structs,
// optionally remapping logical slot i -> physical LED ledMap[i].
func BuildLightEntries(colors [6][3]uint8, ledMap *[6]int) [6]LightEntry {
	mapping := [6]int{0, 1, 2, 3, 4, 5}
	if ledMap != nil && ValidLEDMap(*ledMap) {
		mapping = *ledMap
	}
	var physical [6][3]uint8
	for logical := range 6 {
		physical[mapping[logical]] = colors[logical]
	}
	var out [6]LightEntry
	for id := range 6 {
		c := RGBToPacked(physical[id])
		on := 0
		if c != 0 {
			on = 1
		}
		out[id] = LightEntry{
			ID: id,
			C:  c,
			B:  on,
			E:  on,
			S:  0,
			SK: 0,
			SA: 0,
		}
	}
	return out
}

// EncodeSetLights encodes a v.oai.thstatus request for 6 LED entries.
func EncodeSetLights(id int64, entries [6]LightEntry) ([][ReportBytes]byte, error) {
	return EncodeRequest(id, MethodSetLights, entries[:])
}

// DeviceStatus is the decoded result of device.status.
type DeviceStatus struct {
	Version      string `json:"version"`
	ProfileIndex int    `json:"profile_index"`
	LayerIndex   int    `json:"layer_index"`
	Battery      int    `json:"battery"`
	IsCharging   bool   `json:"is_charging"`
}

// UnmarshalJSON decodes DeviceStatus while tolerating boolean or integer (0/1) is_charging fields.
func (d *DeviceStatus) UnmarshalJSON(raw []byte) error {
	var aux struct {
		Version      string          `json:"version"`
		ProfileIndex int             `json:"profile_index"`
		LayerIndex   int             `json:"layer_index"`
		Battery      int             `json:"battery"`
		IsCharging   json.RawMessage `json:"is_charging"`
	}
	if err := json.Unmarshal(raw, &aux); err != nil {
		return err
	}
	charging, err := parseFlexBool(aux.IsCharging)
	if err != nil {
		return fmt.Errorf("protocol: invalid is_charging: %w", err)
	}
	d.Version = strings.TrimSpace(aux.Version)
	d.ProfileIndex = aux.ProfileIndex
	d.LayerIndex = aux.LayerIndex
	d.Battery = aux.Battery
	d.IsCharging = charging
	return nil
}

func parseFlexBool(raw json.RawMessage) (bool, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return false, nil
	}
	var b bool
	if err := json.Unmarshal(trimmed, &b); err == nil {
		return b, nil
	}
	var n int
	if err := json.Unmarshal(trimmed, &n); err == nil {
		return n != 0, nil
	}
	return false, fmt.Errorf("expected bool or 0/1, got %s", string(trimmed))
}

// ParseDeviceStatusResult parses the result field of a device.status response.
func ParseDeviceStatusResult(raw json.RawMessage) (DeviceStatus, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return DeviceStatus{}, errors.New("protocol: empty device.status result")
	}
	var st DeviceStatus
	if err := json.Unmarshal(trimmed, &st); err != nil {
		return DeviceStatus{}, err
	}
	return st, nil
}

// KeyEvent preserves a raw incoming v.oai.hid event, including unknown key codes,
// exact act values (including act=2 hold-repeats), and any extra key-state map entries.
type KeyEvent struct {
	K         string         `json:"k"`
	Act       int            `json:"act"`
	ExtraKeys map[string]int `json:"extra_keys,omitempty"`
}

// RPCError represents a JSON-RPC error returned by firmware.
type RPCError struct {
	Code    int    `json:"code,omitempty"`
	Message string `json:"message"`
}

func (e *RPCError) Error() string {
	if e == nil {
		return ""
	}
	if e.Code != 0 {
		return fmt.Sprintf("hid rpc error %d: %s", e.Code, e.Message)
	}
	return "hid rpc error: " + e.Message
}

// MessageKind classifies a decoded JSON-RPC message from the keypad.
type MessageKind string

const (
	MessageKeyEvent     MessageKind = "key_event"
	MessageResponse     MessageKind = "response"
	MessageNotification MessageKind = "notification"
)

// IncomingMessage is one reassembled JSON-RPC message from the HID channel stream.
type IncomingMessage struct {
	Kind   MessageKind     `json:"kind"`
	ID     *int64          `json:"id,omitempty"`
	Method string          `json:"method,omitempty"`
	Key    *KeyEvent       `json:"key,omitempty"`
	Params json.RawMessage `json:"params,omitempty"`
	Result json.RawMessage `json:"result,omitempty"`
	Err    *RPCError       `json:"error,omitempty"`
}

// ValidateLightAck validates a response matched by request ID to a v.oai.thstatus write.
// It accepts both explicit method=="v.oai.thstatus" envelopes and method-less replica
// envelopes {"id": N, "result": ...} supporting {"ok": 1|true}, {}, and bare result: true.
func ValidateLightAck(msg IncomingMessage) error {
	if msg.Err != nil {
		return fmt.Errorf("v.oai.thstatus failed: %w", msg.Err)
	}
	if msg.Method != "" && msg.Method != MethodSetLights {
		return fmt.Errorf("v.oai.thstatus ack mismatch: unexpected method %q", msg.Method)
	}
	trimmed := bytes.TrimSpace(msg.Result)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		if msg.Method == MethodSetLights {
			return nil
		}
		return errors.New("v.oai.thstatus failed: missing result in method-less response")
	}

	// Bare boolean result (measured on Project2077 replica: {"id":2,"result":true}).
	var bareBool bool
	if err := json.Unmarshal(trimmed, &bareBool); err == nil {
		if !bareBool {
			return errors.New("v.oai.thstatus rejected: result=false")
		}
		return nil
	}

	// Bare integer result (1 / 0).
	var bareInt int
	if err := json.Unmarshal(trimmed, &bareInt); err == nil {
		if bareInt == 0 {
			return errors.New("v.oai.thstatus rejected: result=0")
		}
		return nil
	}

	// Object result: {"ok": 1}, {"ok": true}, or {}.
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &obj); err != nil {
		return fmt.Errorf("v.oai.thstatus invalid result %s: %w", string(trimmed), err)
	}
	if errField, hasErr := obj["error"]; hasErr {
		et := bytes.TrimSpace(errField)
		if len(et) > 0 && !bytes.Equal(et, []byte("null")) && !bytes.Equal(et, []byte(`""`)) && !bytes.Equal(et, []byte("false")) && !bytes.Equal(et, []byte("0")) {
			return fmt.Errorf("v.oai.thstatus result error: %s", string(et))
		}
	}
	if okField, hasOK := obj["ok"]; hasOK {
		okVal, err := parseFlexBool(okField)
		if err != nil {
			return fmt.Errorf("v.oai.thstatus invalid ok field: %w", err)
		}
		if !okVal {
			return errors.New("v.oai.thstatus rejected: ok=false")
		}
	}
	return nil
}

// Decoder reassembles 63-byte Channel 2 HID chunks into JSON-RPC lines bounded by MaxLineBytes.
type Decoder struct {
	buf                    []byte
	overflowing            bool
	suppressedPulseCount   uint64
	malformedFrameCount    uint64
	malformedEnvelopeCount uint64
}

// NewDecoder constructs a bounded HID JSON-RPC stream decoder.
func NewDecoder() *Decoder {
	return &Decoder{
		buf: make([]byte, 0, 256),
	}
}

// SuppressedPulseReleases returns the count of filtered synthetic act=0 pulse releases.
func (d *Decoder) SuppressedPulseReleases() uint64 { return d.suppressedPulseCount }

// MalformedFrames returns the count of ignored non-channel-2 or invalid-length frames.
func (d *Decoder) MalformedFrames() uint64 { return d.malformedFrameCount }

// MalformedEnvelopes returns the count of unparseable JSON lines skipped without disconnecting.
func (d *Decoder) MalformedEnvelopes() uint64 { return d.malformedEnvelopeCount }

// Reset clears any partial line state.
func (d *Decoder) Reset() {
	d.buf = d.buf[:0]
	d.overflowing = false
}

// Feed processes one 63-byte HID report body and returns all completed messages.
func (d *Decoder) Feed(frame [ReportBytes]byte) []IncomingMessage {
	if frame[0] != Channel {
		d.malformedFrameCount++
		return nil
	}
	n := int(frame[1])
	if n <= 0 || n > PayloadBytes {
		d.malformedFrameCount++
		return nil
	}
	chunk := frame[2 : 2+n]
	return d.feedBytes(chunk)
}

func (d *Decoder) feedBytes(chunk []byte) []IncomingMessage {
	var out []IncomingMessage
	for len(chunk) > 0 {
		if d.overflowing {
			idx := bytes.IndexByte(chunk, '\n')
			if idx < 0 {
				return out
			}
			d.overflowing = false
			d.buf = d.buf[:0]
			chunk = chunk[idx+1:]
			continue
		}

		idx := bytes.IndexByte(chunk, '\n')
		if idx < 0 {
			if len(d.buf)+len(chunk) > MaxLineBytes {
				d.buf = d.buf[:0]
				d.overflowing = true
				d.malformedEnvelopeCount++
				return out
			}
			d.buf = append(d.buf, chunk...)
			return out
		}

		part := chunk[:idx]
		chunk = chunk[idx+1:]
		if len(d.buf)+len(part) > MaxLineBytes {
			d.buf = d.buf[:0]
			d.malformedEnvelopeCount++
			continue
		}
		d.buf = append(d.buf, part...)
		line := bytes.TrimSpace(bytes.TrimRight(d.buf, "\r"))
		if len(line) > 0 {
			msgs, suppressed, ok := parseLine(line)
			if !ok {
				d.malformedEnvelopeCount++
			} else {
				d.suppressedPulseCount += suppressed
				out = append(out, msgs...)
			}
		}
		d.buf = d.buf[:0]
	}
	return out
}

func parseLine(line []byte) ([]IncomingMessage, uint64, bool) {
	var env struct {
		ID     *int64          `json:"id"`
		Method string          `json:"method"`
		Params json.RawMessage `json:"params"`
		Result json.RawMessage `json:"result"`
		Error  json.RawMessage `json:"error"`
	}
	if err := json.Unmarshal(line, &env); err != nil {
		return nil, 0, false
	}

	rpcErr := parseRPCError(env.Error)
	method := strings.TrimSpace(env.Method)

	if method == MethodHIDEvent && env.ID == nil && rpcErr == nil && len(bytes.TrimSpace(env.Result)) == 0 {
		events, suppressed, ok := parseHIDEvents(env.Params)
		if !ok {
			return nil, 0, false
		}
		out := make([]IncomingMessage, 0, len(events))
		for i := range events {
			ev := events[i]
			out = append(out, IncomingMessage{
				Kind:   MessageKeyEvent,
				Method: MethodHIDEvent,
				Key:    &ev,
				Params: append(json.RawMessage(nil), env.Params...),
			})
		}
		return out, suppressed, true
	}

	// Response envelope: carries an ID (with result, error, or explicit ack method),
	// or carries result/error directly.
	if env.ID != nil || rpcErr != nil || len(bytes.TrimSpace(env.Result)) > 0 {
		return []IncomingMessage{{
			Kind:   MessageResponse,
			ID:     env.ID,
			Method: method,
			Params: append(json.RawMessage(nil), env.Params...),
			Result: append(json.RawMessage(nil), env.Result...),
			Err:    rpcErr,
		}}, 0, true
	}

	if method != "" {
		return []IncomingMessage{{
			Kind:   MessageNotification,
			Method: method,
			Params: append(json.RawMessage(nil), env.Params...),
		}}, 0, true
	}
	return nil, 0, false
}

func parseRPCError(raw json.RawMessage) *RPCError {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return nil
	}
	var obj struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal(trimmed, &obj); err == nil && (obj.Message != "" || obj.Code != 0) {
		if obj.Message == "" {
			obj.Message = string(trimmed)
		}
		return &RPCError{Code: obj.Code, Message: obj.Message}
	}
	var s string
	if err := json.Unmarshal(trimmed, &s); err == nil {
		if s == "" {
			return nil
		}
		return &RPCError{Message: s}
	}
	return &RPCError{Message: string(trimmed)}
}

func parseHIDEvents(raw json.RawMessage) ([]KeyEvent, uint64, bool) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return nil, 0, false
	}
	if trimmed[0] == '[' {
		var items []json.RawMessage
		if err := json.Unmarshal(trimmed, &items); err != nil {
			return nil, 0, false
		}
		var out []KeyEvent
		var suppressed uint64
		for _, item := range items {
			ev, sup, ok := parseSingleHIDObject(item)
			if !ok {
				return nil, 0, false
			}
			suppressed += sup
			if ev != nil {
				out = append(out, *ev)
			}
		}
		return out, suppressed, true
	}
	ev, suppressed, ok := parseSingleHIDObject(trimmed)
	if !ok {
		return nil, 0, false
	}
	if ev == nil {
		return nil, suppressed, true
	}
	return []KeyEvent{*ev}, suppressed, true
}

func parseSingleHIDObject(raw json.RawMessage) (*KeyEvent, uint64, bool) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return nil, 0, false
	}
	var keyCode string
	if rawK, ok := fields["k"]; ok {
		if err := json.Unmarshal(rawK, &keyCode); err != nil {
			return nil, 0, false
		}
	}
	keyCode = strings.TrimSpace(keyCode)

	act := ActPress
	if rawAct, ok := fields["act"]; ok {
		if err := json.Unmarshal(rawAct, &act); err != nil {
			return nil, 0, false
		}
	}

	var extras map[string]int
	for k, v := range fields {
		if k == "k" || k == "act" {
			continue
		}
		if k == "keys" {
			var nested map[string]int
			if json.Unmarshal(v, &nested) == nil {
				for nk, nv := range nested {
					if extras == nil {
						extras = make(map[string]int)
					}
					extras[nk] = nv
				}
				continue
			}
		}
		var iv int
		if json.Unmarshal(v, &iv) == nil {
			if extras == nil {
				extras = make(map[string]int)
			}
			extras[k] = iv
		}
	}

	// If firmware sends a map-only key state update without primary "k", promote
	// the sole extra key or preserve with empty K and ExtraKeys intact.
	if keyCode == "" && len(extras) == 1 {
		for ek, ev := range extras {
			keyCode = ek
			act = ev
			extras = nil
		}
	}
	if keyCode == "" && len(extras) == 0 {
		return nil, 0, false
	}

	// Filter synthetic act=0 release ticks for instantaneous pulse encoder keys
	// without dropping normal momentary key press/hold/release transitions.
	if IsPulseKey(keyCode) && act == ActRelease && len(extras) == 0 {
		return nil, 1, true
	}

	return &KeyEvent{
		K:         keyCode,
		Act:       act,
		ExtraKeys: extras,
	}, 0, true
}
