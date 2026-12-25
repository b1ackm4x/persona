package nodehid

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
