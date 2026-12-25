//go:build linux

package hid

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
)

// Linux hidraw ioctl constants (<linux/hidraw.h>, <linux/input.h>, <asm-generic/ioctl.h>).
const (
	hidMaxDescriptorSize = 4096

	// _IOR('H', 0x01, int) -> size 4
	ioctlHIDIOCGRDESCSIZE = 0x80044801
	// _IOR('H', 0x02, struct hidraw_report_descriptor) -> size 4100 (4 + 4096)
	ioctlHIDIOCGRDESC = 0x90044802
	// _IOR('H', 0x03, struct hidraw_devinfo) -> size 8
	ioctlHIDIOCGRAWINFO = 0x80084803
	// _IOC(_IOC_READ, 'H', 0x04, 256)
	ioctlHIDIOCGRAWNAME256 = 0x81004804

	linuxBusUSB       uint32 = 0x03
	linuxBusBluetooth uint32 = 0x05
)

type hidrawDevInfo struct {
	Bustype uint32
	Vendor  int16
	Product int16
}

type hidrawReportDescriptor struct {
	Size  uint32
	Value [hidMaxDescriptorSize]byte
}

// NewNativeTransport constructs a pure-Go Linux /dev/hidraw* transport.
func NewNativeTransport() Transport {
	return &linuxTransport{
		devGlob: "/dev/hidraw*",
	}
}

type linuxTransport struct {
	devGlob string

	mu      sync.Mutex
	writeMu sync.Mutex
	file    *os.File
	info    DeviceInfo
	events  chan RawEvent
	closed  bool
	done    chan struct{}
}

func (t *linuxTransport) Open(ctx context.Context) error {
	if ctx != nil {
		if err := ctx.Err(); err != nil {
			return err
		}
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.file != nil && !t.closed {
		return nil
	}

	candidates, err := filepath.Glob(t.devGlob)
	if err != nil {
		return fmt.Errorf("hid: list %s: %w", t.devGlob, err)
	}
	sortHidrawPaths(candidates)

	var lastPermErr error
	for _, path := range candidates {
		if ctx != nil && ctx.Err() != nil {
			return ctx.Err()
		}
		f, info, probeErr := openAndVerifyHidraw(path)
		if probeErr != nil {
			if errors.Is(probeErr, os.ErrPermission) || errors.Is(probeErr, syscall.EACCES) || errors.Is(probeErr, syscall.EPERM) {
				lastPermErr = probeErr
			}
			continue
		}
		t.file = f
		t.info = info
		t.events = make(chan RawEvent, 128)
		t.done = make(chan struct{})
		t.closed = false
		go t.readLoop(f, t.events, t.done)
		return nil
	}
	if lastPermErr != nil {
		return fmt.Errorf("%w (permission denied on hidraw node: %v)", ErrDeviceNotFound, lastPermErr)
	}
	return ErrDeviceNotFound
}

func sortHidrawPaths(paths []string) {
	sort.Slice(paths, func(i, j int) bool {
		ni, okI := parseHidrawIndex(paths[i])
		nj, okJ := parseHidrawIndex(paths[j])
		if okI && okJ && ni != nj {
			return ni < nj
		}
		return paths[i] < paths[j]
	})
}

func parseHidrawIndex(path string) (int, bool) {
	base := filepath.Base(path)
	if !strings.HasPrefix(base, "hidraw") {
		return 0, false
	}
	n, err := strconv.Atoi(strings.TrimPrefix(base, "hidraw"))
	return n, err == nil
}

func openAndVerifyHidraw(path string) (*os.File, DeviceInfo, error) {
	fd, err := syscall.Open(path, syscall.O_RDWR|syscall.O_CLOEXEC|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, DeviceInfo{}, err
	}
	f := os.NewFile(uintptr(fd), path)
	if f == nil {
		_ = syscall.Close(fd)
		return nil, DeviceInfo{}, errors.New("hid: failed to wrap hidraw descriptor")
	}

	rawConn, err := f.SyscallConn()
	if err != nil {
		_ = f.Close()
		return nil, DeviceInfo{}, err
	}

	var (
		devInfo   hidrawDevInfo
		descSize  uint32
		repDesc   hidrawReportDescriptor
		nameBytes [256]byte
		ioctlErr  error
	)

	ctrlErr := rawConn.Control(func(rawFD uintptr) {
		if _, _, errno := syscall.Syscall(syscall.SYS_IOCTL, rawFD, ioctlHIDIOCGRAWINFO, uintptr(unsafe.Pointer(&devInfo))); errno != 0 {
			ioctlErr = errno
			return
		}
		if uint16(devInfo.Vendor) != protocol.VendorID || uint16(devInfo.Product) != protocol.ProductID {
			ioctlErr = ErrDeviceNotFound
			return
		}
		if _, _, errno := syscall.Syscall(syscall.SYS_IOCTL, rawFD, ioctlHIDIOCGRDESCSIZE, uintptr(unsafe.Pointer(&descSize))); errno != 0 {
			ioctlErr = errno
			return
		}
		if descSize == 0 || descSize > hidMaxDescriptorSize {
			ioctlErr = ErrDeviceNotFound
			return
		}
		repDesc.Size = descSize
		if _, _, errno := syscall.Syscall(syscall.SYS_IOCTL, rawFD, ioctlHIDIOCGRDESC, uintptr(unsafe.Pointer(&repDesc))); errno != 0 {
			ioctlErr = errno
			return
		}
		_, _, _ = syscall.Syscall(syscall.SYS_IOCTL, rawFD, ioctlHIDIOCGRAWNAME256, uintptr(unsafe.Pointer(&nameBytes[0])))
	})
	if ctrlErr != nil {
		_ = f.Close()
		return nil, DeviceInfo{}, ctrlErr
	}
	if ioctlErr != nil {
		_ = f.Close()
		return nil, DeviceInfo{}, ioctlErr
	}

	if !HasTopLevelApplicationUsage(repDesc.Value[:repDesc.Size], protocol.UsagePage, protocol.Usage) {
		_ = f.Close()
		return nil, DeviceInfo{}, ErrDeviceNotFound
	}

	product := string(bytes.TrimRight(nameBytes[:], "\x00"))
	if idx := strings.IndexByte(product, 0); idx >= 0 {
		product = product[:idx]
	}
	product = strings.TrimSpace(product)
	if product == "" {
		product = "Codex Micro"
	}

	transport := TransportUnknown
	switch devInfo.Bustype {
	case linuxBusUSB:
		transport = TransportUSB
	case linuxBusBluetooth:
		transport = TransportBLE
	}

	return f, DeviceInfo{
		Path:      filepath.Base(path),
		Product:   product,
		Transport: transport,
		VendorID:  uint16(devInfo.Vendor),
		ProductID: uint16(devInfo.Product),
		UsagePage: protocol.UsagePage,
		Usage:     protocol.Usage,
	}, nil
}

func (t *linuxTransport) readLoop(f *os.File, out chan<- RawEvent, done <-chan struct{}) {
	defer close(out)
	var buf [128]byte
	for {
		n, err := f.Read(buf[:])
		if n > 0 {
			if frame, ok := NormalizeInputReport(buf[:n], 0); ok {
				select {
				case out <- RawEvent{Frame: frame, ReceivedAt: time.Now()}:
				case <-done:
					return
				}
			}
		}
		if err != nil {
			select {
			case <-done:
				return
			default:
			}
			if errors.Is(err, io.EOF) || errors.Is(err, os.ErrClosed) {
				return
			}
			select {
			case out <- RawEvent{Err: err, ReceivedAt: time.Now()}:
			case <-done:
			}
			return
		}
	}
}

func (t *linuxTransport) WriteReport(frame [protocol.ReportBytes]byte) error {
	t.mu.Lock()
	f := t.file
	closed := t.closed
	t.mu.Unlock()
	if f == nil || closed {
		return ErrTransportClosed
	}

	var wireBuf [protocol.WireReportBytes]byte
	wireBuf[0] = protocol.ReportID
	copy(wireBuf[1:], frame[:])

	t.writeMu.Lock()
	defer t.writeMu.Unlock()
	n, err := f.Write(wireBuf[:])
	if err != nil {
		return err
	}
	if n != len(wireBuf) {
		return fmt.Errorf("hid: short hidraw write (%d/%d)", n, len(wireBuf))
	}
	return nil
}

func (t *linuxTransport) Close() error {
	t.mu.Lock()
	if t.closed || t.file == nil {
		t.closed = true
		t.mu.Unlock()
		return nil
	}
	t.closed = true
	f := t.file
	t.file = nil
	done := t.done
	close(done)
	t.mu.Unlock()
	return f.Close()
}

func (t *linuxTransport) Events() <-chan RawEvent {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.events
}

func (t *linuxTransport) Info() DeviceInfo {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.info
}
