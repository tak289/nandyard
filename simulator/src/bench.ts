/**
 * The bench: its state, drawing of boards and wires, the connection to the simulation engine, operation by
 * mouse and finger, undo, export, import and share links.
 */
import * as api from "./api";
import { arrange, connectionWeights } from "./arrange";
import { $, el, errorText, fileName } from "./dom";
import * as panes from "./panes";
import { tr, trEngine } from "./i18n";
import { dropCorner, follow, moveCorner, movePiece } from "./cables";
import { layCables, type LaneEnd } from "./lanes";
import { drawPanel } from "./panel";
import { roundedPath, simplify } from "./route";
import { assignKeys, inputsOf, isKeyTable, usedInputs, type Input } from "./input-keys";
import { shortKey } from "./shortcuts";
import { BUS_LINES, GROUP_PAD, GROUP_W, HEADER, PITCH, UNIT_HEAD, UNIT_W, computeLayout, pinLabel, wirePairs } from "./layout";
import { upgradeSetup } from "./legacy";
import { deflate, fromBase64Url, inflate, toBase64Url } from "./packing";
import { isPinName, setupProblem, withoutMalformed } from "./names";
import { levelOf, logger, onLevelChange } from "./log";
import type {
  Bench, Board, BusRole, EditorData, EngineCommand, EngineMessage, EngineState, Layout, ModuleDef, Panel, Pin, Point, Savepoint, Setup, Unit, UnitState, View, Wire, WireEnd,
} from "./types";

const log = logger("bench");
const engineLog = logger("engine");

const COLORS = ["#ff9f1c", "#2ec4b6", "#f15bb5", "#fee440", "#00bbf9", "#9b5de5", "#f3f3f3", "#8ac926", "#ff595e", "#c9ada7"];
/** Models whose position is part of an exported bench. */
const STATEFUL_INPUTS = ["SWITCH", "SENSOR", "ROTARY_ENCODER"];
/** Models that have parameters but no dialog for them. */
const NO_PARAM_DIALOG = ["CONSTANT", "LED", "DIGIT", "HEX_DISPLAY", "DECIMAL_DISPLAY", "BUZZER"];
/** Models that are drawn as a part of their own and not as a chip. */
const NOT_A_CHIP = ["SWITCH", "BUTTON", "CLOCK", "LED", "CONSTANT", "DIGIT", "BUZZER", "EMPTY"];
const MAINBOARD = "mainboard";
const STORE = "bitbench-bench";
/** The last bench of the user's own that something else replaced, and the mark of what was loaded since. */
const KEPT_STORE = "nandyard-kept-bench", LOADED_STORE = "nandyard-loaded";
export const EMPTY_BENCH: Setup = { boards: [{ ref: "H", module: MAINBOARD }] };
/** keep: the engine keeps the state of its chips, used when the same bench is loaded again after an edit. */
export interface LoadOptions { keep?: boolean }

// ---------------------------------------------------------------- state

// Without a prototype, so that a module called "constructor" in a link is not taken for a loaded one.
const moduleDefs: Record<string, ModuleDef> = Object.create(null);
let layouts: Record<string, Layout> = {};
/** The circuit being edited. */
export let current: Bench = { boards: [], wires: [], params: {}, meta: {}, keys: {} };
export let view: View = { x: 30, y: 80, k: 0.6 };
/** The last state reported by the engine. */
export let state: EngineState | null = null;
let nets: Record<string, number> = {};
/** Key ("board|pin") of the pin from which a wire is being started, if any. */
export let selectedPin: string | null = null;
let selectedWire = -1;
const pinElements = new Map<string, SVGElement>();
/** Bus badge of every unit ("board.unit"), marker below every bus pin ("board|line"), lines and labels of the bus cables. */
const busBadges = new Map<string, { group: SVGElement; text: SVGElement; title: SVGElement }>();
const busMarkers = new Map<string, SVGElement>();
/** Tracks of the data bus on finished boards. */
let busTracks: { element: SVGElement; line: string }[] = [];
let ribbonLines: { element: SVGElement; line: string }[] = [];
let ribbonLabels: { group: SVGElement; text: SVGElement; title: SVGElement }[] = [];
/** Distance of the level lines on a bus cable. */
const RIBBON_PITCH = 2.8;
const BUS_ROLES: BusRole[] = ["drive", "listen", "idle"];
const BUS_BADGE_TEXT: Record<BusRole, string> = { drive: "→ BUS", listen: "← BUS", idle: "BUS" };
/** Functions that update the picture of a unit (LED, display, switch) from its engine state. */
const unitUpdaters = new Map<string, (unit: UnitState | undefined) => void>();
/** Every unit on the bench by its full reference "board.unit". */
export const unitInfo = new Map<string, Unit>();
let wireElements: (SVGElement | null)[] = [];

// Callbacks of the other parts of the program.
/** Every answer of the engine. */
/** Called with every command that goes to the running engine, before it is sent. */
export const onSend: ((command: EngineCommand) => void)[] = [];
export const onState: ((message: EngineMessage) => void)[] = [];
/** The wires were redrawn because the list or the selection changed. */
export const onWires: (() => void)[] = [];
/** The selected pin may have changed. */
export const onSelection: (() => void)[] = [];
/** Another bench was loaded. */
export const onBench: ((setup: Setup, options: LoadOptions) => void)[] = [];
/** Called during export so that other parts can add to the editor section. */
export const onExport: ((editor: EditorData) => void)[] = [];
/** Dialogs, set by dialogs.ts; this avoids a circular import. */
export const ui = {
  info: (_ref: string): void => {},
  params: (_ref: string): void => {},
  keys: (_id: string): void => {},
};

/** The pin name of a pin key "board|pin". */
export const pinOf = (key: string): string => key.slice(key.indexOf("|") + 1);
/** The boards that are shown. */
const shown = (): Board[] => current.boards.filter((b) => !b.hidden);
/** The board with the given reference. */
export function board(ref: string): Board | undefined { return current.boards.find((b) => b.ref === ref); }

// ---------------------------------------------------------------- modules

/**
 * Fetches the module definitions that are still missing and passes them on to the engine.
 * @param ids module ids that are about to be used
 * @throws if the catalog does not have one of them
 */
export async function loadModules(ids: string[]): Promise<void> {
  const missing = [...new Set(ids)].filter((id) => !moduleDefs[id]);
  if (!missing.length) return;
  const defs = await Promise.all(missing.map((id) => api.module(id).catch(() => { throw new Error(tr("import.unknownModule", id)); })));
  const added: Record<string, ModuleDef> = {};
  missing.forEach((id, i) => { moduleDefs[id] = added[id] = defs[i]; });
  log.debug("modules loaded", missing.join(" "));
  send({ t: "modules", defs: added }, true);
}

/** After a change of language: fetches the definitions of the boards on the bench again and redraws them. */
export async function reloadModules(): Promise<void> {
  const ids = [...new Set(current.boards.map((b) => b.module))];
  const defs = await Promise.all(ids.map((id) => api.module(id)));
  for (const id in moduleDefs) delete moduleDefs[id];
  ids.forEach((id, i) => (moduleDefs[id] = defs[i]));
  layouts = {};
  draw();
}

/**
 * The layout of a module, computed on first use.
 * @throws if the definition of the module has not been loaded
 */
export function layout(module: string): Layout {
  if (!layouts[module]) {
    const def = moduleDefs[module];
    if (!def) throw new Error(tr("import.unknownModule", module));
    layouts[module] = computeLayout(def);
  }
  return layouts[module];
}
/** The definition of a loaded module. */
export function moduleDef(module: string): ModuleDef { return layout(module).def; }

// ---------------------------------------------------------------- drawing

/** Draws the whole bench from scratch: boards, wires, view and the current engine state. */
export function draw(): void {
  completeKeys();
  for (const id of ["l-bus", "l-boards", "l-wires", "l-pins"]) $(id).replaceChildren();
  pinElements.clear(); unitUpdaters.clear(); unitInfo.clear(); busBadges.clear(); busMarkers.clear(); busTracks = [];
  for (const b of current.boards) {
    if (!b.hidden) drawBoard(b);
    // Its units stay known: clock, test steps, timing diagram and keyboard work with them as before.
    else for (const group of layout(b.module).groups) for (const unit of group.units) unitInfo.set(b.ref + "." + unit.ref, unit);
  }
  drawWires();
  applyView();
  applyState();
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
  const name = (L.def.id === MAINBOARD ? "" : L.def.id + " · ") + L.def.name;
  el("text", { class: "title", x: 14, y: 25 }, g, name + "   [" + b.ref + "]");
  el("circle", { class: "close screen-only", cx: L.w - 20, cy: HEADER / 2, r: 12, "data-act": "close", "data-ref": b.ref }, g);
  el("text", { class: "t15 screen-only", x: L.w - 20, y: HEADER / 2 + 5, "text-anchor": "middle" }, g, "✕");
  el("circle", { class: "close screen-only", cx: L.w - 50, cy: HEADER / 2, r: 12, "data-act": "info", "data-ref": b.ref }, g);
  el("text", { class: "t15 screen-only", x: L.w - 50, y: HEADER / 2 + 5, "text-anchor": "middle" }, g, "i");
  el("circle", { class: "close screen-only", cx: L.w - 80, cy: HEADER / 2, r: 12, "data-act": "hide", "data-ref": b.ref }, g);
  el("text", { class: "t15 screen-only", x: L.w - 80, y: HEADER / 2 + 5, "text-anchor": "middle" }, g, "–");
  // Sockets of the bus cable on both edges.
  el("rect", { class: "socket", x: -7, y: L.h - 52, width: 14, height: 44, rx: 2 }, g);
  el("rect", { class: "socket", x: L.w - 7, y: L.h - 52, width: 14, height: 44, rx: 2 }, g);
  if (L.def.panel) drawFinishedBoard(b, L, g);
  else for (const group of L.groups) {
    el("rect", { class: "group", x: group.x, y: group.y, width: GROUP_W, height: group.h, rx: 6 }, g);
    el("text", { class: "group-title", x: group.x + GROUP_PAD, y: group.y + 15 }, g, group.title);
    if (group.chip) el("text", { class: "group-sub", x: group.x + GROUP_W - GROUP_PAD, y: group.y + 15, "text-anchor": "end" }, g, group.chip);
    for (const unit of group.units) drawUnit(b, unit, g);
  }
  for (const p in L.pins) drawPin(b, b.ref + "." + p, L.pins[p], pinLayer);
  for (const p in L.bus) {
    const pin = L.bus[p];
    drawPin(b, p, pin, pinLayer);
    el("text", { class: "t10", x: pin.x, y: pin.y - 14, "text-anchor": "middle" }, g, pinLabel(p.slice(4)));
    // A small arrow below the pin shows while a unit of this board drives the line.
    busMarkers.set(b.ref + "|" + p.slice(4), el("path", { class: "bus-marker screen-only", d: `M${pin.x - 6} ${pin.y + 10}h12l-6 8z` }, g));
  }
  el("text", { class: "group-sub", x: 14, y: L.h - 48 }, g, "Bus");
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

/** Position of a wire end on the bench, or null if it is not to be seen: no such board or pin, or a hidden board. */
const position = (end: WireEnd): Point | null => (board(end.board)?.hidden ? null : place(end));
/** Position of a wire end, also on a hidden board; null if the board or pin does not exist. */
function place(end: WireEnd): Point | null {
  const b = board(end.board);
  if (!b) return null;
  const L = layout(b.module);
  const pin = end.pin.startsWith("BUS.") ? L.bus[end.pin] : L.pins[end.pin.slice(b.ref.length + 1)];
  return pin ? { x: b.x + pin.x, y: b.y + pin.y } : null;
}

/** Number of wires with an end that lies on no pin (used by the tests). */
export function looseWires(): number { return current.wires.filter((w) => !place(w.a) || !place(w.b)).length; }

/** The kind of pin a wire end is plugged into, which decides on which side the cable leaves it. */
function pinKind(end: WireEnd): Pin["kind"] {
  const L = layout((board(end.board) as Board).module);
  return (end.pin.startsWith("BUS.") ? L.bus[end.pin] : L.pins[end.pin.slice(end.board.length + 1)]).kind;
}

// ---------------------------------------------------------------- course of the cables

const CABLES = "bitbench.cables";
/** True: cables run along right angles; false: they hang in curves. A choice of the reader, not of the circuit. */
export let angled = ((): boolean => { try { return localStorage.getItem(CABLES) !== "curved"; } catch { return true; } })();
/** Switches between right-angled and hanging cables. */
export function setAngled(on: boolean): void {
  angled = on;
  try { localStorage.setItem(CABLES, on ? "angled" : "curved"); } catch { /* storage blocked */ }
  drawWires(); applyState();
}
/** Courses chosen by Nandyard, for the wires in the order of the list, and what they were computed for. */
let courses: (Point[] | null)[] = [], coursesFor = "";

/** Computes the courses of all cables without support points of their own, if anything has changed. */
function updateCourses(): void {
  const key = current.boards.map((b) => [b.ref, b.module, b.x, b.y, b.hidden ? "hidden" : ""].join()).join(";") + "|" + current.wires.map((w) => (w.via ? "" : w.a.board + w.a.pin + "=" + w.b.board + w.b.pin)).join();
  if (key === coursesFor) return;
  // While a board is being moved the cables only stretch; they are laid again when it is dropped.
  if (drag && drag.kind === "board") return;
  coursesFor = key;
  const started = performance.now();
  courses = current.wires.map(() => null);
  const parent = new Map<string, string>();
  const root = (pin: string): string => { let p = pin; while (parent.has(p) && parent.get(p) !== p) p = parent.get(p) as string; return p; };
  for (const w of current.wires) { const p = root(w.a.pin), q = root(w.b.pin); if (p !== q) parent.set(p, q); }
  const list: { index: number; a: LaneEnd; b: LaneEnd; net: string }[] = [];
  current.wires.forEach((w, index) => {
    const a = position(w.a), b = position(w.b);
    if (a && b && !w.via) list.push({ index, a: { ...a, kind: pinKind(w.a) }, b: { ...b, kind: pinKind(w.b) }, net: root(w.a.pin) });
  });
  const spine = busSpine();
  const blocks = spine ? [{ x1: spine.x - 24, x2: spine.x + 24, y1: Math.min(...spine.taps.map((t) => t.y)) - 30, y2: Math.max(...spine.taps.map((t) => t.y)) + 30, price: 5 }] : [];
  // Cables may cross the short bus cables to the boards, but should not run along them.
  if (spine) for (const tap of spine.taps) if (tap.x !== null) blocks.push({ x1: Math.min(tap.x, spine.x), x2: Math.max(tap.x, spine.x), y1: tap.y - 22, y2: tap.y + 22, price: 2.5 });
  const found = layCables(shown().map((b) => ({ x: b.x, y: b.y, layout: layout(b.module) })), list, blocks);
  list.forEach((entry, i) => { courses[entry.index] = found[i]; });
  log.debug("cables laid:", list.length, "in", Math.round(performance.now() - started), "ms");
}

/** All points of a cable from pin to pin, or null if it hangs freely or an end is missing. */
export function courseOf(index: number): Point[] | null {
  const wire = current.wires[index], a = position(wire.a), b = position(wire.b), via = wire.via || (angled ? courses[index] : null);
  return a && b && via ? [a, ...via, b] : null;
}

/** Remembers where all cables with support points end, moves boards, and lets the cables follow. */
function moveBoards(move: () => void): void {
  const ends = (w: Wire): [Point, Point] | null => { const a = place(w.a), b = place(w.b); return a && b ? [a, b] : null; };
  const before = current.wires.map(ends), chosen = courses;
  move();
  current.wires.forEach((w, i) => {
    const old = before[i], now = ends(w);
    if (!old || !now) return;
    if (w.via) w.via = follow(w.via, old, now);
    else if (chosen[i]) chosen[i] = follow(chosen[i] as Point[], old, now);
  });
}

/** Gives the selected wire back to Nandyard: its support points are removed. */
export function resetCourse(): void {
  const wire = current.wires[selectedWire];
  if (!wire || !wire.via) return;
  remember();
  delete wire.via;
  drawWires(); applyState(); save();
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

/** Path of a hanging wire between two points: the longer the wire, the deeper it sags. */
function wirePath(a: Point, b: Point): string {
  const sag = 25 + Math.min(110, Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
  return `M${a.x} ${a.y} C${a.x} ${a.y + sag},${b.x} ${b.y + sag},${b.x} ${b.y}`;
}

/**
 * The boards in the order in which the bus cable connects them: row by row as they lie on the bench, every
 * second row from right to left, so that the cable never crosses the whole bench.
 */
function busChain(): Board[] {
  const byHeight = shown().sort((p, q) => p.y - q.y || p.x - q.x);
  const rows: Board[][] = [];
  let bottom = -Infinity;
  for (const b of byHeight) {
    const L = layout(b.module);
    // A board whose centre lies below the lowest edge of the present row starts a new row.
    if (!rows.length || b.y + L.h / 2 > bottom) { rows.push([b]); bottom = b.y + L.h; }
    else { rows[rows.length - 1].push(b); bottom = Math.max(bottom, b.y + L.h); }
  }
  return rows.flatMap((row, index) => { row.sort((p, q) => p.x - q.x); return index % 2 ? row.reverse() : row; });
}

/**
 * Arranges all boards automatically: in rows that suit the shape of the window, with boards that share many
 * wires close together. Can be undone.
 */
export function autoArrange(): void {
  if (shown().length < 2) return;
  remember();
  // Support points belong to the old places.
  for (const w of current.wires) delete w.via;
  placeAutomatically();
  draw(); showAll(); save();
  log.info("boards arranged automatically");
}

/**
 * Places the boards on the grid a setup prescribes, for circuits with a well-known arrangement.
 * Every column is as wide as its widest board and every row as high as its highest one.
 * @param grid rows of board references from top to bottom, null for an empty place
 * @returns false if there is no usable grid; boards the grid does not name stay where they are
 */
function placeByLayout(grid: unknown): boolean {
  if (!Array.isArray(grid) || !grid.every((row) => Array.isArray(row))) return false;
  const rows = grid as unknown[][], byRef = new Map(current.boards.map((b) => [b.ref, b] as [string, Board]));
  const widths: number[] = [], heights: number[] = [];
  rows.forEach((row, r) => row.forEach((ref, c) => {
    const b = byRef.get(String(ref));
    if (!b) return;
    const L = layout(b.module);
    widths[c] = Math.max(widths[c] || 0, L.w); heights[r] = Math.max(heights[r] || 0, L.h);
  }));
  if (!widths.length) return false;
  let y = 0;
  rows.forEach((row, r) => {
    let x = 0;
    row.forEach((ref, c) => {
      const b = byRef.get(String(ref));
      if (b) { b.x = x; b.y = y; }
      // An empty column, such as the place of the bus, still keeps a little room.
      x += (widths[c] || 120) + 90;
    });
    y += (heights[r] || 0) + 130;
  });
  log.debug("boards placed by the layout of the setup");
  return true;
}

/** Computes the automatic arrangement and moves the boards there, without drawing. */
function placeAutomatically(): void {
  const area = freeArea();
  const boxes = shown().map((b) => { const L = layout(b.module); return { ref: b.ref, w: L.w, h: L.h }; });
  const weights = connectionWeights(current.wires.map((w) => [w.a.board, w.b.board]));
  const result = arrange(boxes, weights, area.w / area.h);
  for (const b of current.boards) { const at = result.positions[b.ref]; if (at) { b.x = at.x; b.y = at.y; } }
}

/**
 * The straight bus in the middle, for a setup whose layout has a left and a right column of boards, such as
 * the breadboard computer. It is used as long as the two columns still lie apart; otherwise the bus cable
 * runs from board to board.
 * @returns the position of the bus and, per board, where its cable starts (x is null for a board that sits
 *          on the bus itself), or null if the bench has no such layout
 */
function busSpine(): { x: number; taps: { x: number | null; y: number }[] } | null {
  const grid = current.meta.layout;
  if (!Array.isArray(grid) || !grid.some((row) => Array.isArray(row) && row.length >= 3)) return null;
  const byRef = new Map(shown().map((b) => [b.ref, b] as [string, Board]));
  const column = (pick: (row: (string | null)[]) => string | null | undefined): Board[] =>
    grid.map((row) => byRef.get(String(pick(row)))).filter((b): b is Board => !!b);
  const left = column((row) => row[0]), right = column((row) => (row.length >= 3 ? row[row.length - 1] : null));
  if (!left.length || !right.length) return null;
  const leftEdge = Math.max(...left.map((b) => b.x + layout(b.module).w)), rightEdge = Math.min(...right.map((b) => b.x));
  // The bus needs room between the columns.
  if (rightEdge - leftEdge < 100) return null;
  const x = (leftEdge + rightEdge) / 2;
  const taps = shown().map((b) => {
    const L = layout(b.module), y = b.y + L.h - 30;
    if (b.x + L.w + 7 < x - 22) return { x: b.x + L.w + 7, y };
    if (b.x - 7 > x + 22) return { x: b.x - 7, y };
    return { x: null, y };
  });
  return { x, taps };
}

/** Draws the bus cables between neighbouring boards and all jumper wires, and updates the wire buttons. */
function drawWires(): void {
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

// ---------------------------------------------------------------- hidden boards

/** True if the two boards cover each other at least in part. */
function overlap(a: Board, b: Board): boolean {
  const A = layout(a.module), B = layout(b.module);
  return a.x < b.x + B.w && b.x < a.x + A.w && a.y < b.y + B.h && b.y < a.y + A.h;
}

/** Marks boards as shown. One whose place has been taken meanwhile goes to the right of the others. */
function reveal(refs: string[]): boolean {
  const back = current.boards.filter((b) => b.hidden && refs.includes(b.ref));
  for (const b of back) {
    const others = shown();
    if (others.some((other) => overlap(b, other))) moveBoards(() => { b.x = Math.max(...others.map((other) => other.x + layout(other.module).w + 90)); b.y = Math.min(...others.map((other) => other.y)); });
    delete b.hidden;
  }
  return back.length > 0;
}

/**
 * Hides a board or shows it again. Only the picture changes: the board stays in the circuit, and the engine is
 * not told, so clock and levels go on undisturbed.
 */
export function setHidden(ref: string, hidden: boolean): void {
  const b = board(ref);
  if (!b || !!b.hidden === hidden) return;
  remember();
  if (hidden) {
    b.hidden = true;
    if (selectedPin && wireEnd(selectedPin).board === ref) selectedPin = null;
    notify(tr("boards.hidden", ref, tr("toolbar.boards")));
  } else {
    reveal([ref]);
    const L = layout(b.module);
    bringIntoView([{ x: b.x, y: b.y }, { x: b.x + L.w, y: b.y + L.h }]);
  }
  log.info(hidden ? "board hidden" : "board shown", ref);
  draw(); save();
}

/**
 * The boards a setup opens without showing: those it names, or, if it has never been on a bench (an example or an
 * exercise made from one), a mainboard that no wire touches.
 */
function hiddenIn(d: Setup): Set<string> {
  if (d.editor) return new Set(Array.isArray(d.editor.hidden) ? d.editor.hidden : []);
  const pins = [...(d.wires || []), ...(d.solution || [])].flat();
  if (!pins.length) return new Set();
  return new Set(d.boards.filter((b) => b.module === MAINBOARD && !pins.some((pin) => String(pin).startsWith(b.ref + "."))).map((b) => b.ref));
}

// ---------------------------------------------------------------- hints

/** Pins (keys "board|pin") and the wire that a hint highlights. */
let hintKeys: string[] = [], hintWire = -1;

/**
 * Highlights pins and a wire for a hint and moves the picture if they are out of sight.
 * @param pins one pin, or two that belong together; a bus pin is shown on the board of the other one
 * @param wire index of a wire, -1 for none
 */
export function showHint(pins: string[], wire = -1): void {
  if (!pins.length && !hintKeys.length && wire < 0 && hintWire < 0) return;
  const home = pins.find((pin) => !pin.startsWith("BUS."))?.split(".")[0] ?? (shown()[0] ?? current.boards[0])?.ref;
  hintKeys = pins.map((pin) => (pin.startsWith("BUS.") ? home : pin.split(".")[0]) + "|" + pin);
  hintWire = wire;
  const ends = wire >= 0 && current.wires[wire] ? [current.wires[wire].a.board, current.wires[wire].b.board] : [];
  if (reveal([...hintKeys.map((key) => wireEnd(key).board), ...ends])) { draw(); save(); }
  const points = hintKeys.map((key) => position(wireEnd(key))).filter((p): p is Point => !!p);
  if (points.length) bringIntoView(points);
  drawWires(); applyState();
}

/** Draws the connection that a hint suggests. */
function drawHint(layer: SVGElement): void {
  if (hintKeys.length !== 2 || hintWire >= 0) return;
  const [a, b] = hintKeys.map((key) => position(wireEnd(key)));
  if (a && b) el("path", { class: "hint-line screen-only", d: wirePath(a, b) }, layer);
}

/** Moves the picture, and makes it smaller if need be, so that all points lie in the free area. */
function bringIntoView(points: Point[]): void {
  const area = freeArea(), EDGE = 50;
  const inside = points.every((p) => { const x = p.x * view.k + view.x, y = p.y * view.k + view.y; return x > area.x + EDGE && x < area.x + area.w - EDGE && y > area.y + EDGE && y < area.y + area.h - EDGE; });
  if (inside) return;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y), x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys);
  const k = Math.max(0.1, Math.min(view.k, (area.w - 2 * EDGE) / Math.max(1, x2 - x1), (area.h - 2 * EDGE) / Math.max(1, y2 - y1)));
  view = { k, x: area.x + area.w / 2 - ((x1 + x2) / 2) * k, y: area.y + area.h / 2 - ((y1 + y2) / 2) * k };
  applyView();
}

/** Applies pan and zoom to the drawing. */
function applyView(): void {
  $("world").setAttribute("transform", `translate(${view.x},${view.y}) scale(${view.k})`);
}

/** The part of the window that is not covered by toolbar, status line and docks. */
function freeArea(): { x: number; y: number; w: number; h: number } {
  const margins = panes.margins();
  const top = $("toolbar").offsetHeight, bottom = $("status").offsetHeight + margins.bottom;
  return { x: 0, y: top, w: Math.max(200, window.innerWidth - margins.right), h: Math.max(150, window.innerHeight - top - bottom) };
}

/** Chooses pan and zoom so that all boards fit into the free area. */
export function showAll(): void {
  if (!shown().length) { view = { x: 30, y: 80, k: 0.6 }; return applyView(); }
  let x1 = 1e9, y1 = 1e9, x2 = -1e9, y2 = -1e9;
  for (const b of shown()) {
    const L = layout(b.module);
    // 60 units below each board leave room for hanging wires.
    x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y); x2 = Math.max(x2, b.x + L.w); y2 = Math.max(y2, b.y + L.h + 60);
  }
  const area = freeArea();
  const k = Math.max(0.12, Math.min(1.4, Math.min((area.w - 60) / (x2 - x1), (area.h - 40) / (y2 - y1))));
  view = { k, x: area.x + (area.w - (x2 - x1) * k) / 2 - x1 * k, y: area.y + (area.h - (y2 - y1) * k) / 2 - y1 * k };
  applyView();
}

// ---------------------------------------------------------------- showing the state

/**
 * Shows the engine state and the selection in the drawing: levels of pins and wires, the net of the
 * selected pin, conflicts, and the pictures of all units.
 */
export function applyState(): void {
  const s = state;
  const selectedNet = selectedPin ? nets[pinOf(selectedPin)] : undefined;
  const fighting = new Set<string>();
  if (s) for (const conflict of s.conflicts) for (const p of conflict.split(/ vs | gegen /)) fighting.add(p);
  for (const [key, circle] of pinElements) {
    const pin = pinOf(key);
    circle.classList.toggle("high", !!(s && s.levels[pin]));
    circle.classList.toggle("selected", key === selectedPin);
    circle.classList.toggle("same-net", selectedNet !== undefined && nets[pin] === selectedNet && key !== selectedPin);
    circle.classList.toggle("conflict", fighting.has(pin));
    circle.classList.toggle("hint", hintKeys.includes(key));
  }
  current.wires.forEach((wire, i) => {
    const element = wireElements[i];
    if (!element) return;
    element.classList.toggle("high", !wire.disabled && !!(s && s.levels[wire.a.pin]));
    element.classList.toggle("hint", i === hintWire);
    element.classList.toggle("same-net", !wire.disabled && selectedNet !== undefined && nets[wire.a.pin] === selectedNet);
  });
  for (const [ref, update] of unitUpdaters) update(s ? s.units[ref] : expected(ref));
  applyBus();
  for (const listener of onSelection) listener();
  showStatus();
}

/**
 * Shows the use of the bus: a badge on every unit on the data lines (drives, listens, inactive), an arrow at
 * every bus pin that a board drives, the level of every line on the bus cables and the value on B0 to B7.
 */
function applyBus(): void {
  const s = state, activity = s && s.bus ? s.bus : { units: {}, lines: {} };
  for (const [ref, badge] of busBadges) {
    const role = activity.units[ref];
    for (const r of BUS_ROLES) badge.group.classList.toggle(r, r === role);
    if (role) { badge.text.textContent = BUS_BADGE_TEXT[role]; badge.title.textContent = tr("bus." + role); }
  }
  for (const [key, marker] of busMarkers) {
    const [board, line] = key.split("|");
    marker.classList.toggle("drive", (activity.lines[line] || []).some((ref) => ref.startsWith(board + ".")));
  }
  for (const { element, line } of [...ribbonLines, ...busTracks]) {
    element.classList.toggle("high", !!(s && s.levels["BUS." + line]));
    element.classList.toggle("driven", !!activity.lines[line]);
  }
  // The data value is only meaningful while somebody drives the data lines.
  const drivers = new Set<string>();
  let value = 0;
  for (let bit = 0; bit < 8; bit++) {
    for (const ref of activity.lines["B" + bit] || []) drivers.add(ref);
    if (s && s.levels["BUS.B" + bit]) value |= 1 << bit;
  }
  const hex = value.toString(16).toUpperCase().padStart(2, "0");
  for (const label of ribbonLabels) {
    label.group.classList.toggle("driven", drivers.size > 0);
    label.text.textContent = drivers.size ? hex : "– –";
    label.title.textContent = drivers.size ? `B = 0x${hex} = ${value} · ${[...drivers].join(", ")} ${tr("bus.drive")}` : tr("bus.free");
  }
}

let notice = "";
/** Shows a short notice in the status line; it disappears after five seconds. */
export function notify(text: string): void {
  notice = text;
  showStatus();
  if (text) setTimeout(() => { if (notice === text) { notice = ""; showStatus(); } }, 5000);
}

/**
 * Writes the status line. Problems come first (engine loading, errors, conflicts, oscillation); without any,
 * the line describes the selection or gives a hint on how to start.
 */
export function showStatus(): void {
  const parts: string[] = [], s = state;
  let warn = false;
  if (!ready && !engineError) parts.push(tr("status.loadingEngine"));
  if (s && s.error) { warn = true; parts.push(tr("status.error", trEngine(s.error))); }
  if (s && s.conflicts.length) { warn = true; parts.push(tr("status.conflict", s.conflicts.map(trEngine).join("; "))); }
  if (s && s.oscillating) { warn = true; parts.push(tr("status.oscillates")); }
  if (engineError) { warn = true; parts.push(engineError); }
  if (notice) parts.push(notice);
  if (!parts.length) {
    const wire = current.wires[selectedWire];
    if (selectedPin) parts.push(tr("status.pinSelected", pinOf(selectedPin), s && s.levels[pinOf(selectedPin)] ? "1" : "0"));
    else if (wire) parts.push(tr("status.wireSelected", wire.a.pin, wire.b.pin));
    else parts.push(tr("status.hint"));
  }
  $("status-text").textContent = parts.join("   ");
  $("status").classList.toggle("warn", warn);
  $("status").classList.toggle("loading", !ready && !engineError);
}

// ---------------------------------------------------------------- simulation engine

const engine = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
/** True once the engine has started and accepts commands. */
export let ready = false;
let pending = 0, engineError = "";
/** Switch positions of an imported bench, sent once after its setup has been loaded. */
let inputsAfterLoad: Record<string, number> | null = null;
/** The same positions until the engine shows them: whatever is stored or exported before that must not lose them. */
let importedInputs: Record<string, number> | null = null;
/** Commands given before the engine was ready; they run as soon as it is. */
let early: EngineCommand[] = [];
/** True if the engine could not start or broke down; it does not answer any more. */
let engineLost = false;
/** Values sent to units whose answer is still on its way, so that a quick second tap builds on the first. */
const sent = new Map<string, number>();
/** Those who wait until the engine has worked off everything. */
let idleWaiters: { resolve(): void; reject(error: Error): void }[] = [];

/** What a switch or button shows while the engine is still loading: the position it will have. */
function expected(ref: string): UnitState | undefined {
  const value = sent.get(ref) ?? importedInputs?.[ref];
  return value === undefined ? undefined : { Y: value, input: value };
}
/** Resolves when the engine is ready and has worked off all commands; rejects if it cannot do that any more. */
export function settled(): Promise<void> {
  if (engineLost) return Promise.reject(new Error(engineError));
  if (ready && !pending) return Promise.resolve();
  return new Promise((resolve, reject) => { idleWaiters.push({ resolve, reject }); });
}
/** Called when nothing is under way any more. */
function becameIdle(): void {
  sent.clear();
  importedInputs = null;
  const waiters = idleWaiters;
  idleWaiters = [];
  for (const waiter of waiters) waiter.resolve();
}

engine.onmessage = (event: MessageEvent<EngineMessage>) => {
  const message = event.data;
  if (message.t === "ready") {
    ready = true;
    engineLog.info("ready");
    engine.postMessage({ t: "logLevel", level: levelOf("engine") } satisfies EngineCommand);
    const commands = early;
    early = []; pending = 0;
    if (!commands.some((command) => command.t === "load")) sendSetup();
    for (const command of commands) send(command);
    return;
  }
  pending = Math.max(0, pending - 1);
  if (message.t === "state") {
    engineError = "";
    if (message.state.nets) nets = message.state.nets;
    state = message.state;
    if (state.error) engineLog.warn("setup rejected:", state.error);
    applyState();
  } else if (message.t === "error") {
    engineLog.warn("command failed:", message.text);
    engineError = trEngine(message.text);
    showStatus();
  }
  for (const listener of onState) listener(message);
  if (!pending) becameIdle();
};
engine.onerror = (event) => {
  engineLog.error("worker failed", event.message);
  engineError = tr("status.engineFailed", event.message || tr("status.unknownError"));
  engineLost = true;
  const waiters = idleWaiters;
  idleWaiters = [];
  for (const waiter of waiters) waiter.reject(new Error(engineError));
  // Everything that waits for an answer learns that none will come.
  for (const listener of onState) listener({ t: "error", text: engineError });
  showStatus();
};
onLevelChange(() => engine.postMessage({ t: "logLevel", level: levelOf("engine") } satisfies EngineCommand));

/**
 * Sends a command to the engine. What is sent before the engine is ready runs as soon as it is.
 * @param command the command
 * @param always send even before the engine is ready; used for module definitions, which the worker queues
 */
export function send(command: EngineCommand, always = false): void {
  if (always) { engine.postMessage(command); return; }
  if (engineLost) return;
  if (!ready) {
    // A fresh start makes the setups before it pointless, as long as nobody waits for an answer.
    if (command.t === "clear" && early.every((c) => !["step", "steps", "verify", "snapshot", "restore"].includes(c.t))) { pending -= early.length; early = []; sent.clear(); }
    early.push(command); pending++;
    if (command.t === "set" && command.value !== null) { sent.set(command.ref, command.value); unitUpdaters.get(command.ref)?.(expected(command.ref)); }
    return;
  }
  for (const listener of onSend) listener(command);
  pending++;
  engineLog.debug("send", command.t);
  engine.postMessage(command);
}
/** True while several commands are unanswered; periodic commands such as the clock then skip a beat. */
export const engineBusy = (): boolean => pending >= 3;
/** Number of commands that have not been answered yet. */
export const pendingCommands = (): number => pending;

/** The bench as the engine needs it: boards, enabled wires and parameters. */
export function setup(): Setup {
  const s: Setup = {
    boards: current.boards.map((b) => ({ ref: b.ref, module: b.module })),
    wires: current.wires.filter((w) => !w.disabled).map((w) => [w.a.pin, w.b.pin]), params: current.params,
  };
  if (current.meta.clock) s.clock = current.meta.clock;
  return s;
}
/** A wire that looks plugged in but does not conduct: the hidden fault of a fault hunt. */
let brokenWire: Wire | null = null;
/** Hides a fault in the given wire, or repairs it with null. Only the engine knows; nothing is drawn or saved. */
export function setBrokenWire(wire: Wire | null): void { brokenWire = wire; sendSetup(); }
/** The wire with the hidden fault, if it is still on the bench. */
export const brokenWireNow = (): Wire | null => (brokenWire && current.wires.includes(brokenWire) ? brokenWire : null);

/**
 * Plugs several wires at once, as one step that can be undone.
 * @param pairs pins to connect; pairs that are already wired are skipped
 * @returns the number of wires added
 */
export function addWires(pairs: [string, string][]): number {
  const end = (pin: string): WireEnd => ({ board: pin.split(".")[0], pin });
  const fresh = pairs.filter(([p, q]) => p !== q && !current.wires.some((w) => (w.a.pin === p && w.b.pin === q) || (w.a.pin === q && w.b.pin === p)));
  if (!fresh.length) return 0;
  remember();
  for (const [p, q] of fresh) current.wires.push({ a: end(p), b: end(q), color: COLORS[current.wires.length % COLORS.length] });
  // What was wired should be seen.
  reveal(fresh.flat().map((pin) => end(pin).board));
  log.info("wires added", fresh.length);
  draw(); sendSetup();
  return fresh.length;
}

/** Sends the current wiring to the engine and stores the bench in the browser. */
export function sendSetup(): void {
  const forEngine = setup(), broken = brokenWireNow();
  if (broken) forEngine.wires = current.wires.filter((w) => !w.disabled && w !== broken).map((w) => [w.a.pin, w.b.pin]);
  send({ t: "load", setup: forEngine });
  if (inputsAfterLoad) { send({ t: "inputs", values: inputsAfterLoad }); inputsAfterLoad = null; }
  save();
}

// ---------------------------------------------------------------- undo

const history: string[] = [], future: string[] = [];
/** Remembers the bench as it is now; call it before every change. */
export function remember(): void {
  history.push(JSON.stringify(exportBench()));
  if (history.length > 80) history.shift();
  future.length = 0;
  updateHistoryButtons();
}
function updateHistoryButtons(): void {
  $<HTMLButtonElement>("b-undo").disabled = !history.length;
  $<HTMLButtonElement>("b-redo").disabled = !future.length;
}
/** Takes the newest entry of one stack, puts the present state on the other, and loads the entry. */
function travel(from: string[], to: string[]): Promise<void> {
  // one after the other: loading takes time, and a second call must not overtake the first
  const step = journey.then(() => travelOne(from, to));
  journey = step.catch(() => undefined);
  return step;
}
let journey: Promise<void> = Promise.resolve();
async function travelOne(from: string[], to: string[]): Promise<void> {
  const entry = from.pop();
  if (entry === undefined) return;
  to.push(JSON.stringify(exportBench()));
  await importBench(JSON.parse(entry) as Setup, { keep: true });
  updateHistoryButtons();
}
export const undo = (): Promise<void> => travel(history, future);
export const redo = (): Promise<void> => travel(future, history);

// ---------------------------------------------------------------- changing the bench

/** A free reference for a new board: the module id, with _2, _3, ... if it is taken. */
function newRef(module: string): string {
  const base = module === MAINBOARD ? "H" : module;
  let ref = base, n = 1;
  while (board(ref)) ref = base + "_" + ++n;
  return ref;
}

/** Puts a new board of the given module to the right of all others. */
export async function addBoard(module: string): Promise<void> {
  await loadModules([module]);
  remember();
  let x = 0;
  for (const b of shown()) x = Math.max(x, b.x + layout(b.module).w + 90);
  current.boards.push({ ref: newRef(module), module, x, y: 0 });
  log.info("board added", module);
  draw(); showAll(); sendSetup();
}

/** Removes a board together with its wires and parameters. */
function removeBoard(ref: string): void {
  remember();
  current.boards = current.boards.filter((b) => b.ref !== ref);
  current.wires = current.wires.filter((w) => w.a.board !== ref && w.b.board !== ref);
  for (const key in current.params) if (key.startsWith(ref + ".")) delete current.params[key];
  selectedPin = null; selectedWire = -1;
  log.info("board removed", ref);
  draw(); sendSetup();
}

/** Splits a pin key "board|pin" into a wire end. */
function wireEnd(key: string): WireEnd { const i = key.indexOf("|"); return { board: key.slice(0, i), pin: key.slice(i + 1) }; }

/** Plugs a wire between two pins, unless they are the same pin or already connected by a wire. */
function connect(key1: string, key2: string): void {
  const a = wireEnd(key1), b = wireEnd(key2);
  if (a.pin === b.pin) return notify(tr("wire.sameNet"));
  const exists = current.wires.some((w) => (w.a.pin === a.pin && w.b.pin === b.pin && w.a.board === a.board && w.b.board === b.board)
    || (w.a.pin === b.pin && w.b.pin === a.pin && w.a.board === b.board && w.b.board === a.board));
  if (exists) return notify(tr("wire.exists"));
  remember();
  current.wires.push({ a, b, color: COLORS[current.wires.length % COLORS.length] });
  log.debug("wire", a.pin, b.pin);
  sendSetup();
}

/** A pin was tapped: the first tap selects it, a tap on another pin connects the two, a second tap deselects. */
function tapPin(key: string): void {
  selectedWire = -1;
  if (!selectedPin) selectedPin = key;
  else if (selectedPin === key) selectedPin = null;
  else { const first = selectedPin; selectedPin = null; connect(first, key); }
  drawWires(); applyState();
}

/** Removes a wire, by default the selected one. */
export function removeWire(index = selectedWire): void {
  if (index < 0 || index >= current.wires.length) return;
  remember();
  current.wires.splice(index, 1);
  selectedWire = -1;
  drawWires(); sendSetup(); applyState();
}
/**
 * Disables or enables a wire. It stays plugged in but conducts only while enabled.
 * @param index wire, by default the selected one
 * @param on the wanted state; left out, the wire is toggled
 */
export function toggleWire(index = selectedWire, on?: boolean): void {
  const wire = current.wires[index];
  if (!wire || (on !== undefined && on === !wire.disabled)) return;
  remember();
  if (wire.disabled) delete wire.disabled; else wire.disabled = true;
  drawWires(); sendSetup(); applyState();
}
/** Enables or disables all wires at once. */
/** Disables exactly the given wires (pairs of pins) and enables all others, as part of going to a state. */
export function setDisabledWires(pairs: [string, string][]): void {
  const off = new Set(pairs.map((pair) => [...pair].sort().join("=")));
  let changed = false;
  for (const w of current.wires) {
    const disabled = off.has([w.a.pin, w.b.pin].sort().join("="));
    if (!!w.disabled !== disabled) { w.disabled = disabled; changed = true; }
  }
  if (changed) { drawWires(); sendSetup(); }
}

export function setAllWires(on: boolean): void {
  if (!current.wires.some((w) => !w.disabled !== on)) return;
  remember();
  for (const wire of current.wires) { if (on) delete wire.disabled; else wire.disabled = true; }
  drawWires(); sendSetup(); applyState();
}
/** Selects a wire, for example from the wire list; -1 or the selected wire again clears the selection. */
export function selectWire(index: number): void {
  selectedWire = index >= 0 && index < current.wires.length && index !== selectedWire ? index : -1;
  selectedPin = null;
  drawWires(); applyState();
}
export const selectedWireIndex = (): number => selectedWire;

/** Nothing is selected any more. */
export function clearSelection(): void { selectedPin = null; selectedWire = -1; drawWires(); applyState(); }

/** The value a unit has or will have once the engine has answered. */
const valueNow = (ref: string, level: number | undefined): number => sent.get(ref) ?? level ?? importedInputs?.[ref] ?? 0;
function putValue(ref: string, value: number): void { sent.set(ref, value); send({ t: "set", ref, value }); }
function flip(ref: string): void { putValue(ref, valueNow(ref, state?.units[ref]?.Y) ? 0 : 1); }

/**
 * Handles a tap on something with a data-act attribute.
 * @param act the action named by the element
 * @param target the element, whose data attributes carry the unit reference and further details
 */
function tap(act: string, target: SVGElement): void {
  const ref = target.dataset.ref || "";
  if (act === "pin") return tapPin(target.dataset.key || "");
  if (act === "wire") { const index = Number(target.dataset.index); selectedWire = selectedWire === index ? -1 : index; selectedPin = null; drawWires(); return applyState(); }
  if (act === "close") return removeBoard(ref);
  if (act === "hide") return setHidden(ref, true);
  if (act === "info") return ui.info(ref);
  if (act === "params") return ui.params(ref);
  if (act === "key") return ui.keys(ref);
  operate(act, ref, target.dataset.pin, Number(target.dataset.bit));
}

/** Operates an input of a unit, by pointer or by key; the unit need not be in sight. */
function operate(act: string, ref: string, pin = "", bit = 0): void {
  const unit = state ? state.units[ref] : undefined;
  const now = (level: number | undefined): number => valueNow(ref, level), put = (value: number): void => putValue(ref, value);
  if (act === "switch") return flip(ref);
  // The rotary encoder has four positions; turning back is the same as three steps forward.
  if (act === "turn+" || act === "turn-") return put((now(unit?.Y) + (act === "turn+" ? 1 : 3)) % 4);
  if (act === "dac+" || act === "dac-") return put(Math.max(0, Math.min(255, now(unit?.input) + (act === "dac+" ? 8 : -8))));
  if (act === "bridge") {
    // Cycle through released, 0 and 1.
    const v = unit && unit.d ? unit.d[bit] : null;
    return send({ t: "set", ref: ref + "." + pin, value: v === null || v === undefined ? 0 : v === 0 ? 1 : null });
  }
}

// ---------------------------------------------------------------- pointer (mouse and finger)

/** What the pointer is doing between press and release. */
interface Drag {
  kind: "pan" | "zoom" | "board" | "wire" | "button" | "cable";
  /** The action and element under the pointer at the start, if any. */
  act: string | null; target: SVGElement | null;
  startX: number; startY: number; moved: boolean; viewX: number; viewY: number;
  /** Moving a board: the board and where it started. */
  board?: Board; boardX?: number; boardY?: number;
  /** Moving a cable: its course at the start, which part of it moves, and the piece or corner. */
  course?: Point[]; part?: string; index?: number;
  /** Pulling a wire: position of the pin it starts from. */
  from?: Point | null;
  /** Zooming with two fingers: distance and centre of the fingers and the view at the start. */
  distance?: number; midX?: number; midY?: number; k?: number; x?: number; y?: number;
}
const svg = $("bench") as unknown as SVGSVGElement;
const pointers = new Map<number, Point>();
let drag: Drag | null = null;
/** The dashed line that follows the pointer while a wire is pulled. */
let rubber: SVGElement | null = null;

function removeRubber(): void { if (rubber) { rubber.remove(); rubber = null; } }

svg.addEventListener("pointerdown", (e) => {
  svg.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  // A second finger turns whatever was going on into a zoom gesture.
  if (pointers.size === 2) {
    if (drag && drag.kind === "button" && drag.target) send({ t: "set", ref: drag.target.dataset.ref || "", value: 0 });
    removeRubber();
    const [a, b] = [...pointers.values()];
    drag = { kind: "zoom", act: null, target: null, startX: 0, startY: 0, moved: false, viewX: 0, viewY: 0,
      distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2, k: view.k, x: view.x, y: view.y };
    return;
  }
  if (pointers.size > 2) return;
  // One pointer: what happens depends on what lies under it. Empty bench means panning.
  const target = e.target instanceof Element ? e.target.closest<SVGElement>("[data-act]") : null;
  const act = target ? target.dataset.act || null : null;
  drag = { kind: "pan", act, target, startX: e.clientX, startY: e.clientY, moved: false, viewX: view.x, viewY: view.y };
  if (target && act === "head") {
    const b = board(target.dataset.ref || "");
    if (b) { drag.kind = "board"; drag.board = b; drag.boardX = b.x; drag.boardY = b.y; }
  }
  if (target && act === "pin") { drag.kind = "wire"; drag.from = position(wireEnd(target.dataset.key || "")); }
  if (target && (act === "corner" || act === "piece")) {
    const course = courseOf(selectedWire);
    if (course) { drag.kind = "cable"; drag.course = course; drag.part = act; drag.index = Number(target.dataset.index); }
  }
  // A push button is pressed for as long as the pointer is down.
  if (target && act === "button") { drag.kind = "button"; send({ t: "set", ref: target.dataset.ref || "", value: 1 }); }
});

svg.addEventListener("pointermove", (e) => {
  if (!pointers.has(e.pointerId) || !drag) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (drag.kind === "zoom") {
    if (pointers.size < 2) return;
    // Scale by the change of the finger distance and keep the point between the fingers in place.
    const [a, b] = [...pointers.values()];
    const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1, midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
    const k0 = drag.k as number;
    const k = Math.max(0.1, Math.min(3, (k0 * distance) / (drag.distance as number)));
    view = { k, x: midX - (((drag.midX as number) - (drag.x as number)) * k) / k0, y: midY - (((drag.midY as number) - (drag.y as number)) * k) / k0 };
    return applyView();
  }
  // Small movements still count as a tap, which matters on touch screens.
  const dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
  if (!drag.moved && Math.hypot(dx, dy) > 7) { drag.moved = true; if (drag.kind === "board" || drag.kind === "cable") remember(); }
  if (!drag.moved) return;
  if (drag.kind === "board" && drag.board) {
    // Boards snap to a grid of 10 units.
    const b = drag.board;
    const x = Math.round(((drag.boardX as number) + dx / view.k) / 10) * 10, y = Math.round(((drag.boardY as number) + dy / view.k) / 10) * 10;
    if (x === b.x && y === b.y) return;
    moveBoards(() => { b.x = x; b.y = y; });
    const at = `translate(${b.x},${b.y})`;
    b.g?.setAttribute("transform", at); b.gs?.setAttribute("transform", at);
    drawWires(); applyState();
  } else if (drag.kind === "cable" && drag.course && current.wires[selectedWire]) {
    const to = { x: (e.clientX - view.x) / view.k, y: (e.clientY - view.y) / view.k };
    const points = (drag.part === "corner" ? moveCorner : movePiece)(drag.course, drag.index as number, to, angled);
    current.wires[selectedWire].via = points.slice(1, -1);
    drawWires(); applyState();
  } else if (drag.kind === "wire" && drag.from) {
    const to = { x: (e.clientX - view.x) / view.k, y: (e.clientY - view.y) / view.k };
    if (!rubber) rubber = el("path", { class: "wire rubber" }, $("l-wires"));
    rubber.setAttribute("d", wirePath(drag.from, to));
  } else if (drag.kind === "pan") {
    view.x = drag.viewX + dx; view.y = drag.viewY + dy; applyView();
  }
});

/** The pointer was lifted or cancelled: finishes the gesture, or treats it as a tap if it did not move. */
function pointerEnd(e: PointerEvent): void {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  const d = drag;
  if (!d) return;
  if (d.kind === "zoom") { if (pointers.size < 2) drag = null; return; }
  drag = null;
  removeRubber();
  if (d.kind === "button" && d.target) return send({ t: "set", ref: d.target.dataset.ref || "", value: 0 });
  if (d.kind === "board" && d.moved) { drawWires(); applyState(); return save(); }
  const cable = current.wires[selectedWire];
  if (d.kind === "cable" && d.course && cable) {
    if (d.moved && cable.via) {
      const course = courseOf(selectedWire);
      if (course) cable.via = simplify(course).slice(1, -1);
    } else if (d.part === "corner" && e.type !== "pointercancel") {
      remember();
      cable.via = dropCorner(d.course, d.index as number, angled).slice(1, -1);
    }
    drawWires(); applyState();
    return save();
  }
  if (e.type === "pointercancel") return;
  if (d.kind === "wire" && d.moved && d.target) {
    // A wire was pulled: connect if it was dropped on another pin.
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const dropPin = under ? under.closest<SVGElement>('[data-act="pin"]') : null;
    if (dropPin && dropPin.dataset.key && dropPin.dataset.key !== d.target.dataset.key) {
      selectedPin = null; selectedWire = -1;
      connect(d.target.dataset.key || "", dropPin.dataset.key);
      drawWires(); applyState();
    }
    return;
  }
  if (d.moved) return;
  if (d.act && d.target) return tap(d.act, d.target);
  if (selectedPin || selectedWire >= 0) clearSelection();
}
svg.addEventListener("pointerup", pointerEnd);
svg.addEventListener("pointercancel", pointerEnd);
svg.addEventListener("wheel", (e) => {
  // Zoom around the pointer.
  e.preventDefault();
  const k = Math.max(0.1, Math.min(3, view.k * Math.exp(-e.deltaY * 0.0015)));
  view = { k, x: e.clientX - ((e.clientX - view.x) * k) / view.k, y: e.clientY - ((e.clientY - view.y) * k) / view.k };
  applyView();
}, { passive: false });

// ---------------------------------------------------------------- operation by keyboard

/** All inputs of the bench, also those of hidden boards. */
export const inputs = (): Input[] => inputsOf(current.boards, layout);
/** Accepts the inputs on boards that are shown: only these get a key without being in use. */
const isShown = (boards: Board[]) => (input: Input): boolean => !boards.find((b) => b.ref === input.unit.split(".")[0])?.hidden;
/** Gives inputs that came onto the bench a key; all others keep theirs. */
function completeKeys(chosen = current.keys): void {
  const all = inputs(), { steps, programs, target, solution } = current.meta;
  const used = usedInputs({ boards: [], wires: current.wires.map((w) => [w.a.pin, w.b.pin]), steps, programs, target, solution }, all);
  current.keys = assignKeys(all, chosen, used, isShown(current.boards));
}
/**
 * Gives an input another key. If that key belongs to another input, the two change keys.
 * @param key the key as inputKeyOf names it, or "" for none
 */
export function setInputKey(id: string, key: string): void {
  const keys = current.keys, before = keys[id] || "";
  if (before === key) return;
  remember();
  const other = key ? Object.keys(keys).find((name) => keys[name] === key) : undefined;
  current.keys = { ...keys, ...(other ? { [other]: before } : {}), [id]: key };
  draw(); save();
}
/** Gives all inputs the keys they would have had from the start. */
export function resetInputKeys(): void { remember(); completeKeys({}); draw(); save(); }
/**
 * Operates the input that has this key.
 * @returns null if no input has it; otherwise the function that lets a push button go, which does nothing for other inputs
 */
export function pressInputKey(key: string, repeated = false): (() => void) | null {
  const id = key && Object.keys(current.keys).find((name) => current.keys[name] === key), input = id ? inputs().find((i) => i.id === id) : undefined;
  if (!input) return null;
  const ref = input.unit;
  if (input.kind === "button") {
    if (repeated) return () => { /* still held */ };
    send({ t: "set", ref, value: 1 });
    return () => send({ t: "set", ref, value: 0 });
  }
  if (!repeated || input.kind === "step") operate(input.act, ref, input.pin, input.bit);
  return () => { /* nothing to let go */ };
}
/** Zooms around the middle of the free area. */
export function zoom(factor: number): void {
  const area = freeArea(), x = area.x + area.w / 2, y = area.y + area.h / 2, k = Math.max(0.1, Math.min(3, view.k * factor));
  view = { k, x: x - ((x - view.x) * k) / view.k, y: y - ((y - view.y) * k) / view.k };
  applyView();
}
/** Shifts the picture of the bench, in pixels. */
export function pan(dx: number, dy: number): void { view = { ...view, x: view.x + dx, y: view.y + dy }; applyView(); }

// ---------------------------------------------------------------- export, import, saving

/** The support points of a wire as they are stored. */
const viaOf = (w: Wire): { via?: [number, number][] } => (w.via ? { via: w.via.map((p): [number, number] => [p.x, p.y]) } : {});
/** Reads stored support points; anything else than pairs of numbers counts as none. */
function readVia(via: unknown): { via?: Point[] } {
  if (!Array.isArray(via) || via.length > 200 || !via.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))) return {};
  return { via: via.map((p: number[]) => ({ x: p[0], y: p[1] })) };
}

/**
 * The bench as a setup that can be stored, shared and loaded again.
 * Besides the circuit it carries an editor section with board positions, wire colours, disabled wires,
 * switch positions and the view.
 */
export function exportBench(): Setup {
  // Positions of switches and analogue inputs, so that a loaded bench looks as it was left.
  const inputs: Record<string, number> = {};
  if (importedInputs) Object.assign(inputs, importedInputs);
  else if (state) for (const [ref, unit] of unitInfo) {
    const u = state.units[ref];
    if (!u) continue;
    if (STATEFUL_INPUTS.includes(unit.model) && u.Y) inputs[ref] = u.Y;
    if (unit.model === "DAC_COMPARATOR" && u.input !== undefined) inputs[ref] = u.input;
  }
  const positions: Record<string, [number, number]> = {};
  for (const b of current.boards) positions[b.ref] = [b.x, b.y];
  // Enabled wires go into the setup itself. Disabled ones are kept only in the editor section, so that
  // every other reader of the format sees exactly the circuit that conducts.
  const enabled = current.wires.filter((w) => !w.disabled);
  const editor: EditorData = { positions, wires: enabled.map((w) => ({ boards: [w.a.board, w.b.board], color: w.color, ...viaOf(w) })), inputs, view };
  const disabled = current.wires.flatMap((w, index) => (w.disabled
    ? [{ index, boards: [w.a.board, w.b.board] as [string, string], pins: [w.a.pin, w.b.pin] as [string, string], color: w.color, ...viaOf(w) }] : []));
  if (disabled.length) editor.disabledWires = disabled;
  // Always present, so that a bench on which everything is shown opens the same way.
  if (Object.keys(current.keys).length) editor.keys = current.keys;
  editor.hidden = current.boards.filter((b) => b.hidden).map((b) => b.ref);
  for (const listener of onExport) listener(editor);
  return {
    ...current.meta,
    format: "bitbench", version: 2,
    boards: current.boards.map((b) => ({ ref: b.ref, module: b.module })),
    wires: enabled.map((w) => [w.a.pin, w.b.pin]),
    params: current.params, editor,
  };
}

/**
 * Loads a setup onto the bench.
 * @param data a setup in the current format or in the German format of early development versions
 * @param options keep: used by undo and redo; the engine keeps its state and the view stays
 * @throws with a translated message if the setup cannot be used; the bench is then unchanged
 */
export async function importBench(data: Setup, options: LoadOptions = {}): Promise<void> {
  const { setup: d, dropped } = withoutMalformed(upgradeSetup(data));
  if (dropped.length) log.warn("left out, not in the right form:", dropped.join(", "));
  if (!d || !Array.isArray(d.boards)) throw new Error(tr("import.noSetup"));
  const editor: EditorData = d.editor || {};
  const refs = new Set<string>();
  for (const b of d.boards) {
    if (typeof b.ref !== "string" || !/^[A-Za-z0-9_]+$/.test(b.ref) || b.ref === "BUS" || b.ref in {} || refs.has(b.ref)) throw new Error(tr("import.badBoardName", String(b.ref)));
    refs.add(b.ref);
  }
  const problem = setupProblem(d);
  if (problem !== null) throw new Error(problem ? tr("import.badPin", problem) : tr("import.tooLarge"));
  await loadModules(d.boards.map((b) => String(b.module)));
  const next: Bench = { boards: [], wires: [], params: JSON.parse(JSON.stringify(d.params || {})), meta: {}, keys: {} };
  const { name, title, folder, sources, programs, steps, clock, code, task, solution, checkpoints, savepoints, layout: grid, target, breadboard } = d;
  next.meta = JSON.parse(JSON.stringify({ name, title, folder, sources, programs, steps, clock, code, task, solution, checkpoints, savepoints, layout: grid, target, breadboard }));

  // Boards: at their stored positions, otherwise side by side.
  let x = 0;
  const hidden = hiddenIn(d);
  for (const b of d.boards) {
    const at = (editor.positions || {})[b.ref] || [x, 0];
    next.boards.push({ ref: b.ref, module: b.module, x: Number(at[0]) || 0, y: Number(at[1]) || 0, ...(hidden.has(b.ref) ? { hidden: true } : {}) });
    x += layout(b.module).w + 90;
  }

  // A bus pin exists on every board. A wire end on the bus is drawn on the board at the other end of the
  // wire, or on the first board if both ends are bus pins.
  const first = next.boards.length ? next.boards[0].ref : "";
  const owner = (pin: string, other?: string): string => pin.startsWith("BUS.")
    ? (other && !other.startsWith("BUS.") ? other.split(".")[0] : first) : pin.split(".")[0];
  const validColor = /^#[0-9a-fA-F]{3,8}$/;
  const rows = d.wires || [], rowInfo = editor.wires || [];
  let count = 0;
  rows.forEach((row, rowIndex) => {
    if (!Array.isArray(row) || row.some((p) => typeof p !== "string")) throw new Error(tr("import.badWire", rowIndex + 1));
    const info = rowInfo[rowIndex], pairs = wirePairs(row);
    // The editor section applies only if it describes exactly this row: one plain wire per row.
    const exact = !!info && Array.isArray(info.boards) && row.length === 2 && pairs.length === 1 && rowInfo.length === rows.length
      && refs.has(info.boards[0]) && refs.has(info.boards[1]);
    // Wires of one row share a colour if there are several.
    for (const [a, b] of pairs) {
      next.wires.push({
        a: { pin: a, board: exact ? info.boards[0] : owner(a, b) }, b: { pin: b, board: exact ? info.boards[1] : owner(b, a) },
        color: exact && validColor.test(info.color) ? info.color : COLORS[(pairs.length > 1 ? rowIndex : count) % COLORS.length],
        ...(exact ? readVia(info.via) : {}),
      });
      count++;
    }
  });

  // Disabled wires return to their old place in the list.
  for (const w of [...(Array.isArray(editor.disabledWires) ? editor.disabledWires : [])].sort((p, q) => p.index - q.index)) {
    if (!w || !Array.isArray(w.pins) || !Array.isArray(w.boards) || w.pins.length !== 2 || !w.pins.every(isPinName)) continue;
    const wire: Wire = {
      a: { pin: w.pins[0], board: refs.has(w.boards[0]) ? w.boards[0] : owner(w.pins[0], w.pins[1]) },
      b: { pin: w.pins[1], board: refs.has(w.boards[1]) ? w.boards[1] : owner(w.pins[1], w.pins[0]) },
      color: validColor.test(w.color) ? w.color : COLORS[next.wires.length % COLORS.length], disabled: true, ...readVia(w.via),
    };
    next.wires.splice(Math.max(0, Math.min(next.wires.length, Number(w.index) || 0)), 0, wire);
  }

  // Keys of the inputs: the stored ones, and for the others those that suit what the setup works with.
  const all = inputsOf(next.boards, layout);
  next.keys = assignKeys(all, isKeyTable(editor.keys) ? editor.keys as Record<string, string> : {}, usedInputs(d, all), isShown(next.boards));

  // Everything was readable: make it the current bench.
  const previous = current;
  current = next;
  // A setup without stored positions, such as an example, is placed as its layout says, otherwise automatically.
  if (!editor.positions && !placeByLayout(d.layout) && shown().length > 2) placeAutomatically();
  selectedPin = null; selectedWire = -1;
  if (!options.keep) { inputsAfterLoad = importedInputs = editor.inputs || null; state = null; nets = {}; }
  // Only a bench that can be drawn is stored. Otherwise a broken one would come back with every visit.
  try { draw(); }
  catch (error) { current = previous; draw(); throw error; }
  loaded = true;
  const v = editor.view;
  if (options.keep) { /* the view stays */ }
  else if (v && isFinite(v.x) && isFinite(v.y) && v.k > 0.05 && v.k < 5) { view = { x: Number(v.x), y: Number(v.y), k: Number(v.k) }; applyView(); }
  else showAll();
  if (!options.keep) send({ t: "clear" });
  sendSetup();
  log.info("bench loaded:", next.meta.name || "(unnamed)", next.boards.length, "boards,", next.wires.length, "wires");
  for (const listener of onBench) listener(d, options);
}

/** Like importBench, but the previous bench can be brought back with undo. */
export async function loadFresh(data: Setup): Promise<void> {
  await replaceBench(data, exportBench());
}

/** Text that changes when circuit, test steps or savepoints do, but not with the language or the view. */
function fingerprint(s: Setup): string {
  const text = JSON.stringify([s.boards, s.wires, s.params, s.savepoints, s.target, s.breadboard, s.steps?.map((step) => ({ ...step, text: undefined }))]);
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  return text.length + ":" + hash;
}

/** Keeps a bench for recoverBench, whatever is in it. */
export function keepBench(setup: Setup): void {
  try { localStorage.setItem(KEPT_STORE, JSON.stringify(setup)); } catch { /* storage full or blocked */ }
}

/**
 * Loads a setup in place of another bench, which undo brings back. If that one holds work of the user, it is
 * kept beyond a reload as well: a link must not cost anybody their circuit.
 * @returns true if the former bench was kept
 */
export async function replaceBench(data: Setup, before: Setup): Promise<boolean> {
  const text = JSON.stringify(before);
  await importBench(data);
  history.push(text); future.length = 0; updateHistoryButtons();
  let mark: string | null = null;
  try { mark = localStorage.getItem(LOADED_STORE); } catch { /* storage blocked */ }
  const own = fingerprint(before) !== mark && !!(before.wires?.length || (before.boards?.length ?? 0) > 1 || before.savepoints?.length);
  if (own) keepBench(before);
  try { localStorage.setItem(LOADED_STORE, fingerprint(exportBench())); } catch { /* storage full or blocked */ }
  return own;
}

/** The bench that recoverBench would bring back, or null. */
export function keptBench(): Setup | null {
  try { return JSON.parse(localStorage.getItem(KEPT_STORE) || "null") as Setup | null; } catch { return null; }
}

/** Brings back the last bench of the user's own that a link, an example or a file replaced. */
export async function recoverBench(): Promise<void> {
  const kept = keptBench();
  if (!kept) return;
  try { await loadFresh(kept); notify(tr("file.recovered")); }
  catch (error) { log.warn("kept bench unusable", error); notify(tr("import.failed", errorText(error))); }
}

/** Nothing is saved before the first load; otherwise the empty bench at start would overwrite the saved one. */
let loaded = false;
/** Stores the bench in the browser so that it is there again after a reload. */
export function save(): void {
  if (!loaded) return;
  try { localStorage.setItem(STORE, JSON.stringify(exportBench())); storageFailed = false; }
  catch (error) {
    // Said once: after a reload the work would be gone.
    if (!storageFailed) { storageFailed = true; log.warn("bench not stored", error); notify(tr("status.notStored")); }
  }
}
let storageFailed = false;
window.addEventListener("pagehide", save);

/** The bench stored by an earlier visit, or null. */
export function savedBench(): Setup | null {
  try { return JSON.parse(localStorage.getItem(STORE) || "null") as Setup | null; } catch { return null; }
}

/** Offers the bench as a JSON file for download. */
export function exportFile(): void {
  const data = exportBench();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
  a.download = fileName(data.name, ".json");
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Loads a bench from a JSON file chosen by the user and reports success or failure in the status line. */
export async function importFile(file: File): Promise<void> {
  try { await loadFresh(JSON.parse(await file.text()) as Setup); notify(tr("import.loaded", file.name)); }
  catch (error) { log.warn("import failed", error); notify(tr("import.failed", errorText(error))); }
}

// ---------------------------------------------------------------- the bench as a link

/**
 * Builds an address that contains the whole bench after the "#", so nothing is sent to a server.
 * The data is compressed ("#z=") where the browser can do that, otherwise plain ("#j=").
 */
export async function createLink(asTask = false, at?: Savepoint): Promise<string> {
  const data = exportBench();
  if (data.editor) delete data.editor.view;
  // An exercise carries boards, test steps and the target table, but no wires on the bench: the wiring is the task.
  // The hints need the solution, so it travels along in a part of its own.
  if (asTask) { if (data.wires?.length) data.solution = data.wires; data.wires = []; data.task = true; if (data.editor) { data.editor.wires = []; delete data.editor.disabledWires; } }
  // Saved states can be large; a link carries the circuit only.
  delete data.savepoints;
  // ... except for a link to one state.
  if (at) { data.savepoints = [at]; data.atSavepoint = true; }
  const raw = new TextEncoder().encode(JSON.stringify(data));
  const base = location.href.split("#")[0];
  if (typeof CompressionStream === "function") return base + "#z=" + toBase64Url(await deflate(raw));
  return base + "#j=" + toBase64Url(raw);
}
/**
 * Reads a bench from the address of the page.
 * @returns the setup, or null if the address carries none
 * @throws if the data after the "#" cannot be decoded
 */
export async function readLink(): Promise<Setup | null> {
  const hash = location.hash;
  if (!/^#[zj]=/.test(hash)) return null;
  let bytes = fromBase64Url(hash.slice(3));
  if (hash[1] === "z") bytes = await inflate(bytes);
  return JSON.parse(new TextDecoder().decode(bytes)) as Setup;
}

/** At start: brings the undo and redo buttons into their initial state. */
export function start(): void {
  updateHistoryButtons();
  // Without a catalog no module has reached the engine. This message makes it load all the same.
  send({ t: "logLevel", level: levelOf("engine") }, true);
}
