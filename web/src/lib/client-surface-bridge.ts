// Thin, domain-neutral Client Surface Bridge for Web.
// Loaded lazily off the first screen when the hub advertises `client_surface_bridge`.
import { t } from "../i18n";
import { dropToastsSaying, toast } from "../ui/atoms";
import { isTemporaryViewSession } from "./api";
import {
  CLIENT_SURFACE_BRIDGE_FEATURE,
  CLIENT_SURFACE_COMMAND_EVENT,
} from "./client-surface-loader";
import { sameManager, shownManager } from "./manager-choice";
import { navigate } from "./router";
import { SETTINGS_CATEGORY_GROUPS } from "./settings/compat-routes";
import { SUB, type Tab } from "./settings-href";
import { runShortcut } from "./shortcuts";
import { stateName } from "./state-labels";
import { getState } from "./store";
import { focusWaitingCard } from "./waiting-card-focus";

export { CLIENT_SURFACE_BRIDGE_FEATURE, CLIENT_SURFACE_COMMAND_EVENT };
export const CLIENT_SURFACE_PROTOCOL_VERSION = 1;
export const CLIENT_SURFACE_OP_RING_SIZE = 64;
export const CLIENT_SURFACE_OP_ID_MAX_LEN = 128;

export const CLIENT_SURFACE_PREVIEW_DEFAULT_TTL_MS = 4_500;
export const CLIENT_SURFACE_PREVIEW_MIN_TTL_MS = 1_000;
export const CLIENT_SURFACE_PREVIEW_MAX_TTL_MS = 15_000;
export const CLIENT_SURFACE_PREVIEW_TEXT_MAX_LEN = 360;

export const CLIENT_SURFACE_PREVIEW_LIMITS = {
  title: 120,
  subtitle: 160,
  badge: 40,
  slotLabel: 24,
  actionLabel: 40,
} as const;

export type ClientSurfaceCommandKind = "navigate" | "shortcut" | "preview.show" | "preview.dismiss";

export type ClientSurfacePreviewStatus =
  | "needs_you"
  | "blocked"
  | "working"
  | "unread"
  | "idle"
  | "unbound"
  | "offline";

export interface ClientSurfacePreviewWire {
  title: string;
  subtitle?: string;
  status?: ClientSurfacePreviewStatus;
  badge?: string;
  slot_label?: string;
  action_label?: string;
  open_path?: string;
  ttl_ms?: number;
}

export interface ClientSurfaceCommandPayload {
  type: "client_surface_command";
  version: 1;
  op_id?: string;
  kind: ClientSurfaceCommandKind;
  target_manager?: string;
  navigate?: { path: string };
  shortcut?: { id: string };
  preview?: ClientSurfacePreviewWire;
}

export interface ClientSurfacePreview {
  title: string;
  subtitle?: string;
  status?: ClientSurfacePreviewStatus;
  badge?: string;
  slotLabel?: string;
  actionLabel?: string;
  openPath?: string;
  ttlMs: number;
  seq: number;
}

export interface ClientSurfaceOpIdRing {
  admit(opId: string): boolean;
  has(opId: string): boolean;
  readonly size: number;
  clear(): void;
}

/** Strictly the 19 registered Settings v2 category IDs. */
export const ALLOWED_SETTINGS_CATEGORIES: ReadonlySet<string> = new Set<string>(
  Object.values(SETTINGS_CATEGORY_GROUPS).flat(),
);

/** Strictly the 13 read-only/navigation shortcuts from lib/shortcuts.ts. */
export const ALLOWED_SHORTCUT_IDS: ReadonlySet<string> = new Set<string>([
  "persona",
  "jump",
  "commands",
  "settings",
  "left-sidebar",
  "right-panel",
  "terminal-chat",
  "focus-input",
  "focus-card",
  "prev-tab",
  "next-tab",
  "prev-row",
  "next-row",
]);

export const ALLOWED_PREVIEW_STATUSES: ReadonlySet<ClientSurfacePreviewStatus> = new Set<ClientSurfacePreviewStatus>([
  "needs_you",
  "blocked",
  "working",
  "unread",
  "idle",
  "unbound",
  "offline",
]);

const ALLOWED_COMMAND_KINDS: ReadonlySet<ClientSurfaceCommandKind> = new Set<ClientSurfaceCommandKind>([
  "navigate",
  "shortcut",
  "preview.show",
  "preview.dismiss",
]);

const SENTINEL_ORIGIN = "https://persona.invalid";
const SAFE_SEG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SUB_SLUG_MAX_LEN = 48;
const SUB_SLUG_RE = /^[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9][a-z0-9_-]*)*$/;
const EXT_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ANCHOR_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001f\u007f-\u009f\s]/;
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/;
const ENCODED_SLASH_RE = /%(?:2f|5c)/i;
const FORBIDDEN_SCHEME_RE = /(?:javascript|data|vbscript|blob|file):/i;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Strictly validates an internal navigation path for `navigate.path` and `preview.open_path`.
 * Returns a canonical relative path on success, or `null` when rejected.
 */
export function validateClientSurfacePath(rawPath: unknown): string | null {
  if (typeof rawPath !== "string" || rawPath.length === 0 || rawPath.length > 512) {
    return null;
  }
  if (CONTROL_OR_SPACE_RE.test(rawPath)) {
    return null;
  }
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) {
    return null;
  }
  if (rawPath.includes("\\") || rawPath.includes("..")) {
    return null;
  }
  if (rawPath.endsWith("?") || rawPath.endsWith("#") || rawPath.includes("?#")) {
    return null;
  }

  const queryOrHashIndex = rawPath.search(/[?#]/);
  const rawPathname = queryOrHashIndex >= 0 ? rawPath.slice(0, queryOrHashIndex) : rawPath;
  if (ENCODED_SLASH_RE.test(rawPathname)) {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (
    decoded.includes("\\") ||
    decoded.includes("..") ||
    CONTROL_RE.test(decoded) ||
    FORBIDDEN_SCHEME_RE.test(decoded)
  ) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(rawPath, SENTINEL_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== SENTINEL_ORIGIN || url.username !== "" || url.password !== "") {
    return null;
  }
  if (!url.pathname.startsWith("/") || url.pathname.startsWith("//") || url.pathname.includes("//")) {
    return null;
  }
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
    return null;
  }

  const parts = url.pathname.slice(1).split("/");

  if (parts[0] === "s") {
    if (
      parts.length !== 3 ||
      !SAFE_SEG_RE.test(parts[1]!) ||
      !SAFE_SEG_RE.test(parts[2]!) ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      return null;
    }
    return url.pathname;
  }

  if (parts[0] === "persona") {
    const validOneSeg = parts.length === 2 && parts[1] !== "new" && SAFE_SEG_RE.test(parts[1]!);
    const validTwoSeg =
      parts.length === 3 &&
      parts[1] !== "new" &&
      parts[2] !== "new" &&
      SAFE_SEG_RE.test(parts[1]!) &&
      SAFE_SEG_RE.test(parts[2]!);
    if ((parts.length !== 1 && !validOneSeg && !validTwoSeg) || url.hash !== "") return null;
    const params = [...url.searchParams.entries()];
    if (params.length === 0) return url.pathname;
    const keys = new Set(params.map(([k]) => k));
    if (keys.size !== params.length) return null;
    const machine = url.searchParams.get("machine");
    const manager = url.searchParams.get("manager");
    if (machine !== null && (!validOneSeg || !SAFE_SEG_RE.test(machine))) return null;
    if (manager !== null && !SAFE_SEG_RE.test(manager)) return null;
    const allowedCount = (machine !== null ? 1 : 0) + (manager !== null ? 1 : 0);
    if (params.length !== allowedCount) return null;
    const out = new URLSearchParams();
    if (machine !== null) out.set("machine", machine);
    if (manager !== null) out.set("manager", manager);
    return `${url.pathname}?${out.toString()}`;
  }

  if (parts[0] === "agents" || parts[0] === "inbox") {
    if (parts.length !== 1 || url.search !== "" || url.hash !== "") return null;
    return url.pathname;
  }

  if (parts[0] === "tasks") {
    const validTasksPath =
      parts.length === 1 || (parts.length === 2 && SAFE_SEG_RE.test(parts[1]!));
    if (!validTasksPath || url.search !== "" || url.hash !== "") return null;
    return url.pathname;
  }

  if (parts[0] === "settings") {
    if (parts.length !== 1) return null;
    let hash = "";
    if (url.hash !== "") {
      const anchor = url.hash.slice(1);
      if (!ANCHOR_RE.test(anchor)) return null;
      hash = `#${anchor}`;
    }
    const params = [...url.searchParams.entries()];
    if (params.length === 0) return `/settings${hash}`;
    const keys = new Set(params.map(([k]) => k));
    if (keys.size !== params.length) return null;
    const tab = url.searchParams.get("tab");
    if (tab === null || !ALLOWED_SETTINGS_CATEGORIES.has(tab)) return null;
    if (params.length === 1) {
      return `/settings?tab=${tab}${hash}`;
    }
    if (params.length === 2) {
      const sub = url.searchParams.get("sub");
      if (sub === null || sub.length > SUB_SLUG_MAX_LEN || sub.includes("..") || !SUB_SLUG_RE.test(sub)) {
        return null;
      }
      return `/settings?tab=${tab}&sub=${sub}${hash}`;
    }
    return null;
  }

  if (parts[0] === "extension") {
    if (
      parts.length !== 3 ||
      !EXT_SLUG_RE.test(parts[1]!) ||
      !EXT_SLUG_RE.test(parts[2]!) ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      return null;
    }
    return url.pathname;
  }

  return null;
}

/**
 * Maps a validated surface path to the exact SPA route string `lib/router.ts` and `SettingsV2Shell` parse:
 * - two-segment `/persona/<mid>/<sid>` paths map to `/s/<mid>/<sid>` (or `/persona/<sid>?machine=<mid>&manager=<mgr>`
 *   when scoped to a manager);
 * - `/settings?tab=<cat>&sub=<slug>` maps `sub` to `SUB[tab] ?? "sub"` (e.g. `integrations` -> `integration`,
 *   `models` -> `purpose`, `hub` -> `page`).
 */
export function resolveClientSurfaceRoutePath(validatedPath: string): string {
  const url = new URL(validatedPath, SENTINEL_ORIGIN);
  const parts = url.pathname.slice(1).split("/");
  if (parts[0] === "persona" && parts.length === 3) {
    const mid = parts[1]!;
    const sid = parts[2]!;
    const manager = url.searchParams.get("manager");
    if (manager) {
      const q = new URLSearchParams({ machine: mid, manager });
      return `/persona/${encodeURIComponent(sid)}?${q.toString()}`;
    }
    return `/s/${encodeURIComponent(mid)}/${encodeURIComponent(sid)}`;
  }
  if (parts[0] === "settings" && parts.length === 1) {
    const tab = url.searchParams.get("tab");
    const sub = url.searchParams.get("sub");
    if (tab && sub !== null) {
      const subParam = (Object.hasOwn(SUB, tab) ? SUB[tab as Tab] : undefined) ?? "sub";
      if (subParam !== "sub") {
        const q = new URLSearchParams();
        q.set("tab", tab);
        q.set(subParam, sub);
        return `/settings?${q.toString()}${url.hash}`;
      }
    }
  }
  return validatedPath;
}

/** Validates a read-only shortcut identifier against the strict 13-entry allowlist. */
export function isAllowedClientSurfaceShortcut(id: unknown): id is string {
  return typeof id === "string" && ALLOWED_SHORTCUT_IDS.has(id);
}

/** Bounded FIFO ring for `op_id` deduplication so duplicate/replayed frames never fire twice. */
export function createOpIdRing(capacity = CLIENT_SURFACE_OP_RING_SIZE): ClientSurfaceOpIdRing {
  const seen = new Set<string>();
  return {
    admit(opId: string): boolean {
      if (seen.has(opId)) return false;
      if (seen.size >= capacity) {
        const oldest = seen.values().next().value;
        if (oldest !== undefined) seen.delete(oldest);
      }
      seen.add(opId);
      return true;
    },
    has(opId: string): boolean {
      return seen.has(opId);
    },
    get size(): number {
      return seen.size;
    },
    clear(): void {
      seen.clear();
    },
  };
}

/** UTF-16 surrogate-safe single-line text normalization and length clamping. */
export function clampSurfaceText(raw: unknown, maxChars: number): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw
    .replace(/[\t\r\n]+/g, " ")
    .replace(CONTROL_RE, "")
    .trim();
  if (!cleaned) return undefined;
  if (cleaned.length <= maxChars) return cleaned;
  let sliced = cleaned.slice(0, maxChars);
  const lastUnit = sliced.charCodeAt(sliced.length - 1);
  if (lastUnit >= 0xd800 && lastUnit <= 0xdbff) {
    sliced = sliced.slice(0, -1);
  }
  return sliced;
}

/** Validates and clamps a `preview.show` payload; drops invalid `open_path` instead of trusting it. */
export function normalizeClientSurfacePreview(raw: unknown, seq = 1): ClientSurfacePreview | null {
  if (!isPlainRecord(raw)) return null;
  const title = clampSurfaceText(raw.title, CLIENT_SURFACE_PREVIEW_LIMITS.title);
  if (!title) return null;

  const subtitle = clampSurfaceText(raw.subtitle, CLIENT_SURFACE_PREVIEW_LIMITS.subtitle);
  const badge = clampSurfaceText(raw.badge, CLIENT_SURFACE_PREVIEW_LIMITS.badge);
  const slotLabel = clampSurfaceText(raw.slot_label, CLIENT_SURFACE_PREVIEW_LIMITS.slotLabel);
  const actionLabel = clampSurfaceText(raw.action_label, CLIENT_SURFACE_PREVIEW_LIMITS.actionLabel);
  const status =
    typeof raw.status === "string" && ALLOWED_PREVIEW_STATUSES.has(raw.status as ClientSurfacePreviewStatus)
      ? (raw.status as ClientSurfacePreviewStatus)
      : undefined;
  const openPath =
    typeof raw.open_path === "string" ? (validateClientSurfacePath(raw.open_path) ?? undefined) : undefined;
  const ttlMs =
    typeof raw.ttl_ms === "number" && Number.isFinite(raw.ttl_ms)
      ? Math.min(
          CLIENT_SURFACE_PREVIEW_MAX_TTL_MS,
          Math.max(CLIENT_SURFACE_PREVIEW_MIN_TTL_MS, Math.round(raw.ttl_ms)),
        )
      : CLIENT_SURFACE_PREVIEW_DEFAULT_TTL_MS;

  return {
    title,
    ...(subtitle !== undefined ? { subtitle } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(badge !== undefined ? { badge } : {}),
    ...(slotLabel !== undefined ? { slotLabel } : {}),
    ...(actionLabel !== undefined ? { actionLabel } : {}),
    ...(openPath !== undefined ? { openPath } : {}),
    ttlMs,
    seq,
  };
}

/** Localized status label reusing `stateName` for shared agent states and `client-surface` for surface-only statuses. */
export function clientSurfacePreviewStatusLabel(status: ClientSurfacePreviewStatus): string {
  switch (status) {
    case "needs_you":
      return stateName("needs_you");
    case "blocked":
      return t("client-surface.status_blocked");
    case "working":
      return stateName("working");
    case "unread":
      return stateName("unread");
    case "idle":
      return stateName("idle");
    case "unbound":
      return t("client-surface.status_unbound");
    case "offline":
      return stateName("offline");
  }
}

/** Builds a clean single-line plain-text preview line for native `toast()` presentation. */
export function formatClientSurfacePreviewText(preview: ClientSurfacePreview): string {
  const prefixParts: string[] = [];
  if (preview.slotLabel) prefixParts.push(preview.slotLabel);
  if (preview.status) prefixParts.push(clientSurfacePreviewStatusLabel(preview.status));
  const prefix = prefixParts.length > 0 ? `[${prefixParts.join(" · ")}] ` : "";
  const subtitle = preview.subtitle ? ` — ${preview.subtitle}` : "";
  const badge = preview.badge ? ` (${preview.badge})` : "";
  return clampSurfaceText(`${prefix}${preview.title}${subtitle}${badge}`, CLIENT_SURFACE_PREVIEW_TEXT_MAX_LEN) ?? preview.title;
}

export interface ClientSurfaceToastPresenterOptions {
  showToast?: (text: string, tone: "info" | "error") => void;
  dismissToast?: (text: string) => void;
}

export interface ClientSurfaceToastPresenter {
  show(preview: ClientSurfacePreview): void;
  dismiss(): void;
  readonly activeText: string | null;
}

/**
 * Presents `preview.show` and `preview.dismiss` as passive plain-text status toasts
 * via Persona's native `toast` and `dropToastsSaying` stack with bounded `ttlMs` cleanup.
 */
export function createClientSurfaceToastPresenter(
  opts?: ClientSurfaceToastPresenterOptions,
): ClientSurfaceToastPresenter {
  const showToast = opts?.showToast ?? ((text: string, tone: "info" | "error") => toast(text, tone));
  const dismissToast = opts?.dismissToast ?? dropToastsSaying;

  let activePreviewText: string | null = null;
  let activePreviewTone: "info" | "error" | null = null;
  let activePreviewToken = 0;
  let ttlTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTtlTimer = (): void => {
    if (ttlTimer !== null) {
      clearTimeout(ttlTimer);
      ttlTimer = null;
    }
  };

  return {
    show(preview: ClientSurfacePreview): void {
      clearTtlTimer();
      const text = formatClientSurfacePreviewText(preview);
      const tone: "info" | "error" = preview.status === "blocked" ? "error" : "info";

      if (activePreviewText !== null && (activePreviewText !== text || activePreviewTone !== tone)) {
        dismissToast(activePreviewText);
      }

      const token = ++activePreviewToken;
      activePreviewText = text;
      activePreviewTone = tone;
      showToast(text, tone);

      ttlTimer = setTimeout(() => {
        if (activePreviewToken !== token) return;
        ttlTimer = null;
        const current = activePreviewText;
        activePreviewText = null;
        activePreviewTone = null;
        if (current !== null) dismissToast(current);
      }, preview.ttlMs);
    },
    dismiss(): void {
      clearTtlTimer();
      if (activePreviewText !== null) {
        const prev = activePreviewText;
        activePreviewToken += 1;
        activePreviewText = null;
        activePreviewTone = null;
        dismissToast(prev);
      }
    },
    get activeText(): string | null {
      return activePreviewText;
    },
  };
}

export interface ClientSurfaceDocLike {
  readonly visibilityState: DocumentVisibilityState | string;
  hasFocus(): boolean;
}

export interface ClientSurfaceReceiverOptions {
  onPreview?: (preview: ClientSurfacePreview | null) => void;
  showPreview?: (preview: ClientSurfacePreview) => void;
  dismissPreview?: () => void;
  showToast?: (text: string, tone: "info" | "error") => void;
  dismissToast?: (text: string) => void;
  doc?: ClientSurfaceDocLike;
  isTemporarySession?: () => boolean;
  isReadOnlySession?: () => boolean;
  currentManager?: () => string;
  navigateTo?: (path: string) => void;
  dispatchShortcut?: (id: string) => boolean;
  focusFirstWaitingCard?: () => boolean;
}

export interface StartClientSurfaceBridgeOptions extends ClientSurfaceReceiverOptions {
  onHub: (type: string, listener: (msg: Record<string, unknown>) => void) => () => void;
}

export interface ClientSurfaceReceiverHandle {
  receive(msg: unknown): boolean;
  reset(): void;
}

/** Builds a stateful command receiver with focus/session/manager guards, payload validation, and `op_id` ring. */
export function createClientSurfaceCommandReceiver(
  opts: ClientSurfaceReceiverOptions = {},
): ClientSurfaceReceiverHandle {
  const doc = opts.doc ?? document;
  const isTemporary = opts.isTemporarySession ?? isTemporaryViewSession;
  const isReadOnly = opts.isReadOnlySession ?? (() => getState().readOnlySession);
  const activeManager = opts.currentManager ?? shownManager;
  const navigateTo = opts.navigateTo ?? ((path: string) => navigate(resolveClientSurfaceRoutePath(path)));
  const toastPresenter =
    !opts.onPreview && (!opts.showPreview || !opts.dismissPreview)
      ? createClientSurfaceToastPresenter({
          showToast: opts.showToast,
          dismissToast: opts.dismissToast,
        })
      : null;
  const showPreview =
    opts.showPreview ??
    (opts.onPreview
      ? (preview: ClientSurfacePreview) => opts.onPreview!(preview)
      : (preview: ClientSurfacePreview) => toastPresenter!.show(preview));
  const dismissPreview =
    opts.dismissPreview ??
    (opts.onPreview ? () => opts.onPreview!(null) : () => toastPresenter!.dismiss());
  const dispatchShortcut = opts.dispatchShortcut ?? ((id: string) => runShortcut(id));
  const focusCard = opts.focusFirstWaitingCard ?? focusWaitingCard;
  const opRing = createOpIdRing(CLIENT_SURFACE_OP_RING_SIZE);
  let previewSeq = 0;

  return {
    receive(msg: unknown): boolean {
      if (!isPlainRecord(msg)) return false;
      if (msg.type !== CLIENT_SURFACE_COMMAND_EVENT || msg.version !== CLIENT_SURFACE_PROTOCOL_VERSION) {
        return false;
      }
      if (typeof msg.kind !== "string" || !ALLOWED_COMMAND_KINDS.has(msg.kind as ClientSurfaceCommandKind)) {
        return false;
      }
      if (
        msg.op_id !== undefined &&
        (typeof msg.op_id !== "string" || msg.op_id.length > CLIENT_SURFACE_OP_ID_MAX_LEN)
      ) {
        return false;
      }
      if (msg.target_manager !== undefined && typeof msg.target_manager !== "string") {
        return false;
      }

      // Focused-tab-only and full authenticated session gate (blocks temporary view links and readOnlySession).
      if (doc.visibilityState !== "visible" || !doc.hasFocus() || isTemporary() || isReadOnly()) {
        return false;
      }

      const targetManager = typeof msg.target_manager === "string" ? msg.target_manager.trim() : "";
      if (targetManager && !sameManager(targetManager, activeManager())) {
        return false;
      }

      const admitOp = (): boolean => {
        if (typeof msg.op_id === "string" && msg.op_id.length > 0) {
          return opRing.admit(msg.op_id);
        }
        return true;
      };

      switch (msg.kind as ClientSurfaceCommandKind) {
        case "navigate": {
          if (!isPlainRecord(msg.navigate)) return false;
          const safePath = validateClientSurfacePath(msg.navigate.path);
          if (!safePath) return false;
          if (!admitOp()) return false;
          navigateTo(safePath);
          return true;
        }
        case "shortcut": {
          if (!isPlainRecord(msg.shortcut) || !isAllowedClientSurfaceShortcut(msg.shortcut.id)) {
            return false;
          }
          if (!admitOp()) return false;
          const id = msg.shortcut.id;
          const ran = dispatchShortcut(id);
          if (!ran && id === "focus-card") {
            return focusCard();
          }
          return ran;
        }
        case "preview.show": {
          const normalized = normalizeClientSurfacePreview(msg.preview, previewSeq + 1);
          if (!normalized) return false;
          if (!admitOp()) return false;
          previewSeq = normalized.seq;
          showPreview(normalized);
          return true;
        }
        case "preview.dismiss": {
          if (msg.preview !== undefined && !isPlainRecord(msg.preview)) return false;
          if (!admitOp()) return false;
          dismissPreview();
          return true;
        }
      }
    },
    reset(): void {
      toastPresenter?.dismiss();
      opRing.clear();
    },
  };
}

let defaultReceiver: ClientSurfaceReceiverHandle | null = null;

/** Lazy-loaded command receiver invoked from `app-after-render.ts` when `client_surface_bridge` is active. */
export function receiveClientSurfaceCommand(msg: unknown): boolean {
  defaultReceiver ??= createClientSurfaceCommandReceiver();
  return defaultReceiver.receive(msg);
}

/** Attaches the domain-neutral WebSocket command listener and returns its cleanup function. */
export function startClientSurfaceBridge(opts: StartClientSurfaceBridgeOptions): () => void {
  const receiver = createClientSurfaceCommandReceiver(opts);
  let stopped = false;

  const offHub = opts.onHub(CLIENT_SURFACE_COMMAND_EVENT, (msg) => {
    if (!stopped) receiver.receive(msg);
  });

  return () => {
    stopped = true;
    receiver.reset();
    offHub();
  };
}
