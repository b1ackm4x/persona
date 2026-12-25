// Package nodehid runs on the computer where Codex Micro is attached via USB or BLE
// (invoked as `codex-micro node`). It maintains an auto-reconnecting HID session with
// bounded exponential backoff, runs device.status handshake and 30s keepalive, executes
// coalesced LED updates without disconnecting on transient light-write errors, forwards
// v.oai.hid key events and device-state changes to the Hub, and answers hid.* RPC calls.
package nodehid

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/hid"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
	"github.com/nwverse/persona/sdk/go/ext"
)

// Node->Hub event names delivered inside `node.event {machine_id, event, params}`.
const (
	EventKey         = "hid.key_event"
	EventDeviceState = "hid.device_state"
)

// Node RPC methods under namespace "hid".
const (
	MethodStatus    = "status"
	MethodSetLEDs   = "set_leds"
	MethodTestLED   = "test_led"
	MethodReconnect = "reconnect"
)

// Default supervisor intervals and timeouts.
const (
	DefaultKeepaliveInterval = 30 * time.Second
	DefaultRPCTimeout        = 1500 * time.Millisecond
	DefaultBackoffMin        = 250 * time.Millisecond
	DefaultBackoffMax        = 5 * time.Second
)

// NotifyFunc sends a notification to the Hub (turned into node.event on the Hub program).
type NotifyFunc func(event string, params any) error

// DeviceStateSnapshot describes the live node-side hardware connection state.
type DeviceStateSnapshot struct {
	Connected         bool   `json:"connected"`
	Transport         string `json:"transport"`
	Product           string `json:"product,omitempty"`
	FirmwareVersion   string `json:"firmware_version,omitempty"`
	IsReplica         bool   `json:"is_replica"`
	Battery           int    `json:"battery"`
	IsCharging        bool   `json:"is_charging"`
	ProfileIndex      int    `json:"profile_index"`
	LayerIndex        int    `json:"layer_index"`
	ReconnectAttempts int    `json:"reconnect_attempts"`
	LastError         string `json:"last_error,omitempty"`
	LastLEDError      string `json:"last_led_error,omitempty"`
	UpdatedAt         string `json:"updated_at,omitempty"`
}

// KeyEventNotice is forwarded to the Hub via hub.Notify("hid.key_event", ...).
type KeyEventNotice struct {
	K          string         `json:"k"`
	Act        int            `json:"act"`
	ExtraKeys  map[string]int `json:"extra_keys,omitempty"`
	Transport  string         `json:"transport,omitempty"`
	ReceivedAt string         `json:"received_at,omitempty"`
}

// SetLEDsParams is the request body for hid.set_leds.
type SetLEDsParams struct {
	Entries [6]protocol.LightEntry `json:"entries"`
	WaitAck bool                   `json:"wait_ack,omitempty"`
}

// TestLEDParams is the request body for hid.test_led.
type TestLEDParams struct {
	LEDID      *int     `json:"led_id,omitempty"` // 0..5 for single physical LED; nil lights all 6
	Color      [3]uint8 `json:"color"`
	DurationMS int      `json:"duration_ms,omitempty"`
}

// LEDWriteResult is the response returned by hid.set_leds and hid.test_led.
type LEDWriteResult struct {
	OK        bool   `json:"ok"`
	Acked     bool   `json:"acked,omitempty"`
	Queued    bool   `json:"queued,omitempty"`
	ErrorCode string `json:"error_code,omitempty"`
	Message   string `json:"message,omitempty"`
}

// Config customizes the node HID supervisor.
type Config struct {
	TransportFactory  hid.Factory
	Notify            NotifyFunc
	KeepaliveInterval time.Duration
	RPCTimeout        time.Duration
	BackoffMin        time.Duration
	BackoffMax        time.Duration
	Now               func() time.Time
}

type pendingCall struct {
	method string
	ch     chan protocol.IncomingMessage
}

// Supervisor manages the resident HID device loop on a Mac or Linux node.
type Supervisor struct {
	cfg Config

	mu          sync.RWMutex
	state       DeviceStateSnapshot
	activeTrans hid.Transport
	nextReqID   atomic.Int64

	txMu sync.Mutex

	pendingMu sync.Mutex
	pending   map[int64]pendingCall

	ledMu      sync.Mutex
	desiredLED *[6]protocol.LightEntry
	lastSent   *[6]protocol.LightEntry
	ledWakeCh  chan struct{}

	reconnectCh chan struct{}
}

// New constructs a node HID Supervisor.
func New(cfg Config) *Supervisor {
	if cfg.TransportFactory == nil {
		cfg.TransportFactory = hid.NewNativeTransport
	}
	if cfg.KeepaliveInterval <= 0 {
		cfg.KeepaliveInterval = DefaultKeepaliveInterval
	}
	if cfg.RPCTimeout <= 0 {
		cfg.RPCTimeout = DefaultRPCTimeout
	}
	if cfg.BackoffMin <= 0 {
		cfg.BackoffMin = DefaultBackoffMin
	}
	if cfg.BackoffMax <= 0 {
		cfg.BackoffMax = DefaultBackoffMax
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	return &Supervisor{
		cfg:         cfg,
		state:       DeviceStateSnapshot{Transport: hid.TransportUnknown},
		pending:     make(map[int64]pendingCall),
		ledWakeCh:   make(chan struct{}, 1),
		reconnectCh: make(chan struct{}, 1),
	}
}

// Start launches the background supervisor and coalesced LED writer until ctx ends.
func (s *Supervisor) Start(ctx context.Context) {
	go s.ledWriterLoop(ctx)
	go s.runLoop(ctx)
}

// Status returns a snapshot of the current hardware connection state.
func (s *Supervisor) Status() DeviceStateSnapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state
}

// HandleRPC dispatches nodes.call methods under namespace "hid".
func (s *Supervisor) HandleRPC(ctx context.Context, method string, raw json.RawMessage) (any, error) {
	switch method {
	case MethodStatus:
		return s.Status(), nil

	case MethodSetLEDs:
		var p SetLEDsParams
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &p); err != nil {
				return nil, &ext.Error{Code: "invalid_params", Message: "invalid set_leds params: " + err.Error()}
			}
		}
		if p.WaitAck {
			return s.writeLightsSync(ctx, p.Entries), nil
		}
		s.enqueueLEDs(p.Entries)
		st := s.Status()
		if !st.Connected {
			return LEDWriteResult{
				OK:        false,
				Queued:    true,
				ErrorCode: "device_offline",
				Message:   "keypad offline; LED state queued for reconnect",
			}, nil
		}
		return LEDWriteResult{OK: true, Queued: true}, nil

	case MethodTestLED:
		var p TestLEDParams
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &p); err != nil {
				return nil, &ext.Error{Code: "invalid_params", Message: "invalid test_led params: " + err.Error()}
			}
		}
		return s.testLED(ctx, p)

	case MethodReconnect:
		s.TriggerReconnect()
		return s.Status(), nil

	default:
		return nil, ext.UnknownMethod("hid." + method)
	}
}

// TriggerReconnect closes any open transport and wakes the reconnect loop immediately.
func (s *Supervisor) TriggerReconnect() {
	s.mu.RLock()
	tr := s.activeTrans
	s.mu.RUnlock()
	if tr != nil {
		_ = tr.Close()
	}
	select {
	case s.reconnectCh <- struct{}{}:
	default:
	}
}

func (s *Supervisor) enqueueLEDs(entries [6]protocol.LightEntry) {
	cp := entries
	s.ledMu.Lock()
	s.desiredLED = &cp
	s.ledMu.Unlock()
	select {
	case s.ledWakeCh <- struct{}{}:
	default:
	}
}

func (s *Supervisor) ledWriterLoop(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.ledWakeCh:
			s.ledMu.Lock()
			next := s.desiredLED
			s.desiredLED = nil
			s.ledMu.Unlock()
			if next == nil {
				continue
			}
			wctx, cancel := context.WithTimeout(ctx, s.cfg.RPCTimeout)
			res := s.writeLightsSync(wctx, *next)
			cancel()
			if res.OK {
				cp := *next
				s.ledMu.Lock()
				s.lastSent = &cp
				s.ledMu.Unlock()
			}
		}
	}
}

func (s *Supervisor) testLED(ctx context.Context, p TestLEDParams) (LEDWriteResult, error) {
	color := p.Color
	if color == [3]uint8{0, 0, 0} {
		color = [3]uint8{235, 242, 255}
	}
	if p.LEDID != nil && (*p.LEDID < 0 || *p.LEDID >= 6) {
		return LEDWriteResult{}, &ext.Error{Code: "invalid_params", Message: "led_id must be between 0 and 5"}
	}

	var entries [6]protocol.LightEntry
	packed := protocol.RGBToPacked(color)
	for i := range 6 {
		lit := p.LEDID == nil || *p.LEDID == i
		c, on := 0, 0
		if lit && packed != 0 {
			c = packed
			on = 1
		}
		entries[i] = protocol.LightEntry{ID: i, C: c, B: on, E: on}
	}

	res := s.writeLightsSync(ctx, entries)
	if res.OK && p.DurationMS > 0 {
		dur := time.Duration(min(p.DurationMS, 5000)) * time.Millisecond
		time.AfterFunc(dur, func() {
			s.ledMu.Lock()
			restore := s.lastSent
			if s.desiredLED == nil {
				if restore != nil {
					cp := *restore
					s.desiredLED = &cp
				} else {
					off := protocol.BuildLightEntries([6][3]uint8{}, nil)
					s.desiredLED = &off
				}
			}
			hasRestore := s.desiredLED != nil
			s.ledMu.Unlock()
			if hasRestore {
				select {
				case s.ledWakeCh <- struct{}{}:
				default:
				}
			}
		})
	}
	return res, nil
}

func (s *Supervisor) writeFrames(tr hid.Transport, frames [][protocol.ReportBytes]byte) error {
	s.txMu.Lock()
	defer s.txMu.Unlock()
	for _, f := range frames {
		if err := tr.WriteReport(f); err != nil {
			return err
		}
	}
	return nil
}

// writeLightsSync sends v.oai.thstatus and waits for the relaxed ACK.
// A single light-write error or timeout returns a structured LEDWriteResult
// WITHOUT disconnecting the HID transport.
func (s *Supervisor) writeLightsSync(ctx context.Context, entries [6]protocol.LightEntry) LEDWriteResult {
	s.mu.RLock()
	tr := s.activeTrans
	connected := s.state.Connected
	s.mu.RUnlock()
	if tr == nil || !connected {
		return LEDWriteResult{
			OK:        false,
			ErrorCode: "device_offline",
			Message:   "codex micro is not connected",
		}
	}

	reqID := s.nextReqID.Add(1)
	frames, err := protocol.EncodeSetLights(reqID, entries)
	if err != nil {
		return LEDWriteResult{OK: false, ErrorCode: "encode_error", Message: err.Error()}
	}

	respCh := s.registerPending(reqID, protocol.MethodSetLights)
	defer s.unregisterPending(reqID)

	if writeErr := s.writeFrames(tr, frames); writeErr != nil {
		s.recordLEDError(writeErr.Error())
		// Underlying OS write failure indicates actual device removal/disconnect.
		_ = tr.Close()
		return LEDWriteResult{
			OK:        false,
			ErrorCode: "transport_write_failed",
			Message:   writeErr.Error(),
		}
	}

	waitCtx, cancel := context.WithTimeout(ctx, s.cfg.RPCTimeout)
	defer cancel()
	select {
	case msg := <-respCh:
		if ackErr := protocol.ValidateLightAck(msg); ackErr != nil {
			s.recordLEDError(ackErr.Error())
			return LEDWriteResult{
				OK:        false,
				Acked:     false,
				ErrorCode: "light_ack_rejected",
				Message:   ackErr.Error(),
			}
		}
		s.recordLEDError("")
		return LEDWriteResult{OK: true, Acked: true}
	case <-waitCtx.Done():
		msg := "timed out waiting for v.oai.thstatus ack"
		s.recordLEDError(msg)
		return LEDWriteResult{
			OK:        false,
			Acked:     false,
			ErrorCode: "light_ack_timeout",
			Message:   msg,
		}
	}
}

func (s *Supervisor) runLoop(ctx context.Context) {
	backoff := s.cfg.BackoffMin
	attempts := 0

	for {
		if ctx.Err() != nil {
			return
		}
		tr := s.cfg.TransportFactory()
		openErr := tr.Open(ctx)
		if openErr != nil {
			if ctx.Err() != nil {
				return
			}
			attempts++
			s.updateDisconnected(attempts, sanitizeErr(openErr))
			if !s.waitBackoff(ctx, backoff) {
				return
			}
			backoff = min(backoff*2, s.cfg.BackoffMax)
			continue
		}

		// Device opened: reset backoff and run session until disconnect or ctx cancel.
		backoff = s.cfg.BackoffMin
		attempts = 0
		s.serveConnectedSession(ctx, tr)
		_ = tr.Close()
		s.failAllPending()
		if ctx.Err() != nil {
			return
		}
		s.updateDisconnected(attempts, "device disconnected")
	}
}

func (s *Supervisor) serveConnectedSession(ctx context.Context, tr hid.Transport) {
	info := tr.Info()
	s.mu.Lock()
	s.activeTrans = tr
	s.state = DeviceStateSnapshot{
		Connected:         true,
		Transport:         hid.NormalizeTransportKind(info.Transport),
		Product:           info.Product,
		IsReplica:         protocol.IsReplicaFirmware("", info.Product),
		ReconnectAttempts: 0,
		UpdatedAt:         s.cfg.Now().UTC().Format(time.RFC3339),
	}
	snap := s.state
	s.mu.Unlock()
	s.notifyHub(EventDeviceState, snap)

	sessCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	// Reader goroutine processes all incoming HID frames for both handshake/keepalive
	// responses and asynchronous v.oai.hid key notifications.
	readerDone := make(chan error, 1)
	go func() {
		readerDone <- s.readEventsLoop(sessCtx, tr)
	}()

	// Initial device.status handshake (best-effort: replica units that answer slightly
	// later or omit optional fields stay connected).
	s.queryDeviceStatus(sessCtx, tr)

	// Re-apply latest desired or previously sent LED state immediately on reconnect.
	s.ledMu.Lock()
	if s.desiredLED == nil && s.lastSent != nil {
		cp := *s.lastSent
		s.desiredLED = &cp
	}
	hasLED := s.desiredLED != nil
	s.ledMu.Unlock()
	if hasLED {
		select {
		case s.ledWakeCh <- struct{}{}:
		default:
		}
	}

	ticker := time.NewTicker(s.cfg.KeepaliveInterval)
	defer ticker.Stop()

	for {
		select {
		case <-sessCtx.Done():
			return
		case <-s.reconnectCh:
			return
		case <-readerDone:
			return
		case <-ticker.C:
			s.queryDeviceStatus(sessCtx, tr)
		}
	}
}

func (s *Supervisor) queryDeviceStatus(ctx context.Context, tr hid.Transport) {
	reqID := s.nextReqID.Add(1)
	frames, err := protocol.EncodeDeviceStatus(reqID)
	if err != nil {
		return
	}
	respCh := s.registerPending(reqID, protocol.MethodDeviceStatus)
	defer s.unregisterPending(reqID)

	if err := s.writeFrames(tr, frames); err != nil {
		return
	}

	qctx, cancel := context.WithTimeout(ctx, s.cfg.RPCTimeout)
	defer cancel()
	select {
	case msg := <-respCh:
		if msg.Err != nil {
			return
		}
		ds, parseErr := protocol.ParseDeviceStatusResult(msg.Result)
		if parseErr != nil {
			return
		}
		s.mu.Lock()
		changed := s.state.FirmwareVersion != ds.Version ||
			s.state.Battery != ds.Battery ||
			s.state.IsCharging != ds.IsCharging ||
			s.state.ProfileIndex != ds.ProfileIndex ||
			s.state.LayerIndex != ds.LayerIndex
		s.state.FirmwareVersion = ds.Version
		s.state.Battery = ds.Battery
		s.state.IsCharging = ds.IsCharging
		s.state.ProfileIndex = ds.ProfileIndex
		s.state.LayerIndex = ds.LayerIndex
		s.state.IsReplica = protocol.IsReplicaFirmware(ds.Version, s.state.Product)
		s.state.UpdatedAt = s.cfg.Now().UTC().Format(time.RFC3339)
		snap := s.state
		s.mu.Unlock()
		if changed {
			s.notifyHub(EventDeviceState, snap)
		}
	case <-qctx.Done():
	}
}

func (s *Supervisor) readEventsLoop(ctx context.Context, tr hid.Transport) error {
	dec := protocol.NewDecoder()
	events := tr.Events()
	transportKind := hid.NormalizeTransportKind(tr.Info().Transport)

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case raw, ok := <-events:
			if !ok {
				return hid.ErrTransportClosed
			}
			if raw.Err != nil {
				return raw.Err
			}
			msgs := dec.Feed(raw.Frame)
			for _, msg := range msgs {
				switch msg.Kind {
				case protocol.MessageKeyEvent:
					if msg.Key == nil {
						continue
					}
					ts := raw.ReceivedAt
					if ts.IsZero() {
						ts = s.cfg.Now()
					}
					s.notifyHub(EventKey, KeyEventNotice{
						K:          msg.Key.K,
						Act:        msg.Key.Act,
						ExtraKeys:  msg.Key.ExtraKeys,
						Transport:  transportKind,
						ReceivedAt: ts.UTC().Format(time.RFC3339Nano),
					})

				case protocol.MessageResponse:
					s.deliverResponse(msg)
				}
			}
		}
	}
}

func (s *Supervisor) registerPending(id int64, method string) <-chan protocol.IncomingMessage {
	ch := make(chan protocol.IncomingMessage, 1)
	s.pendingMu.Lock()
	s.pending[id] = pendingCall{method: method, ch: ch}
	s.pendingMu.Unlock()
	return ch
}

func (s *Supervisor) unregisterPending(id int64) {
	s.pendingMu.Lock()
	delete(s.pending, id)
	s.pendingMu.Unlock()
}

func (s *Supervisor) deliverResponse(msg protocol.IncomingMessage) {
	s.pendingMu.Lock()
	defer s.pendingMu.Unlock()
	if msg.ID != nil {
		if pc, ok := s.pending[*msg.ID]; ok {
			delete(s.pending, *msg.ID)
			pc.ch <- msg
			return
		}
	}
	// Fallback when firmware omits ID on explicit method acknowledgement.
	if msg.Method != "" && len(s.pending) == 1 {
		for id, pc := range s.pending {
			if pc.method == msg.Method {
				delete(s.pending, id)
				pc.ch <- msg
				return
			}
		}
	}
}

func (s *Supervisor) failAllPending() {
	s.pendingMu.Lock()
	for id, pc := range s.pending {
		delete(s.pending, id)
		pc.ch <- protocol.IncomingMessage{
			Kind: protocol.MessageResponse,
			Err:  &protocol.RPCError{Message: "device disconnected"},
		}
	}
	s.pendingMu.Unlock()
}

func (s *Supervisor) recordLEDError(errMsg string) {
	s.mu.Lock()
	s.state.LastLEDError = errMsg
	s.state.UpdatedAt = s.cfg.Now().UTC().Format(time.RFC3339)
	s.mu.Unlock()
}

func (s *Supervisor) updateDisconnected(attempts int, lastErr string) {
	s.mu.Lock()
	wasConnected := s.state.Connected
	prevErr := s.state.LastError
	s.activeTrans = nil
	s.state.Connected = false
	s.state.ReconnectAttempts = attempts
	s.state.LastError = lastErr
	s.state.UpdatedAt = s.cfg.Now().UTC().Format(time.RFC3339)
	snap := s.state
	s.mu.Unlock()

	if wasConnected || (attempts == 1 && prevErr != lastErr) {
		s.notifyHub(EventDeviceState, snap)
	}
}

func (s *Supervisor) waitBackoff(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-s.reconnectCh:
		return true
	case <-timer.C:
		return true
	}
}

func (s *Supervisor) notifyHub(event string, params any) {
	if s.cfg.Notify != nil {
		_ = s.cfg.Notify(event, params)
	}
}

func sanitizeErr(err error) string {
	if err == nil {
		return ""
	}
	lower := strings.ToLower(err.Error())
	if strings.Contains(lower, "0xe00002e2") || strings.Contains(lower, "-536870174") || strings.Contains(lower, "not permitted") {
		return "macOS Input Monitoring permission required (grant permission in System Settings > Privacy & Security > Input Monitoring)"
	}
	if errors.Is(err, hid.ErrDeviceNotFound) {
		if strings.Contains(lower, "permission denied") {
			return "codex micro hidraw permission denied"
		}
		return "codex micro device not attached"
	}
	return err.Error()
}
