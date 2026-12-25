//go:build !linux && !darwin

package hid

import (
	"context"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
)

// NewNativeTransport returns a stub transport on unsupported operating systems.
func NewNativeTransport() Transport {
	return &unsupportedTransport{}
}

type unsupportedTransport struct{}

func (u *unsupportedTransport) Open(context.Context) error { return ErrUnsupportedPlatform }
func (u *unsupportedTransport) Close() error               { return nil }
func (u *unsupportedTransport) WriteReport([protocol.ReportBytes]byte) error {
	return ErrUnsupportedPlatform
}
func (u *unsupportedTransport) Events() <-chan RawEvent { return nil }
func (u *unsupportedTransport) Info() DeviceInfo        { return DeviceInfo{Transport: TransportUnknown} }
