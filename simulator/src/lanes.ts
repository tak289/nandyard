/**
 * Where cables may run on the bench: the lanes between the columns of parts, between the groups and between
 * the boards. Turns boards and wires into a scene for the router. Uses no browser API.
 */
import { BUS_H, GAP, GROUP_TITLE, GROUP_W, HEADER } from "./layout.ts";
import { route, type Block, type RouteEnd, type RouteWire, type Side } from "./route.ts";
import type { Layout, Pin, Point } from "./types.ts";

/** A board at its place. */
export interface PlacedBoard { x: number; y: number; layout: Layout }
/** An end of a wire on the bench, with the kind of its pin. */
export interface LaneEnd { x: number; y: number; kind: Pin["kind"] }

/** Distance between neighbouring lanes on a board and outside, and the room that every row of pins keeps free. */
const LANE = 5.5, WIDE_LANE = 8, CLEAR = 9;
/** Width of the strip around every board in which cables may run, and the price of crossing parts and texts. */
const OUTSIDE = 100, OVER_PARTS = 9, OVER_TEXT = 1.5;

/** Lanes that fill a strip evenly, centred. */
function fill(from: number, to: number, list: number[], pitch = LANE): void {
  const count = Math.floor((to - from) / pitch);
  if (count < 0) return;
  const start = (from + to) / 2 - (count * pitch) / 2;
  for (let k = 0; k <= count; k++) list.push(Math.round((start + k * pitch) * 2) / 2);
}
/** Keeps lanes of different boards from lying closer together than cables are wide. */
function thin(list: number[]): number[] {
  const out: number[] = [];
  for (const v of [...list].sort((p, q) => p - q)) if (!out.length || v - out[out.length - 1] >= LANE - 1.5) out.push(v);
  return out;
}

/** Side on which a cable leaves a pin: inputs are open to the left, outputs to the right, bus pins upwards. */
const SIDE: Record<Pin["kind"], Side> = { in: "left", out: "right", bus: "up" };

/**
 * Lays all wires of a bench along right angles.
 * @param wires both ends and the net; ends of one net may share a lane
 * @returns support points for every wire
 */
export function layCables(boards: PlacedBoard[], wires: { a: LaneEnd; b: LaneEnd; net: string | number }[], extra: Block[] = []): Point[][] {
  const xs: number[] = [], ys: number[] = [], blocks: Block[] = [...extra];
  for (const { x, y, layout } of boards) {
    const columns = [...new Set(layout.groups.map((g) => g.x))].sort((p, q) => p - q);
    // Vertical lanes: outside the board, and between the pins of neighbouring columns.
    fill(x - OUTSIDE, x - 8, xs, WIDE_LANE);
    let left = x + 2;
    for (const column of columns) {
      fill(left, x + column + 20 - CLEAR, xs);
      left = x + column + GROUP_W - 20 + CLEAR;
    }
    fill(left, x + layout.w - 4, xs);
    fill(x + layout.w + 8, x + layout.w + OUTSIDE, xs, WIDE_LANE);
    // Horizontal lanes: above and below the board, over the bus strip, and between the groups of every column.
    fill(y - OUTSIDE, y - 8, ys, WIDE_LANE);
    fill(y + HEADER - 4, y + HEADER + GAP + GROUP_TITLE, ys);
    const pins = Object.values(layout.bus);
    if (pins.length) fill(y + layout.h - BUS_H - 2, y + layout.h - 38, ys);
    fill(y + layout.h + 8, y + layout.h + OUTSIDE, ys, WIDE_LANE);
    blocks.push({ x1: x, y1: y, x2: x + layout.w, y2: y + HEADER - 6, price: OVER_TEXT });
    if (pins.length) blocks.push({ x1: x + pins[0].x - 12, y1: y + layout.h - 36, x2: x + pins[pins.length - 1].x + 12, y2: y + layout.h - 8, price: OVER_PARTS });
    for (const g of layout.groups) {
      blocks.push({ x1: x + g.x + 20 - CLEAR + 1, y1: y + g.y + GROUP_TITLE + 2, x2: x + g.x + GROUP_W - 20 + CLEAR - 1, y2: y + g.y + g.h - 6, price: OVER_PARTS });
      blocks.push({ x1: x + g.x, y1: y + g.y, x2: x + g.x + GROUP_W, y2: y + g.y + GROUP_TITLE, price: OVER_TEXT });
      if (g.y > HEADER + GAP + 1) fill(y + g.y - GAP - 3, y + g.y + GROUP_TITLE, ys);
    }
  }
  const end = (e: LaneEnd): RouteEnd => ({ x: e.x, y: e.y, side: SIDE[e.kind] });
  const list: RouteWire[] = wires.map((w) => ({ a: end(w.a), b: end(w.b), net: w.net }));
  return route({ xs: thin(xs), ys: thin(ys), blocks }, list);
}
