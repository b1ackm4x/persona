package hubapp

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/gestures"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/keymap"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/nodehid"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/protocol"
	"github.com/nwverse/persona-extensions/extensions/codex-micro/internal/rgb"
	"github.com/nwverse/persona/sdk/go/ext"
)

// DefaultFallbackPollInterval is the slow safety-net poll interval for /api/v1/sessions.
const DefaultFallbackPollInterval = 45 * time.Second

// NewDraftFocusDelay is the brief pause between navigate("/persona") and shortcut("focus-input")
// so the destination view mounts its composer before focus is requested.
const NewDraftFocusDelay = 60 * time.Millisecond

// ManifestConfig represents the manifest's `configuration` object.
type ManifestConfig struct {
	Machines      []string `json:"machines"`
	LightsEnabled *bool    `json:"lights_enabled"`
	Brightness    *int     `json:"brightness"`
}

// SelectedMachine returns the single configured target node ID, or "".
func (c ManifestConfig) SelectedMachine() string {
	for _, m := range c.Machines {
		if trimmed := strings.TrimSpace(m); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func (c ManifestConfig) lightsEnabled() bool {
	return c.LightsEnabled == nil || *c.LightsEnabled
}

func (c ManifestConfig) brightness() int {
	if c.Brightness == nil || *c.Brightness == 0 {
		return 80
	}
	if *c.Brightness < 10 {
		return 10
	}
	if *c.Brightness > 100 {
		return 100
	}
	return *c.Brightness
}

// Broadcaster abstracts hub.APIBroadcast + hub.Invalidate + nodes.call for testing.
type Broadcaster interface {
	APIBroadcast(ctx context.Context, event string, payload any) error
	Invalidate(contribution string) error
	CallNode(ctx context.Context, machine, method string, params, out any) error
}

type extHubAdapter struct {
	hub *ext.Hub
}

func (a extHubAdapter) APIBroadcast(ctx context.Context, event string, payload any) error {
	if a.hub == nil {
		return nil
	}
	return a.hub.APIBroadcast(ctx, event, payload)
}

func (a extHubAdapter) Invalidate(contribution string) error {
	if a.hub == nil {
		return nil
	}
	return a.hub.Invalidate(contribution)
}

func (a extHubAdapter) CallNode(ctx context.Context, machine, method string, params, out any) error {
	if a.hub == nil {
		return errors.New("hub unavailable")
	}
	return a.hub.Call(ctx, "nodes.call", map[string]any{
		"machine": machine,
		"method":  method,
		"params":  params,
	}, out)
}

type sessionKey struct {
	MachineID string
	SessionID string
}

// Options configures a Controller instance.
type Options struct {
	Context       context.Context
	ExtensionID   string
	Version       string
	DataDir       string
	Locale        string
	TargetManager string
	Config        ManifestConfig
	Hub           Broadcaster
	Fetcher       SessionFetcher
	PollInterval  time.Duration
	Now           func() time.Time
	GestureOpts   []gestures.Option
}

// Controller coordinates Hub events, node HID events, RGB LED projection, and UI RPC.
type Controller struct {
	extID        string
	version      string
	pollInterval time.Duration
	now          func() time.Time
	bootEpoch    int64
	opSeq        atomic.Uint64

	mu              sync.RWMutex
	runCtx          context.Context
	cfg             ManifestConfig
	locale          string
	targetManager   string
	hub             Broadcaster
	fetcher         SessionFetcher
	store           *keymap.Store
	rgbEngine       *rgb.Engine
	gestureEngine   *gestures.Engine
	device          nodehid.DeviceStateSnapshot
	sessions        []HubSession
	sessionsByKey   map[sessionKey]HubSession
	needsYouByKey   map[sessionKey]string // summary or interaction kind
	unreadLatch     map[sessionKey]bool
	resolvedSlots   [6]ResolvedSlot
	lastSentEntries *[6]protocol.LightEntry
	previewUntil    time.Time
	attentionCursor int
	wakeTimer       *time.Timer

	pollTriggerCh chan struct{}
}

// NewController constructs an unstarted Controller (usable immediately in unit/conformance tests).
func NewController(opts Options) (*Controller, error) {
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	pollInt := opts.PollInterval
	if pollInt <= 0 {
		pollInt = DefaultFallbackPollInterval
	}
	store, err := keymap.OpenStore(opts.DataDir)
	if err != nil {
		return nil, err
	}
	runCtx := opts.Context
	if runCtx == nil {
		runCtx = context.Background()
	}
	c := &Controller{
		extID:         cmp.Or(opts.ExtensionID, "codex-micro"),
		version:       cmp.Or(opts.Version, "0.1.0"),
		pollInterval:  pollInt,
		now:           nowFn,
		bootEpoch:     nowFn().UnixMilli(),
		runCtx:        runCtx,
		cfg:           opts.Config,
		locale:        cmp.Or(opts.Locale, "zh-Hans"),
		targetManager: strings.TrimSpace(opts.TargetManager),
		hub:           opts.Hub,
		fetcher:       opts.Fetcher,
		store:         store,
		rgbEngine:     rgb.New(),
		device:        nodehid.DeviceStateSnapshot{Transport: "unknown"},
		sessionsByKey: make(map[sessionKey]HubSession),
		needsYouByKey: make(map[sessionKey]string),
		unreadLatch:   make(map[sessionKey]bool),
		pollTriggerCh: make(chan struct{}, 1),
	}
	c.gestureEngine = gestures.New(
		c.store.LookupGestureProfile,
		c.onGestureRecognized,
		opts.GestureOpts...,
	)
	c.recomputeSlotsAndLEDsLocked(c.now())
	return c, nil
}

// Configure initializes or updates the controller from ext.Init on Hub startup.
func (c *Controller) Configure(ctx context.Context, in *ext.Init, hub *ext.Hub) error {
	var cfg ManifestConfig
	if err := in.Config(&cfg); err != nil {
		return err
	}
	dataDir := strings.TrimSpace(in.Info().DataDir)
	if dataDir == "" {
		dataDir = strings.TrimSpace(ext.Env().Data)
	}
	store, err := keymap.OpenStore(dataDir)
	if err != nil {
		return err
	}
	// Seed lights config from manifest configuration only when keymap.json did not previously exist on disk.
	if store.IsFresh() && (cfg.LightsEnabled != nil || cfg.Brightness != nil) {
		_ = store.ApplyConfigDefaults(cfg.lightsEnabled(), cfg.brightness())
	}

	fetcher := NewHubAPIFetcher(in.Hub.URL, in.Hub.Token, nil)

	c.mu.Lock()
	if ctx != nil {
		c.runCtx = ctx
	}
	c.cfg = cfg
	c.locale = cmp.Or(in.Hub.Locale, "zh-Hans")
	c.targetManager = extractHubManager(in)
	if hub != nil || c.hub == nil {
		c.hub = extHubAdapter{hub: hub}
	}
	if fetcher != nil {
		c.fetcher = fetcher
	}
	c.store = store
	c.gestureEngine = gestures.New(store.LookupGestureProfile, c.onGestureRecognized)
	c.recomputeSlotsAndLEDsLocked(c.now())
	c.mu.Unlock()

	c.StartBackground(ctx)
	return nil
}

func extractHubManager(in *ext.Init) string {
	if in != nil && len(in.Raw) > 0 {
		var raw struct {
			Hub struct {
				Manager string `json:"manager"`
			} `json:"hub"`
		}
		if json.Unmarshal(in.Raw, &raw) == nil {
			if mgr := strings.TrimSpace(raw.Hub.Manager); mgr != "" {
				return mgr
			}
		}
	}
	return strings.TrimSpace(os.Getenv("PERSONA_MANAGER"))
}

// StartBackground runs the initial node/session probe and periodic fallback poll until ctx ends.
func (c *Controller) StartBackground(ctx context.Context) {
	if ctx == nil {
		ctx = context.Background()
	}
	c.mu.Lock()
	c.runCtx = ctx
	c.mu.Unlock()

	go func() {
		// Brief yield after initialize completes before making outbound RPC calls.
		select {
		case <-ctx.Done():
			return
		case <-time.After(150 * time.Millisecond):
		}
		c.probeNodeStatus(ctx)
		c.RefreshSessions(ctx)

		ticker := time.NewTicker(c.pollInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-c.pollTriggerCh:
				c.RefreshSessions(ctx)
			case <-ticker.C:
				c.probeNodeStatus(ctx)
				c.RefreshSessions(ctx)
			}
		}
	}()
}

// Store returns the underlying Keymap v2 store.
func (c *Controller) Store() *keymap.Store {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.store
}

// HandleHubEvent processes subscribed Hub notifications:
//   - agent.changed
//   - agent.needs_you
//   - agent.finished
func (c *Controller) HandleHubEvent(ctx context.Context, topic string, raw json.RawMessage) (any, error) {
	switch topic {
	case "agent.needs_you", "agent.finished", "agent.changed":
	default:
		return nil, ext.UnknownMethod("event." + topic)
	}
	var ev struct {
		MachineID string `json:"machine_id"`
		SessionID string `json:"session_id"`
		Title     string `json:"title"`
		Summary   string `json:"summary"`
		Ended     bool   `json:"ended"`
	}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &ev)
	}
	sk := sessionKey{
		MachineID: strings.TrimSpace(ev.MachineID),
		SessionID: strings.TrimSpace(ev.SessionID),
	}

	var push *[6]protocol.LightEntry
	c.mu.Lock()
	switch topic {
	case "agent.needs_you":
		if sk.MachineID != "" && sk.SessionID != "" {
			c.needsYouByKey[sk] = cmp.Or(strings.TrimSpace(ev.Summary), "Waiting for your input")
		}
	case "agent.finished":
		if sk.MachineID != "" && sk.SessionID != "" {
			delete(c.needsYouByKey, sk)
			c.unreadLatch[sk] = true
			if s, ok := c.sessionsByKey[sk]; ok {
				s.Status = "idle"
				s.State = "idle"
				s.Starting = false
				if strings.TrimSpace(ev.Title) != "" && s.Title == "" {
					s.Title = strings.TrimSpace(ev.Title)
				}
				c.sessionsByKey[sk] = s
			}
		}
	case "agent.changed":
		if sk.MachineID != "" && sk.SessionID != "" && ev.Ended {
			delete(c.needsYouByKey, sk)
			if s, ok := c.sessionsByKey[sk]; ok {
				s.Status = "idle"
				s.State = "idle"
				s.Starting = false
				c.sessionsByKey[sk] = s
			}
		}
	}
	push = c.recomputeSlotsAndLEDsLocked(c.now())
	c.mu.Unlock()

	if push != nil {
		c.pushLEDsToNode(ctx, *push, false)
	}

	// Trigger immediate session snapshot reconciliation so full status & interactions stay authoritative.
	select {
	case c.pollTriggerCh <- struct{}{}:
	default:
	}
	return struct{}{}, nil
}

// HandleNodeNamespace processes incoming `node.event {machine_id, event, params}` notifications.
func (c *Controller) HandleNodeNamespace(ctx context.Context, method string, raw json.RawMessage) (any, error) {
	if method != "event" {
		return nil, ext.UnknownMethod("node." + method)
	}
	var env struct {
		MachineID string          `json:"machine_id"`
		Event     string          `json:"event"`
		Params    json.RawMessage `json:"params"`
	}
	if err := json.Unmarshal(raw, &env); err != nil {
		return struct{}{}, nil
	}

	c.mu.RLock()
	wantMachine := c.cfg.SelectedMachine()
	c.mu.RUnlock()
	if wantMachine != "" && env.MachineID != "" && env.MachineID != wantMachine {
		return struct{}{}, nil
	}

	switch env.Event {
	case nodehid.EventDeviceState:
		var st nodehid.DeviceStateSnapshot
		if json.Unmarshal(env.Params, &st) == nil {
			c.applyDeviceState(ctx, st)
		}
	case nodehid.EventKey:
		var kev nodehid.KeyEventNotice
		if json.Unmarshal(env.Params, &kev) == nil {
			c.gestureEngine.HandleKey(protocol.KeyEvent{
				K:         kev.K,
				Act:       kev.Act,
				ExtraKeys: kev.ExtraKeys,
			})
		}
	}
	return struct{}{}, nil
}

func (c *Controller) applyDeviceState(ctx context.Context, st nodehid.DeviceStateSnapshot) {
	var push *[6]protocol.LightEntry
	c.mu.Lock()
	wasConnected := c.device.Connected
	c.device = st
	if !st.Connected {
		c.gestureEngine.Reset()
		c.lastSentEntries = nil
	} else if !wasConnected {
		// Force fresh LED sync on reconnect.
		c.lastSentEntries = nil
	}
	push = c.recomputeSlotsAndLEDsLocked(c.now())
	hub := c.hub
	c.mu.Unlock()

	if push != nil {
		c.pushLEDsToNode(ctx, *push, false)
	}
	if hub != nil {
		_ = hub.Invalidate("codex-micro")
	}
}

func (c *Controller) probeNodeStatus(ctx context.Context) {
	c.mu.RLock()
	machine := c.cfg.SelectedMachine()
	hub := c.hub
	c.mu.RUnlock()
	if machine == "" || hub == nil {
		return
	}
	pctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	var st nodehid.DeviceStateSnapshot
	if err := hub.CallNode(pctx, machine, "hid."+nodehid.MethodStatus, struct{}{}, &st); err != nil {
		c.mu.Lock()
		c.device.Connected = false
		c.device.LastError = "node unreachable"
		c.mu.Unlock()
		return
	}
	c.applyDeviceState(ctx, st)
}

// RefreshSessions polls GET /api/v1/sessions & GET /api/v1/interactions and updates slot LEDs.
func (c *Controller) RefreshSessions(ctx context.Context) {
	c.mu.RLock()
	fetcher := c.fetcher
	c.mu.RUnlock()
	if fetcher == nil {
		return
	}
	fctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	sessions, interactions, err := fetcher.FetchSessionsAndInteractions(fctx)
	if err != nil {
		return
	}
	c.ApplySessionSnapshot(ctx, sessions, interactions)
}

// ApplySessionSnapshot updates the live session/interaction tables and syncs RGB LEDs.
func (c *Controller) ApplySessionSnapshot(ctx context.Context, sessions []HubSession, interactions []HubInteraction) {
	byKey := make(map[sessionKey]HubSession, len(sessions))
	filtered := make([]HubSession, 0, len(sessions))
	for _, s := range sessions {
		s.MachineID = strings.TrimSpace(s.MachineID)
		s.SessionID = strings.TrimSpace(s.SessionID)
		if s.MachineID == "" || s.SessionID == "" {
			continue
		}
		sk := sessionKey{MachineID: s.MachineID, SessionID: s.SessionID}
		byKey[sk] = s
		if !s.Archived && !s.IsSubagent {
			filtered = append(filtered, s)
		}
	}

	needsYou := make(map[sessionKey]string)
	for _, inter := range interactions {
		if inter.MirrorOf != "" {
			continue
		}
		st := strings.ToLower(strings.TrimSpace(inter.State))
		if st == "answered" || st == "dismissed" || st == "closed" || st == "cancelled" {
			continue
		}
		mid := strings.TrimSpace(inter.MachineID)
		sid := strings.TrimSpace(inter.SessionID)
		if mid == "" || sid == "" {
			continue
		}
		sk := sessionKey{MachineID: mid, SessionID: sid}
		summary := cmp.Or(strings.TrimSpace(inter.Summary), strings.TrimSpace(inter.Title), "Waiting for your input")
		needsYou[sk] = summary
	}

	c.mu.Lock()
	c.sessions = filtered
	c.sessionsByKey = byKey
	c.needsYouByKey = needsYou
	for sk := range c.unreadLatch {
		s, ok := byKey[sk]
		if !ok || s.Archived || !sessionSnapshotIsUnread(s) {
			delete(c.unreadLatch, sk)
		}
	}
	push := c.recomputeSlotsAndLEDsLocked(c.now())
	c.mu.Unlock()

	if push != nil {
		c.pushLEDsToNode(ctx, *push, false)
	}
}

func sessionSnapshotIsUnread(s HubSession) bool {
	if s.Unread || s.HasUnread {
		return true
	}
	lowerState := strings.ToLower(strings.TrimSpace(s.State))
	lowerStatus := strings.ToLower(strings.TrimSpace(s.Status))
	return lowerState == "unread" || lowerStatus == "unread"
}

func (c *Controller) classifySessionLocked(sk sessionKey) (rgb.SlotStatus, string, bool) {
	s, exists := c.sessionsByKey[sk]
	if summary, waiting := c.needsYouByKey[sk]; waiting {
		return rgb.StatusNeedsYou, summary, true
	}
	if !exists || s.Archived {
		return rgb.StatusMissing, "Conversation offline or archived", false
	}

	lowerStatus := strings.ToLower(strings.TrimSpace(s.Status))
	lowerState := strings.ToLower(strings.TrimSpace(s.State))

	if strings.TrimSpace(s.StartError) != "" || strings.TrimSpace(s.TurnError) != "" ||
		lowerStatus == "blocked" || lowerStatus == "error" || lowerStatus == "failed" ||
		lowerState == "blocked" || lowerState == "error" || lowerState == "failed" {
		reason := cmp.Or(strings.TrimSpace(s.TurnError), strings.TrimSpace(s.StartError), "Blocked")
		return rgb.StatusBlocked, reason, true
	}
	if lowerStatus == "needs_you" || lowerStatus == "waiting" || lowerState == "needs_you" || lowerState == "waiting_input" {
		return rgb.StatusNeedsYou, "Waiting for your input", true
	}
	if s.Starting ||
		lowerStatus == "working" || lowerStatus == "running" || lowerStatus == "thinking" || lowerStatus == "streaming" ||
		lowerState == "working" || lowerState == "running" || lowerState == "thinking" || lowerState == "streaming" {
		return rgb.StatusWorking, "Agent is working", true
	}
	if sessionSnapshotIsUnread(s) || c.unreadLatch[sk] {
		return rgb.StatusUnread, "Unread update ready", true
	}
	if lowerStatus == "offline" || lowerState == "offline" {
		return rgb.StatusOffline, "Machine offline", true
	}
	return rgb.StatusIdle, cmp.Or(s.MachineID, "Idle"), true
}

func (c *Controller) recomputeSlotsAndLEDsLocked(now time.Time) *[6]protocol.LightEntry {
	kmState, _, cal := c.store.Snapshot()

	used := make(map[sessionKey]bool, keymap.SlotCount)
	for i := range keymap.SlotCount {
		sl := kmState.Slots[i]
		if sl.IsBound() {
			used[sessionKey{MachineID: sl.MachineID, SessionID: sl.SessionID}] = true
		}
	}

	// Rank active sessions for optional auto-fill of unbound slots.
	var candidates []HubSession
	if kmState.AutoFillSlots && len(c.sessions) > 0 {
		for _, s := range c.sessions {
			sk := sessionKey{MachineID: s.MachineID, SessionID: s.SessionID}
			if used[sk] || !keymap.ValidRouteSegment(s.MachineID) || !keymap.ValidRouteSegment(s.SessionID) {
				continue
			}
			candidates = append(candidates, s)
		}
		slices.SortStableFunc(candidates, func(a, b HubSession) int {
			stA, _, _ := c.classifySessionLocked(sessionKey{MachineID: a.MachineID, SessionID: a.SessionID})
			stB, _, _ := c.classifySessionLocked(sessionKey{MachineID: b.MachineID, SessionID: b.SessionID})
			if pa, pb := rgb.Priority(stA), rgb.Priority(stB); pa != pb {
				return cmp.Compare(pb, pa) // higher priority first
			}
			if a.Assistant != b.Assistant {
				if a.Assistant {
					return -1
				}
				return 1
			}
			return cmp.Compare(a.SessionID, b.SessionID)
		})
	}

	var slotStatuses [6]rgb.SlotStatus
	candIdx := 0

	for i := range keymap.SlotCount {
		keyCode := protocol.ConversationKeys[i]
		mode := string(kmState.Bindings[keyCode].InferSlotMode(i))
		assign := kmState.Slots[i]

		var (
			mid, sid, title, subtitle string
			pinned, autoFilled        bool
			status                    = rgb.StatusUnbound
		)

		if assign.IsBound() {
			mid = assign.MachineID
			sid = assign.SessionID
			pinned = true
			sk := sessionKey{MachineID: mid, SessionID: sid}
			live, exists := c.sessionsByKey[sk]
			st, sub, _ := c.classifySessionLocked(sk)
			status = st
			subtitle = sub
			title = assign.Title
			if exists && strings.TrimSpace(live.Title) != "" {
				title = strings.TrimSpace(live.Title)
			}
			if title == "" {
				title = sid
			}
		} else if candIdx < len(candidates) {
			cand := candidates[candIdx]
			candIdx++
			mid = cand.MachineID
			sid = cand.SessionID
			autoFilled = true
			sk := sessionKey{MachineID: mid, SessionID: sid}
			st, sub, _ := c.classifySessionLocked(sk)
			status = st
			subtitle = sub
			title = cmp.Or(strings.TrimSpace(cand.Title), sid)
		}

		slotStatuses[i] = status
		c.resolvedSlots[i] = ResolvedSlot{
			Slot:       i,
			Key:        keyCode,
			Mode:       mode,
			MachineID:  mid,
			SessionID:  sid,
			Title:      title,
			Subtitle:   subtitle,
			Pinned:     pinned && !autoFilled,
			AutoFilled: autoFilled,
			Status:     status,
			OpenPath:   buildSessionOpenPath(mid, sid),
		}
	}

	lightsAllowed := kmState.Lights.Enabled && c.store.EffectiveLightsVerified(c.device.IsReplica, c.device.FirmwareVersion)
	eval := c.rgbEngine.Evaluate(rgb.EvalInput{
		Slots:             slotStatuses,
		Enabled:           lightsAllowed,
		Brightness:        kmState.Lights.Brightness,
		CalibrationActive: cal.Active,
		CalibrationStep:   cal.Step,
	}, now)

	for i := range keymap.SlotCount {
		c.resolvedSlots[i].RGB = eval.Colors[i]
		if !cal.Active {
			c.resolvedSlots[i].Status = eval.EffectiveStatus[i]
		}
	}

	if eval.NextWake > 0 {
		c.scheduleWakeLocked(eval.NextWake)
	}

	var entries [6]protocol.LightEntry
	if eval.CalibrationFrame {
		// Calibration colors are already indexed by physical LED ID 0..5.
		entries = protocol.BuildLightEntries(eval.Colors, nil)
	} else {
		ledMap := kmState.Lights.LEDMap
		entries = protocol.BuildLightEntries(eval.Colors, &ledMap)
	}

	if !c.device.Connected || c.cfg.SelectedMachine() == "" {
		return nil
	}
	if c.lastSentEntries != nil && *c.lastSentEntries == entries {
		return nil
	}
	cp := entries
	c.lastSentEntries = &cp
	return &cp
}

func (c *Controller) scheduleWakeLocked(delay time.Duration) {
	if c.wakeTimer != nil {
		c.wakeTimer.Stop()
	}
	c.wakeTimer = time.AfterFunc(delay, func() {
		c.mu.Lock()
		push := c.recomputeSlotsAndLEDsLocked(c.now())
		c.mu.Unlock()
		if push != nil {
			c.pushLEDsToNode(context.Background(), *push, false)
		}
	})
}

func (c *Controller) pushLEDsToNode(ctx context.Context, entries [6]protocol.LightEntry, waitAck bool) nodehid.LEDWriteResult {
	c.mu.RLock()
	machine := c.cfg.SelectedMachine()
	hub := c.hub
	c.mu.RUnlock()
	if machine == "" || hub == nil {
		return nodehid.LEDWriteResult{OK: false, ErrorCode: "no_machine", Message: "no node configured"}
	}
	cctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	var out nodehid.LEDWriteResult
	err := hub.CallNode(cctx, machine, "hid."+nodehid.MethodSetLEDs, nodehid.SetLEDsParams{
		Entries: entries,
		WaitAck: waitAck,
	}, &out)
	if err != nil {
		return nodehid.LEDWriteResult{OK: false, ErrorCode: "node_call_failed", Message: err.Error()}
	}
	return out
}

func (c *Controller) nextOpID() string {
	seq := c.opSeq.Add(1)
	return fmt.Sprintf("cm-%d-%d", c.bootEpoch, seq)
}

func (c *Controller) onGestureRecognized(g gestures.EmittedGesture) {
	spec, ok := c.store.ResolveGesture(g.Key, g.Gesture)
	if !ok || spec.IsZero() {
		return
	}
	// Extra defense-in-depth: never dispatch a forbidden or non-allowlisted action at runtime.
	if _, forbidden := keymap.ClassifyForbiddenAction(spec.Action); forbidden || !keymap.IsAllowedAction(spec.Action) {
		return
	}

	now := c.now()
	var (
		cmds        []ClientSurfaceCommand
		delayedCmds []ClientSurfaceCommand
		push        *[6]protocol.LightEntry
		hub         Broadcaster
		runCtx      context.Context
	)

	c.mu.Lock()
	hub = c.hub
	runCtx = c.runCtx
	if runCtx == nil {
		runCtx = context.Background()
	}
	mgr := c.targetManager

	// Trigger 220ms white flash when pressing one of the 6 physical conversation keys.
	if physSlot, isSlotKey := protocol.SlotIndexForKey(g.Key); isSlotKey {
		c.rgbEngine.TriggerFlash(physSlot, now)
	}

	resolveSlotIndex := func() int {
		if spec.Slot != nil && *spec.Slot >= 0 && *spec.Slot < keymap.SlotCount {
			return *spec.Slot
		}
		if s, ok := protocol.SlotIndexForKey(g.Key); ok {
			return s
		}
		return 0
	}

	dismissPreviewIfActive := func() {
		if g.UpgradedFromTap || now.Before(c.previewUntil) {
			c.previewUntil = time.Time{}
			cmds = append(cmds, ClientSurfaceCommand{
				Version:       ClientSurfaceProtocolVersion,
				OpID:          c.nextOpID(),
				Kind:          "preview.dismiss",
				TargetManager: mgr,
			})
		}
	}

	switch spec.Action {
	case keymap.ActionSlotPreview:
		slotIdx := resolveSlotIndex()
		slot := c.resolvedSlots[slotIdx]
		c.previewUntil = now.Add(PreviewDefaultTTLMS * time.Millisecond)
		cmds = append(cmds, buildSlotPreviewCommand(c.nextOpID(), mgr, slot))

	case keymap.ActionSlotOpen:
		slotIdx := resolveSlotIndex()
		slot := c.resolvedSlots[slotIdx]
		if slot.MachineID != "" && slot.SessionID != "" {
			delete(c.unreadLatch, sessionKey{MachineID: slot.MachineID, SessionID: slot.SessionID})
		}
		dismissPreviewIfActive()
		targetPath := cmp.Or(slot.OpenPath, WorkbenchExtensionPath)
		cmds = append(cmds, ClientSurfaceCommand{
			Version:       ClientSurfaceProtocolVersion,
			OpID:          c.nextOpID(),
			Kind:          "navigate",
			TargetManager: mgr,
			Navigate:      &ClientSurfaceNavigate{Path: targetPath},
		})

	case keymap.ActionAttentionNextBound:
		if path, sk, found := c.pickNextBoundAttentionLocked(); found {
			delete(c.unreadLatch, sk)
			dismissPreviewIfActive()
			cmds = append(cmds, ClientSurfaceCommand{
				Version:       ClientSurfaceProtocolVersion,
				OpID:          c.nextOpID(),
				Kind:          "navigate",
				TargetManager: mgr,
				Navigate:      &ClientSurfaceNavigate{Path: path},
			})
		} else {
			c.previewUntil = now.Add(PreviewNoticeTTLMS * time.Millisecond)
			cmds = append(cmds, ClientSurfaceCommand{
				Version:       ClientSurfaceProtocolVersion,
				OpID:          c.nextOpID(),
				Kind:          "preview.show",
				TargetManager: mgr,
				Preview: &ClientSurfacePreview{
					Title:    "Slots 1-6 are clear",
					Subtitle: "No bound conversations currently need your attention.",
					Status:   string(rgb.StatusIdle),
					Badge:    "All clear",
					TTLMS:    PreviewNoticeTTLMS,
				},
			})
		}

	case keymap.ActionAttentionNextGlobal:
		if path, sk, found := c.pickNextGlobalAttentionLocked(); found {
			delete(c.unreadLatch, sk)
			dismissPreviewIfActive()
			cmds = append(cmds, ClientSurfaceCommand{
				Version:       ClientSurfaceProtocolVersion,
				OpID:          c.nextOpID(),
				Kind:          "navigate",
				TargetManager: mgr,
				Navigate:      &ClientSurfaceNavigate{Path: path},
			})
		} else {
			c.previewUntil = now.Add(PreviewNoticeTTLMS * time.Millisecond)
			cmds = append(cmds, ClientSurfaceCommand{
				Version:       ClientSurfaceProtocolVersion,
				OpID:          c.nextOpID(),
				Kind:          "preview.show",
				TargetManager: mgr,
				Preview: &ClientSurfacePreview{
					Title:    "All conversations clear",
					Subtitle: "No active conversations currently need your attention.",
					Status:   string(rgb.StatusIdle),
					Badge:    "All clear",
					TTLMS:    PreviewNoticeTTLMS,
				},
			})
		}

	case keymap.ActionConvNewDraft:
		dismissPreviewIfActive()
		cmds = append(cmds, ClientSurfaceCommand{
			Version:       ClientSurfaceProtocolVersion,
			OpID:          c.nextOpID(),
			Kind:          "navigate",
			TargetManager: mgr,
			Navigate:      &ClientSurfaceNavigate{Path: "/persona"},
		})
		delayedCmds = append(delayedCmds, ClientSurfaceCommand{
			Version:       ClientSurfaceProtocolVersion,
			OpID:          c.nextOpID(),
			Kind:          "shortcut",
			TargetManager: mgr,
			Shortcut:      &ClientSurfaceShortcut{ID: "focus-input"},
		})

	case keymap.ActionNavSettings:
		dismissPreviewIfActive()
		cmds = append(cmds, ClientSurfaceCommand{
			Version:       ClientSurfaceProtocolVersion,
			OpID:          c.nextOpID(),
			Kind:          "navigate",
			TargetManager: mgr,
			Navigate:      &ClientSurfaceNavigate{Path: buildSettingsPath(spec.Target)},
		})

	default:
		if shortcutID, ok := actionToShortcutID[spec.Action]; ok {
			cmds = append(cmds, ClientSurfaceCommand{
				Version:       ClientSurfaceProtocolVersion,
				OpID:          c.nextOpID(),
				Kind:          "shortcut",
				TargetManager: mgr,
				Shortcut:      &ClientSurfaceShortcut{ID: shortcutID},
			})
		}
	}

	push = c.recomputeSlotsAndLEDsLocked(now)
	c.mu.Unlock()

	if hub != nil {
		for _, cmd := range cmds {
			_ = hub.APIBroadcast(runCtx, ClientSurfaceCommandEvent, cmd)
		}
		if len(delayedCmds) > 0 && runCtx.Err() == nil {
			go func(ctx context.Context, h Broadcaster, pending []ClientSurfaceCommand) {
				timer := time.NewTimer(NewDraftFocusDelay)
				defer timer.Stop()
				select {
				case <-ctx.Done():
					return
				case <-timer.C:
					for _, dc := range pending {
						if ctx.Err() != nil {
							return
						}
						_ = h.APIBroadcast(ctx, ClientSurfaceCommandEvent, dc)
					}
				}
			}(runCtx, hub, delayedCmds)
		}
	}
	if push != nil {
		go c.pushLEDsToNode(runCtx, *push, false)
	}
}

func isAttentionStatus(st rgb.SlotStatus) bool {
	return st == rgb.StatusNeedsYou || st == rgb.StatusBlocked || st == rgb.StatusUnread
}

func (c *Controller) pickNextBoundAttentionLocked() (string, sessionKey, bool) {
	var hits []ResolvedSlot
	for _, sl := range c.resolvedSlots {
		if sl.OpenPath != "" && isAttentionStatus(sl.Status) {
			hits = append(hits, sl)
		}
	}
	if len(hits) == 0 {
		return "", sessionKey{}, false
	}
	slices.SortStableFunc(hits, func(a, b ResolvedSlot) int {
		if pa, pb := rgb.Priority(a.Status), rgb.Priority(b.Status); pa != pb {
			return cmp.Compare(pb, pa)
		}
		return cmp.Compare(a.Slot, b.Slot)
	})
	pick := hits[c.attentionCursor%len(hits)]
	c.attentionCursor++
	return pick.OpenPath, sessionKey{MachineID: pick.MachineID, SessionID: pick.SessionID}, true
}

func (c *Controller) pickNextGlobalAttentionLocked() (string, sessionKey, bool) {
	type candidate struct {
		sk   sessionKey
		path string
		prio int
	}
	seen := make(map[sessionKey]bool)
	var hits []candidate

	for _, sl := range c.resolvedSlots {
		if sl.OpenPath != "" && isAttentionStatus(sl.Status) {
			sk := sessionKey{MachineID: sl.MachineID, SessionID: sl.SessionID}
			seen[sk] = true
			hits = append(hits, candidate{sk: sk, path: sl.OpenPath, prio: rgb.Priority(sl.Status)})
		}
	}
	for _, s := range c.sessions {
		sk := sessionKey{MachineID: s.MachineID, SessionID: s.SessionID}
		if seen[sk] {
			continue
		}
		path := buildSessionOpenPath(s.MachineID, s.SessionID)
		if path == "" {
			continue
		}
		st, _, _ := c.classifySessionLocked(sk)
		if isAttentionStatus(st) {
			seen[sk] = true
			hits = append(hits, candidate{sk: sk, path: path, prio: rgb.Priority(st)})
		}
	}
	if len(hits) == 0 {
		return "", sessionKey{}, false
	}
	slices.SortStableFunc(hits, func(a, b candidate) int {
		return cmp.Compare(b.prio, a.prio)
	})
	pick := hits[c.attentionCursor%len(hits)]
	c.attentionCursor++
	return pick.path, pick.sk, true
}
