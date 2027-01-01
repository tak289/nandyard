/** Drawing of a finished board: everything sits where it sits on the printed circuit board. */
import { el } from "./dom";
import type { Panel, PanelUnit, Unit, UnitState } from "./types";

/** Height and width of one digit. */
const DISPLAY_H = 66, DIGIT_W = 51;
/** Segments that are lit for the values 0 to 15, and for the minus sign (16). */
const SHAPES = ["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg", "abcefg", "cdefg", "adef", "bcdeg", "adefg", "aefg", "g"];
/** Rectangle (x, y, width, height) of each segment within a digit. */
const SEGMENTS: Record<string, number[]> = { a: [14, 9, 24, 5], b: [36, 12, 5, 20], c: [36, 35, 5, 20], d: [14, 53, 24, 5], e: [11, 35, 5, 20], f: [11, 12, 5, 20], g: [14, 31, 24, 5] };

/** Width of the key below a lever of a DIP switch; the levers are 12.7 apart. */
const DIP_KEY_W = 12;

/** What the bench does with the parts of a panel. */
export interface PanelHooks {
  /** Name of a unit on the bench: "R.RAM". */
  name(ref: string): string;
  /** Registers a function that shows the state of a unit. */
  onState(ref: string, update: (unit: UnitState | undefined) => void): void;
  /** Adds the badge that shows whether a unit uses the bus. */
  badge(ref: string, x: number, y: number): void;
  /** Adds the key of an input; x is the middle of the small sign, y its upper edge. */
  key(ref: string, x: number, y: number, width?: number): void;
  /** Registers a track of the data bus whose level is shown. */
  track(line: string, element: SVGElement): void;
  /** True if the parameters of a unit can be edited. */
  hasParams(unit: Unit): boolean;
}

/**
 * Draws a row of digits.
 * @returns a function that shows one shape per digit, counted from the left; null keeps a digit dark
 */
function digits(g: SVGElement, x: number, y: number, count: number): (shapes: (number | null)[]) => void {
  const all = Array.from({ length: count }, (_, i) => {
    const left = x + i * (DIGIT_W + 1);
    el("rect", { class: "display-field", x: left, y, width: DIGIT_W, height: DISPLAY_H, rx: 3 }, g);
    return Object.entries(SEGMENTS).map(([name, [sx, sy, w, h]]) => ({ name, rect: el("rect", { class: "seg", x: left + sx, y: y + sy, width: w, height: h, rx: 1.5 }, g) }));
  });
  return (shapes) => all.forEach((digit, i) => {
    const shape = shapes[i], lit = shape === null || shape === undefined ? "" : SHAPES[shape];
    for (const { name, rect } of digit) rect.classList.toggle("on", lit.includes(name));
  });
}

/**
 * The shapes of a decimal number, right-aligned with a minus sign in front. A number with more places than the
 * display has shows its lowest places, as a counter that runs over does.
 */
export function decimalShapes(value: number, count: number): (number | null)[] {
  const text = (value < 0 ? "-" : "") + Math.abs(value);
  return [...text.padStart(count).slice(-count)].map((c) => (c === " " ? null : c === "-" ? 16 : +c));
}

/** Writes text on the board. The size is set as a style because the style sheet sizes all texts. */
function printed(g: SVGElement, x: number, y: number, text: string, size = 9, anchor = "middle"): void {
  el("text", { class: "panel-print", x, y, "text-anchor": anchor }, g, text).style.fontSize = size + "px";
}

/** Draws a chip with its legs on both sides and its name along the package. */
function chip(g: SVGElement, at: { x: number; y: number; w: number; h: number }, label: string): void {
  const { x, y, w, h } = at, wide = w > h, legs = Math.floor((wide ? w : h) / 9);
  for (let i = 0; i < legs; i++) {
    const p = ((wide ? w : h) - (legs - 1) * 9) / 2 + i * 9 - 2;
    for (const side of [0, 1]) {
      el("rect", wide ? { class: "ic-leg", x: x + p, y: side ? y + h : y - 5, width: 4, height: 5 } : { class: "ic-leg", x: side ? x + w : x - 5, y: y + p, width: 5, height: 4 }, g);
    }
  }
  el("rect", { class: "ic-body", x, y, width: w, height: h, rx: 2 }, g);
  const cx = x + w / 2, cy = y + h / 2;
  el("text", { class: "panel-chip", x: cx, y: cy + 3, "text-anchor": "middle", ...(wide ? {} : { transform: `rotate(-90 ${cx} ${cy})` }) }, g, label);
}

/** Draws one unit at its place. */
function drawPanelUnit(g: SVGElement, unit: Unit, at: PanelUnit, hooks: PanelHooks): void {
  const { x, y } = at, ref = hooks.name(unit.ref), model = unit.model;
  const print = (px: number, py: number, text: string, anchor = "middle"): void => printed(g, px, py, text, 9, anchor);
  if (model === "LED") {
    const n = at.xs ? at.xs.length : unit.internalCount;
    const leds = Array.from({ length: n }, (_, i) => {
      const cx = at.xs ? at.xs[i] : x + i * (at.dx || 0);
      print(cx, y - 11, unit.labels["L" + i] || String(i));
      return el("rect", { class: "led lamp " + (at.color || "red"), x: cx - 5, y: y - 7, width: 10, height: 14, rx: 2 }, g);
    });
    hooks.onState(ref, (u) => leds.forEach((led, i) => led.classList.toggle("on", !!((((u && u.display) || 0) >> i) & 1))));
  } else if (model === "HEX_DISPLAY") {
    const show = digits(g, x, y, 2);
    hooks.onState(ref, (u) => { const value = (u && u.display) || 0; show([(value >> 4) & 15, value & 15]); });
  } else if (model === "DIGIT") {
    const show = digits(g, x, y, 1);
    hooks.onState(ref, (u) => show([((u && u.display) || 0) & 15]));
  } else if (model === "DECIMAL_DISPLAY") {
    const show = digits(g, x, y, 4);
    hooks.onState(ref, (u) => show(decimalShapes((u && u.display) || 0, 4)));
  } else if (model === "SWITCH") {
    const control = el("g", { class: "control", "data-act": "switch", "data-ref": ref }, g);
    const w = at.dip ? 11 : 22, h = at.dip ? 40 : 46;
    el("rect", { class: "panel-switch" + (at.dip ? " dip" : ""), x: x - w / 2, y: y - h / 2, width: w, height: h, rx: at.dip ? 0 : 3 }, control);
    const lever = el("rect", { class: "panel-lever", x: x - (at.dip ? 3.5 : 6), y: 0, width: at.dip ? 7 : 12, height: at.dip ? 12 : 16, rx: 1.5 }, control);
    if (at.dip) print(x, y + 34, unit.ref.slice(-1));
    if (at.text) print(x, y - 31, at.text);
    if (at.on) print(x + 17, y - 12, at.on, "start");
    if (at.off) print(x + 17, y + 20, at.off, "start");
    if (at.dip) hooks.key(unit.ref, x, y + 38, DIP_KEY_W); else hooks.key(unit.ref, x - 26, y - 8);
    const up = y - h / 2 + 4, down = y + h / 2 - 4 - (at.dip ? 12 : 16);
    hooks.onState(ref, (u) => { const on = !!(u && u.Y); control.classList.toggle("on", on); lever.setAttribute("y", String(on ? up : down)); });
  } else if (model === "BUTTON") {
    const control = el("g", { class: "control", "data-act": "button", "data-ref": ref }, g);
    el("rect", { class: "panel-button", x: x - 17, y: y - 17, width: 34, height: 34, rx: 3 }, control);
    el("circle", { class: "button-cap", cx: x, cy: y, r: 11 }, control);
    if (at.text) print(x, y - 23, at.text);
    hooks.key(unit.ref, x, y + 20);
    hooks.onState(ref, (u) => control.classList.toggle("on", !!(u && u.Y)));
  } else {
    const box = { x, y, w: at.w || 28, h: at.h || 46 }, wide = box.w > box.h;
    chip(g, box, unit.ref === model ? model : unit.ref + " " + (model === "CLOCK" ? "555" : model));
    hooks.badge(unit.ref, x + box.w / 2, y - (wide ? 19 : 15));
    if (hooks.hasParams(unit)) {
      el("rect", { class: "knob control", x: x + box.w - 26, y: y + 4, width: 22, height: 15, rx: 3, "data-act": "params", "data-ref": ref }, g);
      el("text", { class: "t14", x: x + box.w - 15, y: y + 16, "text-anchor": "middle" }, g, "⚙");
    }
  }
}

/**
 * Draws the whole panel.
 * @param g the element that takes the drawing; its origin is the upper left corner of the panel
 * @param units the units of the board; those without a place on the panel are not drawn
 */
export function drawPanel(g: SVGElement, panel: Panel, units: Unit[], hooks: PanelHooks): void {
  const bus = panel.bus;
  if (bus) for (let i = 0; i < 8; i++) {
    const x = bus.x + i * bus.dx;
    hooks.track("B" + i, el("path", { class: "panel-track", d: `M${x} ${bus.y1}V${bus.y2}` }, g));
    printed(g, x, bus.y2 + 12, String(i));
  }
  for (const b of panel.blocks) {
    el("rect", { class: "panel-block", x: b.x, y: b.y, width: b.w, height: b.h }, g);
    el("text", { class: "panel-title", x: b.x + 7, y: b.y + 15 }, g, b.title);
  }
  for (const t of panel.texts || []) printed(g, t.x, t.y, t.text, t.size);
  for (const c of panel.chips || []) chip(g, c, c.label);
  for (const unit of units) { const at = panel.units[unit.ref]; if (at) drawPanelUnit(el("g", { "data-unit": unit.ref }, g), unit, at, hooks); }
}
