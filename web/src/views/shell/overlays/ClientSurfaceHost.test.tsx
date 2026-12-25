// @vitest-environment jsdom
// The app-root host: without the hub's `client_surface_bridge` feature it loads nothing and registers no listener.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientSurfaceHost } from "./ClientSurfaceHost";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hub = vi.hoisted(() => ({
  features: [] as string[],
  listeners: new Set<() => void>(),
  events: new Map<string, Set<(msg: Record<string, unknown>) => void>>(),
}));
const navigateMock = vi.hoisted(() => vi.fn());
const loadBridge = vi.fn();
const stopBridge = vi.fn();
let gate: Promise<void>;

vi.mock("../../../lib/first-screen-gate", () => ({ afterFirstMessages: () => gate }));
vi.mock("../../../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/api")>()),
  isTemporaryViewSession: () => false,
}));
vi.mock("../../../lib/router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/router")>()),
  navigate: navigateMock,
}));
vi.mock("../../../lib/store", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (l: () => void) => {
    hub.listeners.add(l);
    return () => hub.listeners.delete(l);
  };
  return {
    onHubEvent: (type: string, listener: (msg: Record<string, unknown>) => void) => {
      if (!hub.events.has(type)) hub.events.set(type, new Set());
      hub.events.get(type)!.add(listener);
      return () => {
        hub.events.get(type)?.delete(listener);
      };
    },
    useStore: <T,>(select: (s: { features: string[] }) => T) =>
      useSyncExternalStore(subscribe, () => select({ features: hub.features })),
  };
});

function holdGate() {
  let open!: () => void;
  gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return open;
}

function setFeatures(next: string[]) {
  hub.features = next;
  hub.listeners.forEach((l) => l());
}

function emitHub(type: string, msg: Record<string, unknown>) {
  for (const listener of hub.events.get(type) ?? []) {
    listener(msg);
  }
}

let root: Root;
let hasFocusSpy: ReturnType<typeof vi.spyOn>;
let visibilityGetterSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  gate = Promise.resolve();
  hub.features = [];
  hub.events.clear();
  navigateMock.mockReset();
  loadBridge.mockClear();
  stopBridge.mockClear();
  hasFocusSpy = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  visibilityGetterSpy = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");

  vi.doMock("../../../lib/client-surface-bridge", async (original) => {
    loadBridge();
    const mod = await original<typeof import("../../../lib/client-surface-bridge")>();
    return {
      ...mod,
      startClientSurfaceBridge: (opts: Parameters<typeof mod.startClientSurfaceBridge>[0]) => {
        const stop = mod.startClientSurfaceBridge(opts);
        return () => {
          stop();
          stopBridge();
        };
      },
    };
  });

  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  document.body.replaceChildren();
  hasFocusSpy.mockRestore();
  visibilityGetterSpy.mockRestore();
  vi.doUnmock("../../../lib/client-surface-bridge");
});

describe("ClientSurfaceHost", () => {
  it("starts nothing without the feature, then starts and cleans up with it", async () => {
    await act(async () => root.render(<ClientSurfaceHost />));
    expect(loadBridge).not.toHaveBeenCalled();
    expect(hub.events.get("client_surface_command")?.size ?? 0).toBe(0);
    expect(document.querySelector("[data-testid=client-surface-preview]")).toBeNull();

    await act(async () => setFeatures(["client_surface_bridge"]));
    await vi.waitFor(() => expect(loadBridge).toHaveBeenCalledTimes(1));
    expect(hub.events.get("client_surface_command")?.size).toBe(1);

    await act(async () => setFeatures([]));
    expect(stopBridge).toHaveBeenCalledTimes(1);
    expect(hub.events.get("client_surface_command")?.size ?? 0).toBe(0);
  });

  it("defers loading the bridge until afterFirstMessages resolves", async () => {
    const open = holdGate();
    setFeatures(["client_surface_bridge"]);
    await act(async () => root.render(<ClientSurfaceHost />));
    await vi.dynamicImportSettled();
    expect(loadBridge).not.toHaveBeenCalled();
    expect(hub.events.get("client_surface_command")?.size ?? 0).toBe(0);

    await act(async () => open());
    await vi.waitFor(() => expect(loadBridge).toHaveBeenCalledTimes(1));
    expect(hub.events.get("client_surface_command")?.size).toBe(1);
  });

  it.each(["the feature turns off", "the host unmounts"])(
    "skips loading when %s before first messages",
    async (action) => {
      const open = holdGate();
      setFeatures(["client_surface_bridge"]);
      await act(async () => root.render(<ClientSurfaceHost />));
      await act(async () => {
        if (action === "the host unmounts") root.render(null);
        else setFeatures([]);
      });
      await act(async () => open());
      await vi.dynamicImportSettled();
      expect(loadBridge).not.toHaveBeenCalled();
      expect(hub.events.get("client_surface_command")?.size ?? 0).toBe(0);
    },
  );

  it("renders plain-text preview cards, navigates on open_path, and dismisses via Escape, Close, event, or TTL", async () => {
    setFeatures(["client_surface_bridge"]);
    await act(async () => root.render(<ClientSurfaceHost />));
    await vi.waitFor(() => expect(hub.events.get("client_surface_command")?.size).toBe(1));

    await act(async () => {
      emitHub("client_surface_command", {
        type: "client_surface_command",
        version: 1,
        op_id: "show-1",
        kind: "preview.show",
        preview: {
          title: "<img src=x onerror=alert(1)> Task Alpha",
          subtitle: "Waiting for owner check",
          status: "needs_you",
          badge: "Queue 1",
          slot_label: "K1",
          action_label: "View task",
          open_path: "/tasks/todo_alpha",
          ttl_ms: 4_000,
        },
      });
    });
    await vi.dynamicImportSettled();

    await vi.waitFor(() => {
      expect(document.querySelector("[data-testid=client-surface-preview]")).not.toBeNull();
    });
    const card = document.querySelector("[data-testid=client-surface-preview]")!;
    expect(card.getAttribute("data-preview-status")).toBe("needs_you");
    expect(card.querySelector("img")).toBeNull();
    expect(document.querySelector("[data-testid=client-surface-preview-title]")?.textContent).toBe(
      "<img src=x onerror=alert(1)> Task Alpha",
    );
    expect(document.querySelector("[data-testid=client-surface-preview-slot]")?.textContent).toBe("K1");
    expect(document.querySelector("[data-testid=client-surface-preview-badge]")?.textContent).toBe("Queue 1");

    // Clicking the validated open_path button navigates and dismisses.
    const openBtn = document.querySelector<HTMLButtonElement>("[data-testid=client-surface-preview-open]");
    expect(openBtn).not.toBeNull();
    await act(async () => openBtn!.click());
    expect(navigateMock).toHaveBeenCalledWith("/tasks/todo_alpha");
    expect(document.querySelector("[data-testid=client-surface-preview]")).toBeNull();

    // Escape key dismisses immediately.
    await act(async () => {
      emitHub("client_surface_command", {
        type: "client_surface_command",
        version: 1,
        op_id: "show-2",
        kind: "preview.show",
        preview: { title: "Escape check", status: "blocked" },
      });
    });
    await vi.waitFor(() => expect(document.querySelector("[data-testid=client-surface-preview]")).not.toBeNull());
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.querySelector("[data-testid=client-surface-preview]")).toBeNull();

    // Close button dismisses immediately.
    await act(async () => {
      emitHub("client_surface_command", {
        type: "client_surface_command",
        version: 1,
        op_id: "show-3",
        kind: "preview.show",
        preview: { title: "Close check", status: "offline" },
      });
    });
    await vi.waitFor(() => expect(document.querySelector("[data-testid=client-surface-preview]")).not.toBeNull());
    await act(async () => {
      document.querySelector<HTMLButtonElement>("[data-testid=client-surface-preview-close]")!.click();
    });
    expect(document.querySelector("[data-testid=client-surface-preview]")).toBeNull();

    // Explicit preview.dismiss command dismisses immediately.
    await act(async () => {
      emitHub("client_surface_command", {
        type: "client_surface_command",
        version: 1,
        op_id: "show-dismiss",
        kind: "preview.show",
        preview: { title: "Event dismiss check", status: "working" },
      });
    });
    await vi.waitFor(() => expect(document.querySelector("[data-testid=client-surface-preview]")).not.toBeNull());
    await act(async () => {
      emitHub("client_surface_command", {
        type: "client_surface_command",
        version: 1,
        op_id: "dismiss-now",
        kind: "preview.dismiss",
      });
    });
    expect(document.querySelector("[data-testid=client-surface-preview]")).toBeNull();

    // Auto-dismiss after ttl_ms.
    vi.useFakeTimers();
    await act(async () => {
      emitHub("client_surface_command", {
        type: "client_surface_command",
        version: 1,
        op_id: "show-4",
        kind: "preview.show",
        preview: { title: "TTL check", status: "unread", ttl_ms: 2_000 },
      });
    });
    expect(document.querySelector("[data-testid=client-surface-preview]")).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });
    expect(document.querySelector("[data-testid=client-surface-preview]")).toBeNull();
  });
});
