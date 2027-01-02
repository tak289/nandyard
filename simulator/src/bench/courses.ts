/** Where the cables run: the ends of the wires, their courses, and the way of the bus cable. */
import { follow } from "../cables";
import { layCables, type LaneEnd } from "../lanes";
import { logger } from "../log";
import type { Board, Pin, Point, Wire, WireEnd } from "../types";
import { layout, layoutVersion } from "./modules";
import { board, current, shown } from "./state";

const log = logger("bench");

/** Position of a wire end on the bench, or null if it is not to be seen: no such board or pin, or a hidden board. */
export const position = (end: WireEnd): Point | null => (board(end.board)?.hidden ? null : place(end));
/** Position of a wire end, also on a hidden board; null if the board or pin does not exist. */
export function place(end: WireEnd): Point | null {
  const b = board(end.board);
  if (!b) return null;
  const L = layout(b.module);
  const pin = end.pin.startsWith("BUS.") ? L.bus[end.pin] : L.pins[end.pin.slice(b.ref.length + 1)];
  return pin ? { x: b.x + pin.x, y: b.y + pin.y } : null;
}

/** Number of wires with an end that lies on no pin (used by the tests). */
export function looseWires(): number { return current.wires.filter((w) => !place(w.a) || !place(w.b)).length; }

/** The kind of pin a wire end is plugged into, which decides on which side the cable leaves it. */
export function pinKind(end: WireEnd): Pin["kind"] {
  const L = layout((board(end.board) as Board).module);
  return (end.pin.startsWith("BUS.") ? L.bus[end.pin] : L.pins[end.pin.slice(end.board.length + 1)]).kind;
}

const CABLES = "bitbench.cables";
/** The reader's choice for every circuit that does not ask for one kind of cables itself. */
const chosen = (): boolean => { try { return localStorage.getItem(CABLES) !== "curved"; } catch { return true; } };
/** True: cables run along right angles; false: they hang in curves. */
export let angled = chosen();
/** Lays the cables of a bench that was just loaded as it asks for, otherwise as the reader has chosen. */
export function followBench(): void { const { cables } = current.meta; angled = cables ? cables === "angled" : chosen(); }
/** Remembers the choice between right-angled and hanging cables, also for a circuit that asked for one of them. */
export function setAngled(on: boolean): void {
  angled = on;
  if (current.meta.cables) current.meta.cables = on ? "angled" : "hanging";
  try { localStorage.setItem(CABLES, on ? "angled" : "curved"); } catch { /* storage blocked */ }
}
/** Courses chosen by Nandyard, for the wires in the order of the list, and what they were computed for. */
let courses: (Point[] | null)[] = [], coursesFor = "";
/** True while a board is being moved: the cables only stretch then, and are laid again when it is dropped. */
let held = false;
export function holdCourses(on: boolean): void { held = on; }

/** Computes the courses of all cables without support points of their own, if anything has changed. */
export function updateCourses(): void {
  const key = layoutVersion + "|" + current.boards.map((b) => [b.ref, b.module, b.x, b.y, b.hidden ? "hidden" : ""].join()).join(";") + "|" + current.wires.map((w) => (w.via ? "" : w.a.board + w.a.pin + "=" + w.b.board + w.b.pin)).join();
  if (key === coursesFor) return;
  if (held) return;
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
export function moveBoards(move: () => void): void {
  const ends = (w: Wire): [Point, Point] | null => { const a = place(w.a), b = place(w.b); return a && b ? [a, b] : null; };
  const before = current.wires.map(ends), chosen = courses;
  move();
  current.wires.forEach((w, i) => {
    const old = before[i], now = ends(w);
    if (!old || !now) return;
    if (w.via) w.via = follow(w.via, old, now);
    else if (chosen[i]) chosen[i] = follow(chosen[i], old, now);
  });
}

/**
 * The boards in the order in which the bus cable connects them: row by row as they lie on the bench, every
 * second row from right to left, so that the cable never crosses the whole bench.
 */
export function busChain(): Board[] {
  // A board without a bus strip has nothing to plug the cable into.
  const byHeight = shown().filter((b) => layout(b.module).def.strip !== false).sort((p, q) => p.y - q.y || p.x - q.x);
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
 * The straight bus in the middle, for a setup whose layout has a left and a right column of boards, such as
 * the breadboard computer. It is used as long as the two columns still lie apart; otherwise the bus cable
 * runs from board to board.
 * @returns the position of the bus and, per board, where its cable starts (x is null for a board that sits
 *          on the bus itself), or null if the bench has no such layout
 */
export function busSpine(): { x: number; taps: { x: number | null; y: number }[] } | null {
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
  const taps = shown().filter((b) => layout(b.module).def.strip !== false).map((b) => {
    const L = layout(b.module), y = b.y + L.h - 30;
    if (b.x + L.w + 7 < x - 22) return { x: b.x + L.w + 7, y };
    if (b.x - 7 > x + 22) return { x: b.x - 7, y };
    return { x: null, y };
  });
  return { x, taps };
}
