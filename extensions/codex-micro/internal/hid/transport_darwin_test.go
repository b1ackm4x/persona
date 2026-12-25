//go:build darwin

package hid

import (
	"context"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unsafe"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
)

type fakeDarwinEnv struct {
	mu           sync.Mutex
	nextRef      atomic.Uintptr
	liveRefs     map[uintptr]int
	devRef       uintptr
	mgrRef       uintptr
	devRetains   atomic.Int32
	mgrClosed    atomic.Bool
	mgrReleased  atomic.Bool
	uafDetected  atomic.Bool
	teardownSeq  []string
	wakeCh       chan struct{}
	transportStr string
	reportLens   []int64
	setReportFn  func(reportLen int64) int32
	failAllocIdx int // 0-based CF alloc call to fail, -1 for none
	allocCalls   int
	dictCalled   bool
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
			return kIOReturnSuccess
		},
		ioHIDManagerClose: func(_ uintptr, _ uint32) int32 {
			env.mgrClosed.Store(true)
			env.mu.Lock()
			env.teardownSeq = append(env.teardownSeq, "close_mgr")
			env.mu.Unlock()
			return kIOReturnSuccess
		},
		ioHIDDeviceGetProperty: func(_ uintptr, key uintptr) uintptr {
			if key == propTransport && env.transportStr != "" {
				return propTransport
			}
			return 0
		},
		ioHIDDeviceRegisterInputReportCB: func(_ uintptr, _ *byte, _ int64, _ uintptr, _ uintptr) {},
		ioHIDDeviceSetReport: func(dev uintptr, _ int32, _ int64, _ *byte, reportLen int64) int32 {
			if dev != env.devRef || env.devRetains.Load() <= 0 || env.mgrClosed.Load() || env.mgrReleased.Load() {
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
	}
}

func TestDarwinTransportRetainLockOrderAndNoUAF(t *testing.T) {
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
			// Device MUST still have positive retain count and open manager throughout SetReport!
			return kIOReturnSuccess
		},
	}
	var matchedSessID atomic.Uintptr
	lib := newFakeDarwinLib(env)
	lib.ioHIDManagerRegisterDeviceMatchingCB = func(_ uintptr, _ uintptr, ctx uintptr) {
		matchedSessID.Store(ctx)
	}
	lib.ioHIDManagerOpen = func(_ uintptr, _ uint32) int32 {
		if id := matchedSessID.Load(); id != 0 {
			darwinOnDeviceMatched(id, 0, env.mgrRef, env.devRef)
		}
		return kIOReturnSuccess
	}

	tr := &darwinTransport{lib: lib}
	if err := tr.Open(context.Background()); err != nil {
		t.Fatalf("Open: %v", err)
	}
	if env.devRetains.Load() != 1 {
		t.Fatalf("expected CFRetain count 1 after match, got %d", env.devRetains.Load())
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
	if env.devRetains.Load() != 1 || env.mgrClosed.Load() || env.mgrReleased.Load() {
		t.Fatalf("device/manager prematurely released while SetReport still in flight: retains=%d closed=%v released=%v",
			env.devRetains.Load(), env.mgrClosed.Load(), env.mgrReleased.Load())
	}

	close(allowWriteFinish)
	if err := <-writeErrCh; err != nil {
		t.Fatalf("in-flight WriteReport failed: %v", err)
	}
	if err := <-closeDone; err != nil {
		t.Fatalf("Close: %v", err)
	}

	if env.uafDetected.Load() {
		t.Fatal("detected Use-After-Free or NULL CoreFoundation call")
	}
	if env.devRetains.Load() != 0 {
		t.Fatalf("expected final device retain count 0, got %d", env.devRetains.Load())
	}

	env.mu.Lock()
	seq := slices.Clone(env.teardownSeq)
	env.mu.Unlock()
	idxDev := slices.Index(seq, "release_dev")
	idxClose := slices.Index(seq, "close_mgr")
	idxMgr := slices.Index(seq, "release_mgr")
	if idxDev < 0 || idxClose < 0 || idxMgr < 0 || !(idxDev < idxClose && idxClose < idxMgr) {
		t.Fatalf("expected teardown order release_dev -> close_mgr -> release_mgr, got %v", seq)
	}
}

func TestDarwinTransportCloseLostWakeupDoesNotDeadlock(t *testing.T) {
	env := &fakeDarwinEnv{failAllocIdx: -1, transportStr: "USB"}
	var matchedSessID atomic.Uintptr
	lib := newFakeDarwinLib(env)
	// Simulate a lost CFRunLoopStop wakeup by making cfRunLoopStop a complete no-op!
	lib.cfRunLoopStop = func(_ uintptr) {}
	lib.ioHIDManagerRegisterDeviceMatchingCB = func(_ uintptr, _ uintptr, ctx uintptr) {
		matchedSessID.Store(ctx)
	}
	lib.ioHIDManagerOpen = func(_ uintptr, _ uint32) int32 {
		if id := matchedSessID.Load(); id != 0 {
			darwinOnDeviceMatched(id, 0, env.mgrRef, env.devRef)
		}
		return kIOReturnSuccess
	}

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
	var matchedSessID atomic.Uintptr
	lib := newFakeDarwinLib(env)
	lib.ioHIDManagerRegisterDeviceMatchingCB = func(_ uintptr, _ uintptr, ctx uintptr) {
		matchedSessID.Store(ctx)
	}
	lib.ioHIDManagerOpen = func(_ uintptr, _ uint32) int32 {
		if id := matchedSessID.Load(); id != 0 {
			darwinOnDeviceMatched(id, 0, env.mgrRef, env.devRef)
		}
		return kIOReturnSuccess
	}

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
