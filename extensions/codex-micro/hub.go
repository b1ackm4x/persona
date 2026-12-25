package main

import (
	"context"
	"encoding/json"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/hubapp"
	"github.com/nwverse/persona/sdk/go/ext"
)

func hubProgram() ext.Program {
	ctrl, err := hubapp.NewController(hubapp.Options{
		ExtensionID: about.ID,
		Version:     about.Version,
	})
	if err != nil {
		panic(err)
	}
	return hubProgramWithController(ctrl)
}

func hubProgramWithController(ctrl *hubapp.Controller) ext.Program {
	return ext.Program{
		ID:       about.ID,
		Version:  about.Version,
		Manifest: manifest,
		Init: func(ctx context.Context, in *ext.Init, hub *ext.Hub) (map[string]any, error) {
			if err := ctrl.Configure(ctx, in, hub); err != nil {
				return nil, err
			}
			return nil, nil
		},
		HTTP: ctrl.HTTPHandler(),
		UI: map[string]ext.Page{
			about.ID: {
				Render:       ctrl.RenderDeclarative,
				Action:       ctrl.DeclarativeAction,
				Query:        ctrl.BundleQuery,
				BundleAction: ctrl.DispatchUIAction,
			},
			"declarative": {
				Render: ctrl.RenderDeclarative,
				Action: ctrl.DeclarativeAction,
			},
		},
		Namespaces: map[string]ext.Handler{
			"event": func(ctx context.Context, method string, params json.RawMessage) (any, error) {
				return ctrl.HandleHubEvent(ctx, method, params)
			},
			"node": func(ctx context.Context, method string, params json.RawMessage) (any, error) {
				return ctrl.HandleNodeNamespace(ctx, method, params)
			},
		},
	}
}
