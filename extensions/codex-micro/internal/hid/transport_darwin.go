//go:build darwin

package hid

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"

	"github.com/ebitengine/purego"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
)

const (
	cfNumberSInt32Type           int64   = 3
	cfStringEncodingUTF8         uint32  = 0x08000100
	ioHIDOptionsTypeNone         uint32  = 0
	ioHIDReportTypeOutput        int32   = 1
	kIOHIDAccessTypeGranted      uint32  = 0
	kIOHIDRequestTypeListenEvent uint32  = 1
	kIOReturnSuccess             int32   = 0
	kIOReturnError               int32   = -536870212 // 0xE00002BC
	kIOReturnBadArgument         int32   = -536870206 // 0xE00002C2
	kIOReturnNotPermitted        int32   = -536870174 // 0xE00002E2
	kIOReturnOverrun             int32   = -536870168 // 0xE00002E8
	darwinInputReportBufLen      int64   = 128
	darwinRunLoopSliceSec        float64 = 0.05
)

func isBLEReportLenFallbackError(rc int32) bool {
	return rc == kIOReturnError || rc == kIOReturnBadArgument || rc == kIOReturnOverrun
}

type darwinLib struct {
	cfRetain                             func(cf uintptr) uintptr
	cfRelease                            func(cf uintptr)
	cfGetTypeID                          func(cf uintptr) uintptr
	cfStringGetTypeID                    func() uintptr
	cfStringCreateWithCString            func(alloc uintptr, cstr *byte, encoding uint32) uintptr
	cfStringGetCString                   func(str uintptr, buf *byte, bufSize int64, encoding uint32) uint8
	cfNumberCreate                       func(alloc uintptr, numType int64, valuePtr *int32) uintptr
	cfDictionaryCreate                   func(alloc uintptr, keys *uintptr, values *uintptr, count int64, keyCB uintptr, valCB uintptr) uintptr
	cfRunLoopGetCurrent                  func() uintptr
	cfRunLoopRunInMode                   func(mode uintptr, seconds float64, returnAfterSourceHandled uint8) int32
	cfRunLoopStop                        func(rl uintptr)
	runLoopDefaultMode                   uintptr
	dictKeyCallBacks                     uintptr
	dictValueCallBacks                   uintptr
	ioHIDManagerCreate                   func(alloc uintptr, options uint32) uintptr
	ioHIDManagerSetDeviceMatching        func(mgr uintptr, matching uintptr)
	ioHIDManagerRegisterDeviceMatchingCB func(mgr uintptr, cb uintptr, ctx uintptr)
	ioHIDManagerRegisterDeviceRemovalCB  func(mgr uintptr, cb uintptr, ctx uintptr)
	ioHIDManagerScheduleWithRunLoop      func(mgr uintptr, rl uintptr, mode uintptr)
	ioHIDManagerUnscheduleFromRunLoop    func(mgr uintptr, rl uintptr, mode uintptr)
	ioHIDManagerOpen                     func(mgr uintptr, options uint32) int32
	ioHIDManagerClose                    func(mgr uintptr, options uint32) int32
	ioHIDDeviceOpen                      func(dev uintptr, options uint32) int32
	ioHIDDeviceClose                     func(dev uintptr, options uint32) int32
	ioHIDDeviceGetProperty               func(dev uintptr, key uintptr) uintptr
	ioHIDDeviceRegisterInputReportCB     func(dev uintptr, report *byte, reportLen int64, cb uintptr, ctx uintptr)
	ioHIDDeviceSetReport                 func(dev uintptr, reportType int32, reportID int64, report *byte, reportLen int64) int32
	ioHIDCheckAccess                     func(requestType uint32) uint32
	ioHIDRequestAccess                   func(requestType uint32) uint8
	cCalloc                              func(count uintptr, size uintptr) *byte
	cFree                                func(ptr *byte)
	cMemcpyPtr                           func(dst *uintptr, src uintptr, size uintptr) uintptr
	deviceMatchCallback                  uintptr
	deviceRemoveCallback                 uintptr
	inputReportCallback                  uintptr
}

var (
	darwinLibOnce             sync.Once
	darwinLoaded              *darwinLib
	darwinLoadErr             error
	darwinInputMonitoringOnce sync.Once

	darwinSessMu   sync.RWMutex
	darwinNextID   atomic.Uintptr
	darwinSessions = map[uintptr]*darwinTransport{}
)

func darwinRequestInputMonitoringOnce(lib *darwinLib) {
	if lib == nil || lib.ioHIDRequestAccess == nil {
		return
	}
	darwinInputMonitoringOnce.Do(func() {
		_ = lib.ioHIDRequestAccess(kIOHIDRequestTypeListenEvent)
	})
}

func loadDarwinLib() (*darwinLib, error) {
	darwinLibOnce.Do(func() {
		sysH, err := purego.Dlopen("/usr/lib/libSystem.B.dylib", purego.RTLD_NOW|purego.RTLD_LOCAL)
		if err != nil {
			darwinLoadErr = fmt.Errorf("hid: dlopen libSystem: %w", err)
			return
		}
		cfH, err := purego.Dlopen("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation", purego.RTLD_NOW|purego.RTLD_LOCAL)
		if err != nil {
			darwinLoadErr = fmt.Errorf("hid: dlopen CoreFoundation: %w", err)
			return
		}
		ioH, err := purego.Dlopen("/System/Library/Frameworks/IOKit.framework/IOKit", purego.RTLD_NOW|purego.RTLD_LOCAL)
		if err != nil {
			darwinLoadErr = fmt.Errorf("hid: dlopen IOKit: %w", err)
			return
		}

		lib := &darwinLib{}
		bind := func(handle uintptr, sym string, dst any) bool {
			if darwinLoadErr != nil {
				return false
			}
			addr, symErr := purego.Dlsym(handle, sym)
			if symErr != nil {
				darwinLoadErr = fmt.Errorf("hid: dlsym %s: %w", sym, symErr)
				return false
			}
			purego.RegisterFunc(dst, addr)
			return true
		}
		bindOptional := func(handle uintptr, sym string, dst any) {
			if darwinLoadErr != nil {
				return
			}
			if addr, symErr := purego.Dlsym(handle, sym); symErr == nil && addr != 0 {
				purego.RegisterFunc(dst, addr)
			}
		}

		bind(sysH, "calloc", &lib.cCalloc)
		bind(sysH, "free", &lib.cFree)
		bind(sysH, "memcpy", &lib.cMemcpyPtr)

		bind(cfH, "CFRetain", &lib.cfRetain)
		bind(cfH, "CFRelease", &lib.cfRelease)
		bind(cfH, "CFGetTypeID", &lib.cfGetTypeID)
		bind(cfH, "CFStringGetTypeID", &lib.cfStringGetTypeID)
		bind(cfH, "CFStringCreateWithCString", &lib.cfStringCreateWithCString)
		bind(cfH, "CFStringGetCString", &lib.cfStringGetCString)
		bind(cfH, "CFNumberCreate", &lib.cfNumberCreate)
		bind(cfH, "CFDictionaryCreate", &lib.cfDictionaryCreate)
		bind(cfH, "CFRunLoopGetCurrent", &lib.cfRunLoopGetCurrent)
		bind(cfH, "CFRunLoopRunInMode", &lib.cfRunLoopRunInMode)
		bind(cfH, "CFRunLoopStop", &lib.cfRunLoopStop)

		bind(ioH, "IOHIDManagerCreate", &lib.ioHIDManagerCreate)
		bind(ioH, "IOHIDManagerSetDeviceMatching", &lib.ioHIDManagerSetDeviceMatching)
		bind(ioH, "IOHIDManagerRegisterDeviceMatchingCallback", &lib.ioHIDManagerRegisterDeviceMatchingCB)
		bind(ioH, "IOHIDManagerRegisterDeviceRemovalCallback", &lib.ioHIDManagerRegisterDeviceRemovalCB)
		bind(ioH, "IOHIDManagerScheduleWithRunLoop", &lib.ioHIDManagerScheduleWithRunLoop)
		bind(ioH, "IOHIDManagerUnscheduleFromRunLoop", &lib.ioHIDManagerUnscheduleFromRunLoop)
		bind(ioH, "IOHIDDeviceOpen", &lib.ioHIDDeviceOpen)
		bind(ioH, "IOHIDDeviceClose", &lib.ioHIDDeviceClose)
		bind(ioH, "IOHIDDeviceGetProperty", &lib.ioHIDDeviceGetProperty)
		bind(ioH, "IOHIDDeviceRegisterInputReportCallback", &lib.ioHIDDeviceRegisterInputReportCB)
		bind(ioH, "IOHIDDeviceSetReport", &lib.ioHIDDeviceSetReport)

		bindOptional(ioH, "IOHIDManagerOpen", &lib.ioHIDManagerOpen)
		bindOptional(ioH, "IOHIDManagerClose", &lib.ioHIDManagerClose)
		bindOptional(ioH, "IOHIDCheckAccess", &lib.ioHIDCheckAccess)
		bindOptional(ioH, "IOHIDRequestAccess", &lib.ioHIDRequestAccess)

		if darwinLoadErr != nil {
			return
		}

		var errSym error
		lib.dictKeyCallBacks, errSym = purego.Dlsym(cfH, "kCFTypeDictionaryKeyCallBacks")
		if errSym != nil {
			darwinLoadErr = fmt.Errorf("hid: dlsym kCFTypeDictionaryKeyCallBacks: %w", errSym)
			return
		}
		lib.dictValueCallBacks, errSym = purego.Dlsym(cfH, "kCFTypeDictionaryValueCallBacks")
		if errSym != nil {
			darwinLoadErr = fmt.Errorf("hid: dlsym kCFTypeDictionaryValueCallBacks: %w", errSym)
			return
		}
		modeSym, errSym := purego.Dlsym(cfH, "kCFRunLoopDefaultMode")
		if errSym == nil && modeSym != 0 {
			lib.cMemcpyPtr(&lib.runLoopDefaultMode, modeSym, unsafe.Sizeof(lib.runLoopDefaultMode))
		}
		if lib.runLoopDefaultMode == 0 {
			lib.runLoopDefaultMode = lib.makeCFString("kCFRunLoopDefaultMode")
		}
		if lib.runLoopDefaultMode == 0 {
			darwinLoadErr = errors.New("hid: failed to resolve kCFRunLoopDefaultMode")
			return
		}

		// Allocate singleton C callbacks once per process lifetime so reconnect loops
		// never consume purego's fixed callback table.
		lib.deviceMatchCallback = purego.NewCallback(darwinOnDeviceMatched)
		lib.deviceRemoveCallback = purego.NewCallback(darwinOnDeviceRemoved)
		lib.inputReportCallback = purego.NewCallback(darwinOnInputReport)

		darwinLoaded = lib
	})
	return darwinLoaded, darwinLoadErr
}

func (l *darwinLib) makeCFString(s string) uintptr {
	if l.cfStringCreateWithCString == nil {
		return 0
	}
	buf := make([]byte, len(s)+1)
	copy(buf, s)
	return l.cfStringCreateWithCString(0, &buf[0], cfStringEncodingUTF8)
}

func (l *darwinLib) makeCFInt32(v int32) uintptr {
	if l.cfNumberCreate == nil {
		return 0
	}
	val := v
	return l.cfNumberCreate(0, cfNumberSInt32Type, &val)
}

func (l *darwinLib) readDeviceStringProp(dev uintptr, key string) string {
	if l.cfStringCreateWithCString == nil || l.ioHIDDeviceGetProperty == nil || l.cfRelease == nil ||
		l.cfGetTypeID == nil || l.cfStringGetTypeID == nil || l.cfStringGetCString == nil {
		return ""
	}
	k := l.makeCFString(key)
	if k == 0 {
		return ""
	}
	defer l.cfRelease(k)
	ref := l.ioHIDDeviceGetProperty(dev, k)
	if ref == 0 || l.cfGetTypeID(ref) != l.cfStringGetTypeID() {
		return ""
	}
	var buf [256]byte
	if l.cfStringGetCString(ref, &buf[0], int64(len(buf)), cfStringEncodingUTF8) == 0 {
		return ""
	}
	idx := bytes.IndexByte(buf[:], 0)
	if idx < 0 {
		return strings.TrimSpace(string(buf[:]))
	}
	return strings.TrimSpace(string(buf[:idx]))
}

func lookupDarwinSession(id uintptr) *darwinTransport {
	darwinSessMu.RLock()
	s := darwinSessions[id]
	darwinSessMu.RUnlock()
	return s
}

func darwinOnDeviceMatched(ctxID uintptr, _ int32, _ uintptr, device uintptr) {
	if s := lookupDarwinSession(ctxID); s != nil {
		s.onDeviceMatched(device)
	}
}

func darwinOnDeviceRemoved(ctxID uintptr, _ int32, _ uintptr, device uintptr) {
	if s := lookupDarwinSession(ctxID); s != nil {
		s.onDeviceRemoved(device)
	}
}

func darwinOnInputReport(ctxID uintptr, result int32, _ uintptr, _ uint32, reportID uint32, report *byte, reportLen int64) {
	if result != kIOReturnSuccess || report == nil || reportLen <= 0 || reportLen > darwinInputReportBufLen {
		return
	}
	s := lookupDarwinSession(ctxID)
	if s == nil {
		return
	}
	raw := unsafe.Slice(report, int(reportLen))
	frame, ok := NormalizeInputReport(raw, uint8(reportID&0xFF))
	if !ok {
		return
	}
	s.pushEvent(RawEvent{Frame: frame, ReceivedAt: time.Now()})
}

// NewNativeTransport constructs a pure-Go macOS IOKit USB/BLE HID transport.
func NewNativeTransport() Transport {
	return &darwinTransport{}
}

// darwinTransport implements Transport over macOS IOKit (USB and BLE HOGP).
// Lock acquisition order is strictly writeMu -> mu; never acquire writeMu while holding mu.
type darwinTransport struct {
	writeMu     sync.Mutex
	mu          sync.Mutex
	lib         *darwinLib
	sessID      uintptr
	runLoop     uintptr
	device      uintptr
	openErr     error
	useRaw63    bool
	cReportBuf  *byte
	info        DeviceInfo
	events      chan RawEvent
	matchedCh   chan struct{}
	loopStopped chan struct{}
	closed      bool
	removed     bool
}

func (t *darwinTransport) Open(ctx context.Context) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return err
	}

	t.mu.Lock()
	presetLib := t.lib
	t.mu.Unlock()

	lib := presetLib
	if lib == nil {
		var err error
		lib, err = loadDarwinLib()
		if err != nil {
			return err
		}
	}

	t.mu.Lock()
	if t.device != 0 && !t.closed && !t.removed {
		t.mu.Unlock()
		return nil
	}
	cBuf := lib.cCalloc(1, uintptr(darwinInputReportBufLen))
	if cBuf == nil {
		t.mu.Unlock()
		return errors.New("hid: calloc report buffer failed")
	}
	sessID := darwinNextID.Add(1)
	t.lib = lib
	t.sessID = sessID
	t.device = 0
	t.openErr = nil
	t.useRaw63 = false
	t.runLoop = 0
	t.cReportBuf = cBuf
	t.events = make(chan RawEvent, 128)
	t.matchedCh = make(chan struct{}, 1)
	t.loopStopped = make(chan struct{})
	t.closed = false
	t.removed = false
	t.mu.Unlock()

	darwinSessMu.Lock()
	darwinSessions[sessID] = t
	darwinSessMu.Unlock()

	readyCh := make(chan error, 1)
	go t.runLoopThread(lib, sessID, readyCh)

	if initErr := <-readyCh; initErr != nil {
		_ = t.Close()
		return initErr
	}

	// Wait briefly for an attached USB or paired BLE Codex Micro device to match.
	waitCtx, cancel := context.WithTimeout(ctx, 1200*time.Millisecond)
	defer cancel()
	select {
	case <-t.matchedCh:
		t.mu.Lock()
		openErr := t.openErr
		t.mu.Unlock()
		if openErr != nil {
			_ = t.Close()
			return openErr
		}
		return nil
	case <-waitCtx.Done():
		_ = t.Close()
		t.mu.Lock()
		openErr := t.openErr
		t.mu.Unlock()
		if openErr != nil {
			return openErr
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return ErrDeviceNotFound
	}
}

func (t *darwinTransport) releaseRetainedDevice(lib *darwinLib) {
	t.writeMu.Lock()
	t.mu.Lock()
	dev := t.device
	t.device = 0
	t.useRaw63 = false
	t.mu.Unlock()
	if dev != 0 && lib != nil {
		if lib.ioHIDDeviceClose != nil {
			_ = lib.ioHIDDeviceClose(dev, ioHIDOptionsTypeNone)
		}
		if lib.cfRelease != nil {
			lib.cfRelease(dev)
		}
	}
	t.writeMu.Unlock()
}

func (t *darwinTransport) runLoopThread(lib *darwinLib, sessID uintptr, readyCh chan<- error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	defer func() {
		darwinSessMu.Lock()
		delete(darwinSessions, sessID)
		darwinSessMu.Unlock()

		// Defensive fallback if an early error path exited after retaining a device.
		t.releaseRetainedDevice(lib)

		t.mu.Lock()
		if t.cReportBuf != nil {
			lib.cFree(t.cReportBuf)
			t.cReportBuf = nil
		}
		t.runLoop = 0
		ev := t.events
		t.events = nil
		stopped := t.loopStopped
		t.mu.Unlock()

		if ev != nil {
			close(ev)
		}
		if stopped != nil {
			close(stopped)
		}
	}()

	mgr := lib.ioHIDManagerCreate(0, ioHIDOptionsTypeNone)
	if mgr == 0 {
		readyCh <- errors.New("hid: IOHIDManagerCreate returned null")
		return
	}
	defer lib.cfRelease(mgr)

	kVID := lib.makeCFString("VendorID")
	kPID := lib.makeCFString("ProductID")
	kPage := lib.makeCFString("DeviceUsagePage")
	kUsage := lib.makeCFString("DeviceUsage")
	vVID := lib.makeCFInt32(int32(protocol.VendorID))
	vPID := lib.makeCFInt32(int32(protocol.ProductID))
	vPage := lib.makeCFInt32(int32(protocol.UsagePage))
	vUsage := lib.makeCFInt32(int32(protocol.Usage))

	keys := [4]uintptr{kVID, kPID, kPage, kUsage}
	vals := [4]uintptr{vVID, vPID, vPage, vUsage}
	releaseMatchingRefs := func() {
		for _, ref := range keys {
			if ref != 0 {
				lib.cfRelease(ref)
			}
		}
		for _, ref := range vals {
			if ref != 0 {
				lib.cfRelease(ref)
			}
		}
	}
	for i := range 4 {
		if keys[i] == 0 || vals[i] == 0 {
			releaseMatchingRefs()
			readyCh <- errors.New("hid: CoreFoundation allocation returned null")
			return
		}
	}
	dict := lib.cfDictionaryCreate(0, &keys[0], &vals[0], 4, lib.dictKeyCallBacks, lib.dictValueCallBacks)
	releaseMatchingRefs()
	if dict == 0 {
		readyCh <- errors.New("hid: CFDictionaryCreate returned null")
		return
	}
	lib.ioHIDManagerSetDeviceMatching(mgr, dict)
	lib.cfRelease(dict)

	rl := lib.cfRunLoopGetCurrent()
	t.mu.Lock()
	if t.closed {
		t.mu.Unlock()
		readyCh <- ErrTransportClosed
		return
	}
	t.runLoop = rl
	t.mu.Unlock()

	lib.ioHIDManagerRegisterDeviceMatchingCB(mgr, lib.deviceMatchCallback, sessID)
	lib.ioHIDManagerRegisterDeviceRemovalCB(mgr, lib.deviceRemoveCallback, sessID)
	lib.ioHIDManagerScheduleWithRunLoop(mgr, rl, lib.runLoopDefaultMode)
	defer lib.ioHIDManagerUnscheduleFromRunLoop(mgr, rl, lib.runLoopDefaultMode)
	// Close and release our retained IOHIDDeviceRef under writeMu -> mu BEFORE
	// unscheduling and releasing IOHIDManager (without ever calling blanket IOHIDManagerOpen).
	defer t.releaseRetainedDevice(lib)

	readyCh <- nil
	for {
		t.mu.Lock()
		done := t.closed || t.removed
		t.mu.Unlock()
		if done {
			break
		}
		lib.cfRunLoopRunInMode(lib.runLoopDefaultMode, darwinRunLoopSliceSec, 0)
	}
}

func (t *darwinTransport) onDeviceMatched(dev uintptr) {
	if dev == 0 {
		return
	}
	t.writeMu.Lock()
	t.mu.Lock()
	if t.closed || t.removed || t.device != 0 || t.openErr != nil || t.cReportBuf == nil || t.lib == nil {
		t.mu.Unlock()
		t.writeMu.Unlock()
		return
	}
	lib := t.lib
	retained := lib.cfRetain(dev)
	if retained == 0 {
		t.mu.Unlock()
		t.writeMu.Unlock()
		return
	}
	matchedCh := t.matchedCh
	rl := t.runLoop
	t.mu.Unlock()

	rc := kIOReturnError
	if lib.ioHIDDeviceOpen != nil {
		rc = lib.ioHIDDeviceOpen(retained, ioHIDOptionsTypeNone)
	}
	if rc == kIOReturnNotPermitted {
		lib.cfRelease(retained)
		openErr := fmt.Errorf("%w: IOHIDDeviceOpen not permitted (0x%x)", ErrPermissionDenied, uint32(rc))
		t.mu.Lock()
		if t.openErr == nil {
			t.openErr = openErr
		}
		t.removed = true
		if t.runLoop != 0 {
			rl = t.runLoop
		}
		t.mu.Unlock()
		t.writeMu.Unlock()

		darwinRequestInputMonitoringOnce(lib)
		if rl != 0 && lib.cfRunLoopStop != nil {
			lib.cfRunLoopStop(rl)
		}
		select {
		case matchedCh <- struct{}{}:
		default:
		}
		return
	}
	if rc != kIOReturnSuccess {
		lib.cfRelease(retained)
		openErr := fmt.Errorf("hid: IOHIDDeviceOpen failed (0x%x)", uint32(rc))
		t.mu.Lock()
		if t.openErr == nil {
			t.openErr = openErr
		}
		t.removed = true
		if t.runLoop != 0 {
			rl = t.runLoop
		}
		t.mu.Unlock()
		t.writeMu.Unlock()

		if rl != 0 && lib.cfRunLoopStop != nil {
			lib.cfRunLoopStop(rl)
		}
		select {
		case matchedCh <- struct{}{}:
		default:
		}
		return
	}

	product := lib.readDeviceStringProp(retained, "Product")
	if product == "" {
		product = "Codex Micro"
	}
	rawTransport := lib.readDeviceStringProp(retained, "Transport")
	serial := lib.readDeviceStringProp(retained, "SerialNumber")

	t.mu.Lock()
	if t.closed || t.removed || t.cReportBuf == nil {
		t.mu.Unlock()
		if lib.ioHIDDeviceClose != nil {
			_ = lib.ioHIDDeviceClose(retained, ioHIDOptionsTypeNone)
		}
		lib.cfRelease(retained)
		t.writeMu.Unlock()
		return
	}
	t.device = retained
	t.useRaw63 = false
	t.info = DeviceInfo{
		Path:      "iokit:" + NormalizeTransportKind(rawTransport),
		Product:   product,
		Serial:    serial,
		Transport: NormalizeTransportKind(rawTransport),
		VendorID:  protocol.VendorID,
		ProductID: protocol.ProductID,
		UsagePage: protocol.UsagePage,
		Usage:     protocol.Usage,
	}
	buf := t.cReportBuf
	sessID := t.sessID
	matchedCh = t.matchedCh
	t.mu.Unlock()

	lib.ioHIDDeviceRegisterInputReportCB(retained, buf, darwinInputReportBufLen, lib.inputReportCallback, sessID)
	t.writeMu.Unlock()

	select {
	case matchedCh <- struct{}{}:
	default:
	}
}

func (t *darwinTransport) onDeviceRemoved(dev uintptr) {
	t.mu.Lock()
	if t.closed || t.removed || t.device == 0 || t.device != dev {
		t.mu.Unlock()
		return
	}
	t.removed = true
	rl := t.runLoop
	lib := t.lib
	t.mu.Unlock()

	t.pushEvent(RawEvent{Err: errors.New("hid: device disconnected"), ReceivedAt: time.Now()})
	if rl != 0 && lib != nil {
		lib.cfRunLoopStop(rl)
	}
}

func (t *darwinTransport) pushEvent(ev RawEvent) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.closed || t.events == nil {
		return
	}
	select {
	case t.events <- ev:
	default:
	}
}

func (t *darwinTransport) WriteReport(frame [protocol.ReportBytes]byte) error {
	t.writeMu.Lock()
	defer t.writeMu.Unlock()

	t.mu.Lock()
	dev := t.device
	lib := t.lib
	isBLE := t.info.Transport == TransportBLE
	useRaw63 := t.useRaw63
	closed := t.closed || t.removed
	t.mu.Unlock()
	if closed || dev == 0 || lib == nil {
		return ErrTransportClosed
	}

	var rc int32
	if isBLE && useRaw63 {
		body := frame
		rc = lib.ioHIDDeviceSetReport(dev, ioHIDReportTypeOutput, int64(protocol.ReportID), &body[0], int64(len(body)))
	} else {
		var wireBuf [protocol.WireReportBytes]byte
		wireBuf[0] = protocol.ReportID
		copy(wireBuf[1:], frame[:])
		rc = lib.ioHIDDeviceSetReport(dev, ioHIDReportTypeOutput, int64(protocol.ReportID), &wireBuf[0], int64(len(wireBuf)))
		if rc != kIOReturnSuccess && isBLE && isBLEReportLenFallbackError(rc) {
			body := frame
			rc = lib.ioHIDDeviceSetReport(dev, ioHIDReportTypeOutput, int64(protocol.ReportID), &body[0], int64(len(body)))
			if rc == kIOReturnSuccess {
				t.mu.Lock()
				if t.device == dev {
					t.useRaw63 = true
				}
				t.mu.Unlock()
			}
		}
	}
	if rc != kIOReturnSuccess {
		return fmt.Errorf("hid: IOHIDDeviceSetReport failed (0x%x)", uint32(rc))
	}
	return nil
}

func (t *darwinTransport) Close() error {
	t.mu.Lock()
	if t.closed {
		stopped := t.loopStopped
		t.mu.Unlock()
		if stopped != nil {
			<-stopped
		}
		return nil
	}
	t.closed = true
	rl := t.runLoop
	lib := t.lib
	stopped := t.loopStopped
	t.mu.Unlock()

	if rl != 0 && lib != nil {
		lib.cfRunLoopStop(rl)
	}
	if stopped != nil {
		<-stopped
	}
	return nil
}

func (t *darwinTransport) Events() <-chan RawEvent {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.events
}

func (t *darwinTransport) Info() DeviceInfo {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.info
}
