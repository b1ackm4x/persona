package main

import (
	"context"
	"encoding/json"
	"sync"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/hid"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/nodehid"
	"github.com/nwverse/persona/sdk/go/ext"
)

func nodeProgram() ext.Program {
	return nodeProgramWithFactory(hid.NewNativeTransport)
}

func nodeProgramWithFactory(factory hid.Factory) ext.Program {
	var (
		mu  sync.RWMutex
		sup *nodehid.Supervisor
	)
	return ext.Program{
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
			mu.Lock()
			sup = s
			mu.Unlock()
			s.Start(ctx)
			return nil, nil
		},
		Namespaces: map[string]ext.Handler{
			"hid": func(ctx context.Context, method string, params json.RawMessage) (any, error) {
				mu.RLock()
				s := sup
				mu.RUnlock()
				if s == nil {
					return nil, &ext.Error{Code: "not_initialized", Message: "node HID supervisor not initialized"}
				}
				return s.HandleRPC(ctx, method, params)
			},
		},
	}
}
