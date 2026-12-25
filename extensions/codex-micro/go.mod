module github.com/nwverse/persona-extensions/extensions/codex-micro

go 1.27.1

require (
	github.com/ebitengine/purego v0.11.3
	github.com/nwverse/persona-extensions/pluginkit v0.0.0
	github.com/nwverse/persona/sdk/go v0.0.0
)

replace github.com/nwverse/persona/sdk/go => ../../sdk/go

replace github.com/nwverse/persona-extensions/pluginkit => ../../pluginkit
