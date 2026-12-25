// Codex Micro — Offline Privileged 1:1 4x4 Interactive Hardware Workbench
// Pure DOM construction, zero external dependencies, strict Keymap v2 & Bridge v2 alignment.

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
  formatActionLabel,
  formatFriendlyDeviceError,
  htmlLangForLocale,
} from "./i18n.js";
import { createIcon } from "./icons.js";

export const CONVERSATION_KEYS = Object.freeze(["AG00", "AG01", "AG02", "AG03", "AG04", "AG05"]);
export const ROW3_ACTION_KEYS = Object.freeze(["ACT06", "ACT07", "ACT08", "ACT09"]);
export const ROTARY_KEYS = Object.freeze(["ENC_CCW", "ENC_CLK", "ENC_CW"]);
export const PULSE_KEYS = new Set(["ENC_CCW", "ENC_CW"]);
export const OFFICIAL_FIRMWARES = new Set(["0.4.1", "0.6.1", "0.6.3"]);

const ACTION_KEY_ICONS = {
  ACT06: "bolt",
  ACT07: "circleCheck",
  ACT08: "circleX",
  ACT09: "gitBranch",
  ACT10: "mic",
  ACT11: "edit",
  ACT12: "terminal",
  ENC_CCW: "rotateCcw",
  ENC_CLK: "disc",
  ENC_CW: "rotateCw",
  JOYSTICK: "joystick",
};

const TEST_LED_BLUE = [37, 99, 235];
const TEST_LED_DURATION_MS = 900;

export function slotIndexForKey(keyCode) {
  return CONVERSATION_KEYS.indexOf(keyCode);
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

export function shouldSpanVoiceKey2U(snapshot) {
  if (!isOfficialNonReplica(snapshot?.device)) return false;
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

/* =========================================================
   Interactive DOM Runtime
   ========================================================= */

const uiState = {
  loading: true,
  loadError: "",
  snapshot: null,
  selectedKey: "AG00",
  slotGesturesExpanded: false,
  draftKey: "",
  draftBinding: null,
  brightnessDraft: null,
  busyAction: "",
  modal: null,
  theme: { dark: false, vars: {} },
};

let brightnessDebounceTimer = null;
let toastHideTimer = null;
let refreshCoord = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function btn(className, label, onClick, { icon = "", iconSize = 14, disabled = false, pressed, ariaLabel } = {}) {
  const node = el("button", className);
  node.type = "button";
  node.disabled = Boolean(disabled);
  if (pressed !== undefined) {
    node.setAttribute("aria-pressed", pressed ? "true" : "false");
  }
  if (ariaLabel) {
    node.setAttribute("aria-label", ariaLabel);
  }
  if (icon) {
    node.appendChild(createIcon(icon, iconSize));
  }
  if (label) {
    node.appendChild(el("span", "", label));
  }
  if (typeof onClick === "function") {
    node.addEventListener("click", onClick);
  }
  return node;
}

function i18n() {
  return createI18n(uiState.snapshot?.locale || "en");
}

function showToast(message, isError = false) {
  const toastRoot = document.getElementById("toast-root");
  if (!toastRoot || !message) return;
  toastRoot.replaceChildren();
  const pill = el("div", isError ? "cm-toast is-error" : "cm-toast");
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
  const s = i18n();
  const code = String(err?.code || "").trim();
  if (code === "forbidden_action") return s.errForbiddenAction;
  if (code === "nothing_to_undo") return s.errNothingToUndo;
  if (fallbackKey === "errInvalidImport" && code === "invalid_params") return s.errInvalidImport;
  return err?.message || s[fallbackKey] || s.errGeneric;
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
    uiState.selectedKey = keyCode;
    uiState.draftKey = "";
    uiState.draftBinding = null;
    const slotIdx = slotIndexForKey(keyCode);
    if (slotIdx >= 0) {
      const sl = uiState.snapshot?.slots?.[slotIdx];
      uiState.slotGesturesExpanded = sl?.mode === "custom";
    }
  }
  ensureDraftForSelection();
  renderAll();
}

function applyIncomingState(snapshot) {
  const prevKey = uiState.selectedKey;
  const savedEntryBefore = findKeyEntry(uiState.snapshot, prevKey);
  const hadDirtyDraft =
    uiState.draftKey === prevKey &&
    uiState.draftBinding &&
    savedEntryBefore &&
    !bindingsSemanticallyEqual(prevKey, uiState.draftBinding, savedEntryBefore.binding, uiState.snapshot?.safe_actions);

  uiState.snapshot = snapshot;
  uiState.loading = false;
  uiState.loadError = "";

  const locale = snapshot?.locale || "en";
  document.title = createI18n(locale).appTitle;
  document.documentElement.lang = htmlLangForLocale(locale);

  if (uiState.selectedKey === "ACT11" && shouldSpanVoiceKey2U(snapshot)) {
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

async function refreshWorkbench() {
  if (!refreshCoord) return;
  try {
    await refreshCoord.runNow(
      (snap) => applyIncomingState(snap),
      (err) => {
        if (!uiState.snapshot) {
          uiState.loading = false;
          uiState.loadError = err?.message || "Unable to query workbench_state";
          renderAll();
        }
      }
    );
  } catch {
    // Handled inside onError callback.
  }
}

async function runMutation(actionName, params, { successToast = "", clearDraft = false, silent = false } = {}) {
  uiState.busyAction = actionName;
  renderAll();
  try {
    const res = await invokeAction(actionName, params);
    if (clearDraft) {
      uiState.draftKey = "";
      uiState.draftBinding = null;
    }
    await refreshWorkbench();
    const toastMsg = res?.toast || successToast;
    if (!silent && toastMsg) {
      showToast(toastMsg, false);
    }
    return { ok: true, res };
  } catch (err) {
    if (!silent) {
      showToast(translateRpcError(err), true);
    }
    return { ok: false, err };
  } finally {
    uiState.busyAction = "";
    renderAll();
  }
}

/* =========================================================
   Action Handlers (All 15 ui.action RPCs)
   ========================================================= */

function handleReconnect() {
  const s = i18n();
  runMutation("reconnect_device", {}, { successToast: s.toastReconnectSent });
}

function handleToggleLightsEnabled() {
  const cur = Boolean(uiState.snapshot?.lights?.enabled);
  const s = i18n();
  runMutation("set_lights_config", { enabled: !cur }, { successToast: s.toastLightsUpdated });
}

function handleToggleAutoFill() {
  const cur = Boolean(uiState.snapshot?.auto_fill_slots);
  const s = i18n();
  runMutation("set_lights_config", { auto_fill_slots: !cur }, { successToast: s.toastLightsUpdated });
}

function scheduleBrightnessCommit(nextVal) {
  const clamped = Math.max(10, Math.min(100, Math.round(Number(nextVal) || 80)));
  uiState.brightnessDraft = clamped;
  if (brightnessDebounceTimer) clearTimeout(brightnessDebounceTimer);
  brightnessDebounceTimer = setTimeout(async () => {
    brightnessDebounceTimer = null;
    const target = uiState.brightnessDraft;
    uiState.brightnessDraft = null;
    if (target === null || target === uiState.snapshot?.lights?.brightness) {
      renderAll();
      return;
    }
    await runMutation("set_lights_config", { brightness: target }, { silent: true });
  }, 180);
}

function handlePresetSwitch(preset) {
  if (preset !== "conversations" && preset !== "navigation") return;
  const s = i18n();
  runMutation("apply_preset", { preset }, { successToast: s.toastPresetApplied, clearDraft: true });
}

function handleUndo() {
  if (!uiState.snapshot?.can_undo) return;
  const s = i18n();
  runMutation("undo_keymap", {}, { successToast: s.toastUndone, clearDraft: true });
}

function handleStartCalibration() {
  runMutation("start_calibration", {});
}

async function handleAdvanceCalibration(logicalSlot) {
  const s = i18n();
  uiState.selectedKey = CONVERSATION_KEYS[logicalSlot] || "AG00";
  const out = await runMutation("advance_calibration", { logical_slot: logicalSlot }, { silent: true });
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
}

function handleRetryCalibrationStep() {
  runMutation("retry_calibration_step", {});
}

function handleCancelCalibration() {
  const s = i18n();
  runMutation("cancel_calibration", {}, { successToast: s.toastCalibrationCancelled });
}

function handleAssignSlot(slotIdx, encodedValue) {
  const s = i18n();
  if (!encodedValue) {
    runMutation(
      "assign_slot",
      { slot: slotIdx, machine_id: "", session_id: "", title: "", pinned: false },
      { successToast: s.toastSlotAssigned }
    );
    return;
  }
  const sepIdx = encodedValue.indexOf("\n");
  if (sepIdx <= 0) return;
  const machineId = encodedValue.slice(0, sepIdx);
  const sessionId = encodedValue.slice(sepIdx + 1);
  const found = (uiState.snapshot?.available_sessions || []).find(
    (item) => item.machine_id === machineId && item.session_id === sessionId
  );
  const title = found?.title || sessionId;
  runMutation(
    "assign_slot",
    { slot: slotIdx, machine_id: machineId, session_id: sessionId, title, pinned: true },
    { successToast: s.toastSlotAssigned }
  );
}

function handleSetSlotMode(slotIdx, mode) {
  const s = i18n();
  runMutation("set_slot_mode", { slot: slotIdx, mode }, { successToast: s.toastSlotModeSaved, clearDraft: true });
}

function handleApplyAllSlotMode(mode) {
  const targetMode = mode === "direct_open" ? "direct_open" : "preview_open";
  const s = i18n();
  runMutation("apply_all_slot_mode", { mode: targetMode }, { successToast: s.toastAllSlotModeSaved, clearDraft: true });
}

async function handleTestKeyLight(slotIdx) {
  const snap = uiState.snapshot;
  if (!snap?.device?.connected) return;
  const s = i18n();
  const map = snap.lights?.led_map;
  const ledId =
    Array.isArray(map) && typeof map[slotIdx] === "number" && map[slotIdx] >= 0 && map[slotIdx] < 6
      ? map[slotIdx]
      : slotIdx;

  uiState.busyAction = "test_led";
  renderAll();
  try {
    const res = await invokeAction("test_led", {
      led_id: ledId,
      color: TEST_LED_BLUE,
      duration_ms: TEST_LED_DURATION_MS,
    });
    if (res?.data && res.data.ok === false) {
      showToast(s.toastTestLedFail, true);
    } else {
      showToast(res?.toast || s.toastTestLedOk, false);
    }
  } catch (err) {
    showToast(translateRpcError(err), true);
  } finally {
    uiState.busyAction = "";
    renderAll();
  }
}

function handleSaveBinding() {
  const snap = uiState.snapshot;
  if (!snap || !uiState.draftBinding || uiState.selectedKey === "JOYSTICK") return;
  const s = i18n();
  const payload = buildSaveBindingPayload(uiState.selectedKey, uiState.draftBinding, snap.safe_actions);
  runMutation("save_binding", payload, { successToast: s.toastBindingSaved, clearDraft: true });
}

async function openImportExportModal() {
  uiState.modal = {
    kind: "import_export",
    text: "",
    error: "",
    copied: false,
    loading: true,
  };
  renderModal();
  await reloadExportedKeymap();
}

async function reloadExportedKeymap() {
  if (!uiState.modal) return;
  uiState.modal.loading = true;
  uiState.modal.error = "";
  renderModal();
  try {
    const res = await invokeAction("export_keymap", {});
    const jsonText = typeof res?.data?.keymap_json === "string" ? res.data.keymap_json : "";
    if (uiState.modal) {
      uiState.modal.text = jsonText;
      uiState.modal.loading = false;
      renderModal();
    }
  } catch (err) {
    if (uiState.modal) {
      uiState.modal.loading = false;
      uiState.modal.error = translateRpcError(err);
      renderModal();
    }
  }
}

async function handleCopyExportJson() {
  if (!uiState.modal) return;
  const s = i18n();
  const res = await copyText(uiState.modal.text || "");
  if (res.ok) {
    uiState.modal.copied = true;
    renderModal();
    showToast(s.toastCopied, false);
    setTimeout(() => {
      if (uiState.modal) {
        uiState.modal.copied = false;
        renderModal();
      }
    }, 1600);
  } else {
    uiState.modal.error = res.error || s.errGeneric;
    renderModal();
  }
}

async function handleApplyImportedJson() {
  if (!uiState.modal) return;
  const s = i18n();
  const raw = String(uiState.modal.text || "").trim();
  if (!raw) {
    uiState.modal.error = s.importEmptyErr;
    renderModal();
    return;
  }
  uiState.modal.loading = true;
  uiState.modal.error = "";
  renderModal();
  try {
    await invokeAction("import_keymap", { keymap_json: raw });
    uiState.modal = null;
    uiState.draftKey = "";
    uiState.draftBinding = null;
    renderModal();
    await refreshWorkbench();
    showToast(s.toastImported, false);
  } catch (err) {
    if (uiState.modal) {
      uiState.modal.loading = false;
      uiState.modal.error = translateRpcError(err, "errInvalidImport");
      renderModal();
    }
  }
}

/* =========================================================
   Pure DOM Rendering: Top Strip, Banners, 4x4 Canvas, Inspector
   ========================================================= */

function buildTopHeader(snap, s) {
  const header = el("header", "cm-header");
  const topRow = el("div", "cm-topbar-row");

  // Left: Brand + Connection + Product + Battery + Firmware + Reconnect
  const brand = el("div", "cm-brand-cluster");
  brand.appendChild(el("h1", "cm-title", s.appTitle));

  const dev = snap.device || {};
  const transport = String(dev.transport || "").toLowerCase();
  const isBle = transport === "ble" || transport === "bluetooth";
  const connBadge = el(
    "span",
    dev.connected ? (isBle ? "badge is-ble" : "badge is-online") : "badge"
  );
  connBadge.appendChild(el("span", "status-dot"));
  if (dev.connected) {
    connBadge.appendChild(createIcon(isBle ? "bluetooth" : "usb", 12));
    connBadge.appendChild(el("span", "", isBle ? s.connBle : transport === "usb" ? s.connUsb : s.connOnline));
  } else {
    connBadge.appendChild(el("span", "", s.connOffline));
  }
  brand.appendChild(connBadge);

  const productName = String(dev.product || "").trim();
  if (productName && productName.toLowerCase() !== "codex micro") {
    brand.appendChild(el("span", "badge", productName));
  }

  const cleanVer = cleanFirmwareVersion(dev.firmware_version);
  if (dev.connected || cleanVer || dev.is_replica) {
    const fwText = dev.is_replica
      ? s.firmwareCommunity(cleanVer)
      : isOfficialNonReplica(dev)
        ? s.firmwareOfficial(cleanVer)
        : cleanVer
          ? s.firmwareGeneric(cleanVer)
          : "";
    if (fwText) {
      brand.appendChild(el("span", dev.is_replica ? "badge is-amber" : "badge", fwText));
    }
  }

  if (dev.connected && (dev.battery > 0 || dev.is_charging)) {
    const batBadge = el("span", dev.is_charging ? "badge is-online tabular" : "badge tabular");
    batBadge.appendChild(createIcon(dev.is_charging ? "bolt" : "battery", 12));
    batBadge.appendChild(el("span", "", s.batteryText(dev.battery || 100, Boolean(dev.is_charging))));
    brand.appendChild(batBadge);
  }

  const reconnecting = uiState.busyAction === "reconnect_device";
  brand.appendChild(
    btn(
      "btn btn-sm",
      reconnecting ? s.btnReconnecting : s.btnReconnect,
      handleReconnect,
      { icon: "refresh", iconSize: 13, disabled: reconnecting }
    )
  );
  topRow.appendChild(brand);

  // Right: Preset Switcher + Single-step Undo + Import / Export
  const actions = el("div", "cm-actions-cluster");
  const seg = el("div", "cm-segmented");
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", s.presetGroupLabel);

  const activePreset = snap.active_preset || "conversations";
  const convBtn = btn(
    activePreset === "conversations" ? "cm-seg-btn is-active" : "cm-seg-btn",
    s.presetConversations,
    () => handlePresetSwitch("conversations"),
    { pressed: activePreset === "conversations", disabled: Boolean(uiState.busyAction) }
  );
  const navBtn = btn(
    activePreset === "navigation" ? "cm-seg-btn is-active" : "cm-seg-btn",
    s.presetNavigation,
    () => handlePresetSwitch("navigation"),
    { pressed: activePreset === "navigation", disabled: Boolean(uiState.busyAction) }
  );
  seg.appendChild(convBtn);
  seg.appendChild(navBtn);
  if (activePreset === "custom") {
    seg.appendChild(el("span", "cm-seg-tag", s.presetCustom));
  }
  actions.appendChild(seg);

  actions.appendChild(
    btn("btn btn-sm", s.btnUndo, handleUndo, {
      icon: "undo",
      iconSize: 13,
      disabled: !snap.can_undo || Boolean(uiState.busyAction),
    })
  );

  actions.appendChild(
    btn("btn btn-sm", s.btnImportExport, openImportExportModal, {
      icon: "transfer",
      iconSize: 13,
      disabled: Boolean(uiState.busyAction),
    })
  );
  topRow.appendChild(actions);
  header.appendChild(topRow);

  // Secondary Controls Strip: RGB Switch + Brightness Slider/Steppers + Auto-fill Switch
  const strip = el("div", "cm-controls-strip");
  const leftControls = el("div", "cm-controls-group");

  const lightsOn = Boolean(snap.lights?.enabled);
  const lightsSwitch = el("button", "cm-switch-btn");
  lightsSwitch.type = "button";
  lightsSwitch.setAttribute("role", "switch");
  lightsSwitch.setAttribute("aria-checked", lightsOn ? "true" : "false");
  lightsSwitch.disabled = Boolean(uiState.busyAction);
  const track1 = el("span", "cm-switch-track");
  track1.appendChild(el("span", "cm-switch-thumb"));
  lightsSwitch.appendChild(track1);
  lightsSwitch.appendChild(el("span", "", s.lightsSwitchLabel));
  lightsSwitch.addEventListener("click", handleToggleLightsEnabled);
  leftControls.appendChild(lightsSwitch);

  const shownBrightness =
    uiState.brightnessDraft !== null ? uiState.brightnessDraft : Number(snap.lights?.brightness) || 80;
  const brightBox = el("div", lightsOn ? "cm-brightness-box" : "cm-brightness-box is-disabled");
  brightBox.appendChild(createIcon("sun", 14));
  brightBox.appendChild(el("span", "", s.brightnessLabel));

  const minusBtn = btn(
    "btn btn-icon-sm",
    "−",
    () => {
      const next = Math.max(10, shownBrightness - 10);
      scheduleBrightnessCommit(next);
      renderAll();
    },
    { disabled: !lightsOn || shownBrightness <= 10, ariaLabel: s.brightnessDownAria }
  );
  brightBox.appendChild(minusBtn);

  const range = document.createElement("input");
  range.type = "range";
  range.className = "cm-range";
  range.min = "10";
  range.max = "100";
  range.step = "5";
  range.value = String(shownBrightness);
  range.disabled = !lightsOn;
  range.setAttribute("aria-label", s.brightnessLabel);
  const valSpan = el("span", "cm-brightness-val tabular", `${shownBrightness}%`);
  range.addEventListener("input", () => {
    const v = Number(range.value) || 80;
    valSpan.textContent = `${v}%`;
    scheduleBrightnessCommit(v);
  });
  brightBox.appendChild(range);

  const plusBtn = btn(
    "btn btn-icon-sm",
    "+",
    () => {
      const next = Math.min(100, shownBrightness + 10);
      scheduleBrightnessCommit(next);
      renderAll();
    },
    { disabled: !lightsOn || shownBrightness >= 100, ariaLabel: s.brightnessUpAria }
  );
  brightBox.appendChild(plusBtn);
  brightBox.appendChild(valSpan);
  leftControls.appendChild(brightBox);
  strip.appendChild(leftControls);

  const autoFillOn = Boolean(snap.auto_fill_slots);
  const autoSwitch = el("button", "cm-switch-btn");
  autoSwitch.type = "button";
  autoSwitch.setAttribute("role", "switch");
  autoSwitch.setAttribute("aria-checked", autoFillOn ? "true" : "false");
  autoSwitch.disabled = Boolean(uiState.busyAction);
  const track2 = el("span", "cm-switch-track");
  track2.appendChild(el("span", "cm-switch-thumb"));
  autoSwitch.appendChild(track2);
  autoSwitch.appendChild(el("span", "", s.autoFillLabel));
  autoSwitch.addEventListener("click", handleToggleAutoFill);
  strip.appendChild(autoSwitch);

  header.appendChild(strip);
  return header;
}

function buildBanners(snap, s) {
  const wrap = el("section", "cm-banners");
  const dev = snap.device || {};
  const lights = snap.lights || {};
  const cal = snap.calibration || {};

  // 1. Disconnected / macOS Input Monitoring / Host node notice
  if (!dev.connected) {
    const friendly = formatFriendlyDeviceError(snap, s);
    const isPermHint = friendly.kind === "input_monitoring" || friendly.kind === "no_machine";
    const banner = el("div", isPermHint ? "cm-banner is-amber" : "cm-banner");
    const main = el("div", "cm-banner-main");
    const ic = el("span", "cm-banner-icon");
    ic.appendChild(createIcon("alert", 16));
    main.appendChild(ic);
    const txt = el("div", "cm-banner-text");
    txt.appendChild(el("div", "cm-banner-desc", friendly.text));
    main.appendChild(txt);
    banner.appendChild(main);
    banner.appendChild(
      btn("btn btn-sm", s.btnReconnect, handleReconnect, {
        icon: "refresh",
        iconSize: 13,
        disabled: uiState.busyAction === "reconnect_device",
      })
    );
    wrap.appendChild(banner);
  } else if (dev.last_led_error) {
    const banner = el("div", "cm-banner");
    const main = el("div", "cm-banner-main");
    main.appendChild(createIcon("alert", 15, "cm-banner-icon"));
    main.appendChild(el("div", "cm-banner-desc", s.errLightSync));
    banner.appendChild(main);
    wrap.appendChild(banner);
  }

  // 2. Uncalibrated Replica Banner (when connected && !effective_verified && !calibration.active)
  if (dev.connected && !lights.effective_verified && !cal.active) {
    const banner = el("div", "cm-banner is-amber");
    banner.dataset.banner = "uncalibrated-replica";
    const main = el("div", "cm-banner-main");
    main.appendChild(createIcon("sparkles", 17, "cm-banner-icon"));
    const txt = el("div", "cm-banner-text");
    txt.appendChild(el("div", "cm-banner-title", s.calBannerTitle));
    txt.appendChild(el("div", "cm-banner-desc", s.calBannerBody));
    main.appendChild(txt);
    banner.appendChild(main);
    banner.appendChild(
      btn("btn btn-amber btn-sm", s.btnStartCalibration, handleStartCalibration, {
        icon: "sparkles",
        iconSize: 13,
        disabled: Boolean(uiState.busyAction),
      })
    );
    wrap.appendChild(banner);
  }

  // 3. Active 6-Key Interactive Calibration Stepper
  if (cal.active) {
    const card = el("div", "cm-cal-card");
    card.dataset.banner = "calibration-active";

    const completed = Math.max(0, Math.min(6, Number(cal.completed_steps) || 0));
    const displayStep = Math.min(6, completed + 1);

    const head = el("div", "cm-cal-head");
    const leftHead = el("div", "cm-brand-cluster");
    leftHead.appendChild(el("span", "badge is-amber", s.calActiveBadge(displayStep)));

    const pips = el("div", "cm-cal-steps-track");
    const confirmedArr = Array.isArray(cal.confirmed) ? cal.confirmed : [];
    for (let i = 0; i < 6; i += 1) {
      const pipCls = confirmedArr[i]
        ? "cm-cal-pip is-done"
        : i === cal.step
          ? "cm-cal-pip is-current"
          : "cm-cal-pip";
      pips.appendChild(el("span", pipCls));
    }
    leftHead.appendChild(pips);
    head.appendChild(leftHead);

    const headBtns = el("div", "cm-actions-cluster");
    headBtns.appendChild(
      btn("btn btn-sm", s.btnRetryStep, handleRetryCalibrationStep, {
        icon: "refresh",
        iconSize: 12,
        disabled: Boolean(uiState.busyAction),
      })
    );
    headBtns.appendChild(
      btn("btn btn-sm", s.btnCancelCalibration, handleCancelCalibration, {
        icon: "x",
        iconSize: 12,
        disabled: Boolean(uiState.busyAction),
      })
    );
    head.appendChild(headBtns);
    card.appendChild(head);

    const bodyTxt = el("div", "cm-banner-text");
    bodyTxt.appendChild(el("div", "cm-banner-title", s.calActiveTitle));
    bodyTxt.appendChild(el("div", "cm-banner-desc", s.calActiveBody));
    card.appendChild(bodyTxt);

    const slotsRow = el("div", "cm-cal-slots-row");
    const workingMap = Array.isArray(cal.working_led_map) ? cal.working_led_map : [-1, -1, -1, -1, -1, -1];
    for (let slotIdx = 0; slotIdx < 6; slotIdx += 1) {
      const mappedPhys = workingMap[slotIdx];
      const alreadyConfirmed = typeof mappedPhys === "number" && mappedPhys >= 0 && confirmedArr[mappedPhys];
      const slotBtn = btn(
        alreadyConfirmed ? "cm-cal-slot-btn is-confirmed" : "cm-cal-slot-btn",
        alreadyConfirmed ? s.calSlotConfirmed(slotIdx + 1) : s.calSlotPick(slotIdx + 1),
        () => handleAdvanceCalibration(slotIdx),
        { disabled: Boolean(uiState.busyAction) || (alreadyConfirmed && mappedPhys !== cal.step) }
      );
      slotBtn.dataset.calSlot = String(slotIdx);
      slotsRow.appendChild(slotBtn);
    }
    card.appendChild(slotsRow);
    wrap.appendChild(card);
  }

  return wrap;
}

/* =========================================================
   Left Column: 1:1 4x4 Hardware Canvas
   ========================================================= */

function buildRotaryCell(s) {
  const isAnyRotary = ROTARY_KEYS.includes(uiState.selectedKey);
  const housing = el("div", isAnyRotary ? "cm-knob-housing has-selection" : "cm-knob-housing");
  housing.appendChild(el("div", "cm-knob-caption", s.rotaryGroupTitle));

  const dial = el("div", "cm-knob-dial");
  dial.setAttribute("role", "group");
  dial.setAttribute("aria-label", s.rotaryGroupTitle);

  const ccwBtn = btn(
    "cm-knob-hit",
    s.rotaryCcwShort,
    () => selectTarget("ENC_CCW"),
    {
      icon: "rotateCcw",
      iconSize: 13,
      pressed: uiState.selectedKey === "ENC_CCW",
      ariaLabel: s.keys.ENC_CCW.title,
    }
  );
  ccwBtn.dataset.key = "ENC_CCW";

  const clkBtn = btn(
    "cm-knob-hit is-center",
    s.rotaryPressShort,
    () => selectTarget("ENC_CLK"),
    {
      icon: "disc",
      iconSize: 13,
      pressed: uiState.selectedKey === "ENC_CLK",
      ariaLabel: s.keys.ENC_CLK.title,
    }
  );
  clkBtn.dataset.key = "ENC_CLK";

  const cwBtn = btn(
    "cm-knob-hit",
    s.rotaryCwShort,
    () => selectTarget("ENC_CW"),
    {
      icon: "rotateCw",
      iconSize: 13,
      pressed: uiState.selectedKey === "ENC_CW",
      ariaLabel: s.keys.ENC_CW.title,
    }
  );
  cwBtn.dataset.key = "ENC_CW";

  dial.appendChild(ccwBtn);
  dial.appendChild(clkBtn);
  dial.appendChild(cwBtn);
  housing.appendChild(dial);
  return housing;
}

function buildJoystickCell(s) {
  const selected = uiState.selectedKey === "JOYSTICK";
  const cap = el("button", selected ? "cm-keycap cm-joystick-cap is-selected" : "cm-keycap cm-joystick-cap");
  cap.type = "button";
  cap.dataset.key = "JOYSTICK";
  cap.setAttribute("aria-pressed", selected ? "true" : "false");
  cap.setAttribute("aria-label", s.keys.JOYSTICK.title);

  const hat = el("span", "cm-joystick-hat");
  hat.appendChild(createIcon("joystick", 20));
  cap.appendChild(hat);
  cap.appendChild(el("span", "cm-joystick-label", s.joystickShort));

  cap.addEventListener("click", () => selectTarget("JOYSTICK"));
  return cap;
}

function buildConversationSlotCell(snap, slotIdx, s) {
  const keyCode = CONVERSATION_KEYS[slotIdx];
  const slotData = snap.slots?.[slotIdx] || { slot: slotIdx, key: keyCode, status: "unbound", mode: "preview_open" };
  const selected = uiState.selectedKey === keyCode;
  const cal = snap.calibration || {};
  const lights = snap.lights || {};
  const dev = snap.device || {};

  const workingMap = Array.isArray(cal.working_led_map) ? cal.working_led_map : [];
  const confirmedArr = Array.isArray(cal.confirmed) ? cal.confirmed : [];
  const mappedPhys = workingMap[slotIdx];
  const isCalMapped = Boolean(cal.active && typeof mappedPhys === "number" && mappedPhys >= 0 && confirmedArr[mappedPhys]);

  const rawStatus = String(slotData.status || "unbound");
  const lightsActive = Boolean(lights.enabled && (!dev.connected || lights.effective_verified) && !cal.active);
  const hasTierGlow =
    lightsActive &&
    (rawStatus === "needs_you" ||
      rawStatus === "blocked" ||
      rawStatus === "working" ||
      rawStatus === "unread" ||
      rawStatus === "idle");

  const classes = ["cm-keycap", "cm-slot-key"];
  if (selected) classes.push("is-selected");
  if (hasTierGlow) classes.push("is-lit");
  if (cal.active) classes.push(isCalMapped ? "is-cal-mapped" : "is-calibrating");

  const cap = el("button", classes.join(" "));
  cap.type = "button";
  cap.dataset.key = keyCode;
  cap.dataset.slot = String(slotIdx);
  cap.dataset.tier = rawStatus;
  cap.setAttribute("aria-pressed", selected ? "true" : "false");

  const brightFactor = Math.max(0.25, Math.min(1, (Number(lights.brightness) || 80) / 100));
  cap.style.setProperty("--slot-glow-alpha", hasTierGlow ? String((0.45 + 0.5 * brightFactor).toFixed(2)) : "0");

  // Top: slot badge + mode or calibration tag
  const top = el("div", "cm-cap-top");
  top.appendChild(el("span", "cm-slot-num", String(slotIdx + 1)));

  let chipText = s.modePreviewShort;
  if (cal.active) {
    chipText = isCalMapped ? s.calMappedBadge : s.calTapToMatch;
  } else if (slotData.mode === "direct_open") {
    chipText = s.modeDirectShort;
  } else if (slotData.mode === "custom") {
    chipText = s.modeCustomShort;
  }
  top.appendChild(el("span", "cm-mode-chip", chipText));
  cap.appendChild(top);

  // Middle: bound conversation title
  const hasTitle = Boolean(slotData.title && String(slotData.title).trim());
  const titleNode = el(
    "div",
    hasTitle ? "cm-slot-title" : "cm-slot-title is-empty",
    hasTitle ? slotData.title : s.statusLabels.unbound
  );
  cap.appendChild(titleNode);

  // Bottom: 5-tier dot + status label
  const foot = el("div", "cm-slot-foot");
  const dot = el("span", "cm-tier-dot");
  dot.dataset.tier = rawStatus;
  foot.appendChild(dot);
  const stLabel = s.statusLabels[rawStatus] || s.statusLabels.unbound;
  const pinPrefix = slotData.pinned ? `${s.pinTagPinned} · ` : slotData.auto_filled ? `${s.pinTagAuto} · ` : "";
  foot.appendChild(el("span", "", `${pinPrefix}${stLabel}`));
  cap.appendChild(foot);

  cap.addEventListener("click", () => {
    if (snap.calibration?.active) {
      handleAdvanceCalibration(slotIdx);
      return;
    }
    selectTarget(keyCode);
  });
  return cap;
}

function buildActionKeyCell(snap, keyCode, s, { span2 = false } = {}) {
  const selected = uiState.selectedKey === keyCode;
  const meta = s.keys[keyCode] || { title: keyCode, short: keyCode };
  const entry = findKeyEntry(snap, keyCode);
  const tapSpec = entry?.binding?.tap;
  const tapLabel = formatActionLabel(tapSpec?.action, tapSpec?.target, tapSpec?.slot, s);

  const classes = ["cm-keycap"];
  if (selected) classes.push("is-selected");
  if (span2) classes.push("is-span-2");

  const cap = el("button", classes.join(" "));
  cap.type = "button";
  cap.dataset.key = keyCode;
  if (span2) cap.dataset.span = "2";
  cap.setAttribute("aria-pressed", selected ? "true" : "false");
  cap.setAttribute("aria-label", meta.title);

  const top = el("div", "cm-action-icon-row");
  top.appendChild(createIcon(ACTION_KEY_ICONS[keyCode] || "disc", 17));
  if (entry?.binding?.hold?.action || entry?.binding?.double?.action) {
    top.appendChild(el("span", "cm-mode-chip", "+"));
  }
  cap.appendChild(top);

  cap.appendChild(el("div", "cm-action-name", meta.short));
  cap.appendChild(el("div", "cm-action-sub", tapLabel));

  cap.addEventListener("click", () => selectTarget(keyCode));
  return cap;
}

function buildStatusLedBay(snap, s) {
  const dev = snap.device || {};
  const lights = snap.lights || {};
  const cal = snap.calibration || {};
  const slots = Array.isArray(snap.slots) ? snap.slots : [];

  const anyAttention =
    cal.active || slots.some((sl) => sl && (sl.status === "needs_you" || sl.status === "blocked"));
  const rgbSynced = Boolean(dev.connected && lights.enabled && lights.effective_verified);

  const bay = el("div", "cm-status-bay");
  bay.setAttribute("role", "img");
  bay.setAttribute("aria-label", s.statusBayLabel);

  const leds = el("div", "cm-mini-leds");
  const ledGreen = el("span", dev.connected ? "cm-mini-led is-green is-on" : "cm-mini-led is-green");
  ledGreen.title = s.statusLedConn;
  const ledAmber = el("span", anyAttention ? "cm-mini-led is-amber is-on" : "cm-mini-led is-amber");
  ledAmber.title = s.statusLedAttn;
  const ledBlue = el("span", rgbSynced ? "cm-mini-led is-blue is-on" : "cm-mini-led is-blue");
  ledBlue.title = s.statusLedRgb;
  leds.appendChild(ledGreen);
  leds.appendChild(ledAmber);
  leds.appendChild(ledBlue);
  bay.appendChild(leds);

  const pill = el("div", dev.connected ? "cm-power-pill is-online" : "cm-power-pill");
  pill.appendChild(el("span", "status-dot"));
  pill.appendChild(el("span", "", dev.connected ? s.powerPillOnline : s.powerPillOffline));
  bay.appendChild(pill);

  return bay;
}

function buildHardwareCanvasPane(snap, s) {
  const pane = el("section", "cm-pane-card");
  const head = el("div", "cm-pane-head");
  head.appendChild(el("h2", "cm-pane-title", s.canvasHeading));
  head.appendChild(
    el("span", "cm-pane-sub", snap.calibration?.active ? s.canvasHintCalibration : s.canvasHintNormal)
  );
  pane.appendChild(head);

  const chassis = el("div", "cm-chassis");
  const well = el("div", "cm-keywell");

  // Row 1: Rotary Knob | Slot 1 (AG00) | Slot 2 (AG01) | 4-Way Joystick
  well.appendChild(buildRotaryCell(s));
  well.appendChild(buildConversationSlotCell(snap, 0, s));
  well.appendChild(buildConversationSlotCell(snap, 1, s));
  well.appendChild(buildJoystickCell(s));

  // Row 2: Slots 3..6 (AG02..AG05)
  for (let slotIdx = 2; slotIdx < 6; slotIdx += 1) {
    well.appendChild(buildConversationSlotCell(snap, slotIdx, s));
  }

  // Row 3: Action Keys ACT06..ACT09
  for (const code of ROW3_ACTION_KEYS) {
    well.appendChild(buildActionKeyCell(snap, code, s));
  }

  // Row 4: Status LEDs | Voice ACT10 (2U on official non-replica w/o custom ACT11; else 1U + Edit ACT11) | Command ACT12
  well.appendChild(buildStatusLedBay(snap, s));
  const voiceSpan2U = shouldSpanVoiceKey2U(snap);
  well.appendChild(buildActionKeyCell(snap, "ACT10", s, { span2: voiceSpan2U }));
  if (!voiceSpan2U) {
    well.appendChild(buildActionKeyCell(snap, "ACT11", s));
  }
  well.appendChild(buildActionKeyCell(snap, "ACT12", s));

  chassis.appendChild(well);
  pane.appendChild(chassis);

  // 5-tier status under-glow legend
  const legend = el("div", "cm-legend");
  for (const tier of ["needs_you", "blocked", "working", "unread", "idle"]) {
    const item = el("span", "cm-legend-item");
    const dot = el("span", "cm-tier-dot");
    dot.dataset.tier = tier;
    item.appendChild(dot);
    item.appendChild(el("span", "", s.statusLabels[tier]));
    legend.appendChild(item);
  }
  pane.appendChild(legend);
  return pane;
}

/* =========================================================
   Right Column: Contextual Key Inspector
   ========================================================= */

function buildGestureActionSelect(spec, snap, s, defaultSlot, onUpdate) {
  const select = document.createElement("select");
  select.className = "cm-select";

  const emptyOpt = document.createElement("option");
  emptyOpt.value = "";
  emptyOpt.textContent = s.actionUnboundOption;
  select.appendChild(emptyOpt);

  const actions = Array.isArray(snap.safe_actions) ? snap.safe_actions : [];
  const groups = ["conversations", "navigation", "page"];
  for (const grp of groups) {
    const groupItems = actions.filter((a) => a && a.group === grp);
    if (groupItems.length === 0) continue;
    const optgroup = document.createElement("optgroup");
    optgroup.label = s.actionGroups[grp] || grp;
    for (const meta of groupItems) {
      const opt = document.createElement("option");
      opt.value = meta.id;
      opt.textContent = s.safeActions[meta.id]?.label || meta.label || meta.id;
      optgroup.appendChild(opt);
    }
    select.appendChild(optgroup);
  }

  select.value = spec?.action || "";
  select.addEventListener("change", () => {
    const nextAction = select.value;
    if (!nextAction) {
      onUpdate({ action: "" });
      return;
    }
    const found = actions.find((a) => a.id === nextAction);
    const nextSpec = { action: nextAction };
    if (found?.needs_slot) {
      nextSpec.slot = typeof spec?.slot === "number" ? spec.slot : defaultSlot;
    }
    if (found?.needs_target) {
      nextSpec.target = spec?.target || "general";
    }
    onUpdate(nextSpec);
  });

  return select;
}

function buildGestureEditorSection(snap, keyCode, s, { collapsible = false } = {}) {
  ensureDraftForSelection();
  const section = el("div", "cm-section");
  const savedEntry = findKeyEntry(snap, keyCode);
  const draft = uiState.draftBinding || cloneBinding(savedEntry?.binding);
  const isDirty = !bindingsSemanticallyEqual(keyCode, draft, savedEntry?.binding, snap.safe_actions);
  const isPulse = PULSE_KEYS.has(keyCode);
  const slotIdx = slotIndexForKey(keyCode);
  const defaultSlot = slotIdx >= 0 ? slotIdx : 0;

  if (collapsible) {
    const open = Boolean(uiState.slotGesturesExpanded || isDirty);
    const toggleBtn = el("button", "cm-disclosure-btn");
    toggleBtn.type = "button";
    toggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
    const left = el("span", "", s.sectionGesturesCollapsible);
    const right = el("span", "cm-brand-cluster");
    if (isDirty) {
      right.appendChild(el("span", "badge is-amber", s.bindingDirtyBadge));
    }
    right.appendChild(createIcon(open ? "chevronDown" : "chevronRight", 15));
    toggleBtn.appendChild(left);
    toggleBtn.appendChild(right);
    toggleBtn.addEventListener("click", () => {
      uiState.slotGesturesExpanded = !open;
      renderAll();
    });
    section.appendChild(toggleBtn);
    if (!open) return section;
  } else {
    const head = el("div", "cm-section-head");
    head.appendChild(el("h3", "cm-section-title", s.sectionGestures));
    head.appendChild(
      el("span", isDirty ? "badge is-amber" : "badge", isDirty ? s.bindingDirtyBadge : s.bindingSavedBadge)
    );
    section.appendChild(head);
  }

  if (isPulse) {
    section.appendChild(el("p", "cm-section-hint", s.rotaryPulseNote));
  }

  const list = el("div", "cm-gesture-list");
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
    const row = el("div", "cm-gesture-row");
    row.dataset.gesture = g.field;

    const labelRow = el("div", "cm-gesture-label-row");
    labelRow.appendChild(el("span", "cm-gesture-name", g.label));
    if (spec.action && s.safeActions[spec.action]?.description) {
      labelRow.appendChild(el("span", "cm-pane-sub", s.safeActions[spec.action].description));
    }
    row.appendChild(labelRow);

    const actionSelect = buildGestureActionSelect(spec, snap, s, defaultSlot, (nextSpec) => {
      uiState.draftBinding[g.field] = nextSpec;
      renderAll();
    });
    row.appendChild(actionSelect);

    const meta = actionsCatalog.find((a) => a.id === spec.action);
    if (meta?.needs_target || spec.action === "nav.settings") {
      const subRow = el("div", "cm-gesture-subpick");
      subRow.appendChild(el("span", "cm-subpick-label", s.pickerTargetSettingsLabel));
      const targetSelect = document.createElement("select");
      targetSelect.className = "cm-select";
      targetSelect.dataset.subpicker = "settings-target";
      for (const targetId of settingsTargets) {
        const opt = document.createElement("option");
        opt.value = targetId;
        opt.textContent = s.settingsTargets[targetId] || targetId;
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
      row.appendChild(subRow);
    }

    if (meta?.needs_slot || spec.action === "slot.preview" || spec.action === "slot.open") {
      const subRow = el("div", "cm-gesture-subpick");
      subRow.appendChild(el("span", "cm-subpick-label", s.pickerTargetSlotLabel));
      const slotSelect = document.createElement("select");
      slotSelect.className = "cm-select";
      slotSelect.dataset.subpicker = "slot-index";
      for (let idx = 0; idx < 6; idx += 1) {
        const opt = document.createElement("option");
        opt.value = String(idx);
        opt.textContent = s.slotTitle(idx + 1);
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
      row.appendChild(subRow);
    }

    list.appendChild(row);
  }
  section.appendChild(list);

  const footer = el("div", "cm-gesture-footer");
  if (isDirty) {
    footer.appendChild(
      btn("btn btn-sm", s.btnResetDraft, () => {
        resetDraftToSaved();
        renderAll();
      })
    );
  }
  const saveBtn = btn(
    isDirty ? "btn btn-accent btn-sm" : "btn btn-primary btn-sm",
    s.btnSaveBinding,
    handleSaveBinding,
    {
      icon: "check",
      iconSize: 13,
      disabled: !isDirty || Boolean(uiState.busyAction),
    }
  );
  saveBtn.dataset.action = "save-binding";
  footer.appendChild(saveBtn);
  section.appendChild(footer);

  return section;
}

function buildSafetyNote(s) {
  const note = el("div", "cm-safety-note");
  note.appendChild(createIcon("shield", 16, "cm-safety-icon"));
  const txt = el("div", "");
  txt.appendChild(el("strong", "", `${s.safetyNoteTitle} — `));
  txt.appendChild(el("span", "", s.safetyNoteBody));
  note.appendChild(txt);
  return note;
}

function buildConversationInspector(snap, slotIdx, s) {
  const pane = el("aside", "cm-pane-card");
  const keyCode = CONVERSATION_KEYS[slotIdx];
  const slotData = snap.slots?.[slotIdx] || { slot: slotIdx, key: keyCode, status: "unbound", mode: "preview_open" };
  const connected = Boolean(snap.device?.connected);
  const rawStatus = String(slotData.status || "unbound");

  // Header
  const head = el("div", "cm-inspector-head");
  const idCluster = el("div", "cm-inspector-id");
  idCluster.appendChild(el("div", "cm-key-avatar", String(slotIdx + 1)));
  const titleWrap = el("div", "");
  titleWrap.appendChild(el("div", "cm-eyebrow", s.inspectorEyebrowSlot));
  titleWrap.appendChild(el("h2", "cm-inspector-title", s.slotTitle(slotIdx + 1)));
  titleWrap.appendChild(el("p", "cm-inspector-desc", s.slotDesc(slotIdx + 1)));
  idCluster.appendChild(titleWrap);
  head.appendChild(idCluster);

  const headRight = el("div", "cm-actions-cluster");
  const stBadge = el("span", "badge");
  const dot = el("span", "cm-tier-dot");
  dot.dataset.tier = rawStatus;
  stBadge.appendChild(dot);
  stBadge.appendChild(el("span", "", s.statusLabels[rawStatus] || s.statusLabels.unbound));
  headRight.appendChild(stBadge);

  const testingLight = uiState.busyAction === "test_led";
  const testBtn = btn(
    "btn btn-sm",
    testingLight ? s.btnTestingLight : s.btnTestKeyLight,
    () => handleTestKeyLight(slotIdx),
    {
      icon: "sun",
      iconSize: 13,
      disabled: !connected || Boolean(uiState.busyAction),
    }
  );
  if (!connected) testBtn.title = s.testLightOfflineHint;
  testBtn.dataset.action = "test-led";
  headRight.appendChild(testBtn);
  head.appendChild(headRight);
  pane.appendChild(head);

  // 1. Session Assignment Section
  const assignSec = el("div", "cm-section");
  const assignHead = el("div", "cm-section-head");
  assignHead.appendChild(el("h3", "cm-section-title", s.sectionSessionAssign));
  if (slotData.pinned) {
    assignHead.appendChild(
      btn(
        "btn btn-sm",
        s.btnUnpinSlot,
        () => handleAssignSlot(slotIdx, ""),
        { icon: "pin", iconSize: 12, disabled: Boolean(uiState.busyAction) }
      )
    );
  }
  assignSec.appendChild(assignHead);
  assignSec.appendChild(el("p", "cm-section-hint", s.sessionAssignHint));

  const boundCard = el("div", "cm-bound-preview");
  const boundInfo = el("div", "cm-bound-info");
  const hasSession = Boolean(slotData.machine_id && slotData.session_id);
  boundInfo.appendChild(
    el("div", "cm-bound-title", hasSession ? slotData.title || s.slotTitle(slotIdx + 1) : s.currentBoundEmpty)
  );
  if (hasSession) {
    const modeTag = slotData.pinned ? s.pinTagPinned : s.pinTagAuto;
    const statusText = s.statusLabels[rawStatus] || "";
    boundInfo.appendChild(el("div", "cm-bound-sub", `${modeTag} · ${statusText}`));
  }
  boundCard.appendChild(boundInfo);
  assignSec.appendChild(boundCard);

  const sessionSelect = document.createElement("select");
  sessionSelect.className = "cm-select";
  sessionSelect.dataset.picker = "assign-slot";
  sessionSelect.disabled = Boolean(uiState.busyAction);

  const autoOpt = document.createElement("option");
  autoOpt.value = "";
  autoOpt.textContent = snap.auto_fill_slots ? s.optionAutoFill : s.optionUnassigned;
  sessionSelect.appendChild(autoOpt);

  const sessions = Array.isArray(snap.available_sessions) ? snap.available_sessions : [];
  const pinnedValue =
    slotData.pinned && slotData.machine_id && slotData.session_id
      ? `${slotData.machine_id}\n${slotData.session_id}`
      : "";
  let pinnedFound = false;

  for (const sess of sessions) {
    if (!sess || !sess.machine_id || !sess.session_id) continue;
    const val = `${sess.machine_id}\n${sess.session_id}`;
    if (val === pinnedValue) pinnedFound = true;
    const opt = document.createElement("option");
    opt.value = val;
    const stText = s.statusLabels[sess.status] || "";
    const prefix = sess.assistant ? `[${s.assistantTag}] ` : "";
    opt.textContent = stText ? `${prefix}${sess.title} · ${stText}` : `${prefix}${sess.title}`;
    sessionSelect.appendChild(opt);
  }

  if (pinnedValue && !pinnedFound) {
    const missingOpt = document.createElement("option");
    missingOpt.value = pinnedValue;
    missingOpt.textContent = s.optionPinnedMissing(slotData.title || s.slotTitle(slotIdx + 1));
    sessionSelect.appendChild(missingOpt);
  }

  sessionSelect.value = pinnedValue;
  sessionSelect.addEventListener("change", () => {
    handleAssignSlot(slotIdx, sessionSelect.value);
  });
  assignSec.appendChild(sessionSelect);
  pane.appendChild(assignSec);

  // 2. Click Mode Switch + Apply to All 6 Keys
  const modeSec = el("div", "cm-section");
  const modeHead = el("div", "cm-section-head");
  modeHead.appendChild(el("h3", "cm-section-title", s.sectionClickMode));
  const activeMode = slotData.mode || "preview_open";
  const bulkMode = activeMode === "direct_open" ? "direct_open" : "preview_open";
  modeHead.appendChild(
    btn("btn btn-soft btn-sm", s.btnApplyAllSix, () => handleApplyAllSlotMode(bulkMode), {
      disabled: Boolean(uiState.busyAction),
    })
  );
  modeSec.appendChild(modeHead);

  const modeGrid = el("div", "cm-mode-grid");
  const previewCard = el("button", "cm-mode-card");
  previewCard.type = "button";
  previewCard.dataset.slotMode = "preview_open";
  previewCard.disabled = Boolean(uiState.busyAction);
  previewCard.setAttribute("aria-pressed", activeMode === "preview_open" ? "true" : "false");
  previewCard.appendChild(el("div", "cm-mode-card-title", s.modePreviewTitle));
  previewCard.appendChild(el("div", "cm-mode-card-desc", s.modePreviewDesc));
  previewCard.addEventListener("click", () => handleSetSlotMode(slotIdx, "preview_open"));

  const directCard = el("button", "cm-mode-card");
  directCard.type = "button";
  directCard.dataset.slotMode = "direct_open";
  directCard.disabled = Boolean(uiState.busyAction);
  directCard.setAttribute("aria-pressed", activeMode === "direct_open" ? "true" : "false");
  directCard.appendChild(el("div", "cm-mode-card-title", s.modeDirectTitle));
  directCard.appendChild(el("div", "cm-mode-card-desc", s.modeDirectDesc));
  directCard.addEventListener("click", () => handleSetSlotMode(slotIdx, "direct_open"));

  modeGrid.appendChild(previewCard);
  modeGrid.appendChild(directCard);
  modeSec.appendChild(modeGrid);
  pane.appendChild(modeSec);

  // 3. Collapsible Gesture Bindings (tap / double / hold)
  pane.appendChild(buildGestureEditorSection(snap, keyCode, s, { collapsible: true }));
  pane.appendChild(buildSafetyNote(s));
  return pane;
}

function buildActionOrRotaryInspector(snap, keyCode, s) {
  const pane = el("aside", "cm-pane-card");
  const isRotary = ROTARY_KEYS.includes(keyCode);
  const meta = s.keys[keyCode] || { title: keyCode, short: keyCode, desc: "" };

  const head = el("div", "cm-inspector-head");
  const idCluster = el("div", "cm-inspector-id");
  const avatar = el("div", "cm-key-avatar");
  avatar.appendChild(createIcon(ACTION_KEY_ICONS[keyCode] || "disc", 19));
  idCluster.appendChild(avatar);

  const titleWrap = el("div", "");
  titleWrap.appendChild(el("div", "cm-eyebrow", isRotary ? s.inspectorEyebrowEncoder : s.inspectorEyebrowAction));
  titleWrap.appendChild(el("h2", "cm-inspector-title", meta.title));
  titleWrap.appendChild(el("p", "cm-inspector-desc", meta.desc));
  idCluster.appendChild(titleWrap);
  head.appendChild(idCluster);
  pane.appendChild(head);

  if (isRotary) {
    const tabs = el("div", "cm-rotary-tabs");
    tabs.setAttribute("role", "tablist");
    for (const rk of ROTARY_KEYS) {
      const rMeta = s.keys[rk];
      const active = rk === keyCode;
      const tabBtn = btn(
        active ? "cm-rotary-tab is-active" : "cm-rotary-tab",
        rMeta.short,
        () => selectTarget(rk),
        {
          icon: ACTION_KEY_ICONS[rk],
          iconSize: 14,
          pressed: active,
        }
      );
      tabs.appendChild(tabBtn);
    }
    pane.appendChild(tabs);
  }

  pane.appendChild(buildGestureEditorSection(snap, keyCode, s, { collapsible: false }));
  pane.appendChild(buildSafetyNote(s));
  return pane;
}

function buildJoystickInspector(s) {
  const pane = el("aside", "cm-pane-card");
  const meta = s.keys.JOYSTICK;

  const head = el("div", "cm-inspector-head");
  const idCluster = el("div", "cm-inspector-id");
  const avatar = el("div", "cm-key-avatar");
  avatar.appendChild(createIcon("joystick", 20));
  idCluster.appendChild(avatar);

  const titleWrap = el("div", "");
  titleWrap.appendChild(el("div", "cm-eyebrow", s.inspectorEyebrowJoystick));
  titleWrap.appendChild(el("h2", "cm-inspector-title", meta.title));
  titleWrap.appendChild(el("p", "cm-inspector-desc", meta.desc));
  idCluster.appendChild(titleWrap);
  head.appendChild(idCluster);
  pane.appendChild(head);

  const sec = el("div", "cm-section");
  sec.appendChild(el("h3", "cm-section-title", s.joystickNoteTitle));
  sec.appendChild(el("p", "cm-inspector-desc", s.joystickNoteBody));
  pane.appendChild(sec);

  pane.appendChild(buildSafetyNote(s));
  return pane;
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
   Import / Export Modal (Pure div + textarea + buttons)
   ========================================================= */

function renderModal() {
  const modalRoot = document.getElementById("modal-root");
  if (!modalRoot) return;
  modalRoot.replaceChildren();
  if (!uiState.modal || uiState.modal.kind !== "import_export") return;

  const s = i18n();
  const backdrop = el("div", "cm-modal-backdrop");
  backdrop.addEventListener("click", (ev) => {
    if (ev.target === backdrop) {
      uiState.modal = null;
      renderModal();
    }
  });

  const dialog = el("div", "cm-modal");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-label", s.modalImportExportTitle);

  const head = el("div", "cm-modal-head");
  head.appendChild(el("h2", "cm-modal-title", s.modalImportExportTitle));
  head.appendChild(
    btn(
      "btn btn-icon-sm",
      "",
      () => {
        uiState.modal = null;
        renderModal();
      },
      { icon: "x", iconSize: 15, ariaLabel: s.btnCloseModal }
    )
  );
  dialog.appendChild(head);
  dialog.appendChild(el("p", "cm-section-hint", s.modalImportExportDesc));

  const textarea = document.createElement("textarea");
  textarea.className = "cm-textarea";
  textarea.spellcheck = false;
  textarea.placeholder = s.modalTextareaPlaceholder;
  textarea.setAttribute("aria-label", s.modalTextareaLabel);
  textarea.value = uiState.modal.text || "";
  textarea.disabled = Boolean(uiState.modal.loading);
  textarea.addEventListener("input", () => {
    if (uiState.modal) {
      uiState.modal.text = textarea.value;
      if (uiState.modal.error) {
        uiState.modal.error = "";
      }
    }
  });
  dialog.appendChild(textarea);

  if (uiState.modal.error) {
    dialog.appendChild(el("div", "cm-modal-error", uiState.modal.error));
  }

  const foot = el("div", "cm-modal-foot");
  const left = el("div", "cm-actions-cluster");
  left.appendChild(
    btn("btn btn-sm", s.btnRefreshExport, reloadExportedKeymap, {
      icon: "refresh",
      iconSize: 13,
      disabled: Boolean(uiState.modal.loading),
    })
  );
  left.appendChild(
    btn(
      "btn btn-sm",
      uiState.modal.copied ? s.btnCopiedJson : s.btnCopyJson,
      handleCopyExportJson,
      {
        icon: uiState.modal.copied ? "check" : "copy",
        iconSize: 13,
        disabled: Boolean(uiState.modal.loading),
      }
    )
  );
  foot.appendChild(left);

  const right = el("div", "cm-modal-foot-right");
  right.appendChild(
    btn("btn btn-sm", s.btnCloseModal, () => {
      uiState.modal = null;
      renderModal();
    })
  );
  right.appendChild(
    btn("btn btn-primary btn-sm", s.btnApplyImport, handleApplyImportedJson, {
      icon: "check",
      iconSize: 13,
      disabled: Boolean(uiState.modal.loading),
    })
  );
  foot.appendChild(right);

  dialog.appendChild(foot);
  backdrop.appendChild(dialog);
  modalRoot.appendChild(backdrop);
}

function renderAll() {
  const appRoot = document.getElementById("app");
  if (!appRoot) return;
  const s = i18n();

  if (uiState.loading && !uiState.snapshot) {
    const center = el("div", "cm-center-state");
    center.appendChild(el("div", "", s.loadingText));
    appRoot.replaceChildren(center);
    return;
  }

  if (uiState.loadError && !uiState.snapshot) {
    const center = el("div", "cm-center-state");
    center.appendChild(createIcon("alert", 24));
    center.appendChild(el("div", "cm-banner-title", s.loadErrorTitle));
    center.appendChild(el("div", "cm-banner-desc", uiState.loadError));
    center.appendChild(btn("btn btn-primary", s.btnRetryLoad, () => refreshWorkbench(), { icon: "refresh" }));
    appRoot.replaceChildren(center);
    return;
  }

  const snap = uiState.snapshot;
  if (!snap) return;

  const frag = document.createDocumentFragment();
  frag.appendChild(buildTopHeader(snap, s));
  frag.appendChild(buildBanners(snap, s));

  const main = el("main", "cm-main");
  main.appendChild(buildHardwareCanvasPane(snap, s));
  main.appendChild(buildInspectorPane(snap, s));
  frag.appendChild(main);

  appRoot.replaceChildren(frag);
  renderModal();
}

export function bootWorkbench() {
  refreshCoord = createRefreshCoordinator(() => queryWorkbenchState({}), 48);

  subscribeTheme((theme) => {
    uiState.theme = theme;
  });

  subscribeInvalidate(() => {
    refreshCoord.schedule(
      (snap) => applyIncomingState(snap),
      () => {}
    );
  });

  window.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && uiState.modal) {
      uiState.modal = null;
      renderModal();
    }
  });

  renderAll();
  refreshWorkbench();
}

if (typeof document !== "undefined" && document.getElementById("app")) {
  bootWorkbench();
}
