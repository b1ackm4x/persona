// Command codex-micro is the standalone Codex Micro keypad Persona extension.
//
// In its default Hub mode, it subscribes to agent status events, drives the
// 5-tier RGB conversation slot colors, translates keypad gestures into safe
// read-only client_surface_command broadcasts, and serves the declarative and
// privileged web_bundle UI RPC handlers plus GET /api/v1/codex-micro/status.
//
// Invoked with the "node" argument (`codex-micro node`), the same binary runs
// on the paired Mac or Linux computer where the keypad is attached over USB or
// Bluetooth LE, speaking pure-Go native HID (Linux hidraw / macOS purego IOKit).
package main

import (
	_ "embed"
	"encoding/json"
	"os"

	"github.com/nwverse/persona-extensions/pluginkit"
	"github.com/nwverse/persona/sdk/go/ext"
)

//go:embed persona-extension.json
var authorManifest []byte

var manifest = pluginkit.PackagedManifest(authorManifest)

var about = func() struct {
	ID      string `json:"id"`
	Version string `json:"version"`
} {
	var a struct {
		ID      string `json:"id"`
		Version string `json:"version"`
	}
	if err := json.Unmarshal(manifest, &a); err != nil {
		panic(err)
	}
	return a
}()

func main() {
	switch {
	case len(os.Args) > 1 && os.Args[1] == "node":
		ext.Main(nodeProgram())
	case len(os.Args) > 1 && os.Args[1] == "manifest":
		ext.Main(hubProgram())
	default:
		ext.Main(hubProgram())
	}
}
