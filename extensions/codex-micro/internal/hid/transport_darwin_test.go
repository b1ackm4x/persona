//go:build darwin

package hid

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unsafe"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
)

type fakeDarwinEnv struct {
	mu                 sync.Mutex
	nextRef            atomic.Uintptr
	liveRefs           map[uintptr]int
	devRef             uintptr
	mgrRef             uintptr
	devRetains         atomic.Int32
	devOpened          atomic.Bool
	devClosed          atomic.Bool
	mgrOpened          atomic.Bool
	mgrClosed          atomic.Bool
	mgrReleased        atomic.Bool
	uafDetected        atomic.Bool
	requestAccessCalls atomic.Int32
	teardownSeq        []string
	wakeCh             chan struct{}
	transportStr       string
	reportLens         []int64
	deviceOpenFn       func(dev uintptr) int32
	setReportFn        func(reportLen int64) int32
	failAllocIdx       int // 0-based CF alloc call to fail, -1 for none
	allocCalls         int
	dictCalled         bool
}

func cStrToGo(p *byte) string {
	if p == nil {
		return ""
	}
	var out []byte
	for cur := unsafe.Pointer(p); ; cur = unsafe.Add(cur, 1) {
		b := *(*byte)(cur)
		if b == 0 {
			return string(out)
		}
		out = append(out, b)
	}
}

func newFakeDarwinLib(env *fakeDarwinEnv) *darwinLib {
	env.liveRefs = make(map[uintptr]int)
	env.devRef = 0xD001
	env.mgrRef = 0xA001
	env.wakeCh = make(chan struct{}, 8)
	env.nextRef.Store(0x1000)

	var backingBuf [darwinInputReportBufLen]byte
	const (
		propTransport uintptr = 0x5001
		strTypeID     uintptr = 0x77
	)

	allocRef := func() uintptr {
		env.mu.Lock()
		idx := env.allocCalls
		env.allocCalls++
		if env.failAllocIdx >= 0 && idx == env.failAllocIdx {
			env.mu.Unlock()
			return 0
		}
		id := env.nextRef.Add(1)
		env.liveRefs[id]++
		env.mu.Unlock()
		return id
	}

	return &darwinLib{
		cCalloc: func(_, _ uintptr) *byte {
			return &backingBuf[0]
		},
		cFree: func(_ *byte) {},
		cfRetain: func(cf uintptr) uintptr {
			if cf == 0 {
				env.uafDetected.Store(true)
				return 0
			}
			if cf == env.devRef {
				env.devRetains.Add(1)
			}
			env.mu.Lock()
			env.liveRefs[cf]++
			env.mu.Unlock()
			return cf
		},
		cfRelease: func(cf uintptr) {
			if cf == 0 {
				env.uafDetected.Store(true)
				return
			}
			env.mu.Lock()
			switch cf {
			case env.devRef:
				if env.devOpened.Load() {
					// Releasing an open IOHIDDeviceRef before IOHIDDeviceClose is a lifecycle bug.
					env.uafDetected.Store(true)
				}
				env.devRetains.Add(-1)
				env.teardownSeq = append(env.teardownSeq, "release_dev")
			case env.mgrRef:
				env.mgrReleased.Store(true)
				env.teardownSeq = append(env.teardownSeq, "release_mgr")
			}
			env.liveRefs[cf]--
			if env.liveRefs[cf] <= 0 {
				delete(env.liveRefs, cf)
			}
			env.mu.Unlock()
		},
		cfGetTypeID: func(cf uintptr) uintptr {
			if cf == propTransport {
				return strTypeID
			}
			return 0
		},
		cfStringGetTypeID: func() uintptr { return strTypeID },
		cfStringCreateWithCString: func(_ uintptr, cstr *byte, _ uint32) uintptr {
			// Property lookup strings occur after the 4 matching keys + 4 matching numbers.
			env.mu.Lock()
			pastInit := env.allocCalls >= 8 && env.failAllocIdx < 0
			env.mu.Unlock()
			if pastInit && cStrToGo(cstr) == "Transport" {
				env.mu.Lock()
				env.liveRefs[propTransport]++
				env.mu.Unlock()
				return propTransport
			}
			return allocRef()
		},
		cfStringGetCString: func(str uintptr, buf *byte, bufSize int64, _ uint32) uint8 {
			if str != propTransport || env.transportStr == "" || buf == nil || bufSize <= int64(len(env.transportStr)) {
				return 0
			}
			dst := unsafe.Slice(buf, int(bufSize))
			copy(dst, env.transportStr)
			dst[len(env.transportStr)] = 0
			return 1
		},
		cfNumberCreate: func(_ uintptr, _ int64, _ *int32) uintptr {
			return allocRef()
		},
		cfDictionaryCreate: func(_ uintptr, keys *uintptr, vals *uintptr, count int64, _ uintptr, _ uintptr) uintptr {
			ks := unsafe.Slice(keys, int(count))
			vs := unsafe.Slice(vals, int(count))
			for i := range int(count) {
				if ks[i] == 0 || vs[i] == 0 {
					env.uafDetected.Store(true)
					return 0
				}
			}
			env.mu.Lock()
			env.dictCalled = true
			id := env.nextRef.Add(1)
			env.liveRefs[id]++
			env.mu.Unlock()
			return id
		},
		cfRunLoopGetCurrent: func() uintptr { return 0xCAFE },
		cfRunLoopRunInMode: func(_ uintptr, seconds float64, _ uint8) int32 {
			d := time.Duration(seconds * float64(time.Second))
			select {
			case <-env.wakeCh:
				return 2
			case <-time.After(d):
				return 3
			}
		},
		cfRunLoopStop: func(_ uintptr) {
			select {
			case env.wakeCh <- struct{}{}:
			default:
			}
		},
		runLoopDefaultMode: 0xDEAD,
		ioHIDManagerCreate: func(_ uintptr, _ uint32) uintptr {
			env.mu.Lock()
			env.liveRefs[env.mgrRef] = 1
			env.mu.Unlock()
			return env.mgrRef
		},
		ioHIDManagerSetDeviceMatching:        func(_, _ uintptr) {},
		ioHIDManagerRegisterDeviceMatchingCB: func(_, _, _ uintptr) {},
		ioHIDManagerRegisterDeviceRemovalCB:  func(_, _, _ uintptr) {},
		ioHIDManagerScheduleWithRunLoop:      func(_, _, _ uintptr) {},
		ioHIDManagerUnscheduleFromRunLoop: func(_, _, _ uintptr) {
			env.mu.Lock()
			env.teardownSeq = append(env.teardownSeq, "unschedule_mgr")
			env.mu.Unlock()
		},
		ioHIDManagerOpen: func(_ uintptr, _ uint32) int32 {
			env.mgrOpened.Store(true)
			return kIOReturnSuccess
		},
		ioHIDManagerClose: func(_ uintptr, _ uint32) int32 {
			env.mgrClosed.Store(true)
			env.mu.Lock()
			env.teardownSeq = append(env.teardownSeq, "close_mgr")
			env.mu.Unlock()
			return kIOReturnSuccess
		},
		ioHIDDeviceOpen: func(dev uintptr, _ uint32) int32 {
			if dev != env.devRef || env.devRetains.Load() <= 0 {
				env.uafDetected.Store(true)
				return kIOReturnError
			}
			if env.deviceOpenFn != nil {
				rc := env.deviceOpenFn(dev)
				if rc == kIOReturnSuccess {
					env.devOpened.Store(true)
				}
				return rc
			}
			env.devOpened.Store(true)
			return kIOReturnSuccess
		},
		ioHIDDeviceClose: func(dev uintptr, _ uint32) int32 {
			if dev != env.devRef || env.devRetains.Load() <= 0 || !env.devOpened.Load() {
				env.uafDetected.Store(true)
				return kIOReturnError
			}
			env.devOpened.Store(false)
			env.devClosed.Store(true)
			env.mu.Lock()
			env.teardownSeq = append(env.teardownSeq, "close_dev")
			env.mu.Unlock()
			return kIOReturnSuccess
		},
		ioHIDDeviceGetProperty: func(_ uintptr, key uintptr) uintptr {
			if key == propTransport && env.transportStr != "" {
				return propTransport
			}
			return 0
		},
		ioHIDDeviceRegisterInputReportCB: func(dev uintptr, _ *byte, _ int64, _ uintptr, _ uintptr) {
			if dev != env.devRef || !env.devOpened.Load() {
				env.uafDetected.Store(true)
			}
		},
		ioHIDDeviceSetReport: func(dev uintptr, _ int32, _ int64, _ *byte, reportLen int64) int32 {
			if dev != env.devRef || env.devRetains.Load() <= 0 || !env.devOpened.Load() || env.mgrReleased.Load() {
				env.uafDetected.Store(true)
				return kIOReturnError
			}
			env.mu.Lock()
			env.reportLens = append(env.reportLens, reportLen)
			fn := env.setReportFn
			env.mu.Unlock()
			if fn != nil {
				return fn(reportLen)
			}
			return kIOReturnSuccess
		},
		ioHIDCheckAccess: func(reqType uint32) uint32 {
			if reqType != kIOHIDRequestTypeListenEvent {
				return 2
			}
			return 1
		},
		ioHIDRequestAccess: func(reqType uint32) uint8 {
			if reqType == kIOHIDRequestTypeListenEvent {
				env.requestAccessCalls.Add(1)
			}
			return 0
		},
	}
}

func wireAutoMatchOnSchedule(lib *darwinLib, env *fakeDarwinEnv) {
	var matchedSessID atomic.Uintptr
	lib.ioHIDManagerRegisterDeviceMatchingCB = func(_ uintptr, _ uintptr, ctx uintptr) {
		matchedSessID.Store(ctx)
	}
	lib.ioHIDManagerScheduleWithRunLoop = func(_ uintptr, _ uintptr, _ uintptr) {
		if id := matchedSessID.Load(); id != 0 {
			darwinOnDeviceMatched(id, 0, env.mgrRef, env.devRef)
		}
	}
}

func TestDarwinTransportTargetedDeviceOpenCloseLockOrderAndNoManagerOpen(t *testing.T) {
	inWrite := make(chan struct{}, 1)
	allowWriteFinish := make(chan struct{})

	env := &fakeDarwinEnv{
		failAllocIdx: -1,
		transportStr: "USB",
		setReportFn: func(_ int64) int32 {
			select {
			case inWrite <- struct{}{}:
			default:
			}
			<-allowWriteFinish
			return kIOReturnSuccess
		},
	}
	lib := newFakeDarwinLib(env)
	wireAutoMatchOnSchedule(lib, env)

	tr := &darwinTransport{lib: lib}
	if err := tr.Open(context.Background()); err != nil {
		t.Fatalf("Open: %v", err)
	}
	if env.mgrOpened.Load() {
		t.Fatal("blanket IOHIDManagerOpen must NOT be called; expected targeted IOHIDDeviceOpen only")
	}
	if !env.devOpened.Load() || env.devRetains.Load() != 1 {
		t.Fatalf("expected device opened=true and retain count 1 after match, got opened=%v retains=%d",
			env.devOpened.Load(), env.devRetains.Load())
	}

	var frame [protocol.ReportBytes]byte
	frame[0] = protocol.Channel
	frame[1] = 2

	writeErrCh := make(chan error, 1)
	go func() {
		writeErrCh <- tr.WriteReport(frame)
	}()

	// Wait until WriteReport is actively inside ioHIDDeviceSetReport holding writeMu.
	<-inWrite

	// Simulate physical unplug (onDeviceRemoved) + concurrent Close() while SetReport is in flight!
	tr.onDeviceRemoved(env.devRef)
	closeDone := make(chan error, 1)
	go func() {
		closeDone <- tr.Close()
	}()

	// Give runLoopThread a brief moment to wake up and block on writeMu in releaseRetainedDevice.
	time.Sleep(15 * time.Millisecond)
	if env.devRetains.Load() != 1 || !env.devOpened.Load() || env.mgrReleased.Load() {
		t.Fatalf("device/manager prematurely closed or released while SetReport still in flight: retains=%d devOpened=%v mgrReleased=%v",
			env.devRetains.Load(), env.devOpened.Load(), env.mgrReleased.Load())
	}

	close(allowWriteFinish)
	if err := <-writeErrCh; err != nil {
		t.Fatalf("in-flight WriteReport failed: %v", err)
	}
	if err := <-closeDone; err != nil {
		t.Fatalf("Close: %v", err)
	}

	if env.uafDetected.Load() {
		t.Fatal("detected Use-After-Free, double-close, or NULL CoreFoundation call")
	}
	if env.mgrOpened.Load() || env.mgrClosed.Load() {
		t.Fatalf("expected IOHIDManagerOpen/Close never called, got opened=%v closed=%v",
			env.mgrOpened.Load(), env.mgrClosed.Load())
	}
	if env.devRetains.Load() != 0 || env.devOpened.Load() || !env.devClosed.Load() {
		t.Fatalf("expected device closed and released cleanly, got retains=%d opened=%v closed=%v",
			env.devRetains.Load(), env.devOpened.Load(), env.devClosed.Load())
	}

	env.mu.Lock()
	seq := slices.Clone(env.teardownSeq)
	env.mu.Unlock()
	idxCloseDev := slices.Index(seq, "close_dev")
	idxRelDev := slices.Index(seq, "release_dev")
	idxUnschMgr := slices.Index(seq, "unschedule_mgr")
	idxRelMgr := slices.Index(seq, "release_mgr")
	if idxCloseDev < 0 || idxRelDev < 0 || idxUnschMgr < 0 || idxRelMgr < 0 ||
		!(idxCloseDev < idxRelDev && idxRelDev < idxUnschMgr && idxUnschMgr < idxRelMgr) {
		t.Fatalf("expected teardown order close_dev -> release_dev -> unschedule_mgr -> release_mgr, got %v", seq)
	}
}

func TestDarwinTransportNotPermittedReturnsPermissionDeniedAndPromptsOnce(t *testing.T) {
	darwinInputMonitoringOnce = sync.Once{}
	t.Cleanup(func() {
		darwinInputMonitoringOnce = sync.Once{}
	})

	env := &fakeDarwinEnv{
		failAllocIdx: -1,
		transportStr: "BluetoothLowEnergy",
		deviceOpenFn: func(_ uintptr) int32 {
			return kIOReturnNotPermitted
		},
	}
	lib := newFakeDarwinLib(env)
	wireAutoMatchOnSchedule(lib, env)

	// Attempt 1: must return ErrPermissionDenied immediately (well below 1200ms timeout) and request access once.
	start := time.Now()
	tr1 := &darwinTransport{lib: lib}
	err1 := tr1.Open(context.Background())
	elapsed := time.Since(start)
	if !errors.Is(err1, ErrPermissionDenied) {
		t.Fatalf("Open attempt 1 error = %v, want errors.Is(_, ErrPermissionDenied)", err1)
	}
	if !strings.Contains(strings.ToLower(err1.Error()), "0xe00002e2") {
		t.Fatalf("expected 0xe00002e2 in error string, got %q", err1.Error())
	}
	if elapsed > 500*time.Millisecond {
		t.Fatalf("Open attempt 1 took %v, expected immediate failure without 1200ms timeout", elapsed)
	}
	if got := env.requestAccessCalls.Load(); got != 1 {
		t.Fatalf("expected IOHIDRequestAccess called 1 time on first denial, got %d", got)
	}
	if env.devRetains.Load() != 0 || env.uafDetected.Load() {
		t.Fatalf("expected 0 leaked device retains and 0 UAF on denial, got retains=%d uaf=%v",
			env.devRetains.Load(), env.uafDetected.Load())
	}

	// Attempt 2 (reconnect loop): must still return ErrPermissionDenied immediately WITHOUT spamming IOHIDRequestAccess.
	tr2 := &darwinTransport{lib: lib}
	err2 := tr2.Open(context.Background())
	if !errors.Is(err2, ErrPermissionDenied) {
		t.Fatalf("Open attempt 2 error = %v, want errors.Is(_, ErrPermissionDenied)", err2)
	}
	if got := env.requestAccessCalls.Load(); got != 1 {
		t.Fatalf("IOHIDRequestAccess must be one-shot per process, got %d calls across 2 attempts", got)
	}
	if env.mgrOpened.Load() {
		t.Fatal("IOHIDManagerOpen must never be called")
	}
}

func TestDarwinTransportCloseLostWakeupDoesNotDeadlock(t *testing.T) {
	env := &fakeDarwinEnv{failAllocIdx: -1, transportStr: "USB"}
	lib := newFakeDarwinLib(env)
	// Simulate a lost CFRunLoopStop wakeup by making cfRunLoopStop a complete no-op!
	lib.cfRunLoopStop = func(_ uintptr) {}
	wireAutoMatchOnSchedule(lib, env)

	tr := &darwinTransport{lib: lib}
	if err := tr.Open(context.Background()); err != nil {
		t.Fatalf("Open: %v", err)
	}

	start := time.Now()
	done := make(chan struct{})
	go func() {
		_ = tr.Close()
		close(done)
	}()
	select {
	case <-done:
		if elapsed := time.Since(start); elapsed > 400*time.Millisecond {
			t.Fatalf("Close took too long (%v), expected <= 50ms slice bound", elapsed)
		}
	case <-time.After(time.Second):
		t.Fatal("Close deadlocked when CFRunLoopStop wakeup was lost")
	}
}

func TestDarwinTransportCFAllocationFailureReleasesPartialObjects(t *testing.T) {
	for failIdx := range 8 {
		env := &fakeDarwinEnv{failAllocIdx: failIdx}
		lib := newFakeDarwinLib(env)
		tr := &darwinTransport{lib: lib}
		err := tr.Open(context.Background())
		if err == nil {
			t.Fatalf("failIdx=%d: expected Open to fail on null CF allocation", failIdx)
		}
		if env.uafDetected.Load() || env.dictCalled {
			t.Fatalf("failIdx=%d: CFDictionaryCreate must not be called with null CF object", failIdx)
		}
		env.mu.Lock()
		leaked := len(env.liveRefs)
		env.mu.Unlock()
		if leaked != 0 {
			t.Fatalf("failIdx=%d: leaked %d CoreFoundation references", failIdx, leaked)
		}
	}
}

func TestDarwinTransportBLE63ByteFallbackAndPolicyCache(t *testing.T) {
	env := &fakeDarwinEnv{
		failAllocIdx: -1,
		transportStr: "BluetoothLowEnergy",
		setReportFn: func(reportLen int64) int32 {
			if reportLen == int64(protocol.WireReportBytes) {
				return kIOReturnError // 0xE00002BC (-536870212)
			}
			return kIOReturnSuccess
		},
	}
	lib := newFakeDarwinLib(env)
	wireAutoMatchOnSchedule(lib, env)

	tr := &darwinTransport{lib: lib}
	if err := tr.Open(context.Background()); err != nil {
		t.Fatalf("Open BLE: %v", err)
	}
	defer tr.Close()

	var frame [protocol.ReportBytes]byte
	frame[0] = protocol.Channel
	frame[1] = 2

	// First write tries 64B -> gets kIOReturnError -> falls back to 63B -> caches useRaw63=true.
	if err := tr.WriteReport(frame); err != nil {
		t.Fatalf("first BLE WriteReport: %v", err)
	}
	// Second write must go directly to 63B without retrying 64B!
	if err := tr.WriteReport(frame); err != nil {
		t.Fatalf("second BLE WriteReport: %v", err)
	}

	env.mu.Lock()
	lens := slices.Clone(env.reportLens)
	env.mu.Unlock()
	want := []int64{64, 63, 63}
	if !slices.Equal(lens, want) {
		t.Fatalf("BLE SetReport lengths = %v, want %v", lens, want)
	}
}

func TestResolvePrivacyProgramAndOpenPrivacySettings(t *testing.T) {
	root := t.TempDir()
	appBundle := filepath.Join(root, "Applications", "Persona Link.app")
	appBinary := filepath.Join(appBundle, "Contents", "MacOS", "Persona Link")
	if err := os.MkdirAll(filepath.Dir(appBinary), 0o755); err != nil {
		t.Fatalf("MkdirAll appBinary: %v", err)
	}
	if err := os.WriteFile(appBinary, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatalf("WriteFile appBinary: %v", err)
	}

	bareBinary := filepath.Join(root, "bin", "persona-node")
	if err := os.MkdirAll(filepath.Dir(bareBinary), 0o755); err != nil {
		t.Fatalf("MkdirAll bareBinary: %v", err)
	}
	if err := os.WriteFile(bareBinary, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatalf("WriteFile bareBinary: %v", err)
	}

	// 1. Inside .app/Contents/MacOS/... extracts enclosing *.app bundle and clean app display name.
	gotPath, gotName := resolvePrivacyProgram(appBinary, os.Stat)
	if gotPath != appBundle || gotName != "Persona Link" {
		t.Fatalf("resolvePrivacyProgram(appBinary) = (%q, %q), want (%q, %q)",
			gotPath, gotName, appBundle, "Persona Link")
	}

	// 2. Direct .app path preserves bundle path and display name without .app.
	gotPath, gotName = resolvePrivacyProgram(appBundle, os.Stat)
	if gotPath != appBundle || gotName != "Persona Link" {
		t.Fatalf("resolvePrivacyProgram(appBundle) = (%q, %q), want (%q, %q)",
			gotPath, gotName, appBundle, "Persona Link")
	}

	// 3. Bare binary path preserves binary path and basename.
	gotPath, gotName = resolvePrivacyProgram(bareBinary, os.Stat)
	if gotPath != bareBinary || gotName != "persona-node" {
		t.Fatalf("resolvePrivacyProgram(bareBinary) = (%q, %q), want (%q, %q)",
			gotPath, gotName, bareBinary, "persona-node")
	}

	// 4. Reject empty, relative, root, and nonexistent paths.
	for _, invalid := range []string{
		"",
		"   ",
		"relative/bin/persona-node",
		"./Persona Link.app/Contents/MacOS/Persona Link",
		"/",
		filepath.Join(root, "missing", "persona-node"),
	} {
		p, n := resolvePrivacyProgram(invalid, os.Stat)
		if p != "" || n != "" {
			t.Fatalf("resolvePrivacyProgram(%q) = (%q, %q), want empty", invalid, p, n)
		}
	}

	// 5. OpenPrivacySettings executes hardcoded open URL + Finder -R reveal with zero shell execution.
	origRunner := darwinOpenCommandRunner
	origRequester := darwinPrivacyAccessRequester
	t.Cleanup(func() {
		darwinOpenCommandRunner = origRunner
		darwinPrivacyAccessRequester = origRequester
	})

	var recordedCmds [][]string
	darwinPrivacyAccessRequester = func() bool { return true }
	darwinOpenCommandRunner = func(_ context.Context, args ...string) error {
		recordedCmds = append(recordedCmds, slices.Clone(args))
		return nil
	}
	t.Setenv("PERSONA_NODE_PRIVACY_PROGRAM", appBinary)

	res, err := OpenPrivacySettings(context.Background())
	if err != nil {
		t.Fatalf("OpenPrivacySettings: %v", err)
	}
	if !res.Supported || !res.Prompted || !res.SettingsOpened || !res.ProgramRevealed ||
		res.PrivacyProgram != appBundle || res.DisplayName != "Persona Link" {
		t.Fatalf("unexpected PrivacyAssistResult: %+v", res)
	}
	wantCmds := [][]string{
		{darwinInputMonitoringSettingsURL},
		{"-R", appBundle},
	}
	if len(recordedCmds) != len(wantCmds) || !slices.Equal(recordedCmds[0], wantCmds[0]) || !slices.Equal(recordedCmds[1], wantCmds[1]) {
		t.Fatalf("OpenPrivacySettings commands = %v, want %v", recordedCmds, wantCmds)
	}
}
