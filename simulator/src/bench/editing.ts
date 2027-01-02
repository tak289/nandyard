/** Changing the bench: boards, wires, their selection and courses, hidden boards, hints, keys of the inputs. */
import { tr } from "../i18n";
import { logger } from "../log";
import { baseRef, suppliedWires, wireColor } from "../setup";
import type { ModuleDef, Point, WireEnd } from "../types";
import { sendSetup } from "./circuit";
import * as courses from "./courses";
import { draw, showWires } from "./draw";
import { completeKeys } from "./inputs";
import { notify } from "./levels";
import { remember } from "./loading";
import { layout, loadModules, moduleDef, useOwn } from "./modules";
import { placeAutomatically, reveal } from "./placing";
import { board, current, select, selectedPin, selectedWire, shown, wireEnd } from "./state";
import { save } from "./storage";
import { bringIntoView, showAll } from "./view";
import { hintKeys, hintWire, markHint } from "./wiring";

const log = logger("bench");

// ---------------------------------------------------------------- boards

/** A free reference for a new board: its usual name (see setup.ts), with _2, _3, ... if it is taken. */
function newRef(module: string): string {
  const base = baseRef(module);
  let ref = base, n = 1;
  while (board(ref)) ref = base + "_" + ++n;
  return ref;
}

/** Puts a new board of the given module to the right of all others, with the wires it brings along. */
export async function addBoard(module: string): Promise<void> {
  await loadModules([module]);
  remember();
  let x = 0;
  for (const b of shown()) x = Math.max(x, b.x + layout(b.module).w + 90);
  const ref = newRef(module);
  current.boards.push({ ref, module, x, y: 0 });
  plugSupplied(moduleDef(module), ref);
  log.info("board added", module);
  draw(); showAll(); sendSetup();
}

/** Puts another version of a board built by the user in place of the present one, without drawing. */
export function changeOwn(def: ModuleDef): void {
  const others = (current.meta.modules || []).filter((known) => known.id !== def.id);
  current.meta.modules = [...others, def];
  useOwn([def]);
}

/** Puts a board built by the user on the bench, with the wires it brings along. */
export function addOwn(def: ModuleDef): string {
  // The bench keeps the wires, not the board: they may be changed there.
  const { wires, ...bare } = def;
  remember();
  changeOwn(bare);
  let x = 0;
  for (const b of shown()) x = Math.max(x, b.x + layout(b.module).w + 90);
  const ref = newRef(def.id);
  current.boards.push({ ref, module: def.id, x, y: 0 });
  plugSupplied({ ...bare, wires }, ref);
  log.info("own board added", def.id);
  draw(); showAll(); sendSetup();
  return ref;
}

/** Plugs the wires that a new board brings along. */
function plugSupplied(def: ModuleDef, ref: string): void {
  for (const [a, b] of suppliedWires(def, ref)) current.wires.push({ a: { board: ref, pin: a }, b: { board: ref, pin: b }, color: wireColor(current.wires.length) });
}

/**
 * Changes a board built by the user, as one step that can be undone. Wires to pins that are gone are pulled out.
 */
export function rebuildOwn(def: ModuleDef): void {
  remember();
  changeOwn(def);
  const boards = current.boards.filter((b) => b.module === def.id).map((b) => b.ref), pins = layout(def.id).pins;
  const gone = (end: WireEnd): boolean => boards.includes(end.board) && (end.pin.startsWith("BUS.") ? def.strip === false : !pins[end.pin.slice(end.board.length + 1)]);
  current.wires = current.wires.filter((w) => !gone(w.a) && !gone(w.b));
  select(null);
  draw(); sendSetup();
}

/** Removes a board together with its wires and parameters. */
export function removeBoard(ref: string): void {
  remember();
  current.boards = current.boards.filter((b) => b.ref !== ref);
  current.wires = current.wires.filter((w) => w.a.board !== ref && w.b.board !== ref);
  for (const key in current.params) if (key.startsWith(ref + ".")) delete current.params[key];
  select(null);
  log.info("board removed", ref);
  draw(); sendSetup();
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
 * Hides a board or shows it again. Only the picture changes: the board stays in the circuit, and the engine is
 * not told, so clock and levels go on undisturbed.
 */
export function setHidden(ref: string, hidden: boolean): void {
  const b = board(ref);
  if (!b || !!b.hidden === hidden) return;
  remember();
  if (hidden) {
    b.hidden = true;
    if (selectedPin && wireEnd(selectedPin).board === ref) select(null, selectedWire);
    notify(tr("boards.hidden", ref, tr("toolbar.boards")));
  } else {
    reveal([ref]);
    const L = layout(b.module);
    bringIntoView([{ x: b.x, y: b.y }, { x: b.x + L.w, y: b.y + L.h }]);
  }
  log.info(hidden ? "board hidden" : "board shown", ref);
  draw(); save();
}

// ---------------------------------------------------------------- wires

/**
 * Plugs several wires at once, as one step that can be undone.
 * @param pairs pins to connect; pairs that are already wired are skipped
 * @returns the number of wires added
 */
export function addWires(pairs: [string, string][]): number {
  // A bus pin exists on every board; the wire is drawn from the board at its other end.
  const end = (pin: string, other: string): WireEnd => ({ board: (pin.startsWith("BUS.") ? other : pin).split(".")[0], pin });
  const fresh = pairs.filter(([p, q]) => p !== q && !current.wires.some((w) => (w.a.pin === p && w.b.pin === q) || (w.a.pin === q && w.b.pin === p)));
  if (!fresh.length) return 0;
  remember();
  for (const [p, q] of fresh) current.wires.push({ a: end(p, q), b: end(q, p), color: wireColor(current.wires.length) });
  // What was wired should be seen.
  reveal(fresh.flatMap(([p, q]) => [end(p, q).board, end(q, p).board]));
  log.info("wires added", fresh.length);
  draw(); sendSetup();
  return fresh.length;
}

/** Plugs a wire between two pins, unless they are the same pin or already connected by a wire. */
export function connect(key1: string, key2: string): void {
  const a = wireEnd(key1), b = wireEnd(key2);
  if (a.pin === b.pin) return notify(tr("wire.sameNet"));
  const exists = current.wires.some((w) => (w.a.pin === a.pin && w.b.pin === b.pin && w.a.board === a.board && w.b.board === b.board)
    || (w.a.pin === b.pin && w.b.pin === a.pin && w.a.board === b.board && w.b.board === a.board));
  if (exists) return notify(tr("wire.exists"));
  remember();
  current.wires.push({ a, b, color: wireColor(current.wires.length) });
  log.debug("wire", a.pin, b.pin);
  sendSetup();
}

/** A pin was tapped: the first tap selects it, a tap on another pin connects the two, a second tap deselects. */
export function tapPin(key: string): void {
  const first = selectedPin;
  select(!first ? key : null);
  if (first && first !== key) connect(first, key);
  showWires();
}

/** Removes a wire, by default the selected one. */
export function removeWire(index = selectedWire): void {
  if (index < 0 || index >= current.wires.length) return;
  remember();
  current.wires.splice(index, 1);
  select(selectedPin);
  sendSetup(); showWires();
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
  sendSetup(); showWires();
}

/** Disables exactly the given wires (pairs of pins) and enables all others, as part of going to a state. */
export function setDisabledWires(pairs: [string, string][]): void {
  const off = new Set(pairs.map((pair) => [...pair].sort().join("=")));
  let changed = false;
  for (const w of current.wires) {
    const disabled = off.has([w.a.pin, w.b.pin].sort().join("="));
    if (!!w.disabled !== disabled) { w.disabled = disabled; changed = true; }
  }
  if (changed) { showWires(); sendSetup(); }
}

/** Enables or disables all wires at once. */
export function setAllWires(on: boolean): void {
  if (!current.wires.some((w) => !w.disabled !== on)) return;
  remember();
  for (const wire of current.wires) { if (on) delete wire.disabled; else wire.disabled = true; }
  sendSetup(); showWires();
}

/** Selects a wire, for example from the wire list; -1 or the selected wire again clears the selection. */
export function selectWire(index: number): void {
  select(null, index >= 0 && index < current.wires.length && index !== selectedWire ? index : -1);
  showWires();
}
export const selectedWireIndex = (): number => selectedWire;
/** Nothing is selected any more. */
export function clearSelection(): void { select(null); showWires(); }

/** Switches between right-angled and hanging cables. */
export function setAngled(on: boolean): void { courses.setAngled(on); showWires(); }

/** Gives the selected wire back to Nandyard: its support points are removed. */
export function resetCourse(): void {
  const wire = current.wires[selectedWire];
  if (!wire || !wire.via) return;
  remember();
  delete wire.via;
  showWires(); save();
}

// ---------------------------------------------------------------- hints

/**
 * Highlights pins and a wire for a hint and moves the picture if they are out of sight.
 * @param pins one pin, or two that belong together; a bus pin is shown on the board of the other one
 * @param wire index of a wire, -1 for none
 */
export function showHint(pins: string[], wire = -1): void {
  if (!pins.length && !hintKeys.length && wire < 0 && hintWire < 0) return;
  const home = pins.find((pin) => !pin.startsWith("BUS."))?.split(".")[0] ?? (shown()[0] ?? current.boards[0])?.ref;
  const keys = pins.map((pin) => (pin.startsWith("BUS.") ? home : pin.split(".")[0]) + "|" + pin);
  markHint(keys, wire);
  const ends = wire >= 0 && current.wires[wire] ? [current.wires[wire].a.board, current.wires[wire].b.board] : [];
  if (reveal([...hintKeys.map((key) => wireEnd(key).board), ...ends])) { draw(); save(); }
  const points = hintKeys.map((key) => courses.position(wireEnd(key))).filter((p): p is Point => !!p);
  if (points.length) bringIntoView(points);
  showWires();
}

// ---------------------------------------------------------------- keys of the inputs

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
