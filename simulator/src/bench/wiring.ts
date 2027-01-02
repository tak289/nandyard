/** Drawing of the bus cable and of all wires with their handles. */
import { $, el } from "../dom";
import { tr } from "../i18n";
import { BUS_LINES } from "../layout";
import { roundedPath } from "../route";
import type { Point, Wire, WireEnd } from "../types";
import { angled, busChain, busSpine, courseOf, pinKind, position, updateCourses } from "./courses";
import { layout } from "./modules";
import { current, onWires, selectedWire, wireEnd } from "./state";

/** Lines and labels of the bus cables, and the line of every wire; null for a wire that is not to be seen. */
export let ribbonLines: { element: SVGElement; line: string }[] = [];
export let ribbonLabels: { group: SVGElement; text: SVGElement; title: SVGElement }[] = [];
export let wireElements: (SVGElement | null)[] = [];
/** Distance of the level lines on a bus cable. */
const RIBBON_PITCH = 2.8;
/** Pins (keys "board|pin") and the wire that a hint highlights. */
export let hintKeys: string[] = [], hintWire = -1;
export function markHint(keys: string[], wire: number): void { hintKeys = keys; hintWire = wire; }

/** Path of a hanging wire between two points: the longer the wire, the deeper it sags. */
export function wirePath(a: Point, b: Point): string {
  const sag = 25 + Math.min(110, Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
  return `M${a.x} ${a.y} C${a.x} ${a.y + sag},${b.x} ${b.y + sag},${b.x} ${b.y}`;
}

/** Draws the handles of the selected cable: its support points, and one in the middle of every piece. */
function drawHandles(layer: SVGElement): void {
  const points = selectedWire >= 0 && current.wires[selectedWire] ? courseOf(selectedWire) : null;
  if (!points) return;
  const handle = (at: Point, act: string, k: number): void => {
    const g = el("g", { "data-act": act, "data-index": k, class: "handle " + act }, layer);
    el("circle", { class: "handle-hit", cx: at.x, cy: at.y, r: 13 }, g);
    if (act === "corner") el("circle", { class: "handle-dot", cx: at.x, cy: at.y, r: 6.5 }, g);
    else el("rect", { class: "handle-dot", x: at.x - 4, y: at.y - 4, width: 8, height: 8 }, g);
    el("title", {}, g).textContent = tr(act === "corner" ? "cable.corner" : "cable.piece");
  };
  for (let k = 0; k + 1 < points.length; k++) {
    const p = points[k], q = points[k + 1];
    // Short pieces have no room for a handle of their own.
    if (Math.hypot(q.x - p.x, q.y - p.y) > 34) handle({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, "piece", k);
  }
  for (let k = 1; k + 1 < points.length; k++) handle(points[k], "corner", k);
}

/** Draws the bus cables between neighbouring boards and all jumper wires, and updates the wire buttons. */
export function drawWires(): void {
  const wireLayer = $("l-wires"), busLayer = $("l-bus");
  wireLayer.replaceChildren(); busLayer.replaceChildren();
  wireElements = []; ribbonLines = []; ribbonLabels = [];
  /**
   * Draws one piece of bus cable: the dark band, one thin line per bus line on top of it, coloured by its
   * level, and optionally the value of the data lines.
   * @param pathOf path of the line that is shifted by the given offset from the middle of the cable
   */
  const ribbon = (pathOf: (offset: number) => string, labelAt?: { x: number; y: number }): void => {
    el("path", { class: "ribbon", d: pathOf(0) }, busLayer);
    BUS_LINES.forEach((line, n) => {
      const offset = (n - (BUS_LINES.length - 1) / 2) * RIBBON_PITCH;
      ribbonLines.push({ element: el("path", { class: "ribbon-line", d: pathOf(offset) }, busLayer), line });
    });
    if (!labelAt) return;
    const label = el("g", { class: "ribbon-label" }, busLayer), title = el("title", {}, label);
    el("rect", { x: labelAt.x - 21, y: labelAt.y - 10, width: 42, height: 20, rx: 4 }, label);
    ribbonLabels.push({ group: label, text: el("text", { x: labelAt.x, y: labelAt.y + 5, "text-anchor": "middle" }, label), title });
  };

  const spine = busSpine();
  if (spine) {
    // A straight bus in the middle, as on a breadboard computer: every board reaches it with a short cable.
    const top = Math.min(...spine.taps.map((tap) => tap.y)), bottom = Math.max(...spine.taps.map((tap) => tap.y));
    ribbon((dx) => `M${spine.x + dx} ${top - 22} L${spine.x + dx} ${bottom + 22}`, { x: spine.x, y: (top + bottom) / 2 });
    for (const tap of spine.taps) if (tap.x !== null) { const x = tap.x; ribbon((dy) => `M${x} ${tap.y + dy} L${spine.x} ${tap.y + dy}`); }
  }
  // Otherwise the bus cable runs from board to board in the order in which they lie on the bench. It leaves a
  // board at the socket that faces the next board; between two rows it turns around outside the boards.
  const chain = spine ? [] : busChain();
  for (let i = 0; i + 1 < chain.length; i++) {
    const a = chain[i], b = chain[i + 1], La = layout(a.module), Lb = layout(b.module);
    const sameRow = a.y < b.y + Lb.h && b.y < a.y + La.h;
    // Side of the socket: 1 is the right edge, -1 the left edge.
    const sideA = sameRow ? (b.x >= a.x ? 1 : -1) : (a.x + La.w / 2 >= b.x + Lb.w / 2 ? 1 : -1), sideB = sameRow ? -sideA : sideA;
    const x1 = sideA > 0 ? a.x + La.w + 7 : a.x - 7, y1 = a.y + La.h - 30;
    const x2 = sideB > 0 ? b.x + Lb.w + 7 : b.x - 7, y2 = b.y + Lb.h - 30;
    const bend = sameRow ? Math.max(40, Math.abs(x2 - x1) / 2) : Math.max(70, Math.abs(y2 - y1) / 3);
    // The value sits in the middle of the curve; where the cable turns around, that is beside the boards.
    ribbon((dy) => `M${x1} ${y1 + dy} C${x1 + sideA * bend} ${y1 + dy},${x2 + sideB * bend} ${y2 + dy},${x2} ${y2 + dy}`,
      { x: (x1 + x2) / 2 + (sameRow ? 0 : sideA * bend * 0.75), y: (y1 + y2) / 2 });
  }
  if (angled) updateCourses();
  document.body.classList.toggle("angled", angled);
  // Each wire is drawn twice: the visible line and a wide transparent one that is easy to hit.
  current.wires.forEach((wire, i) => {
    const a = position(wire.a), b = position(wire.b);
    if (!a || !b) { wireElements.push(a || b ? drawStub(wire, i, a ? wire.a : wire.b, wireLayer) : null); return; }
    const course = courseOf(i), d = course ? roundedPath(course) : wirePath(a, b);
    wireElements.push(el("path", { class: "wire" + (i === selectedWire ? " selected" : "") + (wire.disabled ? " disabled" : ""), d, stroke: wire.color }, wireLayer));
    el("path", { class: "wire-hit", d, "data-act": "wire", "data-index": i }, wireLayer);
  });
  drawHint(wireLayer as unknown as SVGElement);
  drawHandles(wireLayer as unknown as SVGElement);
  $<HTMLButtonElement>("b-wire-remove").disabled = selectedWire < 0;
  $<HTMLButtonElement>("b-wire-reset").disabled = !(selectedWire >= 0 && current.wires[selectedWire].via);
  $("b-angled").classList.toggle("on", angled);
  const toggle = $<HTMLButtonElement>("b-wire-disable");
  toggle.disabled = selectedWire < 0;
  toggle.textContent = tr(selectedWire >= 0 && current.wires[selectedWire].disabled ? "toolbar.enableWire" : "toolbar.disableWire");
  for (const listener of onWires) listener();
}

/** Draws the beginning of a wire whose other end lies on a hidden board, so that the pin does not look free. */
function drawStub(wire: Wire, index: number, end: WireEnd, layer: Element): SVGElement {
  const at = position(end) as Point, kind = pinKind(end), dx = kind === "in" ? -20 : kind === "out" ? 20 : 0, dy = kind === "bus" ? 20 : 0;
  const d = `M${at.x} ${at.y}l${dx} ${dy}`;
  const line = el("path", { class: "wire stub" + (index === selectedWire ? " selected" : "") + (wire.disabled ? " disabled" : ""), d, stroke: wire.color }, layer);
  el("path", { class: "wire-hit", d, "data-act": "wire", "data-index": index }, layer);
  return line;
}

/** Draws the connection that a hint suggests. */
function drawHint(layer: SVGElement): void {
  if (hintKeys.length !== 2 || hintWire >= 0) return;
  const [a, b] = hintKeys.map((key) => position(wireEnd(key)));
  if (a && b) el("path", { class: "hint-line screen-only", d: wirePath(a, b) }, layer);
}
