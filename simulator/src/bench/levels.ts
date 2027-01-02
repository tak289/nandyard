/** Shows the state of the circuit in the drawing and in the status line. */
import { $ } from "../dom";
import { tr, trEngine } from "../i18n";
import { Changes, Marks } from "../marks";
import type { BusRole, UnitState } from "../types";
import { busBadges, busMarkers, busTracks, pinElements, unitUpdaters } from "./boards";
import { engine } from "./connection";
import { expected } from "./inputs";
import { current, nets, onSelection, pinOf, selectedPin, selectedWire, state } from "./state";
import { hintKeys, hintWire, ribbonLabels, ribbonLines, wireElements } from "./wiring";

/** What pins, wires, bus lines and bus badges show as classes; only what has changed is touched. */
const PINS = new Marks("high", "selected", "same-net", "conflict", "hint"), WIRES = new Marks("high", "hint", "same-net"), LINES = new Marks("high", "driven"),
  ROLES = new Marks("drive", "listen", "idle"), DRIVEN = new Marks("driven"), MARKERS = new Marks("drive");
const units = new Changes<(unit: UnitState | undefined) => void>(), labels = new Changes<SVGElement>();
const BUS_BADGE_TEXT: Record<BusRole, string> = { drive: "→ BUS", listen: "← BUS", idle: "BUS" };

/**
 * Shows the engine state and the selection in the drawing: levels of pins and wires, the net of the
 * selected pin, conflicts, and the pictures of all units.
 */
export function applyState(): void {
  const s = state;
  const selectedNet = selectedPin ? nets[pinOf(selectedPin)] : undefined;
  const fighting = new Set(s?.conflicts.flat());
  for (const [key, circle] of pinElements) {
    const pin = pinOf(key);
    PINS.set(circle, !!(s && s.levels[pin]), key === selectedPin, selectedNet !== undefined && nets[pin] === selectedNet && key !== selectedPin,
      fighting.has(pin), hintKeys.includes(key));
  }
  current.wires.forEach((wire, i) => {
    const element = wireElements[i];
    if (!element) return;
    WIRES.set(element, !wire.disabled && !!(s && s.levels[wire.a.pin]), i === hintWire, !wire.disabled && selectedNet !== undefined && nets[wire.a.pin] === selectedNet);
  });
  for (const ref of unitUpdaters.keys()) showUnit(ref);
  applyBus();
  for (const listener of onSelection) listener();
  showStatus();
}

/** Shows one unit: what the engine says about it, or what it will be while the engine is starting. */
export function showUnit(ref: string): void {
  const update = unitUpdaters.get(ref), unit = state ? state.units[ref] : expected(ref);
  if (update && units.differs(update, unit)) update(unit);
}

/**
 * Shows the use of the bus: a badge on every unit on the data lines (drives, listens, inactive), an arrow at
 * every bus pin that a board drives, the level of every line on the bus cables and the value on B0 to B7.
 */
function applyBus(): void {
  const s = state, activity = s && s.bus ? s.bus : { units: {}, lines: {} };
  for (const [ref, badge] of busBadges) {
    const role = activity.units[ref];
    if (ROLES.set(badge.group, role === "drive", role === "listen", role === "idle") && role) { badge.text.textContent = BUS_BADGE_TEXT[role]; badge.title.textContent = tr("bus." + role); }
  }
  for (const [key, marker] of busMarkers) {
    const [board, line] = key.split("|");
    MARKERS.set(marker, (activity.lines[line] || []).some((ref) => ref.startsWith(board + ".")));
  }
  for (const { element, line } of [...ribbonLines, ...busTracks]) {
    LINES.set(element, !!(s && s.levels["BUS." + line]), !!activity.lines[line]);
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
    if (!labels.differs(label.group, [drivers.size ? hex : "", ...drivers])) continue;
    DRIVEN.set(label.group, drivers.size > 0);
    label.text.textContent = drivers.size ? hex : "– –";
    label.title.textContent = drivers.size ? `B = 0x${hex} = ${value} · ${[...drivers].join(", ")} ${tr("bus.drive")}` : tr("bus.free");
  }
}

/** Writes a text only if it differs: a screen reader announces every change. */
function write(id: string, text: string): void { const field = $(id); if (field.textContent !== text) field.textContent = text; }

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
  const problem = engine.problem, starting = !engine.ready && !problem;
  if (starting) parts.push(tr("status.loadingEngine"));
  if (s && s.error) { warn = true; parts.push(tr("status.error", trEngine(s.error))); }
  if (s && s.conflicts.length) { warn = true; parts.push(tr("status.conflict", s.conflicts.map((pins) => pins.join(tr("engine.against"))).join("; "))); }
  if (s && s.oscillating) { warn = true; parts.push(tr("status.oscillates")); }
  if (problem) { warn = true; parts.push(problem.lost ? tr("status.engineFailed", problem.text ? trEngine(problem.text) : tr("status.unknownError")) : trEngine(problem.text)); }
  if (notice) parts.push(notice);
  // Only news are read out; levels and selection would speak with every beat of the clock.
  write("status-news", parts.join("   "));
  if (!parts.length) {
    const wire = current.wires[selectedWire];
    if (selectedPin) parts.push(tr("status.pinSelected", pinOf(selectedPin), s && s.levels[pinOf(selectedPin)] ? "1" : "0"));
    else if (wire) parts.push(tr("status.wireSelected", wire.a.pin, wire.b.pin));
    else parts.push(tr("status.hint"));
  }
  write("status-text", parts.join("   "));
  $("status").classList.toggle("warn", warn);
  $("status").classList.toggle("loading", starting);
}
