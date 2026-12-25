package nodehid

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/hid"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
)

type recordedNotice struct {
	Event  string
	Params json.RawMessage
}

func waitUntil(t *testing.T, desc string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", desc)
}

func attachReplicaResponder(mock *hid.MockTransport, rejectNextLights *atomic.Bool, setLightsCount *atomic.Int32) {
	var decMu sync.Mutex
	dec := protocol.NewDecoder()

	mock.SetOnWrite(func(frame [protocol.ReportBytes]byte) error {
		decMu.Lock()
		msgs := dec.Feed(frame)
		decMu.Unlock()

		for _, msg := range msgs {
			if msg.ID == nil {
				continue
			}
			id := *msg.ID
			switch msg.Method {
			case protocol.MethodDeviceStatus:
				go mock.PushLine(fmt.Sprintf(
					`{"id":%d,"result":{"version":%q,"profile_index":0,"layer_index":1,"battery":88,"is_charging":1}}`,
					id, protocol.FirmwareReplica0146,
				))
			case protocol.MethodSetLights:
				setLightsCount.Add(1)
				if rejectNextLights != nil && rejectNextLights.Swap(false) {
					go mock.PushLine(fmt.Sprintf(`{"id":%d,"result":false}`, id))
				} else {
					// Exact Project2077 replica bare-boolean ACK envelope!
					go mock.PushLine(fmt.Sprintf(`{"id":%d,"result":true}`, id))
				}
			}
		}
		return nil
	})
}

func TestSupervisorReplicaHandshakeLightResilienceAndReconnect(t *testing.T) {
	var (
		mu             sync.Mutex
		notices        []recordedNotice
		rejectLights   atomic.Bool
		setLightsCount atomic.Int32
		instanceNum    atomic.Int32
		currentMock    atomic.Pointer[hid.MockTransport]
	)

	sup := New(Config{
		TransportFactory: func() hid.Transport {
			n := instanceNum.Add(1)
			m := hid.NewMockTransport(hid.DeviceInfo{
				Path:      fmt.Sprintf("hidraw%d", n),
				Product:   "Project2077",
				Transport: hid.TransportUSB,
			})
			attachReplicaResponder(m, &rejectLights, &setLightsCount)
			currentMock.Store(m)
			return m
		},
		Notify: func(event string, params any) error {
			raw, _ := json.Marshal(params)
			mu.Lock()
			notices = append(notices, recordedNotice{Event: event, Params: raw})
			mu.Unlock()
			return nil
		},
		KeepaliveInterval: 10 * time.Second,
		RPCTimeout:        500 * time.Millisecond,
		BackoffMin:        15 * time.Millisecond,
		BackoffMax:        50 * time.Millisecond,
	})

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sup.Start(ctx)

	// 1. Wait for connected + replica firmware handshake.
	waitUntil(t, "replica device.status handshake", func() bool {
		st := sup.Status()
		return st.Connected && st.FirmwareVersion == protocol.FirmwareReplica0146 && st.IsReplica && st.Battery == 88 && st.IsCharging
	})

	// 2. Synchronous hid.set_leds succeeds against Project2077 bare `result: true`.
	colors := [6][3]uint8{{230, 138, 0}, {37, 99, 235}}
	entries := protocol.BuildLightEntries(colors, nil)
	reqRaw, _ := json.Marshal(SetLEDsParams{Entries: entries, WaitAck: true})
	resAny, err := sup.HandleRPC(ctx, MethodSetLEDs, reqRaw)
	if err != nil {
		t.Fatalf("HandleRPC set_leds: %v", err)
	}
	res := resAny.(LEDWriteResult)
	if !res.OK || !res.Acked {
		t.Fatalf("expected set_leds acked=true, got %+v", res)
	}

	// 3. A single light-write rejection returns structured error WITHOUT disconnecting!
	rejectLights.Store(true)
	resAny, err = sup.HandleRPC(ctx, MethodSetLEDs, reqRaw)
	if err != nil {
		t.Fatalf("HandleRPC rejected set_leds: %v", err)
	}
	res = resAny.(LEDWriteResult)
	if res.OK || res.ErrorCode != "light_ack_rejected" {
		t.Fatalf("expected light_ack_rejected, got %+v", res)
	}
	if !sup.Status().Connected || instanceNum.Load() != 1 {
		t.Fatalf("single light error must NOT disconnect transport: status=%+v instances=%d", sup.Status(), instanceNum.Load())
	}

	// 4. Key events forward to Hub with synthetic ENC_CW act=0 filtered and unknown keys preserved.
	m1 := currentMock.Load()
	m1.PushLine(`{"method":"v.oai.hid","params":{"k":"ENC_CW","act":1}}`)
	m1.PushLine(`{"method":"v.oai.hid","params":{"k":"ENC_CW","act":0}}`)
	m1.PushLine(`{"method":"v.oai.hid","params":{"k":"AG00","act":1}}`)
	m1.PushLine(`{"method":"v.oai.hid","params":{"k":"JOY_LEFT","act":2}}`)

	waitUntil(t, "3 forwarded key events", func() bool {
		mu.Lock()
		defer mu.Unlock()
		count := 0
		for _, n := range notices {
			if n.Event == EventKey {
				count++
			}
		}
		return count == 3
	})

	// 5. Simulated unplug triggers automatic reconnect to instance #2.
	m1.PushError(errors.New("usb cable unplugged"))
	waitUntil(t, "auto-reconnect to instance 2", func() bool {
		return instanceNum.Load() >= 2 && sup.Status().Connected
	})
}

func TestSupervisorConcurrentMultiFrameWritesNeverInterleave(t *testing.T) {
	mock := hid.NewMockTransport(hid.DeviceInfo{
		Path:      "hidraw0",
		Product:   "Codex Micro",
		Transport: hid.TransportUSB,
	})

	var (
		decMu sync.Mutex
		dec   = protocol.NewDecoder()
	)
	mock.SetOnWrite(func(frame [protocol.ReportBytes]byte) error {
		// Yield briefly between 63-byte chunks so any unlocked concurrent writer would interleave.
		time.Sleep(150 * time.Microsecond)

		decMu.Lock()
		msgs := dec.Feed(frame)
		decMu.Unlock()

		for _, msg := range msgs {
			if msg.ID == nil {
				continue
			}
			id := *msg.ID
			switch msg.Method {
			case protocol.MethodDeviceStatus:
				go mock.PushLine(fmt.Sprintf(
					`{"id":%d,"result":{"version":%q,"profile_index":0,"layer_index":0,"battery":96,"is_charging":0}}`,
					id, protocol.FirmwareOfficial063,
				))
			case protocol.MethodSetLights:
				go mock.PushLine(fmt.Sprintf(`{"id":%d,"result":true}`, id))
			}
		}
		return nil
	})

	sup := New(Config{
		TransportFactory:  func() hid.Transport { return mock },
		KeepaliveInterval: 2 * time.Millisecond,
		RPCTimeout:        2 * time.Second,
		BackoffMin:        10 * time.Millisecond,
		BackoffMax:        30 * time.Millisecond,
	})

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sup.Start(ctx)

	waitUntil(t, "official device connected", func() bool {
		return sup.Status().Connected && sup.Status().FirmwareVersion == protocol.FirmwareOfficial063
	})

	const workers = 6
	const iters = 4
	var wg sync.WaitGroup
	errCh := make(chan error, workers*iters)

	for w := range workers {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			for j := range iters {
				colors := [6][3]uint8{
					{uint8(10 + worker), uint8(20 + j), 200},
					{37, 99, 235},
					{230, 138, 0},
					{220, 38, 38},
					{16, 163, 127},
					{36, 40, 48},
				}
				entries := protocol.BuildLightEntries(colors, nil)
				raw, _ := json.Marshal(SetLEDsParams{Entries: entries, WaitAck: true})
				resAny, err := sup.HandleRPC(ctx, MethodSetLEDs, raw)
				if err != nil {
					errCh <- err
					return
				}
				res := resAny.(LEDWriteResult)
				if !res.OK || !res.Acked {
					errCh <- fmt.Errorf("worker %d iter %d: unexpected result %+v", worker, j, res)
					return
				}
			}
		}(w)
	}
	wg.Wait()
	close(errCh)

	for err := range errCh {
		t.Fatalf("concurrent write failed: %v", err)
	}

	decMu.Lock()
	badFrames := dec.MalformedFrames()
	badEnvelopes := dec.MalformedEnvelopes()
	decMu.Unlock()
	if badFrames != 0 || badEnvelopes != 0 {
		t.Fatalf("interleaved or malformed wire traffic detected: frames=%d envelopes=%d", badFrames, badEnvelopes)
	}

	// Verify every recorded report stream reassembles into strict CRLF-delimited JSON objects.
	var lineBuf []byte
	msgCount := 0
	for idx, f := range mock.WrittenReports() {
		if f[0] != protocol.Channel || f[1] == 0 || int(f[1]) > protocol.PayloadBytes {
			t.Fatalf("report %d invalid header: %v", idx, f[:4])
		}
		chunk := f[2 : 2+int(f[1])]
		// In our framing, each EncodeRequest produces chunks for a single CRLF-terminated line,
		// so '\n' appears only at the end of the final frame of a message.
		if nl := bytes.IndexByte(chunk, '\n'); nl >= 0 && nl != len(chunk)-1 {
			t.Fatalf("report %d contains mid-chunk newline (interleaved frame): %q", idx, string(chunk))
		}
		lineBuf = append(lineBuf, chunk...)
		if bytes.HasSuffix(lineBuf, []byte("\r\n")) {
			var obj protocol.OutgoingRequest
			if err := json.Unmarshal(bytes.TrimSpace(lineBuf), &obj); err != nil {
				t.Fatalf("interleaved/corrupted JSON line %q: %v", string(lineBuf), err)
			}
			lineBuf = lineBuf[:0]
			msgCount++
		}
	}
	if msgCount < workers*iters {
		t.Fatalf("expected at least %d complete messages, got %d", workers*iters, msgCount)
	}
}

func TestSupervisorTestLEDAutoTurnOffWhenLastSentNilAndNotPermittedHint(t *testing.T) {
	if got := sanitizeErr(errors.New("hid: IOHIDManagerOpen not permitted (0xe00002e2)")); !strings.Contains(got, "Input Monitoring") {
		t.Fatalf("expected Input Monitoring hint for 0xe00002e2, got %q", got)
	}
	if got := sanitizeErr(errors.New("hid: IOHIDManagerOpen failed (-536870174)")); !strings.Contains(got, "Input Monitoring") {
		t.Fatalf("expected Input Monitoring hint for -536870174, got %q", got)
	}

	mock := hid.NewMockTransport(hid.DeviceInfo{
		Path:      "iokit:ble",
		Product:   "Codex Micro",
		Transport: hid.TransportBLE,
	})

	var (
		mu         sync.Mutex
		dec        = protocol.NewDecoder()
		lightCalls [][6]protocol.LightEntry
	)
	mock.SetOnWrite(func(frame [protocol.ReportBytes]byte) error {
		mu.Lock()
		msgs := dec.Feed(frame)
		mu.Unlock()
		for _, msg := range msgs {
			if msg.ID == nil {
				continue
			}
			id := *msg.ID
			switch msg.Method {
			case protocol.MethodDeviceStatus:
				go mock.PushLine(fmt.Sprintf(
					`{"id":%d,"result":{"version":%q,"profile_index":0,"layer_index":0,"battery":90,"is_charging":0}}`,
					id, protocol.FirmwareReplica0146,
				))
			case protocol.MethodSetLights:
				var entries [6]protocol.LightEntry
				_ = json.Unmarshal(msg.Params, &entries)
				mu.Lock()
				lightCalls = append(lightCalls, entries)
				mu.Unlock()
				go mock.PushLine(fmt.Sprintf(`{"id":%d,"result":true}`, id))
			}
		}
		return nil
	})

	sup := New(Config{
		TransportFactory:  func() hid.Transport { return mock },
		KeepaliveInterval: 10 * time.Second,
		RPCTimeout:        500 * time.Millisecond,
	})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sup.Start(ctx)

	waitUntil(t, "connected with nil lastSent", func() bool {
		return sup.Status().Connected
	})

	ledIdx := 2
	reqRaw, _ := json.Marshal(TestLEDParams{
		LEDID:      &ledIdx,
		Color:      [3]uint8{37, 99, 235},
		DurationMS: 40,
	})
	resAny, err := sup.HandleRPC(ctx, MethodTestLED, reqRaw)
	if err != nil {
		t.Fatalf("HandleRPC test_led: %v", err)
	}
	if res := resAny.(LEDWriteResult); !res.OK {
		t.Fatalf("expected test_led OK=true, got %+v", res)
	}

	// Wait for the DurationMS timer to fire and automatically push an all-off frame!
	waitUntil(t, "auto-turn-off after test_led when lastSent==nil", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return len(lightCalls) >= 2
	})

	mu.Lock()
	first := lightCalls[0]
	second := lightCalls[len(lightCalls)-1]
	mu.Unlock()

	if first[ledIdx].C == 0 || first[ledIdx].E != 1 {
		t.Fatalf("expected first test_led frame to light LED %d, got %+v", ledIdx, first)
	}
	for i, e := range second {
		if e.C != 0 || e.B != 0 || e.E != 0 {
			t.Fatalf("expected auto-restore LED %d to be off (0), got %+v", i, e)
		}
	}
}

type closeTrackingTransport struct {
	*hid.MockTransport
	onClose func()
}

func (c *closeTrackingTransport) Close() error {
	if c.onClose != nil {
		c.onClose()
	}
	return c.MockTransport.Close()
}

func isAllOffEntries(entries [6]protocol.LightEntry) bool {
	for _, e := range entries {
		if e.C != 0 || e.B != 0 || e.E != 0 {
			return false
		}
	}
	return true
}

func TestSupervisorGracefulShutdownTurnsOffAllLEDsBeforeClose(t *testing.T) {
	baseMock := hid.NewMockTransport(hid.DeviceInfo{
		Path:      "iokit:ble",
		Product:   "Codex Micro",
		Transport: hid.TransportBLE,
	})

	var (
		mu     sync.Mutex
		events []string
		dec    = protocol.NewDecoder()
	)
	tr := &closeTrackingTransport{
		MockTransport: baseMock,
		onClose: func() {
			mu.Lock()
			events = append(events, "close")
			mu.Unlock()
		},
	}

	baseMock.SetOnWrite(func(frame [protocol.ReportBytes]byte) error {
		mu.Lock()
		msgs := dec.Feed(frame)
		mu.Unlock()

		for _, msg := range msgs {
			if msg.ID == nil {
				continue
			}
			id := *msg.ID
			switch msg.Method {
			case protocol.MethodDeviceStatus:
				go baseMock.PushLine(fmt.Sprintf(
					`{"id":%d,"result":{"version":%q,"profile_index":0,"layer_index":0,"battery":93,"is_charging":false}}`,
					id, protocol.FirmwareOfficial063,
				))
			case protocol.MethodSetLights:
				var entries [6]protocol.LightEntry
				_ = json.Unmarshal(msg.Params, &entries)
				label := "leds_lit"
				if isAllOffEntries(entries) {
					label = "leds_all_off"
				}
				mu.Lock()
				events = append(events, label)
				mu.Unlock()
				go baseMock.PushLine(fmt.Sprintf(`{"id":%d,"result":true}`, id))
			}
		}
		return nil
	})

	sup := New(Config{
		TransportFactory:   func() hid.Transport { return tr },
		KeepaliveInterval:  10 * time.Second,
		RPCTimeout:         500 * time.Millisecond,
		ShutdownLEDTimeout: 280 * time.Millisecond,
	})
	ctx, cancel := context.WithCancel(context.Background())
	sup.Start(ctx)

	waitUntil(t, "connected before shutdown", func() bool {
		return sup.Status().Connected
	})

	litEntries := protocol.BuildLightEntries([6][3]uint8{
		{37, 99, 235},
		{230, 138, 0},
	}, nil)
	raw, _ := json.Marshal(SetLEDsParams{Entries: litEntries, WaitAck: true})
	resAny, err := sup.HandleRPC(ctx, MethodSetLEDs, raw)
	if err != nil {
		t.Fatalf("HandleRPC set_leds: %v", err)
	}
	if res := resAny.(LEDWriteResult); !res.OK || !res.Acked {
		t.Fatalf("expected initial lit set_leds acked=true, got %+v", res)
	}

	// Cancel context (simulating disable/uninstall/lease expiry) and wait for graceful shutdown.
	start := time.Now()
	cancel()
	sup.WaitShutdown(450 * time.Millisecond)
	elapsed := time.Since(start)
	if elapsed > 400*time.Millisecond {
		t.Fatalf("WaitShutdown took %v, expected <= 400ms", elapsed)
	}

	mu.Lock()
	gotEvents := append([]string(nil), events...)
	mu.Unlock()

	idxOff := -1
	idxClose := -1
	for i, ev := range gotEvents {
		if ev == "leds_all_off" && idxOff < 0 {
			idxOff = i
		}
		if ev == "close" && idxClose < 0 {
			idxClose = i
		}
	}
	if idxOff < 0 || idxClose < 0 || idxOff >= idxClose {
		t.Fatalf("expected 6-LED all-off frame strictly BEFORE transport Close(), got events=%v", gotEvents)
	}
}

func TestSupervisorGracefulShutdownWhenDisconnectedIsFast(t *testing.T) {
	sup := New(Config{
		TransportFactory: func() hid.Transport {
			m := hid.NewMockTransport(hid.DeviceInfo{})
			m.SetOpenError(hid.ErrDeviceNotFound)
			return m
		},
		BackoffMin: 5 * time.Second,
		BackoffMax: 5 * time.Second,
	})

	ctx, cancel := context.WithCancel(context.Background())
	sup.Start(ctx)

	waitUntil(t, "supervisor enters disconnected backoff", func() bool {
		return sup.Status().ReconnectAttempts >= 1
	})

	start := time.Now()
	cancel()
	sup.WaitShutdown(450 * time.Millisecond)
	if elapsed := time.Since(start); elapsed >= 100*time.Millisecond {
		t.Fatalf("disconnected WaitShutdown took %v, expected < 100ms", elapsed)
	}
}

func TestSupervisorColdWakeSingleAutoRetryOnLightAckTimeout(t *testing.T) {
	mock := hid.NewMockTransport(hid.DeviceInfo{
		Path:      "iokit:ble",
		Product:   "Codex Micro",
		Transport: hid.TransportBLE,
	})

	var (
		decMu         sync.Mutex
		dec           = protocol.NewDecoder()
		lightAttempts atomic.Int32
		dropAllAcks   atomic.Bool
	)
	mock.SetOnWrite(func(frame [protocol.ReportBytes]byte) error {
		decMu.Lock()
		msgs := dec.Feed(frame)
		decMu.Unlock()

		for _, msg := range msgs {
			if msg.ID == nil {
				continue
			}
			id := *msg.ID
			switch msg.Method {
			case protocol.MethodDeviceStatus:
				go mock.PushLine(fmt.Sprintf(
					`{"id":%d,"result":{"version":%q,"profile_index":0,"layer_index":0,"battery":84,"is_charging":false}}`,
					id, protocol.FirmwareReplica0146,
				))
			case protocol.MethodSetLights:
				attempt := lightAttempts.Add(1)
				if dropAllAcks.Load() || attempt == 1 {
					// Simulate BLE cold-wake swallowing the first v.oai.thstatus ACK.
					continue
				}
				go mock.PushLine(fmt.Sprintf(`{"id":%d,"result":true}`, id))
			}
		}
		return nil
	})

	sup := New(Config{
		TransportFactory:  func() hid.Transport { return mock },
		KeepaliveInterval: 10 * time.Second,
		RPCTimeout:        40 * time.Millisecond,
		LightRetryDelay:   15 * time.Millisecond,
	})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sup.Start(ctx)

	waitUntil(t, "connected over BLE", func() bool {
		return sup.Status().Connected
	})

	entries := protocol.BuildLightEntries([6][3]uint8{{37, 99, 235}}, nil)
	reqRaw, _ := json.Marshal(SetLEDsParams{Entries: entries, WaitAck: true})
	resAny, err := sup.HandleRPC(ctx, MethodSetLEDs, reqRaw)
	if err != nil {
		t.Fatalf("HandleRPC set_leds with cold-wake retry: %v", err)
	}
	res := resAny.(LEDWriteResult)
	if !res.OK || !res.Acked {
		t.Fatalf("expected second attempt to succeed transparently, got %+v", res)
	}
	if got := lightAttempts.Load(); got != 2 {
		t.Fatalf("expected 2 total v.oai.thstatus attempts (1 initial + 1 retry), got %d", got)
	}

	// Verify bounded single retry: if both attempts time out, stop at 2 attempts (no infinite loop).
	lightAttempts.Store(0)
	dropAllAcks.Store(true)
	resAny, err = sup.HandleRPC(ctx, MethodSetLEDs, reqRaw)
	if err != nil {
		t.Fatalf("HandleRPC set_leds double timeout: %v", err)
	}
	res = resAny.(LEDWriteResult)
	if res.OK || res.ErrorCode != "light_ack_timeout" {
		t.Fatalf("expected light_ack_timeout when both attempts time out, got %+v", res)
	}
	if got := lightAttempts.Load(); got != 2 {
		t.Fatalf("expected bounded 2 attempts max when ACKs never arrive, got %d", got)
	}
}

func TestSupervisorOpenPrivacySettingsAndPermissionDeniedPropagation(t *testing.T) {
	var (
		allowOpen      atomic.Bool
		openPrivCalled atomic.Int32
	)

	sup := New(Config{
		TransportFactory: func() hid.Transport {
			m := hid.NewMockTransport(hid.DeviceInfo{
				Path:      "iokit:ble",
				Product:   "Codex Micro",
				Transport: hid.TransportBLE,
			})
			if !allowOpen.Load() {
				m.SetOpenError(fmt.Errorf("%w: IOHIDDeviceOpen not permitted (0xe00002e2)", hid.ErrPermissionDenied))
			}
			return m
		},
		PrivacyProgramPath: func() (string, string) {
			return "/Applications/Persona Link.app", "Persona Link"
		},
		OpenPrivacySettings: func(_ context.Context) (hid.PrivacyAssistResult, error) {
			openPrivCalled.Add(1)
			return hid.PrivacyAssistResult{
				Supported:       true,
				Prompted:        true,
				SettingsOpened:  true,
				ProgramRevealed: true,
				PrivacyProgram:  "/Applications/Persona Link.app",
				DisplayName:     "Persona Link",
			}, nil
		},
		BackoffMin: 20 * time.Millisecond,
		BackoffMax: 40 * time.Millisecond,
	})

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sup.Start(ctx)

	waitUntil(t, "NeedsInputMonitoring propagated on ErrPermissionDenied", func() bool {
		st := sup.Status()
		return st.NeedsInputMonitoring &&
			st.PrivacyProgram == "/Applications/Persona Link.app" &&
			st.PrivacyProgramName == "Persona Link" &&
			st.LastError == "macOS Input Monitoring permission required"
	})

	// Reject unknown fields on open_privacy_settings.
	if _, err := sup.HandleRPC(ctx, MethodOpenPrivacySettings, json.RawMessage(`{"unexpected":true}`)); err == nil {
		t.Fatal("expected open_privacy_settings to reject unknown JSON fields")
	}

	// Succeed on empty JSON object {}.
	resAny, err := sup.HandleRPC(ctx, MethodOpenPrivacySettings, json.RawMessage(`{}`))
	if err != nil {
		t.Fatalf("HandleRPC open_privacy_settings: %v", err)
	}
	res := resAny.(hid.PrivacyAssistResult)
	if !res.Supported || !res.SettingsOpened || !res.ProgramRevealed || res.DisplayName != "Persona Link" || openPrivCalled.Load() != 1 {
		t.Fatalf("unexpected OpenPrivacySettings result: %+v (calls=%d)", res, openPrivCalled.Load())
	}

	// Once permission is granted and device connects, NeedsInputMonitoring and PrivacyProgram clear cleanly.
	allowOpen.Store(true)
	sup.TriggerReconnect()
	waitUntil(t, "connected state clears NeedsInputMonitoring", func() bool {
		st := sup.Status()
		return st.Connected && !st.NeedsInputMonitoring && st.PrivacyProgram == "" && st.PrivacyProgramName == "" && st.LastError == ""
	})
}
