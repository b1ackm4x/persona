package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/hid"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/nodehid"
	"github.com/nwverse/persona/sdk/go/ext"
)

const defaultNodeShutdownTimeout = 450 * time.Millisecond

func runNodeMain() {
	prog, getSup := newNodeProgramWithFactory(hid.NewNativeTransport)
	runNodeProgram(prog, getSup, defaultNodeShutdownTimeout)
}

func runNodeProgram(prog ext.Program, getSup func() *nodehid.Supervisor, shutdownTimeout time.Duration) {
	sigCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := serveNodeProgram(sigCtx, os.Stdin, os.Stdout, prog, getSup, shutdownTimeout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func serveNodeProgram(
	parentCtx context.Context,
	in io.Reader,
	out io.Writer,
	prog ext.Program,
	getSup func() *nodehid.Supervisor,
	shutdownTimeout time.Duration,
) error {
	ctx, cancel := context.WithCancel(parentCtx)
	defer cancel()

	rpcDone := make(chan error, 1)
	go func() {
		rpcDone <- ext.Serve(ctx, in, out, prog)
	}()

	var err error
	select {
	case <-ctx.Done():
	case err = <-rpcDone:
	}

	failed := err != nil && !errors.Is(err, io.EOF) && ctx.Err() == nil
	cancel()
	if getSup != nil {
		if sup := getSup(); sup != nil {
			sup.WaitShutdown(shutdownTimeout)
		}
	}
	if failed {
		return err
	}
	return nil
}

func nodeProgram() ext.Program {
	return nodeProgramWithFactory(hid.NewNativeTransport)
}

func nodeProgramWithFactory(factory hid.Factory) ext.Program {
	prog, _ := newNodeProgramWithFactory(factory)
	return prog
}

func newNodeProgramWithFactory(factory hid.Factory) (ext.Program, func() *nodehid.Supervisor) {
	var (
		mu  sync.RWMutex
		sup *nodehid.Supervisor
	)
	getSup := func() *nodehid.Supervisor {
		mu.RLock()
		defer mu.RUnlock()
		return sup
	}
	prog := ext.Program{
		ID:      about.ID,
		Version: about.Version,
		Init: func(ctx context.Context, _ *ext.Init, hub *ext.Hub) (map[string]any, error) {
			s := nodehid.New(nodehid.Config{
				TransportFactory: factory,
				Notify: func(event string, params any) error {
					if hub == nil {
						return nil
					}
					return hub.Notify(event, params)
				},
			})
			s.Start(ctx)
			mu.Lock()
			sup = s
			mu.Unlock()
			return nil, nil
		},
		Namespaces: map[string]ext.Handler{
			"hid": func(ctx context.Context, method string, params json.RawMessage) (any, error) {
				s := getSup()
				if s == nil {
					return nil, &ext.Error{Code: "not_initialized", Message: "node HID supervisor not initialized"}
				}
				return s.HandleRPC(ctx, method, params)
			},
		},
	}
	return prog, getSup
}
