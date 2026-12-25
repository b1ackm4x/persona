package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"testing"
	"time"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/hid"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/nodehid"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
	"github.com/nwverse/persona/sdk/go/ext"
	"github.com/nwverse/persona/sdk/go/exttest"
	"github.com/nwverse/persona/sdk/go/wire"
)

func TestConformance(t *testing.T) {
	exttest.Check(t, authorManifest, exttest.Serve(t, hubProgram()))
}

func TestNodeProgramHandshakeAndHIDStatus(t *testing.T) {
	mock := hid.NewMockTransport(hid.DeviceInfo{
		Product:   "Codex Micro",
		Transport: hid.TransportBLE,
	})
	dec := protocol.NewDecoder()
	mock.SetOnWrite(func(frame [protocol.ReportBytes]byte) error {
		for _, msg := range dec.Feed(frame) {
			if msg.ID != nil && msg.Method == protocol.MethodDeviceStatus {
				id := *msg.ID
				go mock.PushLine(`{"id":` + jsonNumber(id) + `,"result":{"version":"0.6.3","profile_index":0,"layer_index":0,"battery":91,"is_charging":false}}`)
			}
		}
		return nil
	})

	progR, hostW := io.Pipe()
	hostR, progW := io.Pipe()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	done := make(chan error, 1)
	go func() {
		err := ext.Serve(ctx, progR, progW, nodeProgramWithFactory(func() hid.Transport { return mock }))
		_ = progW.Close()
		done <- err
	}()

	responses := make(chan map[string]json.RawMessage, 16)
	go func() {
		sc := bufio.NewScanner(hostR)
		for sc.Scan() {
			var frame map[string]json.RawMessage
			if json.Unmarshal(sc.Bytes(), &frame) == nil && frame["id"] != nil {
				responses <- frame
			}
		}
	}()

	call := func(id, method string, params any) json.RawMessage {
		t.Helper()
		raw, err := json.Marshal(map[string]any{"id": id, "method": method, "params": params})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := hostW.Write(append(raw, '\n')); err != nil {
			t.Fatal(err)
		}
		select {
		case resp := <-responses:
			if len(resp["error"]) > 0 && string(resp["error"]) != "null" {
				t.Fatalf("RPC %s error: %s", method, string(resp["error"]))
			}
			return resp["result"]
		case <-ctx.Done():
			t.Fatalf("RPC %s timed out", method)
			return nil
		}
	}

	info := &wire.ExtensionInfo{ID: about.ID, Version: about.Version, Dir: t.TempDir(), DataDir: t.TempDir()}
	call("1", wire.MethodInitialize, wire.InitializeParams{
		Protocol:  ext.Protocol,
		Extension: info,
		Plugin:    info,
	})

	var st nodehid.DeviceStateSnapshot
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		res := call("2", "hid.status", struct{}{})
		_ = json.Unmarshal(res, &st)
		if st.Connected && st.FirmwareVersion == "0.6.3" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !st.Connected || st.Transport != "ble" || st.FirmwareVersion != "0.6.3" || st.Battery != 91 {
		t.Fatalf("unexpected node hid.status: %+v", st)
	}

	_ = hostW.Close()
	<-done
}

func jsonNumber(v int64) string {
	b, _ := json.Marshal(v)
	return string(b)
}
