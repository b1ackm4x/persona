// Package hubapp implements the Hub-side Codex Micro controller:
//   - Subscribes to agent.changed, agent.needs_you, agent.finished + fallback polling
//     of GET /api/v1/sessions and GET /api/v1/interactions (scope: agents.read)
//   - Resolves 6 conversation slots, computes 5-tier RGB status colors, and pushes
//     hid.set_leds to the configured node via nodes.call
//   - Processes node.event (hid.key_event, hid.device_state) through the zero-latency
//     gesture engine and broadcasts client_surface_command v1 events via api.broadcast
//   - Serves GET /api/v1/codex-micro/status, declarative fallback UI, and all 15
//     privileged web_bundle RPC actions + workbench_state query.
package hubapp

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/nwverse/persona/sdk/go/ext"
)

// HubSession is the read-only session projection from GET /api/v1/sessions (scope: agents.read).
type HubSession struct {
	Manager       string `json:"manager,omitempty"`
	MachineID     string `json:"machine_id"`
	SessionID     string `json:"session_id"`
	Title         string `json:"title"`
	Status        string `json:"status"`
	State         string `json:"state"`
	Starting      bool   `json:"starting"`
	StartError    string `json:"start_error"`
	TurnError     string `json:"turn_error"`
	TurnErrorKind string `json:"turn_error_kind"`
	Unread        bool   `json:"unread"`
	HasUnread     bool   `json:"has_unread"`
	Archived      bool   `json:"archived"`
	IsSubagent    bool   `json:"is_subagent"`
	Assistant     bool   `json:"assistant"`
	UpdatedAt     string `json:"updated_at,omitempty"`
}

// HubInteraction is the read-only pending interaction projection from GET /api/v1/interactions.
type HubInteraction struct {
	ID        string `json:"id"`
	MachineID string `json:"machine_id"`
	SessionID string `json:"session_id"`
	Kind      string `json:"kind,omitempty"`
	Title     string `json:"title,omitempty"`
	Summary   string `json:"summary,omitempty"`
	State     string `json:"state,omitempty"`
	MirrorOf  string `json:"mirror_of,omitempty"`
}

// SessionFetcher reads live sessions and pending interactions from the Persona Hub.
type SessionFetcher interface {
	FetchSessionsAndInteractions(ctx context.Context) ([]HubSession, []HubInteraction, error)
}

// HubAPIFetcher queries GET /api/v1/sessions and GET /api/v1/interactions using the
// scoped extension Bearer token granted by permissions.hub: ["agents.read"].
type HubAPIFetcher struct {
	baseURL string
	token   string
	client  *http.Client
}

// NewHubAPIFetcher constructs a HubAPIFetcher; returns nil when credentials are absent.
func NewHubAPIFetcher(baseURL, token string, client *http.Client) *HubAPIFetcher {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	tok := strings.TrimSpace(token)
	if base == "" || tok == "" {
		return nil
	}
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	return &HubAPIFetcher{
		baseURL: base,
		token:   tok,
		client:  client,
	}
}

// FetchSessionsAndInteractions fetches active sessions and pending interactions.
func (f *HubAPIFetcher) FetchSessionsAndInteractions(ctx context.Context) ([]HubSession, []HubInteraction, error) {
	if f == nil {
		return nil, nil, nil
	}
	var sessEnv struct {
		Sessions []HubSession `json:"sessions"`
	}
	if err := f.getJSON(ctx, "/api/v1/sessions", &sessEnv); err != nil {
		return nil, nil, err
	}

	var interEnv struct {
		Interactions []HubInteraction `json:"interactions"`
	}
	// If /api/v1/interactions returns an error on older hubs, degrade gracefully with sessions alone.
	_ = f.getJSON(ctx, "/api/v1/interactions", &interEnv)

	return sessEnv.Sessions, interEnv.Interactions, nil
}

func (f *HubAPIFetcher) getJSON(ctx context.Context, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, f.baseURL+path, nil)
	if err != nil {
		return err
	}
	req.Header = ext.HubHeaders(f.token)
	req.Header.Set("Accept", "application/json")

	resp, err := f.client.Do(req)
	if err != nil {
		return err
	}
	defer func() {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()
	}()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("hub HTTP GET %s: status %d", path, resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(out)
}
