// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { initI18n } from "../i18n";
import { V2_CATEGORIES } from "../views/settings-v2/registry";
import {
  ALLOWED_PREVIEW_STATUSES,
  ALLOWED_SETTINGS_CATEGORIES,
  ALLOWED_SHORTCUT_IDS,
  CLIENT_SURFACE_BRIDGE_FEATURE,
  CLIENT_SURFACE_COMMAND_EVENT,
  CLIENT_SURFACE_OP_RING_SIZE,
  CLIENT_SURFACE_PREVIEW_DEFAULT_TTL_MS,
  CLIENT_SURFACE_PREVIEW_LIMITS,
  CLIENT_SURFACE_PREVIEW_MAX_TTL_MS,
  CLIENT_SURFACE_PREVIEW_MIN_TTL_MS,
  clampSurfaceText,
  clientSurfacePreviewStatusLabel,
  createClientSurfaceCommandReceiver,
  createClientSurfaceToastPresenter,
  createOpIdRing,
  formatClientSurfacePreviewText,
  isAllowedClientSurfaceShortcut,
  normalizeClientSurfacePreview,
  resolveClientSurfaceRoutePath,
  startClientSurfaceBridge,
  validateClientSurfacePath,
  type ClientSurfacePreview,
} from "./client-surface-bridge";
import {
  connectClientSurfaceBridge,
  supportsClientSurfaceBridgeState,
  type ClientSurfaceCommandReceiver,
} from "./client-surface-loader";
import { parse as parseRoute } from "./router";
import { SUB } from "./settings-href";
import { SHORTCUTS } from "./shortcuts";
import { stateName } from "./state-labels";
import * as storeModule from "./store";

beforeAll(async () => {
  await initI18n("en");
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await initI18n("zh-Hans");
});

function makeBridgeHarness(overrides?: {
  visibilityState?: string;
  focused?: boolean;
  temporary?: boolean;
  readOnly?: boolean;
  manager?: string;
  shortcutResult?: boolean;
  focusCardResult?: boolean;
  useToastPresenter?: boolean;
}) {
  const listeners = new Map<string, Set<(msg: Record<string, unknown>) => void>>();
  const state = {
    visibilityState: overrides?.visibilityState ?? "visible",
    focused: overrides?.focused ?? true,
    temporary: overrides?.temporary ?? false,
    readOnly: overrides?.readOnly ?? false,
    manager: overrides?.manager ?? "assistant",
  };
  const navigated: string[] = [];
  const shortcuts: string[] = [];
  const previews: ClientSurfacePreview[] = [];
  const toastsShown: Array<{ text: string; tone: "info" | "error" }> = [];
  const toastsDropped: string[] = [];
  let dismissals = 0;
  let focusCardCalls = 0;

  const stop = startClientSurfaceBridge({
    onHub: (type, listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
      return () => {
        listeners.get(type)?.delete(listener);
      };
    },
    doc: {
      get visibilityState() {
        return state.visibilityState;
      },
      hasFocus: () => state.focused,
    },
    isTemporarySession: () => state.temporary,
    isReadOnlySession: () => state.readOnly,
    currentManager: () => state.manager,
    navigateTo: (path) => {
      navigated.push(resolveClientSurfaceRoutePath(path));
    },
    dispatchShortcut: (id) => {
      shortcuts.push(id);
      return overrides?.shortcutResult ?? true;
    },
    focusFirstWaitingCard: () => {
      focusCardCalls += 1;
      return overrides?.focusCardResult ?? true;
    },
    ...(overrides?.useToastPresenter
      ? {
          showToast: (text, tone) => {
            toastsShown.push({ text, tone });
          },
          dismissToast: (text) => {
            toastsDropped.push(text);
          },
        }
      : {
          showPreview: (preview) => {
            previews.push(preview);
          },
          dismissPreview: () => {
            dismissals += 1;
          },
        }),
  });

  const emit = (payload: Record<string, unknown>) => {
    for (const listener of listeners.get(CLIENT_SURFACE_COMMAND_EVENT) ?? []) {
      listener(payload);
    }
  };

  return {
    state,
    navigated,
    shortcuts,
    previews,
    toastsShown,
    toastsDropped,
    get dismissals() {
      return dismissals;
    },
    get focusCardCalls() {
      return focusCardCalls;
    },
    get listenerCount() {
      return listeners.get(CLIENT_SURFACE_COMMAND_EVENT)?.size ?? 0;
    },
    emit,
    stop,
  };
}

describe("client-surface-bridge allowlists", () => {
  it("matches all 19 registered Settings v2 categories and blocks prototype keys", () => {
    const registryIds = V2_CATEGORIES.map((c) => c.id);
    expect(registryIds).toHaveLength(19);
    expect([...ALLOWED_SETTINGS_CATEGORIES].sort()).toEqual([...registryIds].sort());

    for (const protoKey of ["__proto__", "constructor", "prototype", "toString", "valueOf"]) {
      expect(ALLOWED_SETTINGS_CATEGORIES.has(protoKey)).toBe(false);
    }
  });

  it("allows only the 13 read-only navigation shortcuts registered in lib/shortcuts.ts", () => {
    expect(ALLOWED_SHORTCUT_IDS.size).toBe(13);
    const registered = new Set(SHORTCUTS.map((s) => s.id));
    for (const id of ALLOWED_SHORTCUT_IDS) {
      expect(registered.has(id), id).toBe(true);
      expect(isAllowedClientSurfaceShortcut(id)).toBe(true);
    }

    for (const forbidden of [
      "open-terminal",
      "machine",
      "maximize",
      "terminal-mode",
      "help",
      "sidebar-grouping",
      "locate-in-sidebar",
      "collapse-tree",
      "expand-tree",
      "approve",
      "deny",
      "send-message",
      "delete",
      "archive",
      "change-permission",
      "__proto__",
      "constructor",
    ]) {
      expect(isAllowedClientSurfaceShortcut(forbidden), forbidden).toBe(false);
    }
  });
});

describe("validateClientSurfacePath and resolveClientSurfaceRoutePath", () => {
  it("accepts allowlisted internal routes and resolves /persona and /settings routes accurately", () => {
    expect(validateClientSurfacePath("/persona")).toBe("/persona");
    expect(validateClientSurfacePath("/persona?manager=work_1")).toBe("/persona?manager=work_1");
    expect(validateClientSurfacePath("/persona/conv_7")).toBe("/persona/conv_7");
    expect(validateClientSurfacePath("/persona/conv_7?machine=mac-studio&manager=work_1")).toBe(
      "/persona/conv_7?machine=mac-studio&manager=work_1",
    );
    expect(validateClientSurfacePath("/persona/mac-studio/sess_42")).toBe("/persona/mac-studio/sess_42");
    expect(validateClientSurfacePath("/persona/mac-studio/sess_42?manager=team-2")).toBe(
      "/persona/mac-studio/sess_42?manager=team-2",
    );
    expect(validateClientSurfacePath("/s/mac-studio/sess_42")).toBe("/s/mac-studio/sess_42");

    expect(resolveClientSurfaceRoutePath("/persona/mac-studio/sess_42")).toBe("/s/mac-studio/sess_42");
    expect(parseRoute(resolveClientSurfaceRoutePath("/persona/mac-studio/sess_42"))).toEqual({
      name: "session",
      mid: "mac-studio",
      sid: "sess_42",
    });
    expect(resolveClientSurfaceRoutePath("/persona/mac-studio/sess_42?manager=team-2")).toBe(
      "/persona/sess_42?machine=mac-studio&manager=team-2",
    );

    expect(validateClientSurfacePath("/agents")).toBe("/agents");
    expect(validateClientSurfacePath("/tasks")).toBe("/tasks");
    expect(validateClientSurfacePath("/tasks/todo_a16906a71f5b86e5")).toBe("/tasks/todo_a16906a71f5b86e5");
    expect(validateClientSurfacePath("/inbox")).toBe("/inbox");

    expect(validateClientSurfacePath("/settings")).toBe("/settings");
    expect(validateClientSurfacePath("/settings#shortcuts-all")).toBe("/settings#shortcuts-all");
    for (const cat of V2_CATEGORIES) {
      expect(validateClientSurfacePath(`/settings?tab=${cat.id}`)).toBe(`/settings?tab=${cat.id}`);
      expect(validateClientSurfacePath(`/settings?tab=${cat.id}&sub=item_1-a#section-2`)).toBe(
        `/settings?tab=${cat.id}&sub=item_1-a#section-2`,
      );
      const expectedParam = SUB[cat.id] ?? "sub";
      expect(resolveClientSurfaceRoutePath(`/settings?tab=${cat.id}&sub=item_1-a#section-2`)).toBe(
        `/settings?tab=${cat.id}&${expectedParam}=item_1-a#section-2`,
      );
    }

    // Specific Settings v2 SUB mapping and single-dot sub-slug resolution (Carbon [P2-1]).
    expect(validateClientSurfacePath("/settings?tab=integrations&sub=mail")).toBe(
      "/settings?tab=integrations&sub=mail",
    );
    expect(resolveClientSurfaceRoutePath("/settings?tab=integrations&sub=mail")).toBe(
      "/settings?tab=integrations&integration=mail",
    );
    expect(validateClientSurfacePath("/settings?tab=models&sub=agent.triage")).toBe(
      "/settings?tab=models&sub=agent.triage",
    );
    expect(resolveClientSurfaceRoutePath("/settings?tab=models&sub=agent.triage")).toBe(
      "/settings?tab=models&purpose=agent.triage",
    );
    expect(resolveClientSurfaceRoutePath("/settings?tab=hub&sub=recovery")).toBe(
      "/settings?tab=hub&page=recovery",
    );
    expect(resolveClientSurfaceRoutePath("/settings?tab=automation&sub=admission")).toBe(
      "/settings?tab=automation&sub=admission",
    );
    const maxLenDotted = `${"a".repeat(24)}.${"b".repeat(23)}`;
    expect(maxLenDotted).toHaveLength(48);
    expect(validateClientSurfacePath(`/settings?tab=models&sub=${maxLenDotted}`)).toBe(
      `/settings?tab=models&sub=${maxLenDotted}`,
    );

    expect(validateClientSurfacePath("/extension/sample-ext/status_panel")).toBe(
      "/extension/sample-ext/status_panel",
    );
  });

  it("rejects /persona/<mid>/new, external URLs, protocol injection, traversal, bad dotted slugs, and non-allowlisted routes", () => {
    const invalidPaths: unknown[] = [
      null,
      undefined,
      123,
      "",
      "/",
      "persona",
      "//evil.example/persona",
      "/\\evil.example/persona",
      "https://evil.example/persona",
      "http://127.0.0.1:8080/persona",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "/persona?manager=javascript:alert(1)",
      "/persona/new",
      "/persona/new/sess_1",
      // Carbon [P1-3]: block two-segment /persona/<mid>/new so it never rewrites to /persona/new.
      "/persona/mac-studio/new",
      "/persona/mac-studio/new?manager=work",
      "/persona/a/b/c",
      "/persona/a/../b",
      "/persona/a%2fb/c",
      "/persona/a%5cb/c",
      "/persona#fragment",
      "/persona?machine=m1",
      "/persona/mac-studio/sess_42?machine=m1",
      "/s/only-one",
      "/s/mac-studio/sess_42?work=1",
      "/agents?filter=all",
      "/agents/new",
      "/agents/archived",
      "/tasks/",
      "/tasks/..",
      "/tasks/%2e%2e",
      "/tasks/id%00",
      "/tasks/id\n",
      "/tasks/id with spaces",
      "/tasks?id=123",
      "/inbox/item-1",
      "/inbox?view=history",
      "/settings?",
      "/settings#",
      "/settings/hub/recovery",
      "/settings?tab=__proto__",
      "/settings?tab=constructor",
      "/settings?tab=prototype",
      "/settings?tab=unknown-tab",
      "/settings?sub=without-tab",
      "/settings?tab=general&tab=appearance",
      "/settings?tab=general&extra=1",
      "/settings?tab=integrations&sub=InvalidUpper",
      "/settings?tab=models&sub=agent.Upper",
      "/settings?tab=models&sub=..",
      "/settings?tab=models&sub=agent..triage",
      "/settings?tab=models&sub=.leading",
      "/settings?tab=models&sub=trailing.",
      "/settings?tab=models&sub=.",
      `/settings?tab=integrations&sub=${"a".repeat(49)}`,
      `/settings?tab=models&sub=${"a".repeat(24)}.${"b".repeat(24)}`,
      "/settings?tab=general#bad/anchor",
      "/extension/ext-only",
      "/extension/ext/terminal/pane-1",
      "/extension/UpperExt/panel",
      "/extension/ext/UpperUi",
      `/extension/${"a".repeat(65)}/panel`,
      "/extension/ext/panel?state=abc",
      "/plugin/ext/panel",
      "/admin",
      "/shell",
      "/terminal",
      "/file?path=/etc/hosts",
      "/artifacts/sign-in",
    ];

    for (const candidate of invalidPaths) {
      expect(validateClientSurfacePath(candidate), String(candidate)).toBeNull();
    }
  });
});

describe("normalizeClientSurfacePreview and native toast presentation", () => {
  it("clamps text lengths safely across UTF-16 surrogate pairs, bounds ttl_ms to [1000, 15000], and drops invalid open_path", () => {
    // Surrogate pair straddling the cut boundary must drop the lone high surrogate cleanly.
    const emojiPair = "\uD83D\uDE80";
    const safeSliced = clampSurfaceText(`abc${emojiPair}`, 4);
    expect(safeSliced).toBe("abc");

    const clamped = normalizeClientSurfacePreview(
      {
        title: `  ${"T".repeat(160)}  `,
        subtitle: "S".repeat(220),
        badge: "B".repeat(70),
        slot_label: "L".repeat(40),
        action_label: "A".repeat(70),
        status: "needs_you",
        open_path: "https://evil.example/phish",
        ttl_ms: 250,
      },
      7,
    );
    expect(clamped).not.toBeNull();
    expect(clamped!.title).toHaveLength(CLIENT_SURFACE_PREVIEW_LIMITS.title);
    expect(clamped!.subtitle).toHaveLength(CLIENT_SURFACE_PREVIEW_LIMITS.subtitle);
    expect(clamped!.badge).toHaveLength(CLIENT_SURFACE_PREVIEW_LIMITS.badge);
    expect(clamped!.slotLabel).toHaveLength(CLIENT_SURFACE_PREVIEW_LIMITS.slotLabel);
    expect(clamped!.actionLabel).toHaveLength(CLIENT_SURFACE_PREVIEW_LIMITS.actionLabel);
    expect(clamped!.status).toBe("needs_you");
    expect(clamped!.openPath).toBeUndefined();
    expect(clamped!.ttlMs).toBe(CLIENT_SURFACE_PREVIEW_MIN_TTL_MS);
    expect(clamped!.seq).toBe(7);

    const highTtl = normalizeClientSurfacePreview({
      title: "Task ready",
      open_path: "/tasks/todo_42",
      ttl_ms: 99_000,
    });
    expect(highTtl?.ttlMs).toBe(CLIENT_SURFACE_PREVIEW_MAX_TTL_MS);
    expect(highTtl?.openPath).toBe("/tasks/todo_42");

    const rejectedNewOpenPath = normalizeClientSurfacePreview({
      title: "Invalid new conversation path",
      open_path: "/persona/mac-studio/new?manager=work",
    });
    expect(rejectedNewOpenPath?.openPath).toBeUndefined();

    const defaultTtl = normalizeClientSurfacePreview({
      title: "Default timer",
      status: "__proto__" as never,
      ttl_ms: Number.NaN,
    });
    expect(defaultTtl?.ttlMs).toBe(CLIENT_SURFACE_PREVIEW_DEFAULT_TTL_MS);
    expect(defaultTtl?.status).toBeUndefined();

    for (const status of ALLOWED_PREVIEW_STATUSES) {
      expect(normalizeClientSurfacePreview({ title: "Status check", status })?.status).toBe(status);
      expect(clientSurfacePreviewStatusLabel(status)).toMatch(/\S/);
      expect(clientSurfacePreviewStatusLabel(status)).not.toContain(".");
    }
    expect(clientSurfacePreviewStatusLabel("needs_you")).toBe(stateName("needs_you"));
    expect(clientSurfacePreviewStatusLabel("working")).toBe(stateName("working"));
    expect(clientSurfacePreviewStatusLabel("unread")).toBe(stateName("unread"));
    expect(clientSurfacePreviewStatusLabel("idle")).toBe(stateName("idle"));
    expect(clientSurfacePreviewStatusLabel("offline")).toBe(stateName("offline"));
    expect(clientSurfacePreviewStatusLabel("blocked")).toBe("Blocked");
    expect(clientSurfacePreviewStatusLabel("unbound")).toBe("Unassigned");

    expect(normalizeClientSurfacePreview({ title: "   \n\t  " })).toBeNull();
    expect(normalizeClientSurfacePreview(null)).toBeNull();
  });

  it("renders passive preview.show, rapid replacement, ttl_ms auto-dismiss, and preview.dismiss via toast & dropToastsSaying", () => {
    vi.useFakeTimers();
    try {
      const h = makeBridgeHarness({ useToastPresenter: true });

      // First preview: working status -> "info" tone, full v1 fields accepted while passive toast omits extra buttons.
      h.emit({
        type: "client_surface_command",
        version: 1,
        op_id: "toast-1",
        kind: "preview.show",
        preview: {
          title: "Mail connector",
          subtitle: "Sync complete",
          status: "working",
          badge: "2 new",
          slot_label: "S1",
          action_label: "Open settings",
          open_path: "/settings?tab=integrations&sub=mail",
          ttl_ms: 2_000,
        },
      });

      expect(h.toastsDropped).toEqual([]);
      expect(h.toastsShown).toEqual([
        {
          text: "[S1 · Working] Mail connector — Sync complete (2 new)",
          tone: "info",
        },
      ]);

      // Second preview arrives at 1000ms (before first 2000ms ttl): clears old timer and drops previous toast immediately.
      vi.advanceTimersByTime(1_000);
      h.emit({
        type: "client_surface_command",
        version: 1,
        op_id: "toast-2",
        kind: "preview.show",
        preview: {
          title: "Approval required",
          status: "blocked",
          slot_label: "S2",
          action_label: "Review",
          open_path: "/persona/mac-studio/sess_9",
          ttl_ms: 4_000,
        },
      });

      expect(h.toastsDropped).toEqual(["[S1 · Working] Mail connector — Sync complete (2 new)"]);
      expect(h.toastsShown).toEqual([
        {
          text: "[S1 · Working] Mail connector — Sync complete (2 new)",
          tone: "info",
        },
        {
          text: "[S2 · Blocked] Approval required",
          tone: "error",
        },
      ]);

      // Advancing past the first preview's original 2000ms deadline must NOT dismiss the second preview (old timer cleared).
      vi.advanceTimersByTime(1_500);
      expect(h.toastsDropped).toHaveLength(1);

      // Dedicated navigate command performs the route transition cleanly.
      h.emit({
        type: "client_surface_command",
        version: 1,
        op_id: "nav-from-preview",
        kind: "navigate",
        navigate: { path: "/settings?tab=integrations&sub=mail" },
      });
      expect(h.navigated).toEqual(["/settings?tab=integrations&integration=mail"]);

      // preview.dismiss cancels the active timer, drops the toast immediately, and makes duplicate dismiss / timers a no-op.
      h.emit({
        type: "client_surface_command",
        version: 1,
        op_id: "toast-3",
        kind: "preview.dismiss",
      });
      h.emit({
        type: "client_surface_command",
        version: 1,
        op_id: "toast-4",
        kind: "preview.dismiss",
      });
      vi.advanceTimersByTime(10_000);
      expect(h.toastsDropped).toEqual([
        "[S1 · Working] Mail connector — Sync complete (2 new)",
        "[S2 · Blocked] Approval required",
      ]);

      h.stop();

      // Direct presenter check for natural ttl_ms timeout auto-dismissing and clearing activeText with zero leak.
      const dropped: string[] = [];
      const shown: Array<{ text: string; tone: "info" | "error" }> = [];
      const presenter = createClientSurfaceToastPresenter({
        showToast: (text, tone) => {
          shown.push({ text, tone });
        },
        dismissToast: (text) => {
          dropped.push(text);
        },
      });
      const normalized = normalizeClientSurfacePreview({
        title: "Session waiting",
        status: "needs_you",
        action_label: "Inspect",
        open_path: "/agents",
        ttl_ms: 1_500,
      })!;
      expect(normalized.openPath).toBe("/agents");
      expect(normalized.actionLabel).toBe("Inspect");
      expect(formatClientSurfacePreviewText(normalized)).toBe("[Needs you] Session waiting");

      presenter.show(normalized);
      expect(presenter.activeText).toBe("[Needs you] Session waiting");
      expect(shown).toEqual([{ text: "[Needs you] Session waiting", tone: "info" }]);

      vi.advanceTimersByTime(1_499);
      expect(presenter.activeText).toBe("[Needs you] Session waiting");
      expect(dropped).toEqual([]);

      vi.advanceTimersByTime(1);
      expect(presenter.activeText).toBeNull();
      expect(dropped).toEqual(["[Needs you] Session waiting"]);

      presenter.dismiss();
      expect(dropped).toEqual(["[Needs you] Session waiting"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("startClientSurfaceBridge runtime guards", () => {
  it("ignores commands when tab is hidden, unfocused, temporary, readOnlySession, or targets another manager without burning op_id", () => {
    const h = makeBridgeHarness({ visibilityState: "hidden", focused: true });
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "op-gated",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(h.navigated).toEqual([]);

    h.state.visibilityState = "visible";
    h.state.focused = false;
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "op-gated",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(h.navigated).toEqual([]);

    h.state.focused = true;
    h.state.temporary = true;
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "op-gated",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(h.navigated).toEqual([]);

    // Carbon [P2-2]: readOnlySession drops silently without consuming op_id.
    h.state.temporary = false;
    h.state.readOnly = true;
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "op-gated",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(h.navigated).toEqual([]);

    h.state.readOnly = false;
    h.state.manager = "assistant";
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "op-other-manager",
      target_manager: "secondary-manager",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(h.navigated).toEqual([]);

    // Same op_id was never burned while dropped by focus/session gates, so it succeeds once eligible.
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "op-gated",
      target_manager: "assistant",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(h.navigated).toEqual(["/agents"]);
    h.stop();

    // Also verify default store.getState().readOnlySession integration when no custom isReadOnlySession is passed.
    const realState = storeModule.getState();
    const stateSpy = vi.spyOn(storeModule, "getState").mockReturnValue({
      ...realState,
      readOnlySession: true,
    });
    const defaultNavigated: string[] = [];
    const receiver = createClientSurfaceCommandReceiver({
      doc: { visibilityState: "visible", hasFocus: () => true },
      isTemporarySession: () => false,
      navigateTo: (p) => defaultNavigated.push(p),
    });
    expect(
      receiver.receive({
        type: "client_surface_command",
        version: 1,
        op_id: "op-store-readonly",
        kind: "navigate",
        navigate: { path: "/inbox" },
      }),
    ).toBe(false);
    expect(defaultNavigated).toEqual([]);

    stateSpy.mockReturnValue({ ...realState, readOnlySession: false });
    expect(
      receiver.receive({
        type: "client_surface_command",
        version: 1,
        op_id: "op-store-readonly",
        kind: "navigate",
        navigate: { path: "/inbox" },
      }),
    ).toBe(true);
    expect(defaultNavigated).toEqual(["/inbox"]);
  });

  it("deduplicates op_id with a 64-entry FIFO ring and never admits malformed payloads into the ring", () => {
    const ring = createOpIdRing();
    expect(CLIENT_SURFACE_OP_RING_SIZE).toBe(64);
    for (let i = 0; i < 64; i += 1) {
      expect(ring.admit(`op-${i}`)).toBe(true);
    }
    expect(ring.size).toBe(64);
    for (let i = 0; i < 64; i += 1) {
      expect(ring.admit(`op-${i}`)).toBe(false);
    }
    // 65th entry evicts op-0 in FIFO order while keeping op-1..op-63.
    expect(ring.admit("op-64")).toBe(true);
    expect(ring.size).toBe(64);
    expect(ring.has("op-0")).toBe(false);
    expect(ring.has("op-1")).toBe(true);
    expect(ring.admit("op-0")).toBe(true);

    // Carbon [P2-3]: malformed payloads must NEVER burn an op_id or evict valid entries from the 64-entry ring.
    const h = makeBridgeHarness();
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "valid-anchor",
      kind: "navigate",
      navigate: { path: "/inbox" },
    });
    expect(h.navigated).toEqual(["/inbox"]);

    // Flood 80 malformed commands across navigate, shortcut, and preview.show with distinct op_ids.
    for (let i = 0; i < 80; i += 1) {
      h.emit({
        type: "client_surface_command",
        version: 1,
        op_id: `malformed-nav-${i}`,
        kind: "navigate",
        navigate: { path: "https://evil.example/phish" },
      });
      h.emit({
        type: "client_surface_command",
        version: 1,
        op_id: `malformed-sc-${i}`,
        kind: "shortcut",
        shortcut: { id: "delete" },
      });
      h.emit({
        type: "client_surface_command",
        version: 1,
        op_id: `malformed-prev-${i}`,
        kind: "preview.show",
        preview: { title: "   " },
      });
    }

    // "valid-anchor" must still be remembered in the 64-entry ring (not evicted by malformed frames!).
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "valid-anchor",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(h.navigated).toEqual(["/inbox"]);

    // An op_id first seen on a malformed frame was NOT burned and still executes when a valid frame arrives.
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "malformed-nav-0",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(h.navigated).toEqual(["/inbox", "/agents"]);
    h.stop();
  });

  it("dispatches all 13 allowlisted shortcuts without synthesizing KeyboardEvent and falls back on focus-card", () => {
    const keySpy = vi.fn();
    window.addEventListener("keydown", keySpy);
    document.addEventListener("keydown", keySpy);
    try {
      const h = makeBridgeHarness();
      for (const id of ALLOWED_SHORTCUT_IDS) {
        h.emit({
          type: "client_surface_command",
          version: 1,
          op_id: `sc-${id}`,
          kind: "shortcut",
          shortcut: { id },
        });
      }
      expect(h.shortcuts).toEqual([...ALLOWED_SHORTCUT_IDS]);
      expect(h.focusCardCalls).toBe(0);
      expect(keySpy).not.toHaveBeenCalled();
      h.stop();

      const fallbackHarness = makeBridgeHarness({ shortcutResult: false, focusCardResult: true });
      fallbackHarness.emit({
        type: "client_surface_command",
        version: 1,
        kind: "shortcut",
        shortcut: { id: "focus-card" },
      });
      expect(fallbackHarness.shortcuts).toEqual(["focus-card"]);
      expect(fallbackHarness.focusCardCalls).toBe(1);
      fallbackHarness.stop();
    } finally {
      window.removeEventListener("keydown", keySpy);
      document.removeEventListener("keydown", keySpy);
    }
  });

  it("handles preview.show, preview.dismiss, version mismatches, and cleanup on stop", () => {
    const h = makeBridgeHarness();
    h.emit({
      type: "client_surface_command",
      version: 2,
      kind: "navigate",
      navigate: { path: "/persona" },
    });
    expect(h.navigated).toEqual([]);

    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "p-1",
      kind: "preview.show",
      preview: {
        title: "Review pending",
        subtitle: "Awaiting confirmation",
        status: "working",
        badge: "Slot 2",
        slot_label: "S2",
        action_label: "Inspect",
        open_path: "/tasks/todo_9",
        ttl_ms: 3_000,
      },
    });
    expect(h.previews).toHaveLength(1);
    expect(h.previews[0]).toMatchObject({
      title: "Review pending",
      subtitle: "Awaiting confirmation",
      status: "working",
      badge: "Slot 2",
      slotLabel: "S2",
      actionLabel: "Inspect",
      openPath: "/tasks/todo_9",
      ttlMs: 3_000,
      seq: 1,
    });

    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "p-2",
      kind: "preview.dismiss",
    });
    expect(h.dismissals).toBe(1);

    expect(h.listenerCount).toBe(1);
    h.stop();
    expect(h.listenerCount).toBe(0);
  });

  it("safely handles preview.dismiss when only showPreview is provided without dismissPreview", () => {
    const seen: ClientSurfacePreview[] = [];
    const receiver = createClientSurfaceCommandReceiver({
      doc: { visibilityState: "visible", hasFocus: () => true },
      isTemporarySession: () => false,
      isReadOnlySession: () => false,
      showPreview: (preview) => {
        seen.push(preview);
      },
    });
    expect(
      receiver.receive({
        type: "client_surface_command",
        version: 1,
        kind: "preview.show",
        preview: { title: "Solo show" },
      }),
    ).toBe(true);
    expect(seen).toHaveLength(1);
    let dismissed = false;
    expect(() => {
      dismissed = receiver.receive({
        type: "client_surface_command",
        version: 1,
        kind: "preview.dismiss",
      });
    }).not.toThrow();
    expect(dismissed).toBe(true);
  });
});

describe("connectClientSurfaceBridge lazy app-after-render wiring", () => {
  it("skips chunk loading when feature is absent or readOnlySession is true, retries after chunk failure, and preserves event order", async () => {
    expect(
      supportsClientSurfaceBridgeState({ features: [], readOnlySession: false }),
    ).toBe(false);
    expect(
      supportsClientSurfaceBridgeState({
        features: [CLIENT_SURFACE_BRIDGE_FEATURE],
        readOnlySession: true,
      }),
    ).toBe(false);
    expect(
      supportsClientSurfaceBridgeState({
        features: [CLIENT_SURFACE_BRIDGE_FEATURE],
        readOnlySession: false,
      }),
    ).toBe(true);

    const state = {
      features: [] as string[],
      readOnlySession: false,
    };
    const hubListeners = new Map<string, Set<(msg: Record<string, unknown>) => void>>();
    const firstMessages: { run: (() => void) | null } = { run: null };
    const receivedPaths: string[] = [];
    const receiver = createClientSurfaceCommandReceiver({
      doc: { visibilityState: "visible", hasFocus: () => true },
      isTemporarySession: () => false,
      isReadOnlySession: () => state.readOnlySession,
      currentManager: () => "assistant",
      navigateTo: (path) => {
        receivedPaths.push(resolveClientSurfaceRoutePath(path));
      },
    });

    let loadAttempts = 0;
    const pending: { resolve: ((fn: ClientSurfaceCommandReceiver) => void) | null } = {
      resolve: null,
    };
    let failNextLoad = false;

    const loadReceiver = vi.fn((): Promise<ClientSurfaceCommandReceiver> => {
      loadAttempts += 1;
      if (failNextLoad) {
        failNextLoad = false;
        return Promise.reject(new Error("Stale chunk hash"));
      }
      return new Promise<ClientSurfaceCommandReceiver>((resolve) => {
        pending.resolve = resolve;
      });
    });

    const disconnect = connectClientSurfaceBridge({
      supports: () => supportsClientSurfaceBridgeState(state),
      onHub: (type, listener) => {
        if (!hubListeners.has(type)) hubListeners.set(type, new Set());
        hubListeners.get(type)!.add(listener);
        return () => {
          hubListeners.get(type)?.delete(listener);
        };
      },
      onFirstMessages: (run) => {
        firstMessages.run = run;
        return () => {
          firstMessages.run = null;
        };
      },
      loadReceiver,
    });

    const emitHub = (msg: Record<string, unknown>) => {
      for (const listener of hubListeners.get(CLIENT_SURFACE_COMMAND_EVENT) ?? []) {
        listener(msg);
      }
    };

    // 1. Feature absent: zero chunk fetches on first-messages gate or incoming frames.
    firstMessages.run?.();
    emitHub({
      type: "client_surface_command",
      version: 1,
      op_id: "before-feature",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(loadAttempts).toBe(0);

    // 2. Feature present, but readOnlySession is true: still zero chunk fetches.
    state.features = [CLIENT_SURFACE_BRIDGE_FEATURE];
    state.readOnlySession = true;
    firstMessages.run?.();
    emitHub({
      type: "client_surface_command",
      version: 1,
      op_id: "while-readonly",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(loadAttempts).toBe(0);

    // 3. Enabled session, transient chunk failure on first warm-up: no unhandled rejection and cache resets to null.
    state.readOnlySession = false;
    failNextLoad = true;
    firstMessages.run?.();
    expect(loadAttempts).toBe(1);
    await Promise.resolve();
    await Promise.resolve();

    // 4. Two valid commands arrive after failed warm-up: loader retries once, caches promise, and delivers in order.
    emitHub({
      type: "client_surface_command",
      version: 1,
      op_id: "retry-1",
      kind: "navigate",
      navigate: { path: "/settings?tab=integrations&sub=mail" },
    });
    emitHub({
      type: "client_surface_command",
      version: 1,
      op_id: "retry-2",
      kind: "navigate",
      navigate: { path: "/persona/mac-studio/sess_11" },
    });
    await vi.waitFor(() => expect(loadAttempts).toBe(2));
    expect(pending.resolve).not.toBeNull();
    pending.resolve?.((msg) => receiver.receive(msg));

    await vi.waitFor(() =>
      expect(receivedPaths).toEqual([
        "/settings?tab=integrations&integration=mail",
        "/s/mac-studio/sess_11",
      ]),
    );
    expect(loadAttempts).toBe(2);

    // 5. Re-checks supports() before invoking receiver if session became read-only after queueing.
    state.readOnlySession = true;
    emitHub({
      type: "client_surface_command",
      version: 1,
      op_id: "dropped-readonly",
      kind: "navigate",
      navigate: { path: "/inbox" },
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(receivedPaths).toHaveLength(2);

    disconnect();
    expect(hubListeners.get(CLIENT_SURFACE_COMMAND_EVENT)?.size ?? 0).toBe(0);
  });
});
