/** Shows the state of the circuit in the drawing and in the status line. */
import { $ } from "../dom";
import { tr, trEngine } from "../i18n";
import type { BusRole } from "../types";
import { busBadges, busMarkers, busTracks, pinElements, unitUpdaters } from "./boards";
import { engine } from "./connection";
import { expected } from "./inputs";
import { current, nets, onSelection, pinOf, selectedPin, selectedWire, state } from "./state";
import { hintKeys, hintWire, ribbonLabels, ribbonLines, wireElements } from "./wiring";

const BUS_ROLES: BusRole[] = ["drive", "listen", "idle"];
const BUS_BADGE_TEXT: Record<BusRole, string> = { drive: "→ BUS", listen: "← BUS", idle: "BUS" };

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
  const problem = engine.problem, starting = !engine.ready && !problem;
  if (starting) parts.push(tr("status.loadingEngine"));
  if (s && s.error) { warn = true; parts.push(tr("status.error", trEngine(s.error))); }
  if (s && s.conflicts.length) { warn = true; parts.push(tr("status.conflict", s.conflicts.map(trEngine).join("; "))); }
  if (s && s.oscillating) { warn = true; parts.push(tr("status.oscillates")); }
  if (problem) { warn = true; parts.push(problem.lost ? tr("status.engineFailed", problem.text ? trEngine(problem.text) : tr("status.unknownError")) : trEngine(problem.text)); }
  if (notice) parts.push(notice);
  if (!parts.length) {
    const wire = current.wires[selectedWire];
    if (selectedPin) parts.push(tr("status.pinSelected", pinOf(selectedPin), s && s.levels[pinOf(selectedPin)] ? "1" : "0"));
    else if (wire) parts.push(tr("status.wireSelected", wire.a.pin, wire.b.pin));
    else parts.push(tr("status.hint"));
  }
  $("status-text").textContent = parts.join("   ");
  $("status").classList.toggle("warn", warn);
  $("status").classList.toggle("loading", starting);
}
