/** Drawing of the boards: body, groups, units with what they show and offer, header pins, bus strip. */
import { $, el } from "../dom";
import { tr } from "../i18n";
import { GAP, GRID, GROUP_PAD, GROUP_W, HEADER, PITCH, UNIT_HEAD, UNIT_W, moduleTitle, pinLabel } from "../layout";
import { drawPanel } from "../panel";
import { MAINBOARD } from "../setup";
import { shortKey } from "../shortcuts";
import type { Board, Layout, Panel, Pin, Unit, UnitState } from "../types";
import { layout } from "./modules";
import { builtBoard, builtPart, current, unitInfo } from "./state";

/** Models that have parameters but no dialog for them. */
/** Average width of a letter in the heading of a group. */
const TITLE_LETTER = 5.9;
const NO_PARAM_DIALOG = ["CONSTANT", "LED", "DIGIT", "HEX_DISPLAY", "DECIMAL_DISPLAY", "BUZZER"];
/** Models that are drawn as a part of their own and not as a chip. */
const NOT_A_CHIP = ["SWITCH", "BUTTON", "CLOCK", "LED", "CONSTANT", "DIGIT", "BUZZER", "EMPTY"];

/** The circle of every pin, by its key "board|pin". */
export const pinElements = new Map<string, SVGElement>();
/** Bus badge of every unit ("board.unit"), marker below every bus pin ("board|line"), lines and labels of the bus cables. */
export const busBadges = new Map<string, { group: SVGElement; text: SVGElement; title: SVGElement }>();
export const busMarkers = new Map<string, SVGElement>();
/** Tracks of the data bus on finished boards. */
export let busTracks: { element: SVGElement; line: string }[] = [];
/** Functions that update the picture of a unit (LED, display, switch) from its engine state. */
export const unitUpdaters = new Map<string, (unit: UnitState | undefined) => void>();

/** Draws all boards from scratch. */
export function drawBoards(): void {
  for (const id of ["l-boards", "l-pins"]) $(id).replaceChildren();
  pinElements.clear(); unitUpdaters.clear(); unitInfo.clear(); busBadges.clear(); busMarkers.clear(); busTracks = [];
  for (const b of current.boards) {
    if (!b.hidden) drawBoard(b);
    // Its units stay known: clock, test steps, timing diagram and keyboard work with them as before.
    else for (const group of layout(b.module).groups) for (const unit of group.units) unitInfo.set(b.ref + "." + unit.ref, unit);
  }
}

/** Draws one board: body, header with its buttons, groups with their units, header pins and the bus strip. */
function drawBoard(b: Board): void {
  const L = layout(b.module);
  const at = `translate(${b.x},${b.y})`;
  const g = el("g", { class: "board " + (b.module === MAINBOARD ? "main" : "module"), transform: at }, $("l-boards"));
  // The pins live in a layer of their own above the wires, so that they stay clickable.
  const pinLayer = el("g", { transform: at }, $("l-pins"));
  b.g = g; b.gs = pinLayer;
  el("rect", { class: "body", width: L.w, height: L.h, rx: 12 }, g);
  el("rect", { class: "head", width: L.w, height: HEADER, rx: 12, "data-act": "head", "data-ref": b.ref }, g);
  el("text", { class: "title", x: 14, y: 25 }, g, moduleTitle(L.def) + "   [" + b.ref + "]");
  el("circle", { class: "close screen-only", cx: L.w - 20, cy: HEADER / 2, r: 12, "data-act": "close", "data-ref": b.ref }, g);
  el("text", { class: "t15 screen-only", x: L.w - 20, y: HEADER / 2 + 5, "text-anchor": "middle" }, g, "✕");
  el("circle", { class: "close screen-only", cx: L.w - 50, cy: HEADER / 2, r: 12, "data-act": "info", "data-ref": b.ref }, g);
  el("text", { class: "t15 screen-only", x: L.w - 50, y: HEADER / 2 + 5, "text-anchor": "middle" }, g, "i");
  el("circle", { class: "close screen-only", cx: L.w - 80, cy: HEADER / 2, r: 12, "data-act": "hide", "data-ref": b.ref }, g);
  el("text", { class: "t15 screen-only", x: L.w - 80, y: HEADER / 2 + 5, "text-anchor": "middle" }, g, "–");
  const strip = L.def.strip !== false, built = b.ref === builtBoard;
  if (built) drawGrid(L, g);
  // Sockets of the bus cable on both edges.
  if (strip) el("rect", { class: "socket", x: -7, y: L.h - 52, width: 14, height: 44, rx: 2 }, g);
  if (strip) el("rect", { class: "socket", x: L.w - 7, y: L.h - 52, width: 14, height: 44, rx: 2 }, g);
  if (L.def.panel) drawFinishedBoard(b, L, g);
  else for (const group of L.groups) {
    // While the board is being built, a block is taken hold of anywhere but at its switches and buttons.
    const box = built ? el("g", { class: "part" + (group.index === builtPart ? " selected" : ""), "data-act": "part", "data-ref": b.ref, "data-index": group.index }, g) : g;
    el("rect", { class: "group", x: group.x, y: group.y, width: GROUP_W, height: group.h, rx: 6 }, box);
    const heading = el("text", { class: "group-title", x: group.x + GROUP_PAD, y: group.y + 15 }, box, group.title);
    // A long heading is set smaller, so that it ends before the number of the chip.
    const size = (12 * (UNIT_W - 8 - 6 * (group.chip ?? "").length)) / (TITLE_LETTER * group.title.length);
    if (size < 12) heading.style.fontSize = Math.max(8.5, size).toFixed(1) + "px";
    if (group.chip) el("text", { class: "group-sub", x: group.x + GROUP_W - GROUP_PAD, y: group.y + 15, "text-anchor": "end" }, box, group.chip);
    for (const unit of group.units) drawUnit(b, unit, box);
  }
  for (const p in L.pins) drawPin(b, b.ref + "." + p, L.pins[p], pinLayer);
  for (const p in L.bus) {
    const pin = L.bus[p];
    drawPin(b, p, pin, pinLayer);
    el("text", { class: "t10", x: pin.x, y: pin.y - 14, "text-anchor": "middle" }, g, pinLabel(p.slice(4)));
    // A small arrow below the pin shows while a unit of this board drives the line.
    busMarkers.set(b.ref + "|" + p.slice(4), el("path", { class: "bus-marker screen-only", d: `M${pin.x - 6} ${pin.y + 10}h12l-6 8z` }, g));
  }
  if (strip) el("text", { class: "group-sub", x: 14, y: L.h - 48 }, g, "Bus");
}

/** Marks the points of the grid on a board that is being built. */
function drawGrid(L: Layout, g: SVGElement): void {
  let d = "";
  for (let y = HEADER + GAP; y < L.h - 4; y += GRID) for (let x = GAP; x < L.w - 4; x += GRID) d += `M${x} ${y}h0`;
  el("path", { class: "build-grid", d }, g);
}

/** Draws the panel of a finished board and connects its parts with the engine state. */
function drawFinishedBoard(b: Board, L: Layout, g: SVGElement): void {
  const units = L.groups.flatMap((group) => group.units);
  for (const unit of units) unitInfo.set(b.ref + "." + unit.ref, unit);
  drawPanel(el("g", { transform: `translate(0,${HEADER})` }, g), L.def.panel as Panel, units, {
    name: (ref) => b.ref + "." + ref,
    onState: (ref, update) => unitUpdaters.set(ref, update),
    badge: (ref, x, y) => busBadge(b.ref + "." + ref, x - 21, y, g, HEADER),
    key: (ref, x, y, w = KEY_W) => keyBadge(b.ref + "." + ref, x - w / 2, y + HEADER, g, w),
    track: (line, element) => busTracks.push({ element, line }),
    hasParams: (unit) => !!unit.params && !NO_PARAM_DIALOG.includes(unit.model),
  });
}

/** Size of the small key beside an input. */
const KEY_W = 24, KEY_H = 16;
/** Draws the key of an input beside it. A tap on it opens the choice of another key. */
function keyBadge(id: string, x: number, y: number, g: SVGElement, w = KEY_W): void {
  const key = current.keys[id] || "";
  const badge = el("g", { class: "key-badge screen-only" + (key ? "" : " none"), "data-act": "key", "data-ref": id }, g);
  el("rect", { x, y, width: w, height: KEY_H, rx: 3 }, badge);
  el("text", { x: x + w / 2, y: y + KEY_H / 2 + 4, "text-anchor": "middle", ...(w < KEY_W ? { class: "narrow" } : {}) }, badge, key ? shortKey(key) : "+");
}

/** Adds the bus badge of a unit; it stays invisible until the engine reports that the unit is connected to the data bus. */
function busBadge(ref: string, x: number, y: number, g: SVGElement, dy = 0): void {
  const badge = el("g", { class: "bus-badge screen-only" }, g);
  const title = el("title", {}, badge);
  el("rect", { x: x + 2, y: y + dy + 2, width: 38, height: 12, rx: 3 }, badge);
  busBadges.set(ref, { group: badge, text: el("text", { x: x + 21, y: y + dy + 11, "text-anchor": "middle" }, badge), title });
}

/** Draws a header pin and a larger invisible circle that catches clicks and touches. */
function drawPin(b: Board, pin: string, at: Pin, layer: SVGElement): void {
  const key = b.ref + "|" + pin;
  const circle = el("circle", { class: "pin " + at.kind, cx: at.x, cy: at.y, r: 7 }, layer);
  el("circle", { class: "hit", cx: at.x, cy: at.y, r: 12, "data-act": "pin", "data-key": key }, layer);
  pinElements.set(key, circle);
}

/** Draws a small button inside a unit; act and ref tell the pointer handler what it does. */
function smallButton(g: SVGElement, x: number, y: number, w: number, h: number, text: string, act: string, ref: string): void {
  el("rect", { class: "knob control", x, y, width: w, height: h, rx: 5, "data-act": act, "data-ref": ref }, g);
  el("text", { class: "t14", x: x + w / 2, y: y + h / 2 + 5, "text-anchor": "middle" }, g, text);
}

/**
 * Draws a seven-segment digit.
 * @returns a function that shows a value from 0 to 9; other values clear the digit
 */
function sevenSegment(g: SVGElement, x: number, y: number): (value: number) => void {
  el("rect", { class: "display-field", x, y, width: 38, height: 56, rx: 4 }, g);
  // Rectangle (x, y, width, height) of each segment and the segments lit for each digit.
  const SEGMENTS: Record<string, number[]> = { a: [8, 5, 20, 4], b: [28, 9, 4, 18], c: [28, 31, 4, 18], d: [8, 49, 20, 4], e: [6, 31, 4, 18], f: [6, 9, 4, 18], g: [8, 27, 20, 4] };
  const DIGITS = ["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg"];
  const rects: Record<string, SVGElement> = {};
  for (const k in SEGMENTS) rects[k] = el("rect", { class: "seg", x: x + SEGMENTS[k][0], y: y + SEGMENTS[k][1], width: SEGMENTS[k][2], height: SEGMENTS[k][3], rx: 1.5 }, g);
  return (value) => { const lit = DIGITS[value] || ""; for (const k in rects) rects[k].classList.toggle("on", lit.includes(k)); };
}

/**
 * Draws one unit: frame, reference, pin labels and whatever its model shows or offers for operation.
 * Units with something to show register a function in unitUpdaters.
 */
function drawUnit(b: Board, unit: Unit, g: SVGElement): void {
  const ref = b.ref + "." + unit.ref;
  unitInfo.set(ref, unit);
  const x = unit.x, y = unit.y, midY = y + UNIT_HEAD + (unit.h - UNIT_HEAD - 4) / 2;
  const model = unit.model;
  el("rect", { class: "unit", x, y, width: UNIT_W, height: unit.h, rx: 4, "data-tip-unit": ref }, g);
  const isChip = !NOT_A_CHIP.includes(model);
  el("text", { class: "unit-ref", x: x + UNIT_W / 2, y: y + 12, "text-anchor": "middle" }, g, unit.ref + (isChip ? " · " + model : ""));
  busBadge(ref, x, y, g);
  unit.inputs.forEach((p, i) => el("text", { x: x + 25, y: y + UNIT_HEAD + PITCH / 2 + i * PITCH + 4 }, g, pinLabel(p, unit.labels)));
  unit.outputs.forEach((p, i) => el("text", { x: x + UNIT_W - 25, y: y + UNIT_HEAD + PITCH / 2 + i * PITCH + 4, "text-anchor": "end" }, g, pinLabel(p, unit.labels)));
  if (unit.params && !NO_PARAM_DIALOG.includes(model)) {
    el("rect", { class: "knob control", x: x + UNIT_W - 24, y: y + 1, width: 22, height: 15, rx: 3, "data-act": "params", "data-ref": ref }, g);
    el("text", { class: "t14", x: x + UNIT_W - 13, y: y + 13, "text-anchor": "middle" }, g, "⚙");
  }

  if (model === "SWITCH" || model === "SENSOR" || model === "BUTTON") keyBadge(ref, x + 66, midY - 8, g);
  if (model === "SWITCH" || model === "SENSOR") {
    const control = el("g", { class: "control", "data-act": "switch", "data-ref": ref }, g);
    el("rect", { class: "switch-track", x: x + 16, y: midY - 11, width: 46, height: 22, rx: 11 }, control);
    const knob = el("circle", { class: "switch-knob", cx: x + 27, cy: midY, r: 9 }, control);
    unitUpdaters.set(ref, (u) => { const on = !!(u && u.Y); control.classList.toggle("on", on); knob.setAttribute("cx", String(x + (on ? 51 : 27))); });
  } else if (model === "BUTTON") {
    const control = el("g", { class: "control", "data-act": "button", "data-ref": ref }, g);
    el("circle", { class: "button-cap", cx: x + 36, cy: midY, r: 14 }, control);
    unitUpdaters.set(ref, (u) => control.classList.toggle("on", !!(u && u.Y)));
  } else if (model === "CLOCK") {
    const led = el("circle", { class: "led", cx: x + 36, cy: midY, r: 8 }, g);
    unitUpdaters.set(ref, (u) => led.classList.toggle("on", !!(u && u.Y)));
  } else if (model === "ROTARY_ENCODER") {
    smallButton(g, x + 14, midY - 21, 28, 24, "◀", "turn-", ref);
    smallButton(g, x + 48, midY - 21, 28, 24, "▶", "turn+", ref);
    keyBadge(ref + "-", x + 16, midY + 6, g); keyBadge(ref + "+", x + 50, midY + 6, g);
  } else if (model === "CONSTANT") {
    el("text", { class: "value", x: x + 30, y: midY + 4 }, g, tr("unit.fixed", String(unit.params ? unit.params.value : "")));
  } else if (model === "EMPTY") {
    el("text", { class: "group-sub", x: x + UNIT_W / 2, y: midY + 4, "text-anchor": "middle" }, g, tr("unit.noBehaviour"));
  } else if (model === "LED" || model === "BUZZER") {
    // One LED per input; a row of LEDs is drawn from the right so that bit 0 is on the right.
    const n = Math.max(1, unit.inputs.length + unit.internalCount), leds: SVGElement[] = [];
    for (let i = 0; i < n; i++) {
      const cx = n === 1 ? x + UNIT_W - 30 : x + UNIT_W - 18 - i * 19;
      leds.push(el("circle", { class: "led", cx, cy: midY, r: n === 1 ? 10 : 7 }, g));
    }
    if (model === "BUZZER") el("text", { x: x + UNIT_W - 30, y: midY + 4, "text-anchor": "middle" }, g, "♪");
    unitUpdaters.set(ref, (u) => leds.forEach((led, i) => led.classList.toggle("on", !!((((u && u.display) || 0) >> i) & 1))));
  } else if (model === "DIGIT") {
    const show = sevenSegment(g, x + UNIT_W - 52, midY - 28);
    unitUpdaters.set(ref, (u) => show((u && u.display) || 0));
  } else if (model === "HEX_DISPLAY" || model === "DECIMAL_DISPLAY") {
    const width = model === "HEX_DISPLAY" ? 60 : 78;
    el("rect", { class: "display-field", x: x + UNIT_W / 2 - width / 2, y: midY - 16, width, height: 32, rx: 4 }, g);
    const text = el("text", { class: "hex", x: x + UNIT_W / 2, y: midY + 8, "text-anchor": "middle" }, g, "");
    unitUpdaters.set(ref, (u) => {
      const value = (u && u.display) || 0;
      text.textContent = model === "HEX_DISPLAY" ? (value & 255).toString(16).toUpperCase().padStart(2, "0") : String(value).padStart(3, " ");
    });
  } else if (model === "DAC_COMPARATOR") {
    const inputText = el("text", { class: "value", x: x + UNIT_W / 2 + 6, y: midY - 14, "text-anchor": "middle" }, g, "");
    const valueText = el("text", { class: "value", x: x + UNIT_W / 2 + 6, y: midY + 2, "text-anchor": "middle" }, g, "");
    smallButton(g, x + UNIT_W / 2 - 24, midY + 10, 28, 24, "−", "dac-", ref);
    smallButton(g, x + UNIT_W / 2 + 8, midY + 10, 28, 24, "+", "dac+", ref);
    keyBadge(ref + "-", x + UNIT_W / 2 - 22, midY + 36, g); keyBadge(ref + "+", x + UNIT_W / 2 + 10, midY + 36, g);
    unitUpdaters.set(ref, (u) => { inputText.textContent = tr("unit.dacInput", u ? u.input ?? "" : ""); valueText.textContent = tr("unit.dacValue", u ? u.display || 0 : ""); });
  } else if (model === "BRIDGE") {
    // Outputs of the microcontroller are set by hand: released (high impedance), 0 or 1.
    const texts = unit.outputs.map((p, i) => {
      const bx = x + UNIT_W - 74, by = y + UNIT_HEAD + i * PITCH + 2;
      el("rect", { class: "knob control", x: bx, y: by, width: 24, height: 20, rx: 4, "data-act": "bridge", "data-ref": ref, "data-pin": p, "data-bit": i }, g);
      keyBadge(ref + "." + p, bx - 27, by + 2, g);
      return el("text", { class: "value", x: bx + 12, y: by + 14, "text-anchor": "middle" }, g, "–");
    });
    unitUpdaters.set(ref, (u) => texts.forEach((t, i) => { const v = u && u.d ? u.d[i] : null; t.textContent = v === null || v === undefined ? "–" : String(v); }));
  } else if (isChip && unit.inputs.length && unit.outputs.length && !["HEX_DISPLAY", "DECIMAL_DISPLAY", "DAC_COMPARATOR", "SENSOR", "ROTARY_ENCODER"].includes(model)) {
    chipPicture(g, x + UNIT_W / 2 + 2, midY, Math.max(unit.inputs.length, unit.outputs.length));
  }
}

/**
 * Draws a small chip in a DIP package between the inputs and outputs of a unit. Decoration only.
 * @param pinCount number of pins of the unit, which decides how long the package is
 */
function chipPicture(g: SVGElement, cx: number, cy: number, pinCount: number): void {
  const legs = Math.min(7, Math.max(3, pinCount + 1)), width = 15, height = legs * 5 + 3, y0 = cy - height / 2;
  const picture = el("g", { class: "ic" }, g);
  for (let i = 0; i < legs; i++) {
    el("rect", { class: "ic-leg", x: cx - width / 2 - 4, y: y0 + 3 + i * 5, width: 4, height: 2.4, rx: 0.6 }, picture);
    el("rect", { class: "ic-leg", x: cx + width / 2, y: y0 + 3 + i * 5, width: 4, height: 2.4, rx: 0.6 }, picture);
  }
  el("rect", { class: "ic-body", x: cx - width / 2, y: y0, width, height, rx: 1.5 }, picture);
  el("path", { class: "ic-notch", d: `M${cx - 2.5} ${y0} a2.5 2.5 0 0 0 5 0z` }, picture);
  el("circle", { class: "ic-dot", cx: cx - width / 2 + 2.6, cy: y0 + 5, r: 0.9 }, picture);
}
