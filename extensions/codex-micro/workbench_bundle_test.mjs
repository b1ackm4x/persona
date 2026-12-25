import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

globalThis.__CODEX_MICRO_SKIP_AUTO_BOOT__ = true;

const {
  bootWorkbench,
  buildSaveBindingPayload,
  shouldSpanVoiceKey2U,
  translateErrorWithCatalog,
} = await import("./web/privileged/codex-micro/app.js");
const {
  applyThemeSnapshot,
  copyText,
  createRefreshCoordinator,
  invokeAction,
  queryWorkbenchState,
  resolveBridgeHost,
  subscribeInvalidate,
} = await import("./web/privileged/codex-micro/bridge.js");
const {
  SUPPORTED_LOCALES,
  cleanFirmwareVersion,
  createI18n,
  detectBrowserLocale,
  formatActionLabel,
  formatActionShortLabel,
  formatFriendlyDeviceError,
  htmlLangForLocale,
  normalizeLocale,
} = await import("./web/privileged/codex-micro/i18n.js");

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

const EXPECTED_16_RPC_ACTIONS = [
  "advance_calibration",
  "apply_all_slot_mode",
  "apply_preset",
  "assign_slot",
  "cancel_calibration",
  "export_keymap",
  "import_keymap",
  "open_privacy_settings",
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
  /\b(?:VID|PID|HID|UsagePage|Report\s*6|JSON-RPC|thstatus|hidraw|Bridge\s*v2|AG0[0-5]|ACT0[6-9]|ACT1[0-2]|ENC_CCW|ENC_CW|ENC_CLK)\b|v\.oai|0x303a|0x8360|0xff00/i;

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

// Strict Go DisallowUnknownFields validator matching internal/hubapp/ui_bundle.go.
function assertValidGoActionPayload(name, params) {
  assert.ok(params && typeof params === "object" && !Array.isArray(params), `${name} params must be a JSON object`);
  const keys = Object.keys(params);
  const allowOnly = (allowed) => {
    for (const k of keys) {
      assert.ok(allowed.includes(k), `Go DisallowUnknownFields violation on ${name}: unexpected key "${k}"`);
    }
  };

  switch (name) {
    case "reconnect_device":
    case "open_privacy_settings":
    case "undo_keymap":
    case "start_calibration":
    case "cancel_calibration":
    case "export_keymap":
      allowOnly([]);
      break;
    case "apply_preset":
      allowOnly(["preset"]);
      assert.ok(params.preset === "conversations" || params.preset === "navigation");
      break;
    case "set_slot_mode":
      allowOnly(["slot", "mode"]);
      assert.ok(Number.isInteger(params.slot) && params.slot >= 0 && params.slot < 6);
      assert.ok(params.mode === "preview_open" || params.mode === "direct_open");
      break;
    case "apply_all_slot_mode":
      allowOnly(["mode"]);
      assert.ok(params.mode === "preview_open" || params.mode === "direct_open");
      break;
    case "set_lights_config":
      allowOnly(["enabled", "brightness", "auto_fill_slots"]);
      assert.ok(
        params.enabled !== undefined || params.brightness !== undefined || params.auto_fill_slots !== undefined,
        "set_lights_config requires at least one field"
      );
      if (params.brightness !== undefined) {
        assert.ok(Number.isInteger(params.brightness) && params.brightness >= 10 && params.brightness <= 100);
      }
      break;
    case "assign_slot":
      allowOnly(["slot", "machine_id", "session_id", "title", "pinned", "clear_all"]);
      if (params.clear_all !== undefined) {
        assert.equal(typeof params.clear_all, "boolean", "assign_slot clear_all must be a boolean");
      }
      if (params.clear_all === true) {
        assert.equal(
          params.slot === undefined &&
            params.machine_id === undefined &&
            params.session_id === undefined &&
            params.title === undefined &&
            params.pinned === undefined,
          true,
          "clear_all cannot be combined with single-slot parameters"
        );
      } else {
        assert.ok(Number.isInteger(params.slot) && params.slot >= 0 && params.slot < 6);
        assert.equal(typeof params.machine_id, "string");
        assert.equal(typeof params.session_id, "string");
      }
      break;
    case "advance_calibration":
      allowOnly(["logical_slot"]);
      if (params.logical_slot !== undefined) {
        assert.ok(Number.isInteger(params.logical_slot) && params.logical_slot >= 0 && params.logical_slot < 6);
      }
      break;
    case "retry_calibration_step":
      allowOnly(["step"]);
      if (params.step !== undefined) {
        assert.ok(Number.isInteger(params.step) && params.step >= 0 && params.step < 6);
      }
      break;
    case "test_led":
      allowOnly(["led_id", "color", "duration_ms"]);
      assert.ok(Array.isArray(params.color) && params.color.length === 3);
      break;
    case "save_binding":
      allowOnly(["key", "binding"]);
      assert.equal(typeof params.key, "string");
      assert.ok(params.binding && typeof params.binding === "object");
      for (const gk of Object.keys(params.binding)) {
        assert.ok(["tap", "double", "hold"].includes(gk), `unexpected gesture key ${gk}`);
        const spec = params.binding[gk];
        for (const sk of Object.keys(spec)) {
          assert.ok(["action", "slot", "target"].includes(sk), `unexpected ActionSpec key ${sk}`);
        }
      }
      break;
    case "import_keymap":
      allowOnly(["keymap_json", "keymap"]);
      assert.ok(
        (typeof params.keymap_json === "string" && params.keymap_json.trim().length > 0) ||
          (params.keymap && typeof params.keymap === "object")
      );
      break;
    default:
      assert.fail(`Unknown RPC action invoked: ${name}`);
  }
}

/* =========================================================
   Minimal Pure-JS DOM Harness for Gesture & Focus Testing
   ========================================================= */

function createMiniDom() {
  let activeClickPhase = 0;
  let activeClickedNode = null;
  let clickGestureAvailable = false;

  function consumeClickGesture() {
    if (activeClickPhase <= 0 || !clickGestureAvailable) {
      throw new Error("User gesture required");
    }
    clickGestureAvailable = false;
  }

  class MiniNode {
    constructor(tagName, ownerDocument) {
      this.tagName = String(tagName || "DIV").toUpperCase();
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.children = [];
      this.attributes = new Map();
      this.dataset = new Proxy(
        {},
        {
          set: (target, prop, value) => {
            if (value === undefined) {
              delete target[prop];
            } else {
              target[prop] = String(value);
            }
            return true;
          },
        }
      );
      this.style = {
        colorScheme: "",
        props: new Map(),
        setProperty(k, v) {
          this.props.set(k, String(v));
        },
        getPropertyValue(k) {
          return this.props.get(k) || "";
        },
      };
      this._className = "";
      this.classList = {
        add: (...tokens) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const tok of tokens) if (tok) set.add(tok);
          this._className = [...set].join(" ");
        },
        remove: (...tokens) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const tok of tokens) set.delete(tok);
          this._className = [...set].join(" ");
        },
        contains: (tok) => this._className.split(/\s+/).filter(Boolean).includes(tok),
      };
      this.listeners = new Map();
      this._text = "";
      this.value = "";
      this.type = "";
      this.disabled = false;
      this.hidden = false;
      this.id = "";
      this.title = "";
      this.placeholder = "";
      this.namespaceURI = this.tagName === "SVG" ? "urn:svg" : "";
    }

    get className() {
      return this._className;
    }

    set className(val) {
      this._className = String(val || "");
    }

    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === this.ownerDocument.documentElement || cur === this.ownerDocument.body) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    get textContent() {
      if (this.tagName === "#TEXT") return this._text;
      if (this.children.length === 0) return this._text;
      return this.children.map((c) => c.textContent).join("");
    }

    set textContent(v) {
      this.children = [];
      this._text = v === null || v === undefined ? "" : String(v);
    }

    setAttribute(k, v) {
      const str = String(v);
      this.attributes.set(k, str);
      if (k === "id") this.id = str;
      if (k === "class") this._className = str;
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = str;
      }
    }

    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }

    appendChild(child) {
      if (!child) return child;
      if (child.tagName === "#FRAGMENT") {
        const items = [...child.children];
        child.children = [];
        for (const item of items) this.appendChild(item);
        return child;
      }
      if (child.parentNode) {
        const idx = child.parentNode.children.indexOf(child);
        if (idx >= 0) child.parentNode.children.splice(idx, 1);
      }
      child.parentNode = this;
      this.children.push(child);
      this._text = "";
      return child;
    }

    replaceChildren(...nodes) {
      for (const old of this.children) old.parentNode = null;
      this.children = [];
      this._text = "";
      for (const n of nodes) this.appendChild(n);
    }

    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }

    removeEventListener(type, fn) {
      const arr = this.listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }

    focus() {
      this.ownerDocument.activeElement = this;
    }

    blur() {
      if (this.ownerDocument.activeElement === this) {
        this.ownerDocument.activeElement = this.ownerDocument.body;
      }
      this.dispatch("blur");
      let p = this.parentNode;
      while (p) {
        p.dispatch("focusout", { target: this });
        p = p.parentNode;
      }
    }

    dispatch(type, extra = {}) {
      let stopped = false;
      const ev = {
        type,
        target: extra.target || this,
        currentTarget: this,
        stopPropagation() {
          stopped = true;
        },
        preventDefault() {},
        ...extra,
      };
      const arr = [...(this.listeners.get(type) || [])];
      for (const fn of arr) {
        fn(ev);
      }
      return !stopped;
    }

    queryAll(predicate, out = []) {
      for (const child of this.children) {
        if (predicate(child)) out.push(child);
        child.queryAll(predicate, out);
      }
      return out;
    }

    querySelector(sel) {
      if (sel === "[data-btn-label='1']") {
        return this.queryAll((n) => n.dataset.btnLabel === "1")[0] || null;
      }
      return null;
    }
  }

  const docListeners = new Map();
  const doc = {
    title: "",
    documentElement: null,
    body: null,
    activeElement: null,
    createElement(tag) {
      return new MiniNode(tag, doc);
    },
    createElementNS(_ns, tag) {
      const n = new MiniNode(tag, doc);
      n.namespaceURI = "urn:svg";
      return n;
    },
    createTextNode(text) {
      const n = new MiniNode("#TEXT", doc);
      n._text = String(text);
      return n;
    },
    createDocumentFragment() {
      return new MiniNode("#FRAGMENT", doc);
    },
    getElementById(id) {
      return doc.body.queryAll((n) => n.id === id)[0] || null;
    },
    findByTestId(testId) {
      return doc.body.queryAll((n) => n.dataset.testid === testId)[0] || null;
    },
    findAll(predicate) {
      return doc.body.queryAll(predicate);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = docListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchDoc(type, ev) {
      for (const fn of [...(docListeners.get(type) || [])]) fn(ev);
    },
  };

  doc.documentElement = new MiniNode("HTML", doc);
  doc.body = new MiniNode("BODY", doc);
  doc.documentElement.appendChild(doc.body);
  doc.activeElement = doc.body;

  const probe = doc.createElement("svg");
  probe.id = "svg-ns-probe";
  probe.namespaceURI = "urn:svg";
  const appRoot = doc.createElement("div");
  appRoot.id = "app";
  const modalRoot = doc.createElement("div");
  modalRoot.id = "modal-root";
  const toastRoot = doc.createElement("div");
  toastRoot.id = "toast-root";
  doc.body.appendChild(probe);
  doc.body.appendChild(appRoot);
  doc.body.appendChild(modalRoot);
  doc.body.appendChild(toastRoot);

  function dispatchClick(node) {
    assert.ok(node, "dispatchClick target must exist");
    assert.equal(node.disabled, false, `cannot click disabled element (${node.dataset.testid || node.tagName})`);
    assert.equal(node.isConnected, true, "click target must be connected to document");
    activeClickPhase = 2;
    activeClickedNode = node;
    clickGestureAvailable = true;
    try {
      let cur = node;
      while (cur) {
        const keepBubbling = cur.dispatch("click", { target: node });
        if (!keepBubbling) return;
        cur = cur.parentNode;
      }
      doc.dispatchDoc("click", { target: node });
    } finally {
      activeClickPhase = 0;
      activeClickedNode = null;
      clickGestureAvailable = false;
    }
  }

  return {
    doc,
    dispatchClick,
    consumeClickGesture,
    getClickPhase: () => activeClickPhase,
    getClickedNode: () => activeClickedNode,
    isClickGestureAvailable: () => clickGestureAvailable,
  };
}

function makeFixtureState(overrides = {}) {
  const safeActions = EXPECTED_18_SAFE_ACTIONS.map((id) => ({
    id,
    group: id.startsWith("slot.") || id === "nav.persona" || id.startsWith("attention.") || id.startsWith("conv.")
      ? "conversations"
      : id.startsWith("nav.")
        ? "navigation"
        : "page",
    label: id,
    description: id,
    ...(id === "slot.preview" || id === "slot.open" ? { needs_slot: true } : {}),
    ...(id === "nav.settings" ? { needs_target: true } : {}),
  }));

  const slots = Array.from({ length: 6 }, (_, i) => ({
    slot: i,
    key: `AG0${i}`,
    mode: i === 0 ? "preview_open" : "preview_open",
    machine_id: i === 0 ? "mac-studio" : "",
    session_id: i === 0 ? "sess-main" : "",
    title: i === 0 ? "挖洞" : "",
    subtitle: i === 0 ? "Agent is working" : "",
    pinned: i === 0,
    auto_filled: false,
    status: i === 0 ? "working" : i < 5 ? "idle" : "unbound",
    rgb: i === 0 ? [37, 99, 235] : [0, 0, 0],
    open_path: i === 0 ? "/persona/mac-studio/sess-main" : "",
  }));

  const keys = [
    ...Array.from({ length: 6 }, (_, i) => ({
      key: `AG0${i}`,
      kind: "slot",
      slot: i,
      slot_mode: "preview_open",
      binding: {
        tap: { action: "slot.preview", slot: i },
        double: { action: "slot.open", slot: i },
      },
    })),
    { key: "ACT06", kind: "action", binding: { tap: { action: "attention.next_global" } } },
    { key: "ACT07", kind: "action", binding: { tap: { action: "slot.open", slot: 0 } } },
    { key: "ACT08", kind: "action", binding: { tap: { action: "nav.persona" } } },
    { key: "ACT09", kind: "action", binding: {} },
    { key: "ACT10", kind: "action", binding: {} },
    { key: "ACT11", kind: "action", binding: {} },
    { key: "ACT12", kind: "action", binding: { tap: { action: "nav.commands" } } },
    { key: "ENC_CCW", kind: "encoder", binding: { tap: { action: "nav.prev_row" } } },
    { key: "ENC_CLK", kind: "encoder", binding: { tap: { action: "nav.jump" } } },
    { key: "ENC_CW", kind: "encoder", binding: { tap: { action: "nav.next_row" } } },
  ];

  return {
    extension_id: "codex-micro",
    version: "0.1.0",
    locale: "zh-Hans",
    machine_id: "mac-studio",
    device: {
      connected: true,
      transport: "ble",
      product: "Codex Micro",
      firmware_version: "0.1.46-ai-micro-idf-nimble",
      is_replica: true,
      battery: 88,
      is_charging: false,
    },
    active_preset: "custom",
    auto_fill_slots: true,
    can_undo: true,
    lights: {
      enabled: true,
      brightness: 80,
      verified: true,
      effective_verified: true,
      led_map: [0, 1, 2, 3, 4, 5],
    },
    calibration: {
      active: false,
      step: 0,
      confirmed: [false, false, false, false, false, false],
      working_led_map: [-1, -1, -1, -1, -1, -1],
      completed_steps: 0,
    },
    slots,
    keys,
    available_sessions: [
      { machine_id: "mac-studio", session_id: "sess-main", title: "挖洞", status: "working", assistant: true },
      { machine_id: "mac-studio", session_id: "sess-daily", title: "每日更新构建", status: "unread", assistant: true },
      { machine_id: "mac-studio", session_id: "sess-agent", title: "修复手势门禁", status: "needs_you", assistant: false },
    ],
    safe_actions: safeActions,
    settings_targets: EXPECTED_20_SETTINGS_TARGETS,
    presets: ["conversations", "navigation"],
    ...overrides,
  };
}

/* =========================================================
   Test Suite
   ========================================================= */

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
  assert.deepEqual(bundle.allowed_actions, EXPECTED_16_RPC_ACTIONS);
  assert.deepEqual(manifest?.node?.permissions, { files: true, macos_privacy: true });
  assert.deepEqual(Object.keys(manifest?.configuration?.properties || {}), ["machines"]);

  const uiBundleGo = fs.readFileSync(UI_BUNDLE_GO_PATH, "utf8");
  for (const act of EXPECTED_16_RPC_ACTIONS) {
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

test("trilingual i18n, navigator.language fallback [P2-1], and localized host-decline errors [P2-1]", () => {
  assert.equal(normalizeLocale("zh-CN"), "zh-Hans");
  assert.equal(normalizeLocale("zh-Hans-CN"), "zh-Hans");
  assert.equal(normalizeLocale("ja-JP"), "ja");
  assert.equal(normalizeLocale("en-US"), "en");
  assert.equal(detectBrowserLocale({ languages: ["zh-CN", "en-US"], language: "en-US" }), "zh-Hans");
  assert.equal(detectBrowserLocale({ language: "ja-JP" }), "ja");
  assert.equal(detectBrowserLocale({ language: "fr-FR" }), "en");
  assert.equal(detectBrowserLocale(null), "en");
  assert.equal(htmlLangForLocale("zh-Hans"), "zh-CN");
  assert.equal(htmlLangForLocale("ja"), "ja");
  assert.equal(htmlLangForLocale("en"), "en");
  assert.equal(cleanFirmwareVersion("0.1.46-ai-micro-idf-nimble"), "0.1.46");
  assert.equal(cleanFirmwareVersion("0.6.3"), "0.6.3");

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
    assert.deepEqual(
      Object.keys(s.settingsTargets).sort(),
      [...EXPECTED_20_SETTINGS_TARGETS].sort(),
      `${locale} must localize all 20 settings targets`
    );

    const allStrings = collectStringsFromCatalog(s);
    for (const text of allStrings) {
      assert.equal(
        RAW_PROTOCOL_JARGON_RE.test(text),
        false,
        `${locale} user-facing copy contains raw hardware/protocol jargon: "${text}"`
      );
    }

    // [P2-1] Generic host declines with empty or unknown error codes MUST localize cleanly!
    for (const rawDecline of [
      { code: "", message: "Request declined" },
      { code: "permission_denied", message: "denied" },
      { code: "", message: "User gesture required" },
      { code: "unavailable", message: "Bridge v2 actions unavailable" },
    ]) {
      const msg = translateErrorWithCatalog(rawDecline, s, "errGeneric");
      assert.equal(msg, s.errGeneric);
      assert.equal(RAW_PROTOCOL_JARGON_RE.test(msg), false);
    }
    assert.equal(
      translateErrorWithCatalog({ code: "forbidden_action", message: "raw" }, s),
      s.errForbiddenAction
    );
    assert.equal(
      translateErrorWithCatalog({ code: "nothing_to_undo", message: "raw" }, s),
      s.errNothingToUndo
    );
    assert.equal(
      translateErrorWithCatalog({ code: "invalid_params", message: "raw" }, s, "errInvalidImport"),
      s.errInvalidImport
    );

    assert.ok(formatActionLabel("nav.settings", "workbench", undefined, s).includes(s.settingsTargets.workbench));
    assert.equal(formatActionShortLabel("nav.settings", "labs", s), s.settingsShort.labs);
  }
});

test("[P0-1] bridge.js invokes persona.actions.invoke SYNCHRONOUSLY before microtask yield", async () => {
  let clickEventPhase = 0;
  let invokedSync = false;

  const gestureGatedWin = {
    persona: {
      actions: {
        invoke(name, params) {
          if (clickEventPhase <= 0) {
            throw new Error("User gesture required");
          }
          invokedSync = true;
          return Promise.resolve({ data: { ok: true, name, params }, toast: "OK" });
        },
      },
    },
  };

  // Calling outside click phase must immediately reject with normalized error
  await assert.rejects(
    () => invokeAction("reconnect_device", {}, gestureGatedWin),
    (err) => err.message === "User gesture required"
  );

  // Calling inside synchronous click phase must invoke runner BEFORE clickEventPhase resets to 0!
  let pendingPromise;
  clickEventPhase = 2;
  try {
    pendingPromise = invokeAction("reconnect_device", {}, gestureGatedWin);
    assert.equal(invokedSync, true, "runner must execute synchronously before invokeAction returns");
  } finally {
    clickEventPhase = 0;
  }
  const out = await pendingPromise;
  assert.equal(out.toast, "OK");
  assert.deepEqual(out.data, { ok: true, name: "reconnect_device", params: {} });

  // Also verify Bridge v2 unwrapping, fallbacks, preview isolation, theme, and invalidate coalescing
  const primaryWin = {
    persona: {
      data: { query: (name, params) => Promise.resolve({ data: { ok: true, name, params } }) },
      clipboard: { copy: () => Promise.resolve() },
    },
    __CODEX_MICRO_PREVIEW_BRIDGE__: {
      data: { query: () => Promise.resolve({ data: { hijacked: true } }) },
    },
  };
  assert.equal(resolveBridgeHost(primaryWin), primaryWin.persona);
  const q1 = await queryWorkbenchState({ ping: 1 }, primaryWin);
  assert.deepEqual(q1, { ok: true, name: "workbench_state", params: { ping: 1 } });
  assert.deepEqual(await copyText("{}", primaryWin, null), { ok: true });

  const props = new Map();
  const fakeDoc = {
    documentElement: {
      dataset: {},
      style: { colorScheme: "", setProperty: (k, v) => props.set(k, v) },
      classList: { add: () => {}, remove: () => {} },
    },
  };
  applyThemeSnapshot({ dark: true, vars: { "--p-surface": "#161619", "--unsafe": "red" } }, fakeDoc);
  assert.equal(fakeDoc.documentElement.dataset.scheme, "dark");
  assert.equal(props.get("--p-surface"), "#161619");
  assert.equal(props.has("--unsafe"), false);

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
  let hits = 0;
  const unsub = subscribeInvalidate(() => {
    hits += 1;
  }, { debounceMs: 15, win: evWin });
  const fire = listeners.get("ui.invalidate");
  fire();
  fire();
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(hits, 1);
  unsub();

  const coord = createRefreshCoordinator(() => Promise.resolve({ seq: 1 }), 10);
  const resSnap = await coord.runNow();
  assert.deepEqual(resSnap, { seq: 1 });
  coord.dispose();
});

test("[P0-1/P0-2/P1-1/P1-2/P2-2] end-to-end DOM click-gesture gate across all 16 RPCs & focus/calibration guards", async () => {
  const { doc, dispatchClick, consumeClickGesture, getClickedNode } = createMiniDom();
  let currentState = makeFixtureState();
  const invokedActions = [];
  const invalidateCallbacks = [];
  let deferredCalResolve = null;
  let gestureRejections = 0;

  const winListeners = new Map();
  const normalizeCapture = (opts) => (typeof opts === "object" && opts !== null ? Boolean(opts.capture) : Boolean(opts));
  const fakeWin = {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push({ fn, capture: normalizeCapture(opts) });
    },
    removeEventListener(type, fn, opts) {
      const arr = winListeners.get(type) || [];
      const cap = normalizeCapture(opts);
      const idx = arr.findIndex((entry) => entry.fn === fn && entry.capture === cap);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchWin(type, ev = {}) {
      for (const entry of [...(winListeners.get(type) || [])]) entry.fn(ev);
    },
    countListeners() {
      let total = 0;
      for (const arr of winListeners.values()) total += arr.length;
      return total;
    },
    persona: {
      theme: { dark: true, vars: { "--p-canvas": "#101012" } },
      clipboard: {
        copy() {
          try {
            consumeClickGesture();
          } catch (err) {
            gestureRejections += 1;
            throw err;
          }
          return Promise.resolve();
        },
      },
      events: {
        subscribe(topic, fn) {
          if (topic === "ui.invalidate") invalidateCallbacks.push(fn);
          return () => {};
        },
      },
      data: {
        query(name) {
          assert.equal(name, "workbench_state");
          return Promise.resolve({ data: structuredClone(currentState) });
        },
      },
      actions: {
        invoke(name, params) {
          // [P0-1 & P0-NEW-1] STRICT SINGLE-USE HOST GESTURE GATE:
          // Must execute inside synchronous "click" phase AND consume the single-use token
          // on the FIRST call; any 2nd call within the same click throws "User gesture required"!
          try {
            consumeClickGesture();
          } catch (err) {
            gestureRejections += 1;
            throw err;
          }
          const clicked = getClickedNode();
          assert.ok(clicked && clicked.isConnected, `clicked node detached before ${name} invoke!`);
          assert.equal(clicked.disabled, false, `clicked node disabled before ${name} invoke!`);
          assertValidGoActionPayload(name, params);

          invokedActions.push({ name, params: structuredClone(params) });

          if (name === "export_keymap") {
            return Promise.resolve({ data: { keymap_json: '{"version":2}' }, toast: "" });
          }
          if (name === "advance_calibration" && deferredCalResolve === "hold") {
            return new Promise((resolve) => {
              deferredCalResolve = resolve;
            });
          }
          if (name === "start_calibration") {
            currentState.calibration = {
              active: true,
              step: 0,
              confirmed: [false, false, false, false, false, false],
              working_led_map: [-1, -1, -1, -1, -1, -1],
              completed_steps: 0,
            };
          }
          return Promise.resolve({ data: { ok: true }, toast: "" });
        },
      },
    },
  };

  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  globalThis.window = fakeWin;
  globalThis.document = doc;
  Object.defineProperty(globalThis, "navigator", {
    value: { language: "zh-CN", languages: ["zh-CN"] },
    configurable: true,
    writable: true,
  });

  let runtime;
  try {
    runtime = bootWorkbench();
    await runtime.initialLoad;

    // Verify v3 concise conversation keycap invariant: keycap 1 has number "1" + status "进行中", NEVER session title "挖洞"
    const key1 = doc.findByTestId("micro-key-AG00");
    assert.ok(key1);
    assert.equal(key1.textContent.includes("挖洞"), false, "conversation keycap must not cram session title");
    assert.equal(key1.textContent.includes("进行中"), true, "conversation keycap must show concise single status word");

    // 1. reconnect_device
    dispatchClick(doc.findByTestId("micro-reconnect"));
    await new Promise((r) => setTimeout(r, 5));

    // 2. assign_slot via clickable conversation row (zero <select> for assign_slot!)
    const dailyRow = doc.findByTestId("micro-conv-option-sess-daily");
    assert.equal(dailyRow.tagName, "BUTTON");
    dispatchClick(dailyRow);
    await new Promise((r) => setTimeout(r, 5));

    // Unbind single slot & [P0-NEW-1] Clear all bindings with >= 3 pinned slots in ONE single-use click gesture!
    dispatchClick(doc.findByTestId("micro-slot-clear-0"));
    await new Promise((r) => setTimeout(r, 5));

    currentState.slots[0] = {
      ...currentState.slots[0],
      machine_id: "mac-studio",
      session_id: "sess-main",
      title: "挖洞",
      pinned: true,
      status: "working",
    };
    currentState.slots[1] = {
      ...currentState.slots[1],
      machine_id: "mac-studio",
      session_id: "sess-daily",
      title: "每日更新构建",
      pinned: true,
      status: "unread",
    };
    currentState.slots[3] = {
      ...currentState.slots[3],
      machine_id: "mac-studio",
      session_id: "sess-agent",
      title: "修复手势门禁",
      pinned: true,
      status: "needs_you",
    };
    invalidateCallbacks[0]();
    await new Promise((r) => setTimeout(r, 70));

    const actionsBeforeClearAll = invokedActions.length;
    dispatchClick(doc.findByTestId("micro-clear-all"));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(gestureRejections, 0, "[P0-NEW-1] Clear All with >= 2 pinned slots must cause zero gesture rejections");
    assert.equal(
      invokedActions.length - actionsBeforeClearAll,
      1,
      "[P0-NEW-1] Clear All must invoke assign_slot exactly once regardless of how many slots are pinned"
    );
    assert.deepEqual(invokedActions.at(-1), {
      name: "assign_slot",
      params: { clear_all: true },
    });

    // [P1-1 & P1-NEW-1] Focus inside search <input> defers background ui.invalidate,
    // AND clicking a conversation row button (pointerdown -> blur -> pointerup -> click)
    // does NOT detach the target button before click, then flushes pendingSnapshot on macrotask!
    const searchInput = doc.findByTestId("micro-conv-search");
    searchInput.focus();
    searchInput.value = "手势";
    searchInput.dispatch("input");
    currentState.active_preset = "navigation";
    invalidateCallbacks[0]();
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(
      doc.findByTestId("micro-conv-search"),
      searchInput,
      "search input DOM node must not be replaced while focused during background ui.invalidate"
    );
    assert.equal(
      doc.findByTestId("micro-preset-navigation").getAttribute("aria-pressed"),
      "false",
      "background snapshot must remain buffered while search input is focused"
    );

    const agentRowBeforeBlur = doc.findByTestId("micro-conv-option-sess-agent");
    assert.ok(agentRowBeforeBlur);
    const actionsBeforeRowClick = invokedActions.length;
    fakeWin.dispatchWin("pointerdown", { target: agentRowBeforeBlur });
    searchInput.blur();
    fakeWin.dispatchWin("pointerup", { target: agentRowBeforeBlur });
    assert.equal(
      agentRowBeforeBlur.isConnected,
      true,
      "[P1-NEW-1] target button must remain connected through pointerdown -> blur -> pointerup before click"
    );
    dispatchClick(agentRowBeforeBlur);
    assert.equal(
      invokedActions.length,
      actionsBeforeRowClick + 1,
      "[P1-NEW-1] first click on conversation row after blurring search input must fire assign_slot immediately"
    );
    assert.deepEqual(invokedActions.at(-1), {
      name: "assign_slot",
      params: {
        slot: 0,
        machine_id: "mac-studio",
        session_id: "sess-agent",
        title: "修复手势门禁",
        pinned: true,
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      doc.findByTestId("micro-preset-navigation").getAttribute("aria-pressed"),
      "true",
      "[P1-NEW-1] buffered snapshot must flush cleanly after macrotask timer ticks"
    );

    // Also verify pure non-RPC button click from focused search input (zero force refresh, pure macrotask flush)
    const searchInput2 = doc.findByTestId("micro-conv-search");
    searchInput2.focus();
    currentState.active_preset = "conversations";
    invalidateCallbacks[0]();
    await new Promise((r) => setTimeout(r, 70));
    const key2Btn = doc.findByTestId("micro-key-AG01");
    fakeWin.dispatchWin("pointerdown", { target: key2Btn });
    searchInput2.blur();
    fakeWin.dispatchWin("pointerup", { target: key2Btn });
    assert.equal(key2Btn.isConnected, true, "[P1-NEW-1] keycap button must stay connected before click");
    dispatchClick(key2Btn);
    assert.equal(doc.findByTestId("micro-key-inspector").dataset.inspectorKey, "AG01");
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      doc.findByTestId("micro-preset-conversations").getAttribute("aria-pressed"),
      "true",
      "[P1-NEW-1] pendingSnapshot must flush on macrotask after non-RPC click"
    );
    dispatchClick(doc.findByTestId("micro-key-AG00"));

    // Expand key gestures disclosure on AG00
    dispatchClick(doc.findByTestId("micro-gestures-toggle"));

    // 3. set_slot_mode + 4. apply_all_slot_mode + [P2-2] disable apply-all when slot mode is "custom"
    dispatchClick(doc.findByTestId("micro-ag-mode-direct-open"));
    await new Promise((r) => setTimeout(r, 5));
    dispatchClick(doc.findByTestId("micro-ag-mode-apply-all"));
    await new Promise((r) => setTimeout(r, 5));

    // Switch slot 0 to "custom" mode and verify [P2-2] apply-all button is disabled!
    currentState.slots[0].mode = "custom";
    currentState.keys[0].slot_mode = "custom";
    dispatchClick(doc.findByTestId("micro-preset-conversations")); // 7. apply_preset
    await new Promise((r) => setTimeout(r, 5));
    const applyAllWhenCustom = doc.findByTestId("micro-ag-mode-apply-all");
    assert.equal(applyAllWhenCustom.disabled, true, "[P2-2] apply-all must be disabled when slot mode is custom");

    // 5. test_led
    dispatchClick(doc.findByTestId("micro-test-led"));
    await new Promise((r) => setTimeout(r, 5));

    // 6. save_binding: <select> "change" updates local draft ONLY (0 RPC), explicit Save click invokes save_binding!
    const countBeforeSelect = invokedActions.length;
    const tapSelect = doc.findAll((n) => n.dataset.gestureSelect === "tap")[0];
    assert.ok(tapSelect);
    tapSelect.value = "nav.settings";
    tapSelect.dispatch("change"); // Outside click phase! Would throw if it called invokeAction!
    assert.equal(invokedActions.length, countBeforeSelect, "<select> change must not invoke RPC");

    const targetSelect = doc.findAll((n) => n.dataset.subpicker === "settings-target")[0];
    assert.ok(targetSelect);
    targetSelect.value = "labs";
    targetSelect.dispatch("change");
    assert.equal(invokedActions.length, countBeforeSelect);

    dispatchClick(doc.findByTestId("micro-save-binding"));
    await new Promise((r) => setTimeout(r, 5));

    // 8. undo_keymap
    dispatchClick(doc.findByTestId("micro-undo-btn"));
    await new Promise((r) => setTimeout(r, 5));

    // 9. set_lights_config: switches, +/- steppers, range input draft + inline "应用" click, & [P1-1] drag deferral
    dispatchClick(doc.findByTestId("micro-lights-switch"));
    await new Promise((r) => setTimeout(r, 5));
    dispatchClick(doc.findByTestId("micro-autofill-switch"));
    await new Promise((r) => setTimeout(r, 5));
    dispatchClick(doc.findByTestId("micro-brightness-down"));
    await new Promise((r) => setTimeout(r, 5));
    dispatchClick(doc.findByTestId("micro-brightness-up"));
    await new Promise((r) => setTimeout(r, 5));

    const slider = doc.findByTestId("micro-brightness-slider");
    const countBeforeSliderInput = invokedActions.length;
    slider.dispatch("pointerdown");
    slider.value = "55";
    slider.dispatch("input"); // Must NOT fire setTimeout or RPC!
    await new Promise((r) => setTimeout(r, 220));
    assert.equal(invokedActions.length, countBeforeSliderInput, "range input must never debounce-fire RPC");

    // Fire background invalidate mid-drag -> slider node must stay intact, AND pointerup -> click
    // on the slider must NOT tear down the slider before its synchronous click commit fires!
    currentState.active_preset = "navigation";
    invalidateCallbacks[0]();
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(doc.findByTestId("micro-brightness-slider"), slider, "slider must not rebuild while dragging");
    fakeWin.dispatchWin("pointerup", { target: slider });
    slider.dispatch("pointerup");
    assert.equal(
      slider.isConnected,
      true,
      "[P1-NEW-1] slider must stay connected across pointerup so its native click commit is not swallowed"
    );
    dispatchClick(slider);
    assert.deepEqual(invokedActions.at(-1), {
      name: "set_lights_config",
      params: { brightness: 55 },
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(doc.findByTestId("micro-preset-navigation").getAttribute("aria-pressed"), "true");

    // Window blur while pointer is down must reset isPointerDown and flush pendingSnapshot cleanly
    fakeWin.dispatchWin("pointerdown");
    currentState.active_preset = "conversations";
    invalidateCallbacks[0]();
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(doc.findByTestId("micro-preset-conversations").getAttribute("aria-pressed"), "false");
    fakeWin.dispatchWin("blur");
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(doc.findByTestId("micro-preset-conversations").getAttribute("aria-pressed"), "true");

    // Re-adjust slider to 65% and commit via inline "应用" button click!
    const slider2 = doc.findByTestId("micro-brightness-slider");
    slider2.value = "65";
    slider2.dispatch("input");
    const applyBrightBtn = doc.findByTestId("micro-brightness-apply");
    assert.equal(applyBrightBtn.hidden, false, "inline 应用 button must appear when brightnessDraft differs");
    dispatchClick(applyBrightBtn);
    await new Promise((r) => setTimeout(r, 5));

    // 10. start_calibration + 11. advance_calibration + [P1-2] busy disable + 12. retry_calibration_step({ step }) + 13. cancel_calibration
    dispatchClick(doc.findByTestId("micro-calibration-start"));
    await new Promise((r) => setTimeout(r, 5));

    // Hold advance_calibration in flight to verify all 6 4x4 calibration keycaps disable while busy!
    deferredCalResolve = "hold";
    dispatchClick(doc.findByTestId("micro-key-AG00"));
    for (let i = 0; i < 6; i += 1) {
      assert.equal(
        doc.findByTestId(`micro-key-AG0${i}`).disabled,
        true,
        `[P1-2] calibration keycap AG0${i} must be disabled while busyAction is active`
      );
    }
    currentState.calibration = {
      active: true,
      step: 1,
      confirmed: [true, false, false, false, false, false],
      working_led_map: [0, -1, -1, -1, -1, -1],
      completed_steps: 1,
    };
    const releaseCal = deferredCalResolve;
    deferredCalResolve = null;
    releaseCal({ data: { calibration: currentState.calibration, lights_verified: false }, toast: "" });
    await new Promise((r) => setTimeout(r, 10));

    // [P1-2] Clicking already-paired keycap AG00 (mappedPhys=0 !== cal.step=1) invokes retry_calibration_step({ step: 0 })!
    dispatchClick(doc.findByTestId("micro-key-AG00"));
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(invokedActions.at(-1), {
      name: "retry_calibration_step",
      params: { step: 0 },
    });

    // [P1-2] Clicking completed step pip 0 also invokes retry_calibration_step({ step: 0 })!
    const pip0 = doc.findAll((n) => n.dataset.calStep === "0")[0];
    assert.ok(pip0);
    dispatchClick(pip0);
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(invokedActions.at(-1), {
      name: "retry_calibration_step",
      params: { step: 0 },
    });

    // Clicking "重新点亮当前步" invokes retry_calibration_step({})
    dispatchClick(doc.findByTestId("micro-calibration-retry"));
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(invokedActions.at(-1), {
      name: "retry_calibration_step",
      params: {},
    });

    // Cancel calibration
    currentState.calibration.active = false;
    dispatchClick(doc.findByTestId("micro-calibration-cancel"));
    await new Promise((r) => setTimeout(r, 5));

    // 14. export_keymap + [P1-1] background invalidate preserves open modal textarea + 15. import_keymap
    dispatchClick(doc.findByTestId("micro-adv-import-export"));
    await new Promise((r) => setTimeout(r, 10));

    const modalTextarea = doc.findByTestId("micro-modal-textarea");
    assert.ok(modalTextarea);
    modalTextarea.value = '{"version":2,"active_preset":"navigation"}';
    modalTextarea.dispatch("input");

    // Copy button updates label in place without replacing modal textarea!
    dispatchClick(doc.findByTestId("micro-modal-copy"));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(doc.findByTestId("micro-modal-textarea"), modalTextarea, "copy must not rebuild #modal-root");

    // Background 45s ui.invalidate arrives while modal is open -> modal textarea MUST survive untouched!
    invalidateCallbacks[0]();
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(
      doc.findByTestId("micro-modal-textarea"),
      modalTextarea,
      "[P1-1] background ui.invalidate must never tear down open Import/Export modal textarea"
    );
    assert.equal(modalTextarea.value, '{"version":2,"active_preset":"navigation"}');

    // Reload export button inside modal
    dispatchClick(doc.findByTestId("micro-modal-reload"));
    await new Promise((r) => setTimeout(r, 10));

    // Apply import
    const modalTextareaAfterReload = doc.findByTestId("micro-modal-textarea");
    modalTextareaAfterReload.value = '{"version":2,"active_preset":"conversations"}';
    modalTextareaAfterReload.dispatch("input");
    dispatchClick(doc.findByTestId("micro-modal-import"));
    await new Promise((r) => setTimeout(r, 10));

    // 16. open_privacy_settings (State 2: macOS Input Monitoring needed + State 1: !machine_id setup state)
    currentState.machine_id = "";
    currentState.device.connected = false;
    invalidateCallbacks[0]();
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(
      doc.findByTestId("micro-connection-status").textContent.includes("未选择小键盘所在电脑"),
      true,
      "State 1 (!machine_id) must display localized no-computer-selected subtitle"
    );
    assert.equal(
      doc.findByTestId("micro-reconnect").disabled,
      true,
      "State 1 (!machine_id) must disable reconnect button"
    );
    assert.ok(
      doc.findByTestId("micro-notice-bar")?.textContent.includes("配置"),
      "State 1 (!machine_id) must show setup guidance notice banner"
    );

    currentState.machine_id = "mac-studio";
    currentState.device = {
      ...currentState.device,
      connected: false,
      needs_input_monitoring: true,
      privacy_program_name: "Persona Link",
      last_error: "macOS Input Monitoring permission required",
    };
    invalidateCallbacks[0]();
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(
      doc.findByTestId("micro-reconnect").disabled,
      false,
      "Reconnect button must re-enable once machine_id is configured"
    );
    const privacyNotice = doc.findByTestId("micro-notice-bar");
    assert.ok(
      privacyNotice && privacyNotice.textContent.includes("Persona Link"),
      "State 2 (needs_input_monitoring) must name privacy_program_name in notice banner"
    );
    const openPrivBtn = doc.findByTestId("micro-open-privacy");
    assert.ok(openPrivBtn, "State 2 must render [data-testid='micro-open-privacy'] action button");
    assert.equal(openPrivBtn.textContent.trim(), "打开授权设置");
    const countBeforeOpenPriv = invokedActions.length;
    dispatchClick(openPrivBtn);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(invokedActions.length, countBeforeOpenPriv + 1);
    assert.deepEqual(invokedActions.at(-1), {
      name: "open_privacy_settings",
      params: {},
    });

    // Confirm EVERY SINGLE ONE of the 16 allowed ui.action RPCs was exercised via synchronous click!
    assert.equal(gestureRejections, 0, "zero single-use gesture rejections across entire workbench session");
    const seenActionNames = [...new Set(invokedActions.map((x) => x.name))].sort();
    assert.deepEqual(
      seenActionNames,
      EXPECTED_16_RPC_ACTIONS,
      "all 16 ui.action RPCs must pass the strict clickEventPhase > 0 gate and Go payload validator"
    );
  } finally {
    runtime?.dispose();
    assert.equal(fakeWin.countListeners(), 0, "dispose() must remove every window listener with matching capture flags");
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    if (prevNavDesc) {
      Object.defineProperty(globalThis, "navigator", prevNavDesc);
    } else {
      delete globalThis.navigator;
    }
  }
});

test("Voice key 2U span rule and save_binding payload normalization", () => {
  assert.equal(
    shouldSpanVoiceKey2U({
      device: { connected: true, is_replica: false, firmware_version: "0.6.3" },
      keys: [{ key: "ACT11", binding: { tap: { action: "page.right_panel" }, hold: { action: "page.left_sidebar" } } }],
    }),
    true
  );
  assert.equal(
    shouldSpanVoiceKey2U(
      {
        device: { connected: true, is_replica: false, firmware_version: "0.6.3" },
        keys: [{ key: "ACT11", binding: {} }],
      },
      "ACT11"
    ),
    false
  );
  assert.equal(
    shouldSpanVoiceKey2U({
      device: { connected: true, is_replica: false, firmware_version: "0.6.3" },
      keys: [{ key: "ACT11", binding: { tap: { action: "nav.jump" } } }],
    }),
    false
  );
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

test("[P0-NEW-1] single-use click gesture harness & Go assign_slot clear_all validator reject multi-RPC and mixed payloads", () => {
  const { doc, dispatchClick, consumeClickGesture } = createMiniDom();
  const doubleCallBtn = doc.createElement("button");
  doc.body.appendChild(doubleCallBtn);

  let firstSucceeded = false;
  let secondError = null;
  doubleCallBtn.addEventListener("click", () => {
    consumeClickGesture();
    firstSucceeded = true;
    try {
      consumeClickGesture();
    } catch (err) {
      secondError = err;
    }
  });
  dispatchClick(doubleCallBtn);
  assert.equal(firstSucceeded, true);
  assert.ok(secondError && secondError.message === "User gesture required");

  // Go DisallowUnknownFields & mutual-exclusion validator checks for assign_slot
  assert.doesNotThrow(() => assertValidGoActionPayload("assign_slot", { clear_all: true }));
  assert.doesNotThrow(() =>
    assertValidGoActionPayload("assign_slot", {
      slot: 0,
      machine_id: "mac-studio",
      session_id: "sess-1",
      title: "Demo",
      pinned: true,
    })
  );
  for (const invalidPayload of [
    { clear_all: true, slot: 1 },
    { clear_all: true, slot: 0 },
    { clear_all: true, machine_id: "mac-studio" },
    { clear_all: true, session_id: "sess-1" },
    { clear_all: true, title: "Demo" },
    { clear_all: true, pinned: false },
    { clear_all: true, extra_unknown: 1 },
  ]) {
    assert.throws(() => assertValidGoActionPayload("assign_slot", invalidPayload));
  }

  // Go DisallowUnknownFields validator checks for open_privacy_settings
  assert.doesNotThrow(() => assertValidGoActionPayload("open_privacy_settings", {}));
  assert.throws(() => assertValidGoActionPayload("open_privacy_settings", { extra: 1 }));
});

test("trilingual first-setup (!machine_id) and macOS Input Monitoring privacy UX states", async () => {
  const cases = [
    ["zh-Hans", "未选择小键盘所在电脑", "打开授权设置"],
    ["en", "No computer selected", "Open Privacy Settings"],
    ["ja", "パソコン未選択", "プライバシー設定を開く"],
  ];

  for (const [locale, wantNoMachineText, wantBtnLabel] of cases) {
    const { doc, dispatchClick, consumeClickGesture } = createMiniDom();
    let currentState = makeFixtureState({
      locale,
      machine_id: "   ",
      device: { connected: false, transport: "unknown" },
    });
    const calls = [];
    let rejections = 0;

    const fakeWin = {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id),
      addEventListener() {},
      removeEventListener() {},
      persona: {
        theme: { dark: true, vars: {} },
        events: { subscribe: () => () => {} },
        data: {
          query: () => Promise.resolve({ data: structuredClone(currentState) }),
        },
        actions: {
          invoke(name, params) {
            try {
              consumeClickGesture();
            } catch (err) {
              rejections += 1;
              throw err;
            }
            assertValidGoActionPayload(name, params);
            calls.push({ name, params });
            return Promise.resolve({ data: { supported: true, settings_opened: true }, toast: "" });
          },
        },
      },
    };

    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    globalThis.window = fakeWin;
    globalThis.document = doc;
    let rt;
    try {
      rt = bootWorkbench();
      await rt.initialLoad;

      assert.equal(doc.findByTestId("micro-connection-status").textContent, wantNoMachineText);
      assert.equal(doc.findByTestId("micro-reconnect").disabled, true);
      assert.equal(doc.findByTestId("micro-open-privacy"), null);
      assert.ok(doc.findByTestId("micro-notice-bar"));
      rt.dispose();

      currentState = makeFixtureState({
        locale,
        machine_id: "mac-mini",
        device: {
          connected: false,
          transport: "ble",
          needs_input_monitoring: true,
          privacy_program_name: "Persona Link",
          last_error: "macOS Input Monitoring permission required",
        },
      });
      rt = bootWorkbench();
      await rt.initialLoad;

      assert.equal(doc.findByTestId("micro-reconnect").disabled, false);
      const notice = doc.findByTestId("micro-notice-bar");
      assert.ok(notice && notice.textContent.includes("Persona Link"));
      const btn = doc.findByTestId("micro-open-privacy");
      assert.ok(btn);
      assert.equal(btn.textContent, wantBtnLabel);
      dispatchClick(btn);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(rejections, 0);
      assert.deepEqual(calls, [{ name: "open_privacy_settings", params: {} }]);
    } finally {
      rt?.dispose();
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
    }
  }
});
