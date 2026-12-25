// Codex Micro — Offline 1:1 v3 Settings & 4x4 Hardware Workbench
// Pure DOM construction, zero external dependencies, strict synchronous click-gesture execution.

import {
  copyText,
  createRefreshCoordinator,
  invokeAction,
  queryWorkbenchState,
  subscribeInvalidate,
  subscribeTheme,
} from "./bridge.js";
import {
  cleanFirmwareVersion,
  createI18n,
  detectBrowserLocale,
  formatActionShortLabel,
  formatFriendlyDeviceError,
  htmlLangForLocale,
} from "./i18n.js";
import { createIcon } from "./icons.js";

export const CONVERSATION_KEYS = Object.freeze(["AG00", "AG01", "AG02", "AG03", "AG04", "AG05"]);
export const ROW3_ACTION_KEYS = Object.freeze(["ACT06", "ACT07", "ACT08", "ACT09"]);
export const ROTARY_KEYS = Object.freeze(["ENC_CCW", "ENC_CLK", "ENC_CW"]);
export const PULSE_KEYS = new Set(["ENC_CCW", "ENC_CW"]);
export const OFFICIAL_FIRMWARES = new Set(["0.4.1", "0.6.1", "0.6.3"]);
export const LEGEND_STATUSES = Object.freeze(["needs_you", "blocked", "working", "unread", "idle"]);

const CONV_DEFAULT_LIMIT = 5;
const TEST_LED_BLUE = [37, 99, 235];
const TEST_LED_DURATION_MS = 900;

const ACTION_KEY_ICONS = {
  ACT06: "bolt",
  ACT07: "circleCheck",
  ACT08: "circleX",
  ACT09: "split",
  ACT10: "mic",
  ACT11: "squarePen",
  ACT12: "squareTerminal",
  ENC_CCW: "rotateCcw",
  ENC_CLK: "circle",
  ENC_CW: "rotateCw",
  JOYSTICK: "joystick",
};

const STATUS_RGB_TRIPLETS = Object.freeze({
  needs_you: "230 138 0",
  blocked: "220 38 38",
  working: "37 99 235",
  unread: "16 163 127",
  idle: "var(--micro-st-idle)",
});

export function slotIndexForKey(keyCode) {
  return CONVERSATION_KEYS.indexOf(keyCode);
}

export function statusIsLit(status) {
  return (
    status === "needs_you" ||
    status === "blocked" ||
    status === "working" ||
    status === "unread" ||
    status === "idle"
  );
}

export function glowTripletForStatus(status) {
  return STATUS_RGB_TRIPLETS[status] || "var(--micro-st-idle)";
}

export function isOfficialNonReplica(device) {
  if (!device || device.is_replica) return false;
  const ver = String(device.firmware_version || "").trim();
  return OFFICIAL_FIRMWARES.has(ver);
}

export function findKeyEntry(snapshot, keyCode) {
  const list = Array.isArray(snapshot?.keys) ? snapshot.keys : [];
  return list.find((item) => item && item.key === keyCode) || null;
}

export function cloneActionSpec(spec) {
  if (!spec || typeof spec !== "object" || !spec.action) {
    return { action: "" };
  }
  const out = { action: String(spec.action).trim() };
  if (typeof spec.slot === "number" && spec.slot >= 0 && spec.slot < 6) {
    out.slot = spec.slot;
  }
  if (typeof spec.target === "string" && spec.target.trim()) {
    out.target = spec.target.trim();
  }
  return out;
}

export function cloneBinding(binding) {
  return {
    tap: cloneActionSpec(binding?.tap),
    double: cloneActionSpec(binding?.double),
    hold: cloneActionSpec(binding?.hold),
  };
}

export function hasCustomAct11Binding(binding) {
  if (!binding || typeof binding !== "object") return false;
  const tap = String(binding.tap?.action || "").trim();
  const dbl = String(binding.double?.action || "").trim();
  const hold = String(binding.hold?.action || "").trim();
  if (!tap && !dbl && !hold) return false;
  if (
    tap === "page.right_panel" &&
    !dbl &&
    hold === "page.left_sidebar" &&
    !binding.tap?.target &&
    !binding.hold?.target
  ) {
    return false;
  }
  if (tap === "page.right_panel" && !dbl && !hold && !binding.tap?.target) {
    return false;
  }
  return true;
}

export function shouldSpanVoiceKey2U(snapshot, selectedKey = "") {
  if (!isOfficialNonReplica(snapshot?.device)) return false;
  if (selectedKey === "ACT11") return false;
  const act11 = findKeyEntry(snapshot, "ACT11");
  return !hasCustomAct11Binding(act11?.binding);
}

export function normalizeSpecForSave(spec, catalogById, defaultSlot = 0) {
  const act = String(spec?.action || "").trim();
  if (!act) return null;
  const meta = catalogById.get(act);
  const out = { action: act };
  if (meta?.needs_slot) {
    const s = typeof spec?.slot === "number" && spec.slot >= 0 && spec.slot < 6 ? spec.slot : defaultSlot;
    out.slot = s;
  }
  if (meta?.needs_target) {
    const t = typeof spec?.target === "string" && spec.target.trim() ? spec.target.trim() : "general";
    out.target = t;
  }
  return out;
}

export function buildSaveBindingPayload(keyCode, draftBinding, safeActions = []) {
  const catalogById = new Map((safeActions || []).map((a) => [a.id, a]));
  const slotIdx = slotIndexForKey(keyCode);
  const defaultSlot = slotIdx >= 0 ? slotIdx : 0;
  const binding = {};
  const tap = normalizeSpecForSave(draftBinding?.tap, catalogById, defaultSlot);
  if (tap) binding.tap = tap;
  if (!PULSE_KEYS.has(keyCode)) {
    const dbl = normalizeSpecForSave(draftBinding?.double, catalogById, defaultSlot);
    const hold = normalizeSpecForSave(draftBinding?.hold, catalogById, defaultSlot);
    if (dbl) binding.double = dbl;
    if (hold) binding.hold = hold;
  }
  return { key: keyCode, binding };
}

export function bindingsSemanticallyEqual(keyCode, a, b, safeActions = []) {
  const pa = buildSaveBindingPayload(keyCode, a, safeActions);
  const pb = buildSaveBindingPayload(keyCode, b, safeActions);
  return JSON.stringify(pa.binding) === JSON.stringify(pb.binding);
}

export function translateErrorWithCatalog(err, s, fallbackKey = "errGeneric") {
  const code = String(err?.code || "").trim();
  if (code === "no_machine_selected") return s.errNoMachine;
  if (code === "forbidden_action") return s.errForbiddenAction;
  if (code === "nothing_to_undo") return s.errNothingToUndo;
  if (code === "calibration_inactive") return s.errCalibrationInactive || s[fallbackKey] || s.errGeneric;
  if (code === "invalid_params" && fallbackKey === "errInvalidImport") return s.errInvalidImport;
  // Map all generic host declines ("Request declined", "denied", "User gesture required", "Bridge...", etc.)
  // and unknown/empty error codes to localized copy without leaking English technical text.
  return s[fallbackKey] || s.errGeneric;
}

/* =========================================================
   Interactive Pure-DOM Runtime State
   ========================================================= */

const uiState = {
  loading: true,
  loadError: false,
  snapshot: null,
  pendingSnapshot: null,
  isDraggingRange: false,
  isPointerDown: false,
  selectedKey: "AG00",
  activeSection: "sec-device",
  deviceMenuOpen: false,
  dismissedNoticeKey: "",
  convSearch: "",
  showAllConvs: false,
  slotGesturesExpanded: false,
  draftKey: "",
  draftBinding: null,
  brightnessDraft: null,
  busyAction: "",
  modal: null,
  theme: { dark: true, vars: {} },
};

let toastHideTimer = null;
let copyResetTimer = null;
let pendingFlushTimer = null;
let pointerReleaseTimer = null;
let refreshCoord = null;

function activeWin() {
  return typeof window !== "undefined" ? window : null;
}

function activeDoc() {
  return typeof document !== "undefined" ? document : null;
}

function activeNav() {
  return typeof navigator !== "undefined" ? navigator : null;
}

function currentLocale() {
  return uiState.snapshot?.locale || detectBrowserLocale(activeNav());
}

function i18n() {
  return createI18n(currentLocale());
}

function el(tag, className, text) {
  const node = activeDoc().createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function btn(
  className,
  label,
  onClick,
  { icon = "", iconSize = 14, disabled = false, pressed, ariaLabel, testId, title } = {}
) {
  const node = el("button", className);
  node.type = "button";
  node.disabled = Boolean(disabled);
  if (pressed !== undefined) {
    node.setAttribute("aria-pressed", pressed ? "true" : "false");
  }
  if (ariaLabel) {
    node.setAttribute("aria-label", ariaLabel);
  }
  if (title) {
    node.title = title;
  }
  if (testId) {
    node.dataset.testid = testId;
  }
  if (icon) {
    node.appendChild(createIcon(icon, iconSize));
  }
  if (label) {
    const span = el("span", "", label);
    span.dataset.btnLabel = "1";
    node.appendChild(span);
  }
  if (typeof onClick === "function") {
    node.addEventListener("click", onClick);
  }
  return node;
}

function showToast(message, isError = false) {
  const doc = activeDoc();
  const toastRoot = doc?.getElementById("toast-root");
  if (!toastRoot || !message) return;
  toastRoot.replaceChildren();
  const pill = el("div", isError ? "micro-toast-pill is-error" : "micro-toast-pill");
  pill.appendChild(createIcon(isError ? "alert" : "check", 14));
  pill.appendChild(el("span", "", message));
  toastRoot.appendChild(pill);
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => pill.classList.add("is-visible"));
  } else {
    pill.classList.add("is-visible");
  }
  if (toastHideTimer) clearTimeout(toastHideTimer);
  toastHideTimer = setTimeout(() => {
    pill.classList.remove("is-visible");
  }, 2600);
}

function translateRpcError(err, fallbackKey = "errGeneric") {
  return translateErrorWithCatalog(err, i18n(), fallbackKey);
}

function scheduleMacrotask(fn) {
  const win = activeWin();
  if (win && typeof win.setTimeout === "function") {
    return win.setTimeout(fn, 0);
  }
  return setTimeout(fn, 0);
}

function cancelMacrotask(timerId) {
  if (timerId === null) return;
  const win = activeWin();
  if (win && typeof win.clearTimeout === "function") {
    win.clearTimeout(timerId);
    return;
  }
  clearTimeout(timerId);
}

function isUserInteractingWithFormControl() {
  if (uiState.isDraggingRange || uiState.isPointerDown) return true;
  const doc = activeDoc();
  if (!doc) return false;
  const active = doc.activeElement;
  if (!active || active === doc.body) return false;
  const appRoot = doc.getElementById("app");
  if (!appRoot || typeof appRoot.contains !== "function" || !appRoot.contains(active)) {
    return false;
  }
  const tag = String(active.tagName || "").toUpperCase();
  if (tag === "SELECT" || tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    return String(active.type || "").toLowerCase() !== "range";
  }
  return false;
}

function flushPendingSnapshotIfIdle() {
  if (!uiState.pendingSnapshot) return;
  if (uiState.busyAction) return;
  if (isUserInteractingWithFormControl()) return;
  const next = uiState.pendingSnapshot;
  uiState.pendingSnapshot = null;
  applyIncomingState(next);
}

function scheduleDeferredFlush() {
  if (pendingFlushTimer !== null) {
    cancelMacrotask(pendingFlushTimer);
  }
  pendingFlushTimer = scheduleMacrotask(() => {
    pendingFlushTimer = null;
    flushPendingSnapshotIfIdle();
  });
}

function scheduleInteractionRelease() {
  if (pointerReleaseTimer !== null) {
    cancelMacrotask(pointerReleaseTimer);
  }
  pointerReleaseTimer = scheduleMacrotask(() => {
    pointerReleaseTimer = null;
    uiState.isPointerDown = false;
    uiState.isDraggingRange = false;
    flushPendingSnapshotIfIdle();
  });
}

function handleBackgroundSnapshot(snapshot) {
  if (isUserInteractingWithFormControl()) {
    uiState.pendingSnapshot = snapshot;
    return;
  }
  uiState.pendingSnapshot = null;
  applyIncomingState(snapshot);
}

function ensureDraftForSelection() {
  const snap = uiState.snapshot;
  if (!snap || uiState.selectedKey === "JOYSTICK") {
    uiState.draftKey = "";
    uiState.draftBinding = null;
    return;
  }
  if (uiState.draftKey !== uiState.selectedKey || !uiState.draftBinding) {
    const entry = findKeyEntry(snap, uiState.selectedKey);
    uiState.draftKey = uiState.selectedKey;
    uiState.draftBinding = cloneBinding(entry?.binding);
  }
}

function resetDraftToSaved() {
  const entry = findKeyEntry(uiState.snapshot, uiState.selectedKey);
  uiState.draftKey = uiState.selectedKey;
  uiState.draftBinding = cloneBinding(entry?.binding);
}

function selectTarget(keyCode) {
  if (uiState.selectedKey !== keyCode) {
    const prevWasSlot = slotIndexForKey(uiState.selectedKey) >= 0;
    const nextIsSlot = slotIndexForKey(keyCode) >= 0;
    uiState.selectedKey = keyCode;
    uiState.draftKey = "";
    uiState.draftBinding = null;
    if (!prevWasSlot || !nextIsSlot) {
      uiState.convSearch = "";
      uiState.showAllConvs = false;
    }
    if (nextIsSlot) {
      const slotIdx = slotIndexForKey(keyCode);
      const sl = uiState.snapshot?.slots?.[slotIdx];
      if (sl?.mode === "custom") {
        uiState.slotGesturesExpanded = true;
      }
    }
  }
  ensureDraftForSelection();
  renderAll();
}

function applyIncomingState(snapshot) {
  const doc = activeDoc();
  const prevKey = uiState.selectedKey;
  const savedEntryBefore = findKeyEntry(uiState.snapshot, prevKey);
  const hadDirtyDraft =
    uiState.draftKey === prevKey &&
    uiState.draftBinding &&
    savedEntryBefore &&
    !bindingsSemanticallyEqual(prevKey, uiState.draftBinding, savedEntryBefore.binding, uiState.snapshot?.safe_actions);

  uiState.snapshot = snapshot;
  uiState.loading = false;
  uiState.loadError = false;

  const locale = currentLocale();
  if (doc) {
    doc.title = createI18n(locale).appTitle;
    if (doc.documentElement) {
      doc.documentElement.lang = htmlLangForLocale(locale);
    }
  }

  if (uiState.selectedKey === "ACT11" && shouldSpanVoiceKey2U(snapshot, "")) {
    uiState.selectedKey = "ACT10";
    uiState.draftKey = "";
    uiState.draftBinding = null;
  }

  if (!hadDirtyDraft) {
    uiState.draftKey = "";
    uiState.draftBinding = null;
  }
  ensureDraftForSelection();
  renderAll();
}

async function refreshWorkbench({ force = false } = {}) {
  if (!refreshCoord) return;
  try {
    await refreshCoord.runNow(
      (snap) => {
        if (force) {
          uiState.pendingSnapshot = null;
          applyIncomingState(snap);
        } else {
          handleBackgroundSnapshot(snap);
        }
      },
      () => {
        if (!uiState.snapshot) {
          uiState.loading = false;
          uiState.loadError = true;
          renderAll();
        }
      }
    );
  } catch {
    // Error handled inside onError callback.
  }
}

// IMPORTANT [P0-1]: invokeAction MUST run synchronously on the VERY FIRST line
// BEFORE mutating busyAction or calling renderAll() so clickEventPhase > 0 holds.
async function runMutation(
  actionName,
  params,
  { successToastKey = "", clearDraft = false, silent = false, fallbackErrKey = "errGeneric", beforeRender = null } = {}
) {
  const actionPromise = invokeAction(actionName, params, activeWin());
  if (typeof beforeRender === "function") {
    beforeRender();
  }
  uiState.deviceMenuOpen = false;
  uiState.busyAction = actionName;
  renderAll();
  try {
    const res = await actionPromise;
    if (clearDraft) {
      uiState.draftKey = "";
      uiState.draftBinding = null;
    }
    await refreshWorkbench({ force: true });
    const s = i18n();
    const fallbackToast = successToastKey ? s[successToastKey] || "" : "";
    const toastMsg = res?.toast || fallbackToast;
    if (!silent && toastMsg) {
      showToast(toastMsg, false);
    }
    return { ok: true, res };
  } catch (err) {
    if (!silent) {
      showToast(translateRpcError(err, fallbackErrKey), true);
    }
    return { ok: false, err };
  } finally {
    uiState.busyAction = "";
    renderAll();
    if (uiState.pendingSnapshot) {
      scheduleDeferredFlush();
    }
  }
}

/* =========================================================
   Synchronous Click-Gesture Action Handlers (All 16 RPCs)
   ========================================================= */

function handleReconnect() {
  return runMutation("reconnect_device", {}, {
    successToastKey: "toastReconnectSent",
    beforeRender: () => {
      uiState.dismissedNoticeKey = "";
    },
  });
}

function handleOpenPrivacySettings() {
  return runMutation("open_privacy_settings", {}, {
    successToastKey: "toastPrivacyOpened",
  });
}

function handleToggleLightsEnabled() {
  const next = !Boolean(uiState.snapshot?.lights?.enabled);
  return runMutation("set_lights_config", { enabled: next }, { successToastKey: "toastLightsUpdated" });
}

function handleToggleAutoFill() {
  const next = !Boolean(uiState.snapshot?.auto_fill_slots);
  return runMutation("set_lights_config", { auto_fill_slots: next }, { successToastKey: "toastLightsUpdated" });
}

function commitBrightnessNow(rawVal) {
  const clamped = Math.max(10, Math.min(100, Math.round(Number(rawVal) || 80)));
  const saved = Number(uiState.snapshot?.lights?.brightness) || 80;
  if (clamped === saved) {
    if (uiState.brightnessDraft !== null) {
      uiState.brightnessDraft = null;
      renderAll();
    }
    return Promise.resolve({ ok: true, noop: true });
  }
  return runMutation(
    "set_lights_config",
    { brightness: clamped },
    {
      successToastKey: "toastLightsUpdated",
      beforeRender: () => {
        uiState.brightnessDraft = null;
      },
    }
  );
}

function handlePresetSwitch(preset) {
  if (preset !== "conversations" && preset !== "navigation") {
    return Promise.resolve({ ok: false });
  }
  return runMutation("apply_preset", { preset }, { successToastKey: "toastPresetApplied", clearDraft: true });
}

function handleUndo() {
  if (!uiState.snapshot?.can_undo) return Promise.resolve({ ok: false });
  return runMutation("undo_keymap", {}, {
    successToastKey: "toastUndone",
    clearDraft: true,
    beforeRender: () => {
      uiState.deviceMenuOpen = false;
    },
  });
}

function handleStartCalibration(scrollToKeys = false) {
  return runMutation("start_calibration", {}, {
    beforeRender: () => {
      uiState.deviceMenuOpen = false;
      if (scrollToKeys) {
        const doc = activeDoc();
        const sec = doc?.getElementById("sec-keys");
        if (sec && typeof sec.scrollIntoView === "function") {
          sec.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
    },
  });
}

async function handleAdvanceCalibration(logicalSlot) {
  const out = await runMutation(
    "advance_calibration",
    { logical_slot: logicalSlot },
    {
      silent: true,
      beforeRender: () => {
        uiState.selectedKey = CONVERSATION_KEYS[logicalSlot] || "AG00";
      },
    }
  );
  const s = i18n();
  if (out.ok) {
    const cal = out.res?.data?.calibration;
    if (out.res?.data?.lights_verified || (cal && !cal.active)) {
      showToast(s.toastCalibrationDone, false);
    } else {
      const done = Number(cal?.completed_steps) || 1;
      showToast(s.toastCalibrationStep(done), false);
    }
  } else {
    showToast(translateRpcError(out.err), true);
  }
  return out;
}

function handleRetryCalibrationStep(stepIdx) {
  const params = typeof stepIdx === "number" && stepIdx >= 0 && stepIdx < 6 ? { step: stepIdx } : {};
  return runMutation("retry_calibration_step", params, { successToastKey: "toastCalibrationRetried" });
}

function handleCancelCalibration() {
  return runMutation("cancel_calibration", {}, { successToastKey: "toastCalibrationCancelled" });
}

function handleAssignSlot(slotIdx, sessionOrNull) {
  const payload = sessionOrNull
    ? {
        slot: slotIdx,
        machine_id: String(sessionOrNull.machine_id || "").trim(),
        session_id: String(sessionOrNull.session_id || "").trim(),
        title: String(sessionOrNull.title || sessionOrNull.session_id || "").trim(),
        pinned: true,
      }
    : {
        slot: slotIdx,
        machine_id: "",
        session_id: "",
        title: "",
        pinned: false,
      };
  if (sessionOrNull && (!payload.machine_id || !payload.session_id)) {
    return Promise.resolve({ ok: false });
  }
  return runMutation("assign_slot", payload, {
    successToastKey: "toastSlotAssigned",
    beforeRender: () => {
      if (sessionOrNull) uiState.convSearch = "";
    },
  });
}

function handleClearAllBindings() {
  const slots = Array.isArray(uiState.snapshot?.slots) ? uiState.snapshot.slots : [];
  if (!slots.some((sl) => Boolean(sl?.pinned))) return Promise.resolve({ ok: false });
  return runMutation("assign_slot", { clear_all: true }, { successToastKey: "toastSlotsCleared" });
}

function handleSetSlotMode(slotIdx, mode) {
  if (mode !== "preview_open" && mode !== "direct_open") return Promise.resolve({ ok: false });
  return runMutation("set_slot_mode", { slot: slotIdx, mode }, { successToastKey: "toastSlotModeSaved", clearDraft: true });
}

function handleApplyAllSlotMode(mode) {
  if (mode !== "preview_open" && mode !== "direct_open") return Promise.resolve({ ok: false });
  return runMutation("apply_all_slot_mode", { mode }, { successToastKey: "toastAllSlotModeSaved", clearDraft: true });
}

async function handleTestKeyLight(slotIdx) {
  const snap = uiState.snapshot;
  if (!snap?.device?.connected) return { ok: false };
  const map = snap.lights?.led_map;
  const ledId =
    Array.isArray(map) && typeof map[slotIdx] === "number" && map[slotIdx] >= 0 && map[slotIdx] < 6
      ? map[slotIdx]
      : slotIdx;

  const actionPromise = invokeAction(
    "test_led",
    {
      led_id: ledId,
      color: TEST_LED_BLUE,
      duration_ms: TEST_LED_DURATION_MS,
    },
    activeWin()
  );
  uiState.busyAction = "test_led";
  renderAll();
  try {
    const res = await actionPromise;
    const s = i18n();
    if (res?.data && res.data.ok === false) {
      showToast(s.toastTestLedFail, true);
    } else {
      showToast(res?.toast || s.toastTestLedOk, false);
    }
    return { ok: true, res };
  } catch (err) {
    showToast(translateRpcError(err), true);
    return { ok: false, err };
  } finally {
    uiState.busyAction = "";
    renderAll();
    if (uiState.pendingSnapshot) {
      scheduleDeferredFlush();
    }
  }
}

function handleSaveBinding() {
  const snap = uiState.snapshot;
  if (!snap || !uiState.draftBinding || uiState.selectedKey === "JOYSTICK") {
    return Promise.resolve({ ok: false });
  }
  const payload = buildSaveBindingPayload(uiState.selectedKey, uiState.draftBinding, snap.safe_actions);
  return runMutation("save_binding", payload, { successToastKey: "toastBindingSaved", clearDraft: true });
}

function closeModal() {
  if (copyResetTimer !== null) {
    clearTimeout(copyResetTimer);
    copyResetTimer = null;
  }
  uiState.modal = null;
  renderModal();
}

async function finishExportKeymapLoad(actionPromise) {
  try {
    const res = await actionPromise;
    const jsonText = typeof res?.data?.keymap_json === "string" ? res.data.keymap_json : "";
    if (uiState.modal) {
      uiState.modal.text = jsonText;
      uiState.modal.loading = false;
      renderModal();
    }
    return { ok: true, res };
  } catch (err) {
    if (uiState.modal) {
      uiState.modal.loading = false;
      uiState.modal.error = translateRpcError(err);
      renderModal();
    }
    return { ok: false, err };
  }
}

async function openImportExportModal() {
  const actionPromise = invokeAction("export_keymap", {}, activeWin());
  if (copyResetTimer !== null) {
    clearTimeout(copyResetTimer);
    copyResetTimer = null;
  }
  uiState.deviceMenuOpen = false;
  uiState.modal = {
    kind: "import_export",
    text: "",
    error: "",
    copied: false,
    loading: true,
  };
  renderAll();
  renderModal();
  return finishExportKeymapLoad(actionPromise);
}

async function reloadExportedKeymap() {
  if (!uiState.modal) return { ok: false };
  const actionPromise = invokeAction("export_keymap", {}, activeWin());
  uiState.modal.loading = true;
  uiState.modal.error = "";
  renderModal();
  return finishExportKeymapLoad(actionPromise);
}

async function handleCopyExportJson(copyBtnNode, errorNode) {
  if (!uiState.modal) return;
  const s = i18n();
  const res = await copyText(uiState.modal.text || "", activeWin(), activeNav());
  if (!uiState.modal) return;
  if (res.ok) {
    uiState.modal.copied = true;
    const labelSpan = copyBtnNode?.querySelector?.("[data-btn-label='1']") || copyBtnNode;
    if (labelSpan) labelSpan.textContent = s.btnCopiedJson;
    if (errorNode) errorNode.hidden = true;
    showToast(s.toastCopied, false);
    if (copyResetTimer !== null) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      copyResetTimer = null;
      if (uiState.modal) {
        uiState.modal.copied = false;
        if (labelSpan && labelSpan.isConnected !== false) {
          labelSpan.textContent = i18n().btnCopyJson;
        }
      }
    }, 1600);
  } else {
    uiState.modal.error = s.errGeneric;
    if (errorNode) {
      errorNode.textContent = uiState.modal.error;
      errorNode.hidden = false;
    }
  }
}

async function handleApplyImportedJson() {
  if (!uiState.modal) return { ok: false };
  const raw = String(uiState.modal.text || "").trim();
  if (!raw) {
    uiState.modal.error = i18n().importEmptyErr;
    renderModal();
    return { ok: false };
  }
  const actionPromise = invokeAction("import_keymap", { keymap_json: raw }, activeWin());
  uiState.modal.loading = true;
  uiState.modal.error = "";
  renderModal();
  try {
    await actionPromise;
    closeModal();
    uiState.draftKey = "";
    uiState.draftBinding = null;
    await refreshWorkbench({ force: true });
    showToast(i18n().toastImported, false);
    return { ok: true };
  } catch (err) {
    if (uiState.modal) {
      uiState.modal.loading = false;
      uiState.modal.error = translateRpcError(err, "errInvalidImport");
      renderModal();
    }
    return { ok: false, err };
  }
}

/* =========================================================
   Section 1: Device Card (MicroDeviceStrip + MicroMiniLeds)
   ========================================================= */

function buildChassisThumbnail(snap) {
  const dev = snap.device || {};
  const lights = snap.lights || {};
  const cal = snap.calibration || {};
  const slots = Array.isArray(snap.slots) ? snap.slots : [];
  const litAllowed = Boolean(dev.connected && lights.enabled && lights.effective_verified && !cal.active);

  const thumb = el("span", "micro-thumb");
  thumb.setAttribute("aria-hidden", "true");
  thumb.dataset.testid = "micro-strip-leds";
  const grid = el("span", "micro-thumb-grid");

  const makeSlotLed = (idx) => {
    const st = String(slots[idx]?.status || "unbound");
    const lit = litAllowed && statusIsLit(st);
    const cell = el("i", lit ? "" : "is-off");
    if (lit) {
      cell.style.setProperty("--g", glowTripletForStatus(st));
    }
    return cell;
  };

  grid.appendChild(el("span", "micro-thumb-knob"));
  grid.appendChild(makeSlotLed(0));
  grid.appendChild(makeSlotLed(1));
  grid.appendChild(el("span", "micro-thumb-joy"));
  grid.appendChild(makeSlotLed(2));
  grid.appendChild(makeSlotLed(3));
  grid.appendChild(makeSlotLed(4));
  grid.appendChild(makeSlotLed(5));
  for (let i = 0; i < 4; i += 1) {
    grid.appendChild(el("span", "micro-thumb-cap"));
  }
  thumb.appendChild(grid);
  return thumb;
}

function transportShortText(transportRaw, s) {
  const tr = String(transportRaw || "").toLowerCase();
  if (tr === "ble" || tr === "bluetooth") return s.transportBle;
  if (tr === "usb") return s.transportUsb;
  return s.transportDual;
}

function buildDeviceSection(snap, s) {
  const group = el("section", "micro-group");
  group.id = "sec-device";

  const head = el("div", "micro-group-head");
  head.appendChild(el("h2", "micro-group-title", s.sectionDevice));
  group.appendChild(head);

  const card = el("div", "micro-group-card micro-strip-card");
  card.dataset.testid = "micro-device-strip";

  const strip = el("div", "micro-strip");
  strip.appendChild(buildChassisThumbnail(snap));

  const dev = snap.device || {};
  const lights = snap.lights || {};
  const cal = snap.calibration || {};
  const slots = Array.isArray(snap.slots) ? snap.slots : [];
  const pinnedCount = slots.filter((sl) => sl && (sl.pinned || (sl.machine_id && sl.session_id))).length;
  const hasMachine = Boolean(String(snap.machine_id || "").trim());
  const isOnline = hasMachine && Boolean(dev.connected);

  const info = el("div", "micro-strip-info");
  const nameRow = el("div", "micro-strip-name");
  const prod = String(dev.product || "").trim();
  const displayName = prod && prod.toLowerCase() !== "codex micro" ? prod : s.defaultProductName;
  nameRow.appendChild(el("span", "", displayName));
  if (dev.is_replica) {
    nameRow.appendChild(el("span", "micro-pill", s.stripReplicaBadge));
  }
  info.appendChild(nameRow);

  const metaRow = el("div", "micro-strip-meta");
  const connItem = el("span", "micro-strip-meta-item");
  connItem.dataset.testid = "micro-connection-status";
  connItem.appendChild(el("span", isOnline ? "micro-conn-dot is-online" : "micro-conn-dot"));

  if (isOnline) {
    const parts = [s.connOnline, transportShortText(dev.transport, s)];
    if (dev.battery > 0 || dev.is_charging) {
      parts.push(s.batteryText(dev.battery || 100, Boolean(dev.is_charging)));
    }
    connItem.appendChild(el("span", "tabular", parts.join(" · ")));
    metaRow.appendChild(connItem);
    metaRow.appendChild(el("span", "micro-strip-meta-item", s.stripBoundCount(pinnedCount)));
  } else {
    connItem.appendChild(el("span", "", hasMachine ? s.connOffline : s.connNoMachine));
    metaRow.appendChild(connItem);
    metaRow.appendChild(el("span", "micro-strip-meta-item", s.stripEditableHint));
  }
  info.appendChild(metaRow);
  strip.appendChild(info);

  const actions = el("div", "micro-strip-actions");
  const reconnecting = uiState.busyAction === "reconnect_device";
  actions.appendChild(
    btn(
      "micro-btn micro-btn-pill-primary",
      reconnecting ? s.btnReconnecting : s.btnReconnect,
      handleReconnect,
      {
        disabled: !hasMachine || Boolean(uiState.busyAction),
        testId: "micro-reconnect",
      }
    )
  );

  const moreBtn = el("button", "micro-strip-ibtn");
  moreBtn.type = "button";
  moreBtn.dataset.testid = "micro-strip-menu-btn";
  moreBtn.setAttribute("aria-label", s.moreMenuAria);
  moreBtn.setAttribute("aria-haspopup", "menu");
  moreBtn.setAttribute("aria-expanded", uiState.deviceMenuOpen ? "true" : "false");
  moreBtn.appendChild(createIcon("ellipsis", 16));
  moreBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    uiState.deviceMenuOpen = !uiState.deviceMenuOpen;
    renderAll();
  });
  actions.appendChild(moreBtn);
  strip.appendChild(actions);
  card.appendChild(strip);

  if (uiState.deviceMenuOpen) {
    const menu = el("div", "micro-strip-menu");
    menu.setAttribute("role", "menu");
    menu.dataset.testid = "micro-strip-menu";
    menu.addEventListener("click", (ev) => ev.stopPropagation());

    const undoRow = el("button", "micro-strip-menu-row");
    undoRow.type = "button";
    undoRow.setAttribute("role", "menuitem");
    undoRow.disabled = !snap.can_undo || Boolean(uiState.busyAction);
    undoRow.appendChild(createIcon("undo", 14));
    undoRow.appendChild(el("span", "", s.btnUndo));
    undoRow.addEventListener("click", handleUndo);
    menu.appendChild(undoRow);

    const ioRow = el("button", "micro-strip-menu-row");
    ioRow.type = "button";
    ioRow.setAttribute("role", "menuitem");
    ioRow.disabled = Boolean(uiState.busyAction);
    ioRow.appendChild(createIcon("transfer", 14));
    ioRow.appendChild(el("span", "", s.btnImportExport));
    ioRow.addEventListener("click", openImportExportModal);
    menu.appendChild(ioRow);

    menu.appendChild(el("hr", "micro-strip-menu-hr"));

    const safeNote = el("div", "micro-note");
    safeNote.style.padding = "4px 8px";
    safeNote.appendChild(createIcon("shield", 13));
    safeNote.appendChild(el("span", "", s.safetyNoteBody));
    menu.appendChild(safeNote);

    card.appendChild(menu);
  }

  // Subtle dismissible inline notice bar below strip
  let noticeKey = "";
  let noticeText = "";
  let showCalCta = false;
  let showPrivacyCta = false;

  if (!hasMachine) {
    noticeKey = "setup:no_machine";
    noticeText = s.errNoMachine;
  } else if (Boolean(dev.needs_input_monitoring)) {
    const progName = String(dev.privacy_program_name || "").trim();
    noticeKey = `privacy:input_monitoring:${progName}`;
    noticeText =
      typeof s.formatMacInputMonitoring === "function"
        ? s.formatMacInputMonitoring(progName)
        : s.errMacInputMonitoring;
    showPrivacyCta = true;
  } else if (!dev.connected) {
    const friendly = formatFriendlyDeviceError(snap, s);
    noticeKey = `offline:${friendly.kind}:${String(dev.last_error || "")}`;
    noticeText = friendly.text;
  } else if (!lights.effective_verified && !cal.active) {
    noticeKey = "uncalibrated";
    noticeText = s.uncalibratedNotice;
    showCalCta = true;
  } else if (dev.last_led_error) {
    noticeKey = `led:${dev.last_led_error}`;
    noticeText = s.errLightSync;
  }

  if (noticeKey && uiState.dismissedNoticeKey !== noticeKey) {
    const bar = el("div", "micro-notice-bar");
    bar.dataset.testid = "micro-notice-bar";
    bar.appendChild(el("div", "micro-notice-text", noticeText));
    if (showPrivacyCta) {
      bar.appendChild(
        btn("micro-btn", s.btnOpenPrivacySettings, handleOpenPrivacySettings, {
          disabled: Boolean(uiState.busyAction),
          testId: "micro-open-privacy",
        })
      );
    }
    if (showCalCta) {
      bar.appendChild(
        btn("micro-btn", s.btnStartCalibrationShort, () => handleStartCalibration(true), {
          disabled: Boolean(uiState.busyAction),
          testId: "micro-notice-calibrate",
        })
      );
    }
    const dismissBtn = el("button", "micro-strip-ibtn");
    dismissBtn.type = "button";
    dismissBtn.dataset.testid = "micro-notice-dismiss";
    dismissBtn.setAttribute("aria-label", s.dismissNoticeAria);
    dismissBtn.appendChild(createIcon("x", 13));
    dismissBtn.addEventListener("click", () => {
      uiState.dismissedNoticeKey = noticeKey;
      renderAll();
    });
    bar.appendChild(dismissBtn);
    card.appendChild(bar);
  }

  group.appendChild(card);
  return group;
}

/* =========================================================
   Section 2 Left Column: 1:1 4x4 Hardware Stage & Chassis
   ========================================================= */

function buildRotaryKnobCell(snap, s) {
  const calActive = Boolean(snap.calibration?.active);
  const knobSelected = !calActive && ROTARY_KEYS.includes(uiState.selectedKey);
  const cell = el("div", "micro-knob-cell");
  cell.dataset.testid = "micro-knob-cell";

  const ccwBtn = el(
    "button",
    !calActive && uiState.selectedKey === "ENC_CCW" ? "micro-knob-arrow is-left is-hot" : "micro-knob-arrow is-left"
  );
  ccwBtn.type = "button";
  ccwBtn.disabled = calActive;
  ccwBtn.dataset.key = "ENC_CCW";
  ccwBtn.dataset.testid = "micro-key-ENC_CCW";
  ccwBtn.title = s.keys.ENC_CCW.title;
  ccwBtn.setAttribute("aria-label", s.keys.ENC_CCW.title);
  ccwBtn.setAttribute("aria-pressed", !calActive && uiState.selectedKey === "ENC_CCW" ? "true" : "false");
  ccwBtn.appendChild(createIcon("rotateCcw", 10, "", 2.2));
  ccwBtn.addEventListener("click", () => selectTarget("ENC_CCW"));
  cell.appendChild(ccwBtn);

  const knobBtn = el("button", knobSelected ? "micro-knob is-sel" : "micro-knob");
  knobBtn.type = "button";
  knobBtn.disabled = calActive;
  knobBtn.dataset.key = "ENC_CLK";
  knobBtn.dataset.testid = "micro-key-ENC_CLK";
  knobBtn.title = s.knobHeaderSub;
  knobBtn.setAttribute("aria-label", s.keys.ENC_CLK.title);
  knobBtn.setAttribute("aria-pressed", knobSelected ? "true" : "false");
  knobBtn.appendChild(el("span", "micro-knob-ridge"));
  knobBtn.addEventListener("click", () => selectTarget("ENC_CLK"));
  cell.appendChild(knobBtn);

  const cwBtn = el(
    "button",
    !calActive && uiState.selectedKey === "ENC_CW" ? "micro-knob-arrow is-right is-hot" : "micro-knob-arrow is-right"
  );
  cwBtn.type = "button";
  cwBtn.disabled = calActive;
  cwBtn.dataset.key = "ENC_CW";
  cwBtn.dataset.testid = "micro-key-ENC_CW";
  cwBtn.title = s.keys.ENC_CW.title;
  cwBtn.setAttribute("aria-label", s.keys.ENC_CW.title);
  cwBtn.setAttribute("aria-pressed", !calActive && uiState.selectedKey === "ENC_CW" ? "true" : "false");
  cwBtn.appendChild(createIcon("rotateCw", 10, "", 2.2));
  cwBtn.addEventListener("click", () => selectTarget("ENC_CW"));
  cell.appendChild(cwBtn);

  return cell;
}

function buildJoystickDishCell(snap, s) {
  const calActive = Boolean(snap.calibration?.active);
  const selected = !calActive && uiState.selectedKey === "JOYSTICK";
  const cell = el("button", selected ? "micro-joy-cell is-sel" : "micro-joy-cell");
  cell.type = "button";
  cell.disabled = calActive;
  cell.dataset.key = "JOYSTICK";
  cell.dataset.testid = "micro-hw-joystick";
  cell.title = s.keys.JOYSTICK.desc;
  cell.setAttribute("aria-label", s.keys.JOYSTICK.title);
  cell.setAttribute("aria-pressed", selected ? "true" : "false");

  const base = el("span", "micro-joy-base");
  base.setAttribute("aria-hidden", "true");
  base.appendChild(el("span", "micro-joy-dir is-up", "↑"));
  base.appendChild(el("span", "micro-joy-dir is-down", "↓"));
  base.appendChild(el("span", "micro-joy-dir is-left", "←"));
  base.appendChild(el("span", "micro-joy-dir is-right", "→"));

  const cap = el("span", "micro-joy-cap");
  cap.appendChild(el("span", "micro-joy-cross"));
  base.appendChild(cap);
  cell.appendChild(base);

  cell.addEventListener("click", () => selectTarget("JOYSTICK"));
  return cell;
}

function buildConversationKeycap(snap, slotIdx, s) {
  const keyCode = CONVERSATION_KEYS[slotIdx];
  const slotData = snap.slots?.[slotIdx] || { slot: slotIdx, key: keyCode, status: "unbound", mode: "preview_open" };
  const dev = snap.device || {};
  const lights = snap.lights || {};
  const cal = snap.calibration || {};
  const calActive = Boolean(cal.active);
  const isSelected = !calActive && uiState.selectedKey === keyCode;

  const workingMap = Array.isArray(cal.working_led_map) ? cal.working_led_map : [-1, -1, -1, -1, -1, -1];
  const confirmedArr = Array.isArray(cal.confirmed) ? cal.confirmed : [];
  const mappedPhys = workingMap[slotIdx];
  const isCalMapped = Boolean(calActive && typeof mappedPhys === "number" && mappedPhys >= 0 && confirmedArr[mappedPhys]);

  const rawStatus = String(slotData.status || "unbound");
  const hardwareLit = Boolean(
    dev.connected && lights.enabled && lights.effective_verified && !calActive && statusIsLit(rawStatus)
  );

  const classes = ["micro-k", "is-ag"];
  if (!hardwareLit || rawStatus === "unbound") classes.push("is-unbound");
  if (hardwareLit && rawStatus === "idle") classes.push("is-idle");
  if (isSelected) classes.push("is-sel");
  if (calActive) classes.push(isCalMapped ? "is-done" : "is-cand");

  const cap = el("button", classes.join(" "));
  cap.type = "button";
  // [P1-2] Always disable 4x4 calibration keycaps while busyAction is active!
  cap.disabled = calActive && Boolean(uiState.busyAction);
  cap.dataset.key = keyCode;
  cap.dataset.slot = String(slotIdx);
  cap.dataset.tier = rawStatus;
  cap.dataset.testid = `micro-key-${keyCode}`;
  cap.setAttribute("aria-pressed", isSelected ? "true" : "false");
  cap.style.setProperty("--g", calActive ? STATUS_RGB_TRIPLETS.needs_you : glowTripletForStatus(rawStatus));

  const statusWord = s.statusLabels[rawStatus] || s.statusLabels.unbound;
  const capText = calActive
    ? isCalMapped
      ? s.calKeyLed(mappedPhys + 1)
      : s.calKeyCandidate
    : statusWord;

  cap.title =
    slotData.title && rawStatus !== "unbound"
      ? `${s.slotTitle(slotIdx + 1)} · ${slotData.title}`
      : s.slotTitle(slotIdx + 1);
  cap.setAttribute("aria-label", `${s.slotTitle(slotIdx + 1)} · ${capText}`);

  cap.appendChild(el("span", "micro-k-stem"));
  cap.appendChild(el("span", "micro-k-num", String(slotIdx + 1)));
  if (calActive && isCalMapped) {
    const chk = el("span", "micro-k-check");
    chk.appendChild(createIcon("check", 9, "", 2.8));
    cap.appendChild(chk);
  } else if (!calActive) {
    cap.appendChild(el("span", "micro-k-led"));
  }
  cap.appendChild(
    el("span", rawStatus === "unbound" && !calActive ? "micro-k-st is-dim" : "micro-k-st", capText)
  );

  cap.addEventListener("click", () => {
    if (snap.calibration?.active) {
      // [P1-2] Clicking an already-paired keycap for another step re-tests that single step!
      if (isCalMapped && mappedPhys !== cal.step) {
        handleRetryCalibrationStep(mappedPhys);
        return;
      }
      handleAdvanceCalibration(slotIdx);
      return;
    }
    selectTarget(keyCode);
  });

  return cap;
}

function buildCommandKeycap(snap, keyCode, s, wide2u = false) {
  const calActive = Boolean(snap.calibration?.active);
  const isSelected = !calActive && uiState.selectedKey === keyCode;
  const entry = findKeyEntry(snap, keyCode);
  const tapSpec = entry?.binding?.tap;
  const hasTap = Boolean(tapSpec?.action);
  const shortLabel = formatActionShortLabel(tapSpec?.action, tapSpec?.target, s);
  const meta = s.keys[keyCode] || { title: keyCode };

  const classes = ["micro-k", "is-cmd"];
  if (wide2u) classes.push("is-wide-2u");
  if (!hasTap) classes.push("is-empty");
  if (isSelected) classes.push("is-sel");

  const cap = el("button", classes.join(" "));
  cap.type = "button";
  cap.disabled = calActive;
  cap.dataset.key = keyCode;
  if (wide2u) cap.dataset.span = "2";
  cap.dataset.testid = `micro-key-${keyCode}`;
  cap.title = `${meta.title} · ${shortLabel}`;
  cap.setAttribute("aria-label", `${meta.title} · ${shortLabel}`);
  cap.setAttribute("aria-pressed", isSelected ? "true" : "false");

  cap.appendChild(createIcon(ACTION_KEY_ICONS[keyCode] || "disc", 16, "", 1.85));
  cap.appendChild(el("span", "micro-k-al", shortLabel));
  cap.addEventListener("click", () => selectTarget(keyCode));
  return cap;
}

function buildPowerStatusCell(snap, s) {
  const dev = snap.device || {};
  const lights = snap.lights || {};
  const cal = snap.calibration || {};
  const slots = Array.isArray(snap.slots) ? snap.slots : [];
  const anyAttention =
    Boolean(cal.active) || slots.some((sl) => sl && (sl.status === "needs_you" || sl.status === "blocked"));
  const rgbSynced = Boolean(dev.connected && lights.enabled && lights.effective_verified);

  const cell = el("div", "micro-power-cell");
  cell.setAttribute("role", "img");
  cell.setAttribute("aria-label", s.statusBayLabel);

  const leds = el("span", "micro-power-leds");
  const l1 = el("i", dev.connected ? "is-green is-on" : "is-green");
  l1.title = s.statusLedConn;
  const l2 = el("i", anyAttention ? "is-amber is-on" : "is-amber");
  l2.title = s.statusLedAttn;
  const l3 = el("i", rgbSynced ? "is-blue is-on" : "is-blue");
  l3.title = s.statusLedRgb;
  leds.appendChild(l1);
  leds.appendChild(l2);
  leds.appendChild(l3);
  cell.appendChild(leds);

  const ring = el("span", "micro-power-ring");
  ring.appendChild(el("span", "micro-power-btn"));
  cell.appendChild(ring);
  return cell;
}

function buildHardwareStage(snap, s) {
  const calActive = Boolean(snap.calibration?.active);
  const dev = snap.device || {};
  const stage = el("div", calActive ? "micro-stage is-cal" : "micro-stage");
  stage.dataset.testid = "micro-keypad-map";

  const capHeader = el("div", "micro-stage-cap");
  capHeader.appendChild(el("b", "", calActive ? s.canvasPromptCalibrate : s.canvasPromptConfigure));
  capHeader.appendChild(el("span", "micro-stage-cap-right", s.canvasViewBadge));
  stage.appendChild(capHeader);

  const chassis = el("div", "micro-chassis");
  const screwPositions = [
    ["left", "top"],
    ["right", "top"],
    ["left", "bottom"],
    ["right", "bottom"],
  ];
  for (const [xSide, ySide] of screwPositions) {
    const screw = el("span", "micro-screw");
    screw.style[xSide] = "7px";
    screw.style[ySide] = "7px";
    chassis.appendChild(screw);
  }

  const arrow = el("span", "micro-chassis-arrow");
  arrow.appendChild(createIcon("arrowUp", 10, "", 2));
  chassis.appendChild(arrow);

  const deck = el("div", "micro-deck");
  // Row 1: Rotary Knob | Slot 1 (AG00) | Slot 2 (AG01) | 4-Way Joystick
  deck.appendChild(buildRotaryKnobCell(snap, s));
  deck.appendChild(buildConversationKeycap(snap, 0, s));
  deck.appendChild(buildConversationKeycap(snap, 1, s));
  deck.appendChild(buildJoystickDishCell(snap, s));

  // Row 2: Slots 3..6 (AG02..AG05)
  for (let slotIdx = 2; slotIdx < 6; slotIdx += 1) {
    deck.appendChild(buildConversationKeycap(snap, slotIdx, s));
  }

  // Row 3: ACT06..ACT09
  for (const code of ROW3_ACTION_KEYS) {
    deck.appendChild(buildCommandKeycap(snap, code, s, false));
  }

  // Row 4: 3 Status LEDs + Power | ACT10 (2U on official non-replica w/o custom ACT11) | (ACT11) | ACT12
  deck.appendChild(buildPowerStatusCell(snap, s));
  const wide2u = shouldSpanVoiceKey2U(snap, uiState.selectedKey);
  deck.appendChild(buildCommandKeycap(snap, "ACT10", s, wide2u));
  if (!wide2u) {
    deck.appendChild(buildCommandKeycap(snap, "ACT11", s, false));
  }
  deck.appendChild(buildCommandKeycap(snap, "ACT12", s, false));

  chassis.appendChild(deck);

  const foot = el("div", "micro-chassis-foot");
  const connBadge = el("span", dev.connected ? "micro-plate-conn" : "micro-plate-conn is-off");
  connBadge.appendChild(el("i"));
  connBadge.appendChild(
    el("span", "", dev.connected ? transportShortText(dev.transport, s) : s.transportOffline)
  );
  foot.appendChild(connBadge);
  chassis.appendChild(foot);

  stage.appendChild(chassis);
  return stage;
}

/* =========================================================
   Section 2 Inline Calibration Banner (when cal.active)
   ========================================================= */

function buildCalibrationBanner(snap, s) {
  const cal = snap.calibration || {};
  if (!cal.active) return null;

  const card = el("div", "micro-cal-card");
  card.dataset.banner = "calibration-active";
  card.dataset.testid = "micro-calibration-wizard";

  const completed = Math.max(0, Math.min(6, Number(cal.completed_steps) || 0));
  const displayStep = Math.min(6, completed + 1);
  const confirmedArr = Array.isArray(cal.confirmed) ? cal.confirmed : [];
  const workingMap = Array.isArray(cal.working_led_map) ? cal.working_led_map : [-1, -1, -1, -1, -1, -1];

  const head = el("div", "micro-cal-head");
  const headLeft = el("div", "micro-cal-head-left");
  headLeft.appendChild(el("span", "micro-pill is-amber", s.calActiveBadge(displayStep)));

  const pips = el("div", "micro-cal-pips");
  for (let stepIdx = 0; stepIdx < 6; stepIdx += 1) {
    const isDone = Boolean(confirmedArr[stepIdx]);
    const isCur = stepIdx === cal.step;
    const pipCls = isDone
      ? "micro-cal-pip is-done"
      : isCur
        ? "micro-cal-pip is-cur"
        : "micro-cal-pip";
    const pipBtn = el("button", pipCls);
    pipBtn.type = "button";
    pipBtn.dataset.calStep = String(stepIdx);
    pipBtn.disabled = Boolean(uiState.busyAction) || (!isDone && !isCur);
    pipBtn.title = s.calStepPipAria(stepIdx + 1, isDone);
    pipBtn.setAttribute("aria-label", s.calStepPipAria(stepIdx + 1, isDone));
    pipBtn.addEventListener("click", () => {
      if (isDone) {
        handleRetryCalibrationStep(stepIdx);
      } else {
        handleRetryCalibrationStep();
      }
    });
    pips.appendChild(pipBtn);
  }
  headLeft.appendChild(pips);
  head.appendChild(headLeft);

  const headRight = el("div", "micro-strip-actions");
  headRight.appendChild(
    btn("micro-btn", s.btnRetryStep, () => handleRetryCalibrationStep(), {
      icon: "refresh",
      iconSize: 12,
      disabled: Boolean(uiState.busyAction),
      testId: "micro-calibration-retry",
    })
  );
  headRight.appendChild(
    btn("micro-btn", s.btnCancelCalibration, handleCancelCalibration, {
      icon: "x",
      iconSize: 12,
      disabled: Boolean(uiState.busyAction),
      testId: "micro-calibration-cancel",
    })
  );
  head.appendChild(headRight);
  card.appendChild(head);

  card.appendChild(el("div", "micro-cal-title", s.calActiveTitle));
  card.appendChild(el("div", "micro-cal-desc", s.calActiveBody));

  const slotsRow = el("div", "micro-cal-slots");
  for (let slotIdx = 0; slotIdx < 6; slotIdx += 1) {
    const mappedPhys = workingMap[slotIdx];
    const alreadyConfirmed = Boolean(typeof mappedPhys === "number" && mappedPhys >= 0 && confirmedArr[mappedPhys]);
    const slotBtn = btn(
      alreadyConfirmed ? "micro-cal-slot-btn is-confirmed" : "micro-cal-slot-btn",
      alreadyConfirmed ? s.calSlotConfirmed(slotIdx + 1) : s.calSlotPick(slotIdx + 1),
      () => {
        if (alreadyConfirmed && mappedPhys !== cal.step) {
          handleRetryCalibrationStep(mappedPhys);
          return;
        }
        handleAdvanceCalibration(slotIdx);
      },
      { disabled: Boolean(uiState.busyAction) }
    );
    slotBtn.dataset.calSlot = String(slotIdx);
    slotsRow.appendChild(slotBtn);
  }
  card.appendChild(slotsRow);
  return card;
}

/* =========================================================
   Section 2 Right Column: Contextual In-Place Inspector
   ========================================================= */

function buildHighlightedTitle(title, query) {
  const frag = activeDoc().createDocumentFragment();
  if (!query) {
    frag.appendChild(activeDoc().createTextNode(title));
    return frag;
  }
  const lowerTitle = title.toLowerCase();
  const lowerQuery = query.toLowerCase();
  let cursor = 0;
  while (cursor < title.length) {
    const matchIdx = lowerTitle.indexOf(lowerQuery, cursor);
    if (matchIdx < 0) {
      frag.appendChild(activeDoc().createTextNode(title.slice(cursor)));
      break;
    }
    if (matchIdx > cursor) {
      frag.appendChild(activeDoc().createTextNode(title.slice(cursor, matchIdx)));
    }
    frag.appendChild(el("mark", "", title.slice(matchIdx, matchIdx + query.length)));
    cursor = matchIdx + query.length;
  }
  return frag;
}

function populateConversationList(clistNode, snap, slotIdx, s) {
  clistNode.replaceChildren();
  const sessions = Array.isArray(snap.available_sessions)
    ? snap.available_sessions.filter((item) => item && item.machine_id && item.session_id)
    : [];
  if (sessions.length === 0) {
    const empty = el("div", "micro-note");
    empty.style.padding = "6px 4px";
    empty.appendChild(createIcon("info", 13));
    empty.appendChild(el("span", "", s.noConversationsHint));
    clistNode.appendChild(empty);
    return;
  }

  // Sort Assistant conversations before Agent sessions, preserving relative order.
  const assistantList = sessions.filter((item) => Boolean(item.assistant));
  const agentList = sessions.filter((item) => !item.assistant);
  const ordered = [...assistantList, ...agentList];

  const query = String(uiState.convSearch || "").trim();
  const lowerQuery = query.toLowerCase();
  const filtered = lowerQuery
    ? ordered.filter((item) => String(item.title || item.session_id || "").toLowerCase().includes(lowerQuery))
    : ordered;

  if (filtered.length === 0) {
    const noMatch = el("div", "micro-note");
    noMatch.style.padding = "6px 4px";
    noMatch.appendChild(createIcon("info", 13));
    noMatch.appendChild(el("span", "", s.convNoMatch(query)));
    clistNode.appendChild(noMatch);
    return;
  }

  // Lookup pinned slot map across all 6 slots
  const pinnedSlotByKey = new Map();
  const slots = Array.isArray(snap.slots) ? snap.slots : [];
  for (let i = 0; i < 6; i += 1) {
    const sl = slots[i];
    if (sl?.pinned && sl.machine_id && sl.session_id) {
      pinnedSlotByKey.set(`${sl.machine_id}\n${sl.session_id}`, i);
    }
  }

  const visible = lowerQuery || uiState.showAllConvs ? filtered : filtered.slice(0, CONV_DEFAULT_LIMIT);
  let lastGroup = "";

  for (const sess of visible) {
    const groupKey = sess.assistant ? "assistant" : "agents";
    if (groupKey !== lastGroup) {
      lastGroup = groupKey;
      clistNode.appendChild(el("div", "micro-cg", sess.assistant ? s.groupAssistant : s.groupAgents));
    }

    const sk = `${sess.machine_id}\n${sess.session_id}`;
    const pinnedOn = pinnedSlotByKey.get(sk);
    const isCurrent = pinnedOn === slotIdx;
    const rawSt = String(sess.status || "idle");
    const lit = statusIsLit(rawSt);

    const rowBtn = el("button", isCurrent ? "micro-ci is-cur" : "micro-ci");
    rowBtn.type = "button";
    rowBtn.disabled = Boolean(uiState.busyAction);
    rowBtn.dataset.testid = `micro-conv-option-${sess.session_id}`;
    rowBtn.dataset.sessionId = sess.session_id;
    rowBtn.dataset.machineId = sess.machine_id;
    rowBtn.setAttribute("aria-pressed", isCurrent ? "true" : "false");

    const dot = el("span", lit ? "micro-dot" : "micro-dot is-off");
    if (lit) dot.style.setProperty("--g", glowTripletForStatus(rawSt));
    rowBtn.appendChild(dot);

    const titleSpan = el("span", "micro-ci-title");
    titleSpan.appendChild(buildHighlightedTitle(String(sess.title || sess.session_id), query));
    rowBtn.appendChild(titleSpan);

    if (isCurrent) {
      rowBtn.appendChild(createIcon("check", 13, "", 2.4));
    } else if (pinnedOn !== undefined) {
      rowBtn.appendChild(el("span", "micro-on-key", s.slotCompactBadge(pinnedOn + 1)));
    } else {
      rowBtn.appendChild(el("span", "micro-ci-st", s.statusLabels[rawSt] || s.statusLabels.idle));
    }

    // [P0-2] Direct synchronous "click" handler invoking assign_slot!
    rowBtn.addEventListener("click", () => {
      handleAssignSlot(slotIdx, sess);
    });
    clistNode.appendChild(rowBtn);
  }

  if (!lowerQuery && !uiState.showAllConvs && filtered.length > CONV_DEFAULT_LIMIT) {
    const moreBtn = el("button", "micro-showall");
    moreBtn.type = "button";
    moreBtn.dataset.testid = "micro-conv-show-all";
    moreBtn.appendChild(createIcon("chevronDown", 12));
    moreBtn.appendChild(el("span", "", s.convShowAll(filtered.length)));
    moreBtn.addEventListener("click", () => {
      uiState.showAllConvs = true;
      populateConversationList(clistNode, uiState.snapshot || snap, slotIdx, i18n());
    });
    clistNode.appendChild(moreBtn);
  }
}

function buildGestureActionSelect(spec, snap, s, defaultSlot, onUpdate) {
  const select = el("select", "micro-select");
  select.addEventListener("blur", scheduleDeferredFlush);

  const emptyOpt = el("option", "", s.actionUnboundOption);
  emptyOpt.value = "";
  select.appendChild(emptyOpt);

  const actions = Array.isArray(snap.safe_actions) ? snap.safe_actions : [];
  for (const grp of ["conversations", "navigation", "page"]) {
    const groupItems = actions.filter((a) => a && a.group === grp);
    if (groupItems.length === 0) continue;
    const optgroup = el("optgroup");
    optgroup.label = s.actionGroups[grp] || grp;
    for (const meta of groupItems) {
      const opt = el("option", "", s.safeActions[meta.id]?.label || meta.label || meta.id);
      opt.value = meta.id;
      optgroup.appendChild(opt);
    }
    select.appendChild(optgroup);
  }

  select.value = spec?.action || "";
  // [P0-2] <select> "change" updates local draft ONLY, never calls invokeAction!
  select.addEventListener("change", () => {
    const nextAction = select.value;
    if (!nextAction) {
      onUpdate({ action: "" });
      return;
    }
    const found = actions.find((a) => a.id === nextAction);
    const nextSpec = { action: nextAction };
    if (found?.needs_slot || nextAction === "slot.preview" || nextAction === "slot.open") {
      nextSpec.slot = typeof spec?.slot === "number" ? spec.slot : defaultSlot;
    }
    if (found?.needs_target || nextAction === "nav.settings") {
      nextSpec.target = spec?.target || "general";
    }
    onUpdate(nextSpec);
  });
  return select;
}

function buildGesturePickerRows(snap, keyCode, s) {
  ensureDraftForSelection();
  const wrap = el("div", "micro-gesture-list");
  const savedEntry = findKeyEntry(snap, keyCode);
  const draft = uiState.draftBinding || cloneBinding(savedEntry?.binding);
  const isDirty = !bindingsSemanticallyEqual(keyCode, draft, savedEntry?.binding, snap.safe_actions);
  const isPulse = PULSE_KEYS.has(keyCode);
  const slotIdx = slotIndexForKey(keyCode);
  const defaultSlot = slotIdx >= 0 ? slotIdx : 0;

  if (isPulse) {
    const note = el("div", "micro-note");
    note.appendChild(createIcon("info", 12));
    note.appendChild(el("span", "", s.rotaryPulseNote));
    wrap.appendChild(note);
  }

  const gestureDefs = isPulse
    ? [{ field: "tap", label: s.gestureRotate }]
    : [
        { field: "tap", label: s.gestureTap },
        { field: "double", label: s.gestureDouble },
        { field: "hold", label: s.gestureHold },
      ];

  const actionsCatalog = Array.isArray(snap.safe_actions) ? snap.safe_actions : [];
  const settingsTargets =
    Array.isArray(snap.settings_targets) && snap.settings_targets.length > 0
      ? snap.settings_targets
      : Object.keys(s.settingsTargets);

  for (const g of gestureDefs) {
    const spec = draft[g.field] || { action: "" };
    const card = el("div", "micro-gesture-card");
    card.dataset.gesture = g.field;

    const row = el("div", "micro-grow");
    row.appendChild(el("span", "micro-gl", g.label));
    const actionSelect = buildGestureActionSelect(spec, snap, s, defaultSlot, (nextSpec) => {
      uiState.draftBinding[g.field] = nextSpec;
      renderAll();
    });
    actionSelect.dataset.gestureSelect = g.field;
    row.appendChild(actionSelect);
    card.appendChild(row);

    const meta = actionsCatalog.find((a) => a.id === spec.action);
    if (meta?.needs_target || spec.action === "nav.settings") {
      const subRow = el("div", "micro-subpick");
      subRow.appendChild(el("span", "micro-subpick-lb", s.pickerTargetSettingsLabel));
      const targetSelect = el("select", "micro-select");
      targetSelect.dataset.subpicker = "settings-target";
      targetSelect.addEventListener("blur", scheduleDeferredFlush);
      for (const targetId of settingsTargets) {
        const opt = el("option", "", s.settingsTargets[targetId] || targetId);
        opt.value = targetId;
        targetSelect.appendChild(opt);
      }
      targetSelect.value = spec.target || "general";
      targetSelect.addEventListener("change", () => {
        uiState.draftBinding[g.field] = {
          ...spec,
          target: targetSelect.value,
        };
        renderAll();
      });
      subRow.appendChild(targetSelect);
      card.appendChild(subRow);
    }

    if (meta?.needs_slot || spec.action === "slot.preview" || spec.action === "slot.open") {
      const subRow = el("div", "micro-subpick");
      subRow.appendChild(el("span", "micro-subpick-lb", s.pickerTargetSlotLabel));
      const slotSelect = el("select", "micro-select");
      slotSelect.dataset.subpicker = "slot-index";
      slotSelect.addEventListener("blur", scheduleDeferredFlush);
      for (let idx = 0; idx < 6; idx += 1) {
        const opt = el("option", "", s.slotTitle(idx + 1));
        opt.value = String(idx);
        slotSelect.appendChild(opt);
      }
      const curSlot = typeof spec.slot === "number" ? spec.slot : defaultSlot;
      slotSelect.value = String(curSlot);
      slotSelect.addEventListener("change", () => {
        uiState.draftBinding[g.field] = {
          ...spec,
          slot: Number(slotSelect.value) || 0,
        };
        renderAll();
      });
      subRow.appendChild(slotSelect);
      card.appendChild(subRow);
    }

    wrap.appendChild(card);
  }

  const foot = el("div", "micro-gesture-foot");
  if (isDirty) {
    foot.appendChild(
      btn("micro-btn", s.btnResetDraft, () => {
        resetDraftToSaved();
        renderAll();
      })
    );
  }
  const saveBtn = btn(
    isDirty ? "micro-btn micro-btn-accent" : "micro-btn",
    s.btnSaveBinding,
    handleSaveBinding,
    {
      icon: "check",
      iconSize: 13,
      disabled: !isDirty || Boolean(uiState.busyAction),
      testId: "micro-save-binding",
    }
  );
  saveBtn.dataset.action = "save-binding";
  foot.appendChild(saveBtn);
  wrap.appendChild(foot);

  return wrap;
}

function summarizeKeyGestures(binding, s) {
  const parts = [];
  const defs = [
    ["tap", s.gestureTap],
    ["double", s.gestureDouble],
    ["hold", s.gestureHold],
  ];
  for (const [field, gLabel] of defs) {
    const spec = binding?.[field];
    if (spec?.action) {
      parts.push(`${gLabel}${formatActionShortLabel(spec.action, spec.target, s)}`);
    }
  }
  return parts.length > 0 ? parts.join(" · ") : s.unboundKeyAction;
}

function buildConversationInspector(snap, slotIdx, s) {
  const keyCode = CONVERSATION_KEYS[slotIdx];
  const slotData = snap.slots?.[slotIdx] || { slot: slotIdx, key: keyCode, status: "unbound", mode: "preview_open" };
  const keyEntry = findKeyEntry(snap, keyCode);
  const rawStatus = String(slotData.status || "unbound");
  const lit = statusIsLit(rawStatus);
  const connected = Boolean(snap.device?.connected);

  const insp = el("aside", "micro-insp");
  insp.dataset.testid = "micro-key-inspector";
  insp.dataset.inspectorKey = keyCode;

  // Header
  const head = el("div", "micro-ih");
  const glyph = el("span", lit ? "micro-glyph is-ag" : "micro-glyph is-ag is-unbound", String(slotIdx + 1));
  if (lit) glyph.style.setProperty("--g", glowTripletForStatus(rawStatus));
  head.appendChild(glyph);

  const headText = el("div", "");
  headText.style.minWidth = "0";
  headText.style.flex = "1";
  headText.appendChild(el("div", "micro-ih-title", s.slotTitle(slotIdx + 1)));
  const sub = el("div", "micro-ih-sub");
  if (rawStatus === "unbound") {
    sub.appendChild(el("span", "", s.slotOffSub));
  } else {
    const dot = el("span", lit ? "micro-dot" : "micro-dot is-off");
    if (lit) dot.style.setProperty("--g", glowTripletForStatus(rawStatus));
    sub.appendChild(dot);
    sub.appendChild(el("span", "", s.slotSyncSub(s.statusLabels[rawStatus] || s.statusLabels.idle)));
  }
  headText.appendChild(sub);
  head.appendChild(headText);
  insp.appendChild(head);

  // Body
  const body = el("div", "micro-ib");
  body.appendChild(el("div", "micro-lab", s.followedConvLabel));

  const hasSession = Boolean(slotData.machine_id && slotData.session_id);
  if (hasSession) {
    const bound = el("div", "micro-bound");
    bound.dataset.testid = `micro-slot-bound-${slotIdx}`;
    const dot = el("span", lit ? "micro-dot" : "micro-dot is-off");
    if (lit) dot.style.setProperty("--g", glowTripletForStatus(rawStatus));
    bound.appendChild(dot);

    const boundBody = el("div", "");
    boundBody.style.minWidth = "0";
    boundBody.style.flex = "1";
    boundBody.appendChild(
      el("div", "micro-bound-title", slotData.title || slotData.session_id || s.slotTitle(slotIdx + 1))
    );

    const matchingSess = (Array.isArray(snap.available_sessions) ? snap.available_sessions : []).find(
      (item) => item && item.machine_id === slotData.machine_id && item.session_id === slotData.session_id
    );
    const groupText = matchingSess?.assistant !== false ? s.groupAssistant : s.groupAgents;
    const meta = el("div", "micro-bound-meta");
    meta.appendChild(el("span", "", groupText));
    meta.appendChild(el("span", "", "·"));
    meta.appendChild(el("span", "", s.statusLabels[rawStatus] || s.statusLabels.idle));
    if (slotData.auto_filled && !slotData.pinned) {
      meta.appendChild(el("span", "", "·"));
      meta.appendChild(el("span", "", s.autoFilledSuffix));
    }
    boundBody.appendChild(meta);
    bound.appendChild(boundBody);

    if (slotData.pinned) {
      bound.appendChild(
        btn(
          "micro-btn micro-btn-quiet",
          s.btnUnbind,
          () => handleAssignSlot(slotIdx, null),
          {
            icon: "unlink",
            iconSize: 12,
            disabled: Boolean(uiState.busyAction),
            testId: `micro-slot-clear-${slotIdx}`,
          }
        )
      );
    } else {
      bound.appendChild(
        btn(
          "micro-btn micro-btn-quiet",
          s.btnPinCurrent,
          () =>
            handleAssignSlot(slotIdx, {
              machine_id: slotData.machine_id,
              session_id: slotData.session_id,
              title: slotData.title || slotData.session_id,
            }),
          {
            icon: "pin",
            iconSize: 12,
            disabled: Boolean(uiState.busyAction),
            testId: `micro-slot-pin-${slotIdx}`,
          }
        )
      );
    }
    body.appendChild(bound);
  } else {
    const emptyBound = el("div", "micro-bound is-empty");
    emptyBound.appendChild(el("span", "micro-dot is-off"));
    emptyBound.appendChild(el("div", "micro-bound-title", s.emptyBoundHint));
    body.appendChild(emptyBound);
  }

  if (rawStatus === "missing") {
    const missNote = el("div", "micro-note");
    missNote.style.color = "var(--attention)";
    missNote.appendChild(createIcon("alert", 13));
    missNote.appendChild(el("span", "", s.missingBoundHint));
    body.appendChild(missNote);
  }

  // Search conversations field + live clickable list
  const searchWrap = el("label", "micro-field");
  searchWrap.appendChild(createIcon("search", 13));
  const searchInput = el("input");
  searchInput.type = "text";
  searchInput.value = uiState.convSearch;
  searchInput.placeholder = s.convSearchPlaceholder;
  searchInput.autocomplete = "off";
  searchInput.dataset.testid = "micro-conv-search";

  const clist = el("div", "micro-clist");
  clist.dataset.testid = "micro-conv-list";
  populateConversationList(clist, snap, slotIdx, s);

  searchInput.addEventListener("input", () => {
    uiState.convSearch = searchInput.value;
    populateConversationList(clist, uiState.snapshot || snap, slotIdx, i18n());
  });
  searchInput.addEventListener("blur", scheduleDeferredFlush);
  searchWrap.appendChild(searchInput);
  body.appendChild(searchWrap);
  body.appendChild(clist);

  // Collapsible Key Gestures Row
  ensureDraftForSelection();
  const isDirty = !bindingsSemanticallyEqual(keyCode, uiState.draftBinding, keyEntry?.binding, snap.safe_actions);
  const gesturesOpen = Boolean(uiState.slotGesturesExpanded || isDirty);
  const discBtn = el("button", gesturesOpen ? "micro-disc is-open" : "micro-disc");
  discBtn.type = "button";
  discBtn.dataset.testid = "micro-gestures-toggle";
  discBtn.setAttribute("aria-expanded", gesturesOpen ? "true" : "false");
  discBtn.appendChild(el("span", "micro-disc-lb", s.gesturesToggleLabel));
  discBtn.appendChild(
    el("span", "micro-disc-sm", gesturesOpen ? "" : summarizeKeyGestures(keyEntry?.binding, s))
  );
  discBtn.appendChild(createIcon("chevronRight", 13, "micro-disc-chev"));
  discBtn.addEventListener("click", () => {
    uiState.slotGesturesExpanded = !gesturesOpen;
    renderAll();
  });
  body.appendChild(discBtn);

  if (gesturesOpen) {
    const panel = el("div", "micro-gestures-panel");
    panel.dataset.testid = "micro-gestures-panel";

    // One-click mode switcher + Apply to all 6 chat keys ([P2-2] disabled when mode === "custom")
    const activeMode = String(keyEntry?.slot_mode || slotData.mode || "preview_open");
    const isCustomMode = activeMode === "custom";
    const modeBox = el("div", "micro-ag-mode");
    const modeSeg = el("div", "micro-ag-mode-seg");
    modeSeg.setAttribute("role", "group");

    const prevModeBtn = el("button", activeMode === "preview_open" ? "is-on" : "");
    prevModeBtn.type = "button";
    prevModeBtn.disabled = Boolean(uiState.busyAction);
    prevModeBtn.dataset.slotMode = "preview_open";
    prevModeBtn.dataset.testid = "micro-ag-mode-preview-double";
    prevModeBtn.setAttribute("aria-pressed", activeMode === "preview_open" ? "true" : "false");
    prevModeBtn.textContent = s.modePreviewDouble;
    prevModeBtn.addEventListener("click", () => handleSetSlotMode(slotIdx, "preview_open"));
    modeSeg.appendChild(prevModeBtn);

    const directModeBtn = el("button", activeMode === "direct_open" ? "is-on" : "");
    directModeBtn.type = "button";
    directModeBtn.disabled = Boolean(uiState.busyAction);
    directModeBtn.dataset.slotMode = "direct_open";
    directModeBtn.dataset.testid = "micro-ag-mode-direct-open";
    directModeBtn.setAttribute("aria-pressed", activeMode === "direct_open" ? "true" : "false");
    directModeBtn.textContent = s.modeDirectOpen;
    directModeBtn.addEventListener("click", () => handleSetSlotMode(slotIdx, "direct_open"));
    modeSeg.appendChild(directModeBtn);
    modeBox.appendChild(modeSeg);

    const modeFoot = el("div", "micro-ag-mode-foot");
    modeFoot.appendChild(el("span", "", isCustomMode ? s.modeCustomHint : s.modeInstantHint));
    const applyAllBtn = el("button", "micro-ag-mode-apply");
    applyAllBtn.type = "button";
    applyAllBtn.dataset.action = "apply-all-slot-mode";
    applyAllBtn.dataset.testid = "micro-ag-mode-apply-all";
    // [P2-2] Strictly disable "应用到全部 6 颗对话键" when selected slot mode is "custom"!
    applyAllBtn.disabled = Boolean(uiState.busyAction) || isCustomMode;
    applyAllBtn.textContent = s.btnApplyAllSix;
    applyAllBtn.addEventListener("click", () => {
      if (isCustomMode) return;
      handleApplyAllSlotMode(activeMode === "direct_open" ? "direct_open" : "preview_open");
    });
    modeFoot.appendChild(applyAllBtn);
    modeBox.appendChild(modeFoot);
    panel.appendChild(modeBox);

    // Test this key light button
    const testRow = el("div", "micro-lab");
    const testing = uiState.busyAction === "test_led";
    const testBtn = btn(
      "micro-btn",
      testing ? s.btnTestingLight : s.btnTestKeyLight,
      () => handleTestKeyLight(slotIdx),
      {
        icon: "sun",
        iconSize: 13,
        disabled: !connected || Boolean(uiState.busyAction),
        testId: "micro-test-led",
        title: !connected ? s.testLightOfflineHint : "",
      }
    );
    testBtn.dataset.action = "test-led";
    testRow.appendChild(testBtn);
    panel.appendChild(testRow);

    // Full tap / double / hold gesture pickers + explicit Save button
    panel.appendChild(buildGesturePickerRows(snap, keyCode, s));
    body.appendChild(panel);
  }

  insp.appendChild(body);
  return insp;
}

function buildActionOrRotaryInspector(snap, keyCode, s) {
  const isRotary = ROTARY_KEYS.includes(keyCode);
  const meta = s.keys[keyCode] || { title: keyCode, short: keyCode, desc: "" };

  const insp = el("aside", "micro-insp");
  insp.dataset.testid = "micro-key-inspector";
  insp.dataset.inspectorKey = keyCode;

  const head = el("div", "micro-ih");
  if (isRotary) {
    head.appendChild(el("span", "micro-glyph is-knob"));
  } else {
    const glyph = el("span", "micro-glyph is-cmd");
    glyph.appendChild(createIcon(ACTION_KEY_ICONS[keyCode] || "disc", 15));
    head.appendChild(glyph);
  }

  const headText = el("div", "");
  headText.style.minWidth = "0";
  headText.style.flex = "1";
  headText.appendChild(el("div", "micro-ih-title", isRotary ? s.knobHeaderTitle : meta.title));
  headText.appendChild(el("div", "micro-ih-sub", isRotary ? s.knobHeaderSub : meta.desc || s.cmdHeaderSub));
  head.appendChild(headText);
  insp.appendChild(head);

  const body = el("div", "micro-ib");
  if (isRotary) {
    const tabs = el("div", "micro-rotary-tabs");
    tabs.setAttribute("role", "tablist");
    for (const rk of ROTARY_KEYS) {
      const rMeta = s.keys[rk];
      const active = rk === keyCode;
      const tabBtn = btn(
        active ? "micro-rotary-tab is-active" : "micro-rotary-tab",
        rMeta.short,
        () => selectTarget(rk),
        {
          icon: ACTION_KEY_ICONS[rk],
          iconSize: 12,
          pressed: active,
          testId: `micro-rotary-tab-${rk}`,
        }
      );
      tabs.appendChild(tabBtn);
    }
    body.appendChild(tabs);
  }

  const savedEntry = findKeyEntry(snap, keyCode);
  ensureDraftForSelection();
  const isDirty = !bindingsSemanticallyEqual(keyCode, uiState.draftBinding, savedEntry?.binding, snap.safe_actions);
  const lab = el("div", "micro-lab");
  lab.appendChild(el("span", "", s.sectionGestures));
  lab.appendChild(
    el("span", isDirty ? "micro-pill is-amber" : "micro-pill", isDirty ? s.bindingDirtyBadge : s.bindingSavedBadge)
  );
  body.appendChild(lab);

  body.appendChild(buildGesturePickerRows(snap, keyCode, s));

  const safeNote = el("div", "micro-note");
  safeNote.appendChild(createIcon("shield", 13));
  safeNote.appendChild(el("span", "", s.safetyNoteBody));
  body.appendChild(safeNote);

  insp.appendChild(body);
  return insp;
}

function buildJoystickInspector(s) {
  const meta = s.keys.JOYSTICK;
  const insp = el("aside", "micro-insp");
  insp.dataset.testid = "micro-key-inspector";
  insp.dataset.inspectorKey = "JOYSTICK";

  const head = el("div", "micro-ih");
  const glyph = el("span", "micro-glyph is-cmd");
  glyph.appendChild(createIcon("joystick", 15));
  head.appendChild(glyph);

  const headText = el("div", "");
  headText.appendChild(el("div", "micro-ih-title", meta.title));
  headText.appendChild(el("div", "micro-ih-sub", meta.desc));
  head.appendChild(headText);
  insp.appendChild(head);

  const body = el("div", "micro-ib");
  body.appendChild(el("div", "micro-ih-title", s.joystickNoteTitle));
  body.appendChild(el("div", "micro-note", s.joystickNoteBody));

  const safeNote = el("div", "micro-note");
  safeNote.appendChild(createIcon("shield", 13));
  safeNote.appendChild(el("span", "", s.safetyNoteBody));
  body.appendChild(safeNote);

  insp.appendChild(body);
  return insp;
}

function buildInspectorPane(snap, s) {
  if (uiState.selectedKey === "JOYSTICK") {
    return buildJoystickInspector(s);
  }
  const slotIdx = slotIndexForKey(uiState.selectedKey);
  if (slotIdx >= 0) {
    return buildConversationInspector(snap, slotIdx, s);
  }
  return buildActionOrRotaryInspector(snap, uiState.selectedKey, s);
}

/* =========================================================
   Section 2: Keys & Conversations Group
   ========================================================= */

function buildKeysWorkbenchSection(snap, s) {
  const group = el("section", "micro-group");
  group.id = "sec-keys";

  const calActive = Boolean(snap.calibration?.active);
  const slots = Array.isArray(snap.slots) ? snap.slots : [];
  const anyPinned = slots.some((sl) => Boolean(sl?.pinned));

  const head = el("div", "micro-group-head");
  head.appendChild(el("h2", "micro-group-title", s.sectionKeys));
  if (!calActive && anyPinned) {
    head.appendChild(
      btn("micro-btn micro-btn-quiet", s.btnClearAllBindings, handleClearAllBindings, {
        disabled: Boolean(uiState.busyAction),
        testId: "micro-clear-all",
      })
    );
  }
  group.appendChild(head);

  const card = el("div", "micro-group-card");
  card.dataset.testid = "micro-bindings";

  // Top bar: minimal segmented tabs (对话 / 导航 / 自定义 •) + right-aligned actions
  const tool = el("div", "micro-wb-tool");
  const seg = el("div", "micro-seg");
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", s.presetGroupLabel);

  const activePreset = snap.active_preset || "conversations";
  const convTab = el("button", activePreset === "conversations" ? "is-on" : "");
  convTab.type = "button";
  convTab.disabled = Boolean(uiState.busyAction) || calActive;
  convTab.dataset.testid = "micro-preset-conversations";
  convTab.setAttribute("aria-pressed", activePreset === "conversations" ? "true" : "false");
  convTab.textContent = s.presetConversations;
  convTab.addEventListener("click", () => handlePresetSwitch("conversations"));
  seg.appendChild(convTab);

  const navTab = el("button", activePreset === "navigation" ? "is-on" : "");
  navTab.type = "button";
  navTab.disabled = Boolean(uiState.busyAction) || calActive;
  navTab.dataset.testid = "micro-preset-navigation";
  navTab.setAttribute("aria-pressed", activePreset === "navigation" ? "true" : "false");
  navTab.textContent = s.presetNavigation;
  navTab.addEventListener("click", () => handlePresetSwitch("navigation"));
  seg.appendChild(navTab);

  const customTab = el("button", activePreset === "custom" ? "is-static is-on" : "is-static");
  customTab.type = "button";
  customTab.disabled = true;
  customTab.dataset.testid = "micro-preset-custom";
  customTab.appendChild(el("span", "", s.presetCustom));
  if (activePreset === "custom") {
    customTab.appendChild(el("span", "micro-seg-dot"));
  }
  seg.appendChild(customTab);
  tool.appendChild(seg);

  const toolRight = el("div", "micro-wb-tool-right");
  if (snap.can_undo && !calActive) {
    toolRight.appendChild(
      btn("micro-btn micro-btn-quiet", s.btnUndoShort, handleUndo, {
        icon: "undo",
        iconSize: 12,
        disabled: Boolean(uiState.busyAction),
        testId: "micro-undo-btn",
      })
    );
  }

  const locateBtn = el("button", calActive ? "micro-locate is-on" : "micro-locate");
  locateBtn.type = "button";
  locateBtn.disabled = Boolean(uiState.busyAction);
  locateBtn.dataset.testid = "micro-locate-calibrate";
  if (calActive) {
    locateBtn.appendChild(el("span", "micro-pulse-dot"));
    locateBtn.appendChild(el("span", "", s.btnCalibratingActive));
    locateBtn.addEventListener("click", handleCancelCalibration);
  } else {
    locateBtn.appendChild(createIcon("locate", 13));
    locateBtn.appendChild(el("span", "", s.btnKeyLocateCalibrate));
    locateBtn.addEventListener("click", () => handleStartCalibration(false));
  }
  toolRight.appendChild(locateBtn);
  tool.appendChild(toolRight);
  card.appendChild(tool);

  const calBanner = buildCalibrationBanner(snap, s);
  if (calBanner) {
    card.appendChild(calBanner);
  }

  // 2-Column Split: 4x4 Hardware Stage + Contextual Inspector
  const wbWrap = el("div", "micro-wb-wrap");
  const wb = el("div", "micro-wb");
  wb.appendChild(buildHardwareStage(snap, s));
  wb.appendChild(buildInspectorPane(snap, s));
  wbWrap.appendChild(wb);
  card.appendChild(wbWrap);

  // 5-tier status color legend footer
  const legend = el("div", "micro-legend");
  for (const tier of LEGEND_STATUSES) {
    const item = el("span", "micro-legend-item");
    const swatch = el("i");
    swatch.style.setProperty("--g", glowTripletForStatus(tier));
    item.appendChild(swatch);
    item.appendChild(el("span", "", s.statusLabels[tier]));
    legend.appendChild(item);
  }
  legend.appendChild(
    el("span", "micro-legend-right", calActive ? s.legendHintCalibrating : s.legendHintNormal)
  );
  card.appendChild(legend);

  group.appendChild(card);
  return group;
}

/* =========================================================
   Section 3: Lighting & Section 4: Advanced
   ========================================================= */

function buildSettingsRow(iconName, titleNodeOrText, hintText, controlNode) {
  const row = el("div", "micro-row");
  const left = el("div", "micro-row-left");
  const ico = el("span", "micro-row-ico");
  ico.appendChild(createIcon(iconName, 14));
  left.appendChild(ico);

  const body = el("div", "micro-row-body");
  const titleWrap = el("div", "micro-row-title");
  if (typeof titleNodeOrText === "string") {
    titleWrap.textContent = titleNodeOrText;
  } else if (titleNodeOrText) {
    titleWrap.appendChild(titleNodeOrText);
  }
  body.appendChild(titleWrap);
  if (hintText) {
    body.appendChild(el("div", "micro-row-hint", hintText));
  }
  left.appendChild(body);
  row.appendChild(left);

  if (controlNode) {
    const right = el("div", "micro-row-right");
    right.appendChild(controlNode);
    row.appendChild(right);
  }
  return row;
}

function buildSwitchControl(checked, labelText, onClick, { disabled = false, testId = "" } = {}) {
  const sw = el("button", "micro-switch");
  sw.type = "button";
  sw.disabled = Boolean(disabled);
  sw.setAttribute("role", "switch");
  sw.setAttribute("aria-checked", checked ? "true" : "false");
  sw.setAttribute("aria-label", labelText);
  if (testId) sw.dataset.testid = testId;
  sw.appendChild(el("span", "micro-switch-thumb"));
  sw.addEventListener("click", onClick);
  return sw;
}

function buildLightingSection(snap, s) {
  const group = el("section", "micro-group");
  group.id = "sec-lights";

  const head = el("div", "micro-group-head");
  head.appendChild(el("h2", "micro-group-title", s.sectionLights));
  group.appendChild(head);

  const card = el("div", "micro-group-card micro-rows");
  const lights = snap.lights || {};
  const cal = snap.calibration || {};
  const lightsOn = Boolean(lights.enabled);
  const savedBrightness = Number(lights.brightness) || 80;
  const shownBrightness = uiState.brightnessDraft !== null ? uiState.brightnessDraft : savedBrightness;

  // Row 1: Enable RGB status lights
  card.appendChild(
    buildSettingsRow(
      "sun",
      s.lightsEnabledLabel,
      s.lightsEnabledHint,
      buildSwitchControl(lightsOn, s.lightsEnabledLabel, handleToggleLightsEnabled, {
        disabled: Boolean(uiState.busyAction),
        testId: "micro-lights-switch",
      })
    )
  );

  // Row 2: Light brightness (− / range / + / inline 应用 — zero setTimeout debounce!)
  const brightTitle = activeDoc().createDocumentFragment();
  brightTitle.appendChild(el("span", "", s.brightnessLabel));
  const valPill = el("span", "micro-pill tabular", `${shownBrightness}%`);
  valPill.dataset.testid = "micro-brightness-value";
  brightTitle.appendChild(valPill);

  const liveBrightness = () =>
    uiState.brightnessDraft !== null
      ? uiState.brightnessDraft
      : Number(uiState.snapshot?.lights?.brightness) || 80;

  const brightControls = el("div", "micro-row-right");
  const minusBtn = btn(
    "micro-btn micro-btn-icon-sm",
    "−",
    () => commitBrightnessNow(Math.max(10, liveBrightness() - 10)),
    {
      disabled: !lightsOn || Boolean(uiState.busyAction) || shownBrightness <= 10,
      ariaLabel: s.brightnessDownAria,
      testId: "micro-brightness-down",
    }
  );
  brightControls.appendChild(minusBtn);

  const range = el("input", "micro-range");
  range.type = "range";
  range.min = "10";
  range.max = "100";
  range.step = "5";
  range.value = String(shownBrightness);
  range.disabled = !lightsOn || Boolean(uiState.busyAction);
  range.dataset.testid = "micro-brightness-slider";
  range.setAttribute("aria-label", s.brightnessLabel);

  const applyBtn = btn(
    "micro-btn micro-btn-accent",
    s.btnApplyBrightness,
    () => {
      const target = uiState.brightnessDraft !== null ? uiState.brightnessDraft : Number(range.value) || savedBrightness;
      commitBrightnessNow(target);
    },
    {
      disabled: !lightsOn || Boolean(uiState.busyAction),
      testId: "micro-brightness-apply",
    }
  );
  applyBtn.dataset.action = "apply-brightness";
  applyBtn.hidden = !(uiState.brightnessDraft !== null && uiState.brightnessDraft !== savedBrightness);

  range.addEventListener("pointerdown", () => {
    if (pointerReleaseTimer !== null) {
      cancelMacrotask(pointerReleaseTimer);
      pointerReleaseTimer = null;
    }
    uiState.isDraggingRange = true;
  });
  const endRangeDrag = () => {
    if (uiState.isDraggingRange) {
      scheduleInteractionRelease();
    }
  };
  range.addEventListener("pointerup", endRangeDrag);
  range.addEventListener("pointercancel", endRangeDrag);

  // [P0-2] "input" updates local draft & % text & reveals inline "应用" ONLY (zero RPC!)
  range.addEventListener("input", () => {
    const v = Math.max(10, Math.min(100, Math.round(Number(range.value) || 80)));
    uiState.brightnessDraft = v;
    valPill.textContent = `${v}%`;
    const latestSaved = Number(uiState.snapshot?.lights?.brightness) || 80;
    applyBtn.hidden = v === latestSaved;
    minusBtn.disabled = !lightsOn || Boolean(uiState.busyAction) || v <= 10;
    plusBtn.disabled = !lightsOn || Boolean(uiState.busyAction) || v >= 100;
  });

  // [P0-2] "click" on range commits synchronously inside real click user gesture if changed!
  range.addEventListener("click", () => {
    const v = Math.max(10, Math.min(100, Math.round(Number(range.value) || 80)));
    const latestSaved = Number(uiState.snapshot?.lights?.brightness) || 80;
    if (v !== latestSaved) {
      commitBrightnessNow(v);
    }
  });

  brightControls.appendChild(range);

  const plusBtn = btn(
    "micro-btn micro-btn-icon-sm",
    "+",
    () => commitBrightnessNow(Math.min(100, liveBrightness() + 10)),
    {
      disabled: !lightsOn || Boolean(uiState.busyAction) || shownBrightness >= 100,
      ariaLabel: s.brightnessUpAria,
      testId: "micro-brightness-up",
    }
  );
  brightControls.appendChild(plusBtn);
  brightControls.appendChild(applyBtn);

  card.appendChild(buildSettingsRow("sun", brightTitle, "", brightControls));

  // Row 3: Auto-fill unbound conversation keys
  card.appendChild(
    buildSettingsRow(
      "sparkles",
      s.autoFillLabel,
      s.autoFillHint,
      buildSwitchControl(Boolean(snap.auto_fill_slots), s.autoFillLabel, handleToggleAutoFill, {
        disabled: Boolean(uiState.busyAction),
        testId: "micro-autofill-switch",
      })
    )
  );

  // Row 4: Replica 6-key light calibration
  const calTitle = activeDoc().createDocumentFragment();
  calTitle.appendChild(el("span", "", s.calRowTitle));
  const verified = Boolean(lights.effective_verified || lights.verified);
  calTitle.appendChild(
    el("span", verified ? "micro-pill is-green" : "micro-pill", verified ? s.calVerifiedBadge : s.calUnverifiedBadge)
  );
  card.appendChild(
    buildSettingsRow(
      "target",
      calTitle,
      s.calRowHint,
      btn(
        "micro-btn",
        verified ? s.btnRecalibrate : s.btnStartCalibrationShort,
        () => handleStartCalibration(true),
        {
          disabled: Boolean(uiState.busyAction) || Boolean(cal.active),
          testId: "micro-calibration-start",
        }
      )
    )
  );

  group.appendChild(card);
  return group;
}

function buildAdvancedSection(snap, s) {
  const group = el("section", "micro-group");
  group.id = "sec-advanced";

  const head = el("div", "micro-group-head");
  head.appendChild(el("h2", "micro-group-title", s.sectionAdvanced));
  group.appendChild(head);

  const card = el("div", "micro-group-card micro-rows");
  const dev = snap.device || {};
  const cleanVer = cleanFirmwareVersion(dev.firmware_version);
  let fwSummary = s.advFirmwareOffline;
  if (dev.connected || cleanVer) {
    const prod = String(dev.product || "").trim() || s.defaultProductName;
    const fwLabel = dev.is_replica
      ? s.firmwareCommunity(cleanVer)
      : isOfficialNonReplica(dev)
        ? s.firmwareOfficial(cleanVer)
        : s.firmwareGeneric(cleanVer);
    const tr = dev.connected ? transportShortText(dev.transport, s) : s.transportOffline;
    fwSummary = `${prod} · ${fwLabel} · ${tr}`;
  }

  // Row 1: Firmware & device summary
  card.appendChild(buildSettingsRow("info", s.advFirmwareLabel, fwSummary, null));

  // Row 2: Single-step Undo
  card.appendChild(
    buildSettingsRow(
      "undo",
      s.btnUndo,
      s.advUndoHint,
      btn("micro-btn", s.btnUndoShort, handleUndo, {
        icon: "undo",
        iconSize: 12,
        disabled: !snap.can_undo || Boolean(uiState.busyAction),
        testId: "micro-adv-undo",
      })
    )
  );

  // Row 3: Import / Export JSON
  card.appendChild(
    buildSettingsRow(
      "transfer",
      s.advImportExportLabel,
      s.advImportExportHint,
      btn("micro-btn", s.btnImportExport, openImportExportModal, {
        icon: "transfer",
        iconSize: 12,
        disabled: Boolean(uiState.busyAction),
        testId: "micro-adv-import-export",
      })
    )
  );

  // Row 4: Read-only safety guarantee
  card.appendChild(buildSettingsRow("shield", s.safetyNoteTitle, s.safetyNoteBody, null));

  group.appendChild(card);
  return group;
}

/* =========================================================
   Import / Export Modal (Pure div + textarea + buttons)
   ========================================================= */

function renderModal() {
  const doc = activeDoc();
  const modalRoot = doc?.getElementById("modal-root");
  if (!modalRoot) return;
  modalRoot.replaceChildren();
  if (!uiState.modal || uiState.modal.kind !== "import_export") return;

  const s = i18n();
  const backdrop = el("div", "micro-modal-backdrop");
  backdrop.dataset.testid = "micro-import-export-modal";
  backdrop.addEventListener("click", (ev) => {
    if (ev.target === backdrop) {
      closeModal();
    }
  });

  const dialog = el("div", "micro-modal");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-label", s.modalImportExportTitle);

  const head = el("div", "micro-modal-head");
  head.appendChild(el("h2", "micro-modal-title", s.modalImportExportTitle));
  head.appendChild(
    btn("micro-strip-ibtn", "", closeModal, {
      icon: "x",
      iconSize: 15,
      ariaLabel: s.btnCloseModal,
      testId: "micro-modal-close-x",
    })
  );
  dialog.appendChild(head);
  dialog.appendChild(el("div", "micro-row-hint", s.modalImportExportDesc));

  const textarea = el("textarea", "micro-textarea");
  textarea.spellcheck = false;
  textarea.placeholder = s.modalTextareaPlaceholder;
  textarea.setAttribute("aria-label", s.modalTextareaLabel);
  textarea.dataset.testid = "micro-modal-textarea";
  textarea.value = uiState.modal.text || "";
  textarea.disabled = Boolean(uiState.modal.loading);

  const errorNode = el("div", "micro-modal-error", uiState.modal.error || "");
  errorNode.hidden = !uiState.modal.error;

  textarea.addEventListener("input", () => {
    if (uiState.modal) {
      uiState.modal.text = textarea.value;
      if (uiState.modal.error) {
        uiState.modal.error = "";
        errorNode.hidden = true;
      }
    }
  });
  dialog.appendChild(textarea);
  dialog.appendChild(errorNode);

  const foot = el("div", "micro-modal-foot");
  const left = el("div", "micro-modal-foot-group");
  left.appendChild(
    btn("micro-btn", s.btnRefreshExport, reloadExportedKeymap, {
      icon: "refresh",
      iconSize: 12,
      disabled: Boolean(uiState.modal.loading),
      testId: "micro-modal-reload",
    })
  );

  const copyBtnNode = btn(
    "micro-btn",
    uiState.modal.copied ? s.btnCopiedJson : s.btnCopyJson,
    () => handleCopyExportJson(copyBtnNode, errorNode),
    {
      icon: "copy",
      iconSize: 12,
      disabled: Boolean(uiState.modal.loading),
      testId: "micro-modal-copy",
    }
  );
  left.appendChild(copyBtnNode);
  foot.appendChild(left);

  const right = el("div", "micro-modal-foot-group");
  right.appendChild(
    btn("micro-btn", s.btnCloseModal, closeModal, {
      testId: "micro-modal-close",
    })
  );
  right.appendChild(
    btn("micro-btn micro-btn-pill-primary", s.btnApplyImport, handleApplyImportedJson, {
      icon: "check",
      iconSize: 12,
      disabled: Boolean(uiState.modal.loading),
      testId: "micro-modal-import",
    })
  );
  foot.appendChild(right);

  dialog.appendChild(foot);
  backdrop.appendChild(dialog);
  modalRoot.appendChild(backdrop);
}

/* =========================================================
   Full Page Shell & Right-Hand TOC ("本页目录")
   ========================================================= */

function buildTocNav(s) {
  const nav = el("nav", "micro-toc");
  nav.setAttribute("aria-label", s.tocTitle);
  nav.appendChild(el("div", "micro-toc-title", s.tocTitle));

  const list = el("div", "micro-toc-list");
  const items = [
    ["sec-device", s.sectionDevice],
    ["sec-keys", s.sectionKeys],
    ["sec-lights", s.sectionLights],
    ["sec-advanced", s.sectionAdvanced],
  ];
  for (const [secId, label] of items) {
    const link = el(
      "button",
      uiState.activeSection === secId ? "micro-toc-link is-active" : "micro-toc-link",
      label
    );
    link.type = "button";
    link.addEventListener("click", () => {
      uiState.activeSection = secId;
      const target = activeDoc()?.getElementById(secId);
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      renderAll();
    });
    list.appendChild(link);
  }
  nav.appendChild(list);
  return nav;
}

// [P1-1] renderAll updates #app ONLY and NEVER calls renderModal(), so background
// 45s ui.invalidate refreshes never tear down an open Import/Export modal textarea!
function renderAll() {
  const doc = activeDoc();
  const appRoot = doc?.getElementById("app");
  if (!appRoot) return;
  const s = i18n();

  if (uiState.loading && !uiState.snapshot) {
    const center = el("div", "micro-center-state");
    center.appendChild(el("div", "", s.loadingText));
    appRoot.replaceChildren(center);
    return;
  }

  if (uiState.loadError && !uiState.snapshot) {
    const center = el("div", "micro-center-state");
    center.appendChild(createIcon("alert", 22));
    center.appendChild(el("div", "micro-ih-title", s.loadErrorTitle));
    center.appendChild(el("div", "micro-row-hint", s.loadErrorBody));
    center.appendChild(
      btn("micro-btn micro-btn-pill-primary", s.btnRetryLoad, () => refreshWorkbench({ force: true }), {
        icon: "refresh",
        iconSize: 13,
      })
    );
    appRoot.replaceChildren(center);
    return;
  }

  const snap = uiState.snapshot;
  if (!snap) return;

  const shell = el("div", "micro-shell");
  const mainCol = el("main", "micro-main-col");

  const pageHead = el("header", "micro-page-head");
  pageHead.appendChild(el("h1", "micro-page-title", s.appTitle));
  pageHead.appendChild(el("p", "micro-page-sub", s.appSubtitle));
  mainCol.appendChild(pageHead);

  mainCol.appendChild(buildDeviceSection(snap, s));
  mainCol.appendChild(buildKeysWorkbenchSection(snap, s));
  mainCol.appendChild(buildLightingSection(snap, s));
  mainCol.appendChild(buildAdvancedSection(snap, s));

  shell.appendChild(mainCol);
  shell.appendChild(buildTocNav(s));
  appRoot.replaceChildren(shell);
}

export function bootWorkbench() {
  const win = activeWin();
  const doc = activeDoc();

  if (pendingFlushTimer !== null) {
    cancelMacrotask(pendingFlushTimer);
    pendingFlushTimer = null;
  }
  if (pointerReleaseTimer !== null) {
    cancelMacrotask(pointerReleaseTimer);
    pointerReleaseTimer = null;
  }

  // Reset ephemeral state on fresh boot
  uiState.loading = true;
  uiState.loadError = false;
  uiState.snapshot = null;
  uiState.pendingSnapshot = null;
  uiState.isDraggingRange = false;
  uiState.isPointerDown = false;
  uiState.deviceMenuOpen = false;
  uiState.brightnessDraft = null;
  uiState.busyAction = "";
  uiState.modal = null;

  const initLocale = detectBrowserLocale(activeNav());
  if (doc) {
    doc.title = createI18n(initLocale).appTitle;
    if (doc.documentElement) {
      doc.documentElement.lang = htmlLangForLocale(initLocale);
    }
  }

  refreshCoord = createRefreshCoordinator(() => queryWorkbenchState({}, win), 48);

  const unsubTheme = subscribeTheme((theme) => {
    uiState.theme = theme;
  }, win);

  const unsubInv = subscribeInvalidate(
    () => {
      refreshCoord.schedule(
        (snap) => handleBackgroundSnapshot(snap),
        () => {}
      );
    },
    { debounceMs: 0, win }
  );

  const onKeyDown = (ev) => {
    if (ev.key === "Escape") {
      if (uiState.modal) {
        closeModal();
      } else if (uiState.deviceMenuOpen) {
        uiState.deviceMenuOpen = false;
        renderAll();
      }
    }
  };

  const onDocClick = () => {
    if (uiState.deviceMenuOpen) {
      uiState.deviceMenuOpen = false;
      renderAll();
    }
  };

  const onPointerDown = () => {
    if (pointerReleaseTimer !== null) {
      cancelMacrotask(pointerReleaseTimer);
      pointerReleaseTimer = null;
    }
    uiState.isPointerDown = true;
  };

  const onPointerEnd = () => {
    if (uiState.isPointerDown || uiState.isDraggingRange) {
      scheduleInteractionRelease();
    }
  };

  const onWindowBlur = () => {
    if (pointerReleaseTimer !== null) {
      cancelMacrotask(pointerReleaseTimer);
      pointerReleaseTimer = null;
    }
    uiState.isPointerDown = false;
    uiState.isDraggingRange = false;
    scheduleDeferredFlush();
  };

  const onFocusOut = () => {
    scheduleDeferredFlush();
  };

  if (win && typeof win.addEventListener === "function") {
    win.addEventListener("keydown", onKeyDown);
    win.addEventListener("pointerdown", onPointerDown, true);
    win.addEventListener("pointerup", onPointerEnd, true);
    win.addEventListener("pointercancel", onPointerEnd, true);
    win.addEventListener("blur", onWindowBlur);
  }
  if (doc && typeof doc.addEventListener === "function") {
    doc.addEventListener("click", onDocClick);
  }
  const appRoot = doc?.getElementById("app");
  if (appRoot && typeof appRoot.addEventListener === "function") {
    appRoot.addEventListener("focusout", onFocusOut);
  }

  renderAll();
  const initialLoad = refreshWorkbench({ force: true });

  return {
    initialLoad,
    dispose() {
      if (toastHideTimer !== null) {
        clearTimeout(toastHideTimer);
        toastHideTimer = null;
      }
      if (copyResetTimer !== null) {
        clearTimeout(copyResetTimer);
        copyResetTimer = null;
      }
      if (pendingFlushTimer !== null) {
        cancelMacrotask(pendingFlushTimer);
        pendingFlushTimer = null;
      }
      if (pointerReleaseTimer !== null) {
        cancelMacrotask(pointerReleaseTimer);
        pointerReleaseTimer = null;
      }
      uiState.isPointerDown = false;
      uiState.isDraggingRange = false;
      if (refreshCoord) {
        refreshCoord.dispose();
        refreshCoord = null;
      }
      if (typeof unsubTheme === "function") unsubTheme();
      if (typeof unsubInv === "function") unsubInv();
      if (win && typeof win.removeEventListener === "function") {
        win.removeEventListener("keydown", onKeyDown);
        win.removeEventListener("pointerdown", onPointerDown, true);
        win.removeEventListener("pointerup", onPointerEnd, true);
        win.removeEventListener("pointercancel", onPointerEnd, true);
        win.removeEventListener("blur", onWindowBlur);
      }
      if (doc && typeof doc.removeEventListener === "function") {
        doc.removeEventListener("click", onDocClick);
      }
      if (appRoot && typeof appRoot.removeEventListener === "function") {
        appRoot.removeEventListener("focusout", onFocusOut);
      }
    },
  };
}

if (
  typeof document !== "undefined" &&
  document.getElementById("app") &&
  !globalThis.__CODEX_MICRO_SKIP_AUTO_BOOT__
) {
  bootWorkbench();
}
