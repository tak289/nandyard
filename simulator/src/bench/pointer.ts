/** Mouse and finger on the bench: pan, zoom, move boards and cables, pull wires, tap. */
import { dropCorner, moveCorner, movePiece } from "../cables";
import { $, el } from "../dom";
import { simplify } from "../route";
import { fits, gridPoint, withPlace } from "../own";
import type { Board, ModuleDef, Point } from "../types";
import { putValue } from "./circuit";
import { angled, courseOf, holdCourses, moveBoards, position } from "./courses";
import { draw, showWires } from "./draw";
import { changeOwn, clearSelection, connect } from "./editing";
import { remember } from "./loading";
import { layout, moduleDef } from "./modules";
import { tap } from "./operating";
import { board, current, select, selectedPin, selectedWire, view, wireEnd } from "./state";
import { save } from "./storage";
import { moveView, zoomAt } from "./view";
import { wirePath } from "./wiring";

/** What the pointer is doing between press and release. */
interface Drag {
  kind: "pan" | "zoom" | "board" | "wire" | "button" | "cable" | "part";
  /** The action and element under the pointer at the start, if any. */
  act: string | null; target: SVGElement | null;
  startX: number; startY: number; moved: boolean; viewX: number; viewY: number;
  /** Moving a board: the board and where it started. */
  board?: Board; boardX?: number; boardY?: number;
  /** Moving a cable: its course at the start, which part of it moves, and the piece or corner. */
  course?: Point[]; part?: string; index?: number;
  /** Moving a part of a board that is being built: the board as it was, and the place of the part on it. */
  def?: ModuleDef; partX?: number; partY?: number;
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
    if (drag && drag.kind === "button" && drag.target) putValue(drag.target.dataset.ref || "", 0);
    holdCourses(false);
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
  if (target && act === "part") {
    const b = board(target.dataset.ref || ""), index = Number(target.dataset.index);
    if (b) { const group = layout(b.module).groups[index]; drag.kind = "part"; drag.board = b; drag.index = index; drag.def = moduleDef(b.module); drag.partX = group.x; drag.partY = group.y; }
  }
  if (target && act === "pin") { drag.kind = "wire"; drag.from = position(wireEnd(target.dataset.key || "")); }
  if (target && (act === "corner" || act === "piece")) {
    const course = courseOf(selectedWire);
    if (course) { drag.kind = "cable"; drag.course = course; drag.part = act; drag.index = Number(target.dataset.index); }
  }
  // A push button is pressed for as long as the pointer is down.
  if (target && act === "button") { drag.kind = "button"; putValue(target.dataset.ref || "", 1); }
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
    return moveView({ k, x: midX - (((drag.midX as number) - (drag.x as number)) * k) / k0, y: midY - (((drag.midY as number) - (drag.y as number)) * k) / k0 });
  }
  // Small movements still count as a tap, which matters on touch screens.
  const dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
  if (!drag.moved && Math.hypot(dx, dy) > 7) { drag.moved = true; if (drag.kind === "board" || drag.kind === "cable" || drag.kind === "part") remember(); holdCourses(drag.kind === "board" || drag.kind === "part"); }
  if (!drag.moved) return;
  if (drag.kind === "board" && drag.board) {
    // Boards snap to a grid of 10 units.
    const b = drag.board;
    const x = Math.round(((drag.boardX as number) + dx / view.k) / 10) * 10, y = Math.round(((drag.boardY as number) + dy / view.k) / 10) * 10;
    if (x === b.x && y === b.y) return;
    moveBoards(() => { b.x = x; b.y = y; });
    const at = `translate(${b.x},${b.y})`;
    b.g?.setAttribute("transform", at); b.gs?.setAttribute("transform", at);
    showWires();
  } else if (drag.kind === "part" && drag.board && drag.def) {
    // A part only goes where it covers no other; until then it waits at the last free place.
    const at = gridPoint((drag.partX as number) + dx / view.k, (drag.partY as number) + dy / view.k), index = drag.index as number;
    const now = moduleDef(drag.board.module).groups[index].at || [0, 0], next = withPlace(drag.def, index, at);
    if ((at[0] === now[0] && at[1] === now[1]) || !fits(next, index)) return;
    moveBoards(() => changeOwn(next));
    draw();
  } else if (drag.kind === "cable" && drag.course && current.wires[selectedWire]) {
    const to = { x: (e.clientX - view.x) / view.k, y: (e.clientY - view.y) / view.k };
    const points = (drag.part === "corner" ? moveCorner : movePiece)(drag.course, drag.index as number, to, angled);
    current.wires[selectedWire].via = points.slice(1, -1);
    showWires();
  } else if (drag.kind === "wire" && drag.from) {
    const to = { x: (e.clientX - view.x) / view.k, y: (e.clientY - view.y) / view.k };
    if (!rubber) rubber = el("path", { class: "wire rubber" }, $("l-wires"));
    rubber.setAttribute("d", wirePath(drag.from, to));
  } else if (drag.kind === "pan") {
    moveView({ ...view, x: drag.viewX + dx, y: drag.viewY + dy });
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
  holdCourses(false);
  removeRubber();
  if (d.kind === "button" && d.target) return putValue(d.target.dataset.ref || "", 0);
  if (d.kind === "part" && d.moved) { showWires(); return save(); }
  if (d.kind === "board" && d.moved) { showWires(); return save(); }
  const cable = current.wires[selectedWire];
  if (d.kind === "cable" && d.course && cable) {
    if (d.moved && cable.via) {
      const course = courseOf(selectedWire);
      if (course) cable.via = simplify(course).slice(1, -1);
    } else if (d.part === "corner" && e.type !== "pointercancel") {
      remember();
      cable.via = dropCorner(d.course, d.index as number, angled).slice(1, -1);
    }
    showWires();
    return save();
  }
  if (e.type === "pointercancel") return;
  if (d.kind === "wire" && d.moved && d.target) {
    // A wire was pulled: connect if it was dropped on another pin.
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const dropPin = under ? under.closest<SVGElement>('[data-act="pin"]') : null;
    if (dropPin && dropPin.dataset.key && dropPin.dataset.key !== d.target.dataset.key) {
      select(null);
      connect(d.target.dataset.key || "", dropPin.dataset.key);
      showWires();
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
  e.preventDefault();
  zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
}, { passive: false });
