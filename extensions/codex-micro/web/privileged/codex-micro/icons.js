// Pure DOM SVG icons for Codex Micro 4x4 Hardware Workbench (zero external assets, zero URI strings).

function resolveSvgNs() {
  if (typeof document === "undefined") return "";
  const probe = document.getElementById("svg-ns-probe");
  return probe && probe.namespaceURI ? probe.namespaceURI : "";
}

function svgEl(tag, attrs = {}, children = []) {
  const ns = resolveSvgNs();
  const node = ns ? document.createElementNS(ns, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

const ICONS = {
  bolt: [
    ["path", { d: "M13 2.5L4.5 13h6.5l-1 8.5L19.5 11H13V2.5z" }],
  ],
  circleCheck: [
    ["circle", { cx: 12, cy: 12, r: 9 }],
    ["path", { d: "M8.4 12.3l2.4 2.4 4.9-5.1" }],
  ],
  circleX: [
    ["circle", { cx: 12, cy: 12, r: 9 }],
    ["path", { d: "M9.3 9.3l5.4 5.4" }],
    ["path", { d: "M14.7 9.3l-5.4 5.4" }],
  ],
  gitBranch: [
    ["circle", { cx: 6, cy: 6, r: 2.5 }],
    ["circle", { cx: 18, cy: 8, r: 2.5 }],
    ["circle", { cx: 6, cy: 18, r: 2.5 }],
    ["path", { d: "M6 8.5v7" }],
    ["path", { d: "M18 10.5c0 4-3.5 5-9.5 5" }],
  ],
  mic: [
    ["rect", { x: 9, y: 3, width: 6, height: 11, rx: 3 }],
    ["path", { d: "M5.5 11a6.5 6.5 0 0 0 13 0" }],
    ["path", { d: "M12 17.5v3.5" }],
    ["path", { d: "M8.5 21h7" }],
  ],
  edit: [
    ["path", { d: "M12 20h9" }],
    ["path", { d: "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" }],
  ],
  terminal: [
    ["rect", { x: 3, y: 4, width: 18, height: 16, rx: 2.5 }],
    ["path", { d: "M7.5 9.5l3 2.5-3 2.5" }],
    ["path", { d: "M12.5 15h4" }],
  ],
  rotateCcw: [
    ["path", { d: "M4.5 9.5a8 8 0 1 1 2.1 7.6" }],
    ["path", { d: "M4.5 4.5v5h5" }],
  ],
  rotateCw: [
    ["path", { d: "M19.5 9.5a8 8 0 1 0-2.1 7.6" }],
    ["path", { d: "M19.5 4.5v5h-5" }],
  ],
  disc: [
    ["circle", { cx: 12, cy: 12, r: 8.5 }],
    ["circle", { cx: 12, cy: 12, r: 2.8 }],
  ],
  joystick: [
    ["path", { d: "M12 3.5l2.4 2.6H9.6L12 3.5z" }],
    ["path", { d: "M12 20.5l-2.4-2.6h4.8L12 20.5z" }],
    ["path", { d: "M3.5 12l2.6-2.4v4.8L3.5 12z" }],
    ["path", { d: "M20.5 12l-2.6 2.4V9.6L20.5 12z" }],
    ["circle", { cx: 12, cy: 12, r: 2.4 }],
  ],
  usb: [
    ["circle", { cx: 12, cy: 19, r: 2 }],
    ["path", { d: "M12 17V5" }],
    ["path", { d: "M9.5 7.5L12 5l2.5 2.5" }],
    ["path", { d: "M12 14l-4-2.5V9" }],
    ["circle", { cx: 8, cy: 8, r: 1.3 }],
    ["path", { d: "M12 12.5l4-2.5V8" }],
    ["rect", { x: 14.8, y: 5.5, width: 2.4, height: 2.4, rx: 0.4 }],
  ],
  bluetooth: [
    ["path", { d: "M7 7l10 10-5 4V3l5 4L7 17" }],
  ],
  battery: [
    ["rect", { x: 2.5, y: 7, width: 17, height: 10, rx: 2 }],
    ["path", { d: "M21.5 10.2v3.6" }],
    ["path", { d: "M6 10.5v3M9.5 10.5v3M13 10.5v3" }],
  ],
  sun: [
    ["circle", { cx: 12, cy: 12, r: 4 }],
    ["path", { d: "M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" }],
  ],
  undo: [
    ["path", { d: "M9 14L4 9l5-5" }],
    ["path", { d: "M4 9h10.5a5.5 5.5 0 0 1 0 11H11" }],
  ],
  refresh: [
    ["path", { d: "M20 12a8 8 0 1 1-2.3-5.6" }],
    ["path", { d: "M20 4.5V10h-5.5" }],
  ],
  transfer: [
    ["path", { d: "M7 16V4m0 0L3.5 7.5M7 4l3.5 3.5" }],
    ["path", { d: "M17 8v12m0 0l-3.5-3.5M17 20l3.5-3.5" }],
  ],
  copy: [
    ["rect", { x: 9, y: 9, width: 11, height: 11, rx: 2 }],
    ["path", { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" }],
  ],
  check: [
    ["path", { d: "M5 12.5l4.5 4.5L19 7.5" }],
  ],
  x: [
    ["path", { d: "M6 6l12 12" }],
    ["path", { d: "M18 6L6 18" }],
  ],
  shield: [
    ["path", { d: "M12 3l7 3v5c0 4.6-3 8.5-7 10-4-1.5-7-5.4-7-10V6l7-3z" }],
    ["path", { d: "M9 12l2 2 4-4" }],
  ],
  alert: [
    ["path", { d: "M12 3.5L21 19.5H3L12 3.5z" }],
    ["path", { d: "M12 9.5v4.5" }],
    ["circle", { cx: 12, cy: 16.7, r: 0.7, fill: "currentColor" }],
  ],
  sparkles: [
    ["path", { d: "M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z" }],
    ["path", { d: "M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" }],
  ],
  chevronDown: [
    ["path", { d: "M6 9l6 6 6-6" }],
  ],
  chevronRight: [
    ["path", { d: "M9 6l6 6-6 6" }],
  ],
  pin: [
    ["path", { d: "M12 17v4" }],
    ["path", { d: "M8 4h8l-1.4 5 2.4 3H7l2.4-3L8 4z" }],
  ],
  message: [
    ["path", { d: "M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8A2.5 2.5 0 0 1 17.5 16H9l-4.5 4v-4A2.5 2.5 0 0 1 4 13.5v-8z" }],
  ],
};

export const ICON_NAMES = Object.freeze(Object.keys(ICONS));

export function createIcon(name, size = 16, extraClass = "") {
  const shapes = ICONS[name] || ICONS.disc;
  const children = shapes.map(([tag, attrs]) => svgEl(tag, attrs));
  const svg = svgEl(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    children
  );
  if (extraClass) svg.setAttribute("class", extraClass);
  return svg;
}
