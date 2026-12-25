// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { V2_CATEGORIES } from "../views/settings-v2/registry";
import {
  ALLOWED_PREVIEW_STATUSES,
  ALLOWED_SETTINGS_CATEGORIES,
  ALLOWED_SHORTCUT_IDS,
  CLIENT_SURFACE_COMMAND_EVENT,
  CLIENT_SURFACE_OP_RING_SIZE,
  CLIENT_SURFACE_PREVIEW_DEFAULT_TTL_MS,
  CLIENT_SURFACE_PREVIEW_LIMITS,
  CLIENT_SURFACE_PREVIEW_MAX_TTL_MS,
  CLIENT_SURFACE_PREVIEW_MIN_TTL_MS,
  createOpIdRing,
  isAllowedClientSurfaceShortcut,
  normalizeClientSurfacePreview,
  resolveClientSurfaceRoutePath,
  startClientSurfaceBridge,
  validateClientSurfacePath,
  type ClientSurfacePreview,
} from "./client-surface-bridge";
import { parse as parseRoute } from "./router";
import { SHORTCUTS } from "./shortcuts";

function makeBridgeHarness(overrides?: {
  visibilityState?: string;
  focused?: boolean;
  temporary?: boolean;
  manager?: string;
  shortcutResult?: boolean;
  focusCardResult?: boolean;
}) {
  const listeners = new Map<string, Set<(msg: Record<string, unknown>) => void>>();
  const state = {
    visibilityState: overrides?.visibilityState ?? "visible",
    focused: overrides?.focused ?? true,
    temporary: overrides?.temporary ?? false,
    manager: overrides?.manager ?? "assistant",
  };
  const navigated: string[] = [];
  const shortcuts: string[] = [];
  const previews: ClientSurfacePreview[] = [];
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
    currentManager: () => state.manager,
    navigateTo: (path) => {
      navigated.push(path);
    },
    dispatchShortcut: (id) => {
      shortcuts.push(id);
      return overrides?.shortcutResult ?? true;
    },
    focusFirstWaitingCard: () => {
      focusCardCalls += 1;
      return overrides?.focusCardResult ?? true;
    },
    showPreview: (preview) => {
      previews.push(preview);
    },
    dismissPreview: () => {
      dismissals += 1;
    },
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

describe("validateClientSurfacePath", () => {
  it("accepts all allowlisted internal routes and resolves them cleanly for lib/router.ts", () => {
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
    }

    expect(validateClientSurfacePath("/extension/sample-ext/status_panel")).toBe(
      "/extension/sample-ext/status_panel",
    );
  });

  it("rejects external URLs, protocol injection, path traversal, prototype keys, and non-allowlisted routes", () => {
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
      `/settings?tab=integrations&sub=${"a".repeat(49)}`,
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

describe("normalizeClientSurfacePreview", () => {
  it("clamps text lengths, bounds ttl_ms to [1000, 15000], and drops invalid open_path", () => {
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

    const defaultTtl = normalizeClientSurfacePreview({
      title: "Default timer",
      status: "__proto__" as never,
      ttl_ms: Number.NaN,
    });
    expect(defaultTtl?.ttlMs).toBe(CLIENT_SURFACE_PREVIEW_DEFAULT_TTL_MS);
    expect(defaultTtl?.status).toBeUndefined();

    for (const status of ALLOWED_PREVIEW_STATUSES) {
      expect(normalizeClientSurfacePreview({ title: "Status check", status })?.status).toBe(status);
    }

    expect(normalizeClientSurfacePreview({ title: "   \n\t  " })).toBeNull();
    expect(normalizeClientSurfacePreview(null)).toBeNull();
  });
});

describe("startClientSurfaceBridge runtime guards", () => {
  it("ignores commands when tab is not visible, lacks focus, is temporary, or targets another manager", () => {
    const h = makeBridgeHarness({ visibilityState: "hidden", focused: true });
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "op-while-unfocused",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(h.navigated).toEqual([]);

    h.state.visibilityState = "visible";
    h.state.focused = false;
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "op-while-unfocused",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(h.navigated).toEqual([]);

    h.state.focused = true;
    h.state.temporary = true;
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "op-while-unfocused",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(h.navigated).toEqual([]);

    h.state.temporary = false;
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

    // Same op_id was not burned while dropped by focus/session gates, so it succeeds once eligible.
    h.emit({
      type: "client_surface_command",
      version: 1,
      op_id: "op-while-unfocused",
      target_manager: "assistant",
      kind: "navigate",
      navigate: { path: "/agents" },
    });
    expect(h.navigated).toEqual(["/agents"]);
    h.stop();
  });

  it("deduplicates op_id with a 64-entry FIFO ring", () => {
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

    const h = makeBridgeHarness();
    const cmd = {
      type: "client_surface_command",
      version: 1,
      op_id: "dup-1",
      kind: "navigate",
      navigate: { path: "/inbox" },
    };
    h.emit(cmd);
    h.emit(cmd);
    expect(h.navigated).toEqual(["/inbox"]);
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
});
