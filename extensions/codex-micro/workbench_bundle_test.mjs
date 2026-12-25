import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildSaveBindingPayload,
  shouldSpanVoiceKey2U,
} from "./web/privileged/codex-micro/app.js";
import {
  applyThemeSnapshot,
  copyText,
  createRefreshCoordinator,
  invokeAction,
  queryWorkbenchState,
  resolveBridgeHost,
  subscribeInvalidate,
} from "./web/privileged/codex-micro/bridge.js";
import {
  SUPPORTED_LOCALES,
  cleanFirmwareVersion,
  createI18n,
  formatActionLabel,
  formatFriendlyDeviceError,
  htmlLangForLocale,
  normalizeLocale,
} from "./web/privileged/codex-micro/i18n.js";

const EXT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.join(EXT_DIR, "web");
const BUNDLE_DIR = path.join(WEB_DIR, "privileged", "codex-micro");
const MANIFEST_PATH = path.join(EXT_DIR, "persona-extension.json");
const UI_BUNDLE_GO_PATH = path.join(EXT_DIR, "internal", "hubapp", "ui_bundle.go");
const KEYMAP_GO_PATH = path.join(EXT_DIR, "internal", "keymap", "keymap.go");

const EXPECTED_18_SAFE_ACTIONS = [
  "slot.preview",
  "slot.open",
  "nav.persona",
  "attention.next_global",
  "attention.next_bound",
  "conv.new_draft",
  "nav.jump",
  "nav.commands",
  "nav.prev_tab",
  "nav.next_tab",
  "nav.prev_row",
  "nav.next_row",
  "nav.settings",
  "page.focus_input",
  "page.focus_card",
  "page.right_panel",
  "page.left_sidebar",
  "page.terminal_chat",
];

const EXPECTED_20_SETTINGS_TARGETS = [
  "general",
  "appearance",
  "interface-layout",
  "notifications",
  "shortcuts",
  "assistant",
  "memory",
  "knowledge",
  "automation",
  "safety",
  "background-ai",
  "models",
  "agents",
  "repositories",
  "skills",
  "integrations",
  "devices",
  "hub",
  "labs",
  "workbench",
];

const EXPECTED_15_RPC_ACTIONS = [
  "advance_calibration",
  "apply_all_slot_mode",
  "apply_preset",
  "assign_slot",
  "cancel_calibration",
  "export_keymap",
  "import_keymap",
  "reconnect_device",
  "retry_calibration_step",
  "save_binding",
  "set_lights_config",
  "set_slot_mode",
  "start_calibration",
  "test_led",
  "undo_keymap",
];

const RAW_PROTOCOL_JARGON_RE =
  /\b(?:VID|PID|HID|UsagePage|Report\s*6|JSON-RPC|thstatus|hidraw|AG0[0-5]|ACT0[6-9]|ACT1[0-2]|ENC_CCW|ENC_CW|ENC_CLK)\b|v\.oai|0x303a|0x8360|0xff00/i;

function collectStringsFromCatalog(obj, out = []) {
  if (typeof obj === "string") {
    out.push(obj);
    return out;
  }
  if (typeof obj === "function") {
    out.push(String(obj(1, true)));
    out.push(String(obj("0.6.3")));
    return out;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) collectStringsFromCatalog(item, out);
    return out;
  }
  if (obj && typeof obj === "object") {
    for (const val of Object.values(obj)) {
      collectStringsFromCatalog(val, out);
    }
  }
  return out;
}

test("manifest web_bundle digests, directory structure, and Go action sync", () => {
  const webTop = fs.readdirSync(WEB_DIR);
  assert.deepEqual(webTop, ["privileged"], "web/ may only contain privileged/");
  const privTop = fs.readdirSync(path.join(WEB_DIR, "privileged"));
  assert.deepEqual(privTop, ["codex-micro"], "web/privileged/ may only contain codex-micro/");

  const expectedBundleFiles = ["app.js", "bridge.js", "i18n.js", "icons.js", "index.html", "styles.css"];
  const actualFiles = fs.readdirSync(BUNDLE_DIR).sort();
  assert.deepEqual(actualFiles, expectedBundleFiles);

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const uiList = manifest?.contributes?.ui;
  assert.ok(Array.isArray(uiList) && uiList.length === 2);

  const mainPage = uiList.find((u) => u.id === "codex-micro");
  const declPage = uiList.find((u) => u.id === "declarative");
  assert.ok(mainPage, "codex-micro UI entry must exist");
  assert.deepEqual(declPage, {
    id: "declarative",
    title: "Codex Micro",
    placement: "extension_page",
  });
  assert.equal(mainPage.fallback_ui, "declarative");

  const bundle = mainPage.web_bundle;
  assert.equal(bundle.tier, "privileged");
  assert.equal(bundle.entry, "index.html");
  assert.deepEqual(bundle.allowed_queries, ["workbench_state"]);
  assert.deepEqual(bundle.allowed_actions, EXPECTED_15_RPC_ACTIONS);

  // Cross-check 15 RPC action constants in internal/hubapp/ui_bundle.go.
  const uiBundleGo = fs.readFileSync(UI_BUNDLE_GO_PATH, "utf8");
  for (const act of EXPECTED_15_RPC_ACTIONS) {
    assert.ok(uiBundleGo.includes(`"${act}"`), `ui_bundle.go missing action ${act}`);
  }

  const computedFiles = actualFiles.map((fileName) => {
    const raw = fs.readFileSync(path.join(BUNDLE_DIR, fileName));
    return {
      path: fileName,
      sha256: crypto.createHash("sha256").update(raw).digest("hex"),
      bytes: raw.length,
    };
  });
  assert.deepEqual(bundle.files, computedFiles, "web_bundle.files must match exact sha256 and byte counts");
});

test("static security scanner rules pass across all 6 privileged bundle files", () => {
  const remoteUrlRe = /(?:https?|wss?|ftp):\/\/|(?:src|href)\s*=\s*['"]\s*\/\/|url\(\s*['"]?\s*\/\//i;
  const crossLayerRe = /\.\.\/|\.\.\\|(?<![a-zA-Z0-9_./-])(?:\/assets\/|\/?web\/(?:static|privileged)\b)/i;
  const dataUriRe = /(?<![a-zA-Z0-9_-])data:([a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+(?:;[a-zA-Z0-9.=+-]+)*)?,([^'"`\s)]*)/i;
  const forbiddenPatterns = [
    ["eval()", /\beval\s*\(/],
    ["new Function", /\bnew\s+Function\b/],
    ["WebAssembly", /\bWebAssembly\b/],
    ["<form>", /<\s*form\b/i],
    ["<input type=password>", /<\s*input\b[^>]*\btype\s*=\s*['"]?password\b/i],
    ["<iframe>/<object>/<embed>", /<\s*(?:iframe|object|embed)\b/i],
    ["document.write()", /\bdocument\.write\s*\(/],
    ["innerHTML/outerHTML/insertAdjacentHTML", /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/],
    ["drawImage()", /\bdrawImage\s*\(/],
    ["network APIs", /\b(?:XMLHttpRequest|WebSocket|EventSource|importScripts|sendBeacon)\b/],
    ["fetch()", /\bfetch\s*\(/],
    ["sync layout reads", /\b(?:getBoundingClientRect|offsetWidth|offsetHeight|clientWidth|clientHeight)\b/],
  ];

  for (const fileName of fs.readdirSync(BUNDLE_DIR).sort()) {
    const content = fs.readFileSync(path.join(BUNDLE_DIR, fileName), "utf8");
    assert.equal(remoteUrlRe.test(content), false, `remote URL pattern found in ${fileName}`);
    assert.equal(crossLayerRe.test(content), false, `cross-layer path pattern found in ${fileName}`);
    assert.equal(dataUriRe.test(content), false, `data URI found in ${fileName}`);
    for (const [label, regex] of forbiddenPatterns) {
      assert.equal(regex.test(content), false, `forbidden token ${label} found in ${fileName}`);
    }
  }
});

test("trilingual i18n covers all 18 safe actions, 20 settings targets, and 0 raw protocol tokens", () => {
  assert.equal(normalizeLocale("zh-CN"), "zh-Hans");
  assert.equal(normalizeLocale("zh-Hans-CN"), "zh-Hans");
  assert.equal(normalizeLocale("ja-JP"), "ja");
  assert.equal(normalizeLocale("en-US"), "en");
  assert.equal(normalizeLocale("fr-FR"), "en");
  assert.equal(htmlLangForLocale("zh-Hans"), "zh-CN");
  assert.equal(htmlLangForLocale("ja"), "ja");
  assert.equal(htmlLangForLocale("en"), "en");
  assert.equal(cleanFirmwareVersion("0.1.46-ai-micro-idf-nimble"), "0.1.46");
  assert.equal(cleanFirmwareVersion("0.6.3"), "0.6.3");

  // Cross-check action & settings target lists against internal/keymap/keymap.go.
  const keymapGo = fs.readFileSync(KEYMAP_GO_PATH, "utf8");
  for (const actId of EXPECTED_18_SAFE_ACTIONS) {
    assert.ok(keymapGo.includes(`"${actId}"`), `keymap.go missing expected action ${actId}`);
  }
  for (const targetId of EXPECTED_20_SETTINGS_TARGETS) {
    assert.ok(keymapGo.includes(`"${targetId}"`), `keymap.go missing expected target ${targetId}`);
  }

  for (const locale of SUPPORTED_LOCALES) {
    const s = createI18n(locale);
    assert.deepEqual(
      Object.keys(s.safeActions).sort(),
      [...EXPECTED_18_SAFE_ACTIONS].sort(),
      `${locale} must localize all 18 safe actions`
    );
    for (const actId of EXPECTED_18_SAFE_ACTIONS) {
      assert.ok(s.safeActions[actId].label.trim().length > 0, `${locale} empty label for ${actId}`);
      assert.ok(s.safeActions[actId].description.trim().length > 0, `${locale} empty description for ${actId}`);
    }

    assert.deepEqual(
      Object.keys(s.settingsTargets).sort(),
      [...EXPECTED_20_SETTINGS_TARGETS].sort(),
      `${locale} must localize all 20 settings targets`
    );
    for (const targetId of EXPECTED_20_SETTINGS_TARGETS) {
      assert.ok(s.settingsTargets[targetId].trim().length > 0, `${locale} empty target label for ${targetId}`);
    }

    for (const keyId of [
      "ENC_CCW",
      "ENC_CLK",
      "ENC_CW",
      "ACT06",
      "ACT07",
      "ACT08",
      "ACT09",
      "ACT10",
      "ACT11",
      "ACT12",
      "JOYSTICK",
    ]) {
      assert.ok(s.keys[keyId]?.title?.trim(), `${locale} missing key title for ${keyId}`);
      assert.ok(s.keys[keyId]?.short?.trim(), `${locale} missing key short label for ${keyId}`);
    }

    const allStrings = collectStringsFromCatalog(s);
    for (const text of allStrings) {
      assert.equal(
        RAW_PROTOCOL_JARGON_RE.test(text),
        false,
        `${locale} user-facing copy contains raw hardware/protocol jargon: "${text}"`
      );
    }

    const macHint = formatFriendlyDeviceError(
      {
        machine_id: "mac-studio",
        device: {
          connected: false,
          last_error:
            "macOS Input Monitoring permission required (grant permission in System Settings > Privacy & Security > Input Monitoring)",
        },
      },
      s
    );
    assert.equal(macHint.kind, "input_monitoring");
    assert.equal(RAW_PROTOCOL_JARGON_RE.test(macHint.text), false);

    const formattedSettings = formatActionLabel("nav.settings", "workbench", undefined, s);
    assert.ok(formattedSettings.includes(s.settingsTargets.workbench));
  }
});

test("bridge v2 unwrapping, fallbacks, preview hook isolation, theme & invalidate coalescing", async () => {
  // 1. Primary Bridge v2 data.query + actions.invoke + clipboard.copy
  const primaryWin = {
    persona: {
      data: {
        query: (name, params) => Promise.resolve({ data: { ok: true, name, params } }),
      },
      actions: {
        invoke: (name, params) => Promise.resolve({ data: { saved: true, name, params }, toast: "Saved" }),
      },
      clipboard: {
        copy: () => Promise.resolve(),
      },
    },
    __CODEX_MICRO_PREVIEW_BRIDGE__: {
      data: {
        query: () => Promise.resolve({ data: { hijacked: true } }),
      },
    },
  };

  assert.equal(resolveBridgeHost(primaryWin), primaryWin.persona, "window.persona must win over preview hook");
  const q1 = await queryWorkbenchState({ ping: 1 }, primaryWin);
  assert.deepEqual(q1, { ok: true, name: "workbench_state", params: { ping: 1 } });

  const a1 = await invokeAction("undo_keymap", {}, primaryWin);
  assert.equal(a1.toast, "Saved");
  assert.deepEqual(a1.data, { saved: true, name: "undo_keymap", params: {} });

  const c1 = await copyText("{}", primaryWin, null);
  assert.deepEqual(c1, { ok: true });

  // 2. Fallback ui.query + ui.action + navigator.clipboard.writeText
  let navCopied = "";
  const fallbackWin = {
    persona: {
      ui: {
        query: (name) => Promise.resolve({ extension_id: "codex-micro", query: name }),
        action: (name, params) => Promise.resolve({ data: { fallback: name, params }, toast: "" }),
      },
    },
  };
  const fakeNav = {
    clipboard: {
      writeText: (txt) => {
        navCopied = txt;
        return Promise.resolve();
      },
    },
  };
  const q2 = await queryWorkbenchState({}, fallbackWin);
  assert.deepEqual(q2, { extension_id: "codex-micro", query: "workbench_state" });
  const a2 = await invokeAction("apply_preset", { preset: "navigation" }, fallbackWin);
  assert.deepEqual(a2.data, { fallback: "apply_preset", params: { preset: "navigation" } });
  const c2 = await copyText("keymap", fallbackWin, fakeNav);
  assert.equal(c2.ok, true);
  assert.equal(navCopied, "keymap");

  // 3. Preview hook active ONLY when window.persona is absent
  const previewWin = {
    __CODEX_MICRO_PREVIEW_BRIDGE__: {
      state: { extension_id: "codex-micro", active_preset: "conversations" },
      onAction: (name, params) => ({ previewAction: name, params }),
    },
  };
  const qPreview = await queryWorkbenchState({}, previewWin);
  assert.equal(qPreview.active_preset, "conversations");
  const aPreview = await invokeAction("start_calibration", {}, previewWin);
  assert.deepEqual(aPreview.data, { previewAction: "start_calibration", params: {} });

  // 4. Theme variable application
  const props = new Map();
  const fakeDoc = {
    documentElement: {
      dataset: {},
      style: {
        colorScheme: "",
        setProperty: (k, v) => props.set(k, v),
      },
      classList: {
        add: () => {},
        remove: () => {},
      },
    },
  };
  applyThemeSnapshot({ dark: true, vars: { "--p-surface": "#18181c", "--unsafe": "red" } }, fakeDoc);
  assert.equal(fakeDoc.documentElement.dataset.scheme, "dark");
  assert.equal(props.get("--p-surface"), "#18181c");
  assert.equal(props.has("--unsafe"), false);

  // 5. Invalidate debounce & stale out-of-order refresh protection
  const listeners = new Map();
  const evWin = {
    persona: {
      events: {
        subscribe: (topic, fn) => {
          listeners.set(topic, fn);
          return () => listeners.delete(topic);
        },
      },
    },
  };
  let invalidateHits = 0;
  const unsub = subscribeInvalidate(() => {
    invalidateHits += 1;
  }, { debounceMs: 20, win: evWin });
  const trigger = listeners.get("ui.invalidate");
  trigger();
  trigger();
  trigger();
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(invalidateHits, 1, "rapid invalidate bursts must coalesce into one refresh");
  unsub();

  let callNum = 0;
  let resolveFirst;
  const coord = createRefreshCoordinator(() => {
    callNum += 1;
    if (callNum === 1) {
      return new Promise((resolve) => {
        resolveFirst = resolve;
      });
    }
    return Promise.resolve({ seq: 2 });
  }, 15);

  const applied = [];
  const p1 = coord.runNow((s) => applied.push(s.seq));
  const p2 = coord.runNow((s) => applied.push(s.seq));
  await p2;
  resolveFirst({ seq: 1 });
  await p1;
  assert.deepEqual(applied, [2], "stale out-of-order response must not overwrite newer state");
  coord.dispose();
});

test("Voice key 2U span rule and save_binding payload normalization", () => {
  // Official non-replica firmware without custom ACT11 binding -> 2U
  assert.equal(
    shouldSpanVoiceKey2U({
      device: { connected: true, is_replica: false, firmware_version: "0.6.3" },
      keys: [{ key: "ACT11", binding: { tap: { action: "page.right_panel" }, hold: { action: "page.left_sidebar" } } }],
    }),
    true
  );

  // Official firmware WITH custom ACT11 binding -> 1U + 1U
  assert.equal(
    shouldSpanVoiceKey2U({
      device: { connected: true, is_replica: false, firmware_version: "0.6.3" },
      keys: [{ key: "ACT11", binding: { tap: { action: "nav.jump" } } }],
    }),
    false
  );

  // Replica firmware -> 1U + 1U
  assert.equal(
    shouldSpanVoiceKey2U({
      device: { connected: true, is_replica: true, firmware_version: "0.1.46-ai-micro-idf-nimble" },
      keys: [{ key: "ACT11", binding: {} }],
    }),
    false
  );

  const safeActions = [
    { id: "nav.next_row", group: "navigation" },
    { id: "nav.settings", group: "navigation", needs_target: true },
    { id: "slot.open", group: "conversations", needs_slot: true },
  ];

  // Pulse rotary keys strip double and hold
  const pulsePayload = buildSaveBindingPayload(
    "ENC_CW",
    {
      tap: { action: "nav.next_row" },
      double: { action: "nav.settings", target: "labs" },
      hold: { action: "slot.open", slot: 2 },
    },
    safeActions
  );
  assert.deepEqual(pulsePayload, {
    key: "ENC_CW",
    binding: {
      tap: { action: "nav.next_row" },
    },
  });

  // Action key preserves tap/double/hold with target and slot
  const actionPayload = buildSaveBindingPayload(
    "ACT12",
    {
      tap: { action: "nav.settings", target: "workbench" },
      double: { action: "nav.settings", target: "labs" },
      hold: { action: "slot.open", slot: 4 },
    },
    safeActions
  );
  assert.deepEqual(actionPayload, {
    key: "ACT12",
    binding: {
      tap: { action: "nav.settings", target: "workbench" },
      double: { action: "nav.settings", target: "labs" },
      hold: { action: "slot.open", slot: 4 },
    },
  });
});
