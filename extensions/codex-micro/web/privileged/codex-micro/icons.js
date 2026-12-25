// Pure DOM SVG icons for Codex Micro v3 Settings & 4x4 Hardware Canvas (zero external assets, zero URI strings).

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
    ["path", { d: "M13 2L4 14h7l-1 8 10-12h-7l0-8z" }],
  ],
  circleCheck: [
    ["circle", { cx: 12, cy: 12, r: 9 }],
    ["path", { d: "m8.5 12.3 2.3 2.4 4.8-5" }],
  ],
  circleX: [
    ["circle", { cx: 12, cy: 12, r: 9 }],
    ["path", { d: "m9.4 9.4 5.2 5.2" }],
    ["path", { d: "m14.6 9.4-5.2 5.2" }],
  ],
  split: [
    ["path", { d: "M16 3h5v5" }],
    ["path", { d: "M8 3H3v5" }],
    ["path", { d: "M12 22v-8.3a4 4 0 0 0-1.17-2.83L3 3" }],
    ["path", { d: "m15 9 6-6" }],
  ],
  mic: [
    ["rect", { x: 9, y: 2.5, width: 6, height: 11, rx: 3 }],
    ["path", { d: "M5.5 10.5a6.5 6.5 0 0 0 13 0" }],
    ["path", { d: "M12 17v4" }],
    ["path", { d: "M8.5 21h7" }],
  ],
  squarePen: [
    ["path", { d: "M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" }],
    ["path", { d: "M18.38 2.62a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z" }],
  ],
  squareTerminal: [
    ["rect", { x: 3, y: 3.5, width: 18, height: 17, rx: 3 }],
    ["path", { d: "m7.5 9.5 3 2.5-3 2.5" }],
    ["path", { d: "M12.5 15h4" }],
  ],
  rotateCcw: [
    ["path", { d: "M3 12a9 9 0 1 0 3-6.7L3 8" }],
    ["path", { d: "M3 3v5h5" }],
  ],
  rotateCw: [
    ["path", { d: "M21 12a9 9 0 1 1-3-6.7L21 8" }],
    ["path", { d: "M21 3v5h-5" }],
  ],
  circle: [
    ["circle", { cx: 12, cy: 12, r: 7.5 }],
  ],
  disc: [
    ["circle", { cx: 12, cy: 12, r: 8.5 }],
    ["circle", { cx: 12, cy: 12, r: 2.8 }],
  ],
  arrowUp: [
    ["path", { d: "M12 19V5" }],
    ["path", { d: "m6 11 6-6 6 6" }],
  ],
  locate: [
    ["line", { x1: 2, x2: 5, y1: 12, y2: 12 }],
    ["line", { x1: 19, x2: 22, y1: 12, y2: 12 }],
    ["line", { x1: 12, x2: 12, y1: 2, y2: 5 }],
    ["line", { x1: 12, x2: 12, y1: 19, y2: 22 }],
    ["circle", { cx: 12, cy: 12, r: 7 }],
    ["circle", { cx: 12, cy: 12, r: 2.5 }],
  ],
  search: [
    ["circle", { cx: 11, cy: 11, r: 7 }],
    ["path", { d: "m20 20-3.8-3.8" }],
  ],
  unlink: [
    ["path", { d: "m18.84 12.25 1.72-1.71a4.5 4.5 0 0 0-6.36-6.36l-1.72 1.71" }],
    ["path", { d: "m5.17 11.75-1.71 1.71a4.5 4.5 0 0 0 6.36 6.36l1.71-1.71" }],
    ["line", { x1: 8, x2: 8, y1: 2, y2: 5 }],
    ["line", { x1: 2, x2: 5, y1: 8, y2: 8 }],
    ["line", { x1: 16, x2: 16, y1: 19, y2: 22 }],
    ["line", { x1: 19, x2: 22, y1: 16, y2: 16 }],
  ],
  pin: [
    ["path", { d: "M12 17v4" }],
    ["path", { d: "M8 4h8l-1.4 5 2.4 3H7l2.4-3L8 4z" }],
  ],
  ellipsis: [
    ["circle", { cx: 5, cy: 12, r: 1.4, fill: "currentColor" }],
    ["circle", { cx: 12, cy: 12, r: 1.4, fill: "currentColor" }],
    ["circle", { cx: 19, cy: 12, r: 1.4, fill: "currentColor" }],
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
    ["path", { d: "M9.5 7.5 12 5l2.5 2.5" }],
    ["path", { d: "m12 14-4-2.5V9" }],
    ["circle", { cx: 8, cy: 8, r: 1.3 }],
    ["path", { d: "m12 12.5 4-2.5V8" }],
    ["rect", { x: 14.8, y: 5.5, width: 2.4, height: 2.4, rx: 0.4 }],
  ],
  bluetooth: [
    ["path", { d: "m7 7 10 10-5 4V3l5 4L7 17" }],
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
  target: [
    ["circle", { cx: 12, cy: 12, r: 9 }],
    ["circle", { cx: 12, cy: 12, r: 5 }],
    ["circle", { cx: 12, cy: 12, r: 1.5 }],
  ],
  undo: [
    ["path", { d: "M9 14 4 9l5-5" }],
    ["path", { d: "M4 9h10.5a5.5 5.5 0 0 1 0 11H11" }],
  ],
  refresh: [
    ["path", { d: "M20 12a8 8 0 1 1-2.3-5.6" }],
    ["path", { d: "M20 4.5V10h-5.5" }],
  ],
  transfer: [
    ["path", { d: "M7 16V4m0 0L3.5 7.5M7 4l3.5 3.5" }],
    ["path", { d: "M17 8v12m0 0-3.5-3.5M17 20l3.5-3.5" }],
  ],
  copy: [
    ["rect", { x: 9, y: 9, width: 11, height: 11, rx: 2 }],
    ["path", { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" }],
  ],
  check: [
    ["path", { d: "m5 12.5 4.5 4.5L19 7.5" }],
  ],
  x: [
    ["path", { d: "m6 6 12 12" }],
    ["path", { d: "M18 6 6 18" }],
  ],
  shield: [
    ["path", { d: "m12 3 7 3v5c0 4.6-3 8.5-7 10-4-1.5-7-5.4-7-10V6l7-3z" }],
    ["path", { d: "m9 12 2 2 4-4" }],
  ],
  info: [
    ["circle", { cx: 12, cy: 12, r: 9 }],
    ["path", { d: "M12 16v-4" }],
    ["circle", { cx: 12, cy: 8, r: 0.7, fill: "currentColor" }],
  ],
  alert: [
    ["path", { d: "M12 3.5 21 19.5H3L12 3.5z" }],
    ["path", { d: "M12 9.5v4.5" }],
    ["circle", { cx: 12, cy: 16.7, r: 0.7, fill: "currentColor" }],
  ],
  sparkles: [
    ["path", { d: "m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z" }],
    ["path", { d: "m19 15 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" }],
  ],
  chevronDown: [
    ["path", { d: "m6 9 6 6 6-6" }],
  ],
  chevronRight: [
    ["path", { d: "m9 6 6 6-6 6" }],
  ],
};

export const ICON_NAMES = Object.freeze(Object.keys(ICONS));

export function createIcon(name, size = 16, extraClass = "", strokeWidth = 1.9) {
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
      "stroke-width": String(strokeWidth),
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    children
  );
  if (extraClass) svg.setAttribute("class", extraClass);
  return svg;
}
