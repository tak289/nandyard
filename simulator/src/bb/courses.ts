/**
 * Where the breadboards lie and how the jumper wires run between their holes: boards side by side in a chosen
 * order, wires along right angles between the rows and columns of holes, or through support points the user
 * has set. Uses no browser API.
 */
import { route, simplify, type Block } from "../route.ts";
import type { Point } from "../types.ts";
import { COLUMNS, type Hole, type Jumper, type Plan } from "./plan.ts";

/** What the user has arranged; stored with the setup as "breadboard". */
export interface Arrangement {
  /** Number of breadboards side by side; without it Nandyard chooses. */
  across?: number;
  /** Order of the boards, row by row: the first entry is the board at the top left. */
  order?: number[];
  /** Support points of single wires, relative to the board of the first hole; the key is made by jumperKey(). */
  via?: Record<string, [number, number][]>;
}

/** Hole pitch, x of column 1, width and height of one board, gaps between boards. */
export const PITCH = 10, X0 = 34, WIDTH = X0 * 2 + (COLUMNS - 1) * PITCH, HEIGHT = 202, GAP = 34, GAP_X = 30;
/** y of the rows a to j and of the four supply rails. */
export const ROW_Y = [44, 54, 64, 74, 84, 114, 124, 134, 144, 154];
export const RAIL_Y: Record<number, number> = { [-2]: 14, [-1]: 24, 10: 174, 11: 184 };
/** Price of running over a part, along a row of holes, and over a hole with a wire in it. */
const OVER_PART = 14, OVER_HOLES = 1.6, OVER_PLUG = 9;

/** Number of boards side by side that keeps a large build from becoming one long strip. */
export const usualAcross = (boards: number): number => Math.max(1, Math.min(4, Math.round(Math.sqrt(boards / 2))));

/** The order of the boards with every board exactly once, whatever was stored. */
export function boardOrder(boards: number, stored?: number[]): number[] {
  const order = [...new Set((stored || []).filter((i) => Number.isInteger(i) && i >= 0 && i < boards))];
  for (let i = 0; i < boards; i++) if (!order.includes(i)) order.push(i);
  return order;
}

/** Upper left corner of every board in the drawing. */
export function boardPlaces(boards: number, arrangement: Arrangement = {}): Point[] {
  const across = Math.max(1, Math.min(6, Math.floor(arrangement.across || usualAcross(boards)))), places: Point[] = [];
  boardOrder(boards, arrangement.order).forEach((board, slot) => {
    places[board] = { x: (slot % across) * (WIDTH + GAP_X), y: Math.floor(slot / across) * (HEIGHT + GAP) };
  });
  return places;
}

/** Position of a hole in the drawing. */
export function holePosition(hole: Hole, places: Point[]): Point {
  const at = places[hole.board];
  return { x: at.x + X0 + (hole.column - 1) * PITCH, y: at.y + (hole.row < 0 || hole.row > 9 ? RAIL_Y[hole.row] : ROW_Y[hole.row]) };
}

/** Identifies a wire by what it connects, so that its support points survive small changes of the circuit. */
export const jumperKey = (j: Jumper): string => j.from + ">" + j.to;

/**
 * The courses of all wires, each from hole to hole with its support points.
 * @returns one list of points per entry of plan.jumpers; resistors and capacitors get their two ends
 */
export function jumperCourses(plan: Plan, places: Point[], arrangement: Arrangement = {}): Point[][] {
  const xs: number[] = [], ys: number[] = [], blocks: Block[] = [];
  for (const at of places) {
    // Between the columns of holes, and beside the board.
    for (let c = 0; c < COLUMNS - 1; c++) xs.push(at.x + X0 + PITCH / 2 + c * PITCH);
    for (const x of [-12, -4, 14, 22]) xs.push(at.x + x, at.x + WIDTH - x);
    // Between the rows of holes, along the centre gap, between field and rails, and between the boards.
    for (const y of [-27, -17, -7, 5, 31, 37, 49, 59, 69, 79, 96, 102, 119, 129, 139, 149, 161, 167, 193, 209, 219, 229]) ys.push(at.y + y);
    for (const y of [...ROW_Y, ...Object.values(RAIL_Y)]) blocks.push({ x1: at.x + X0 - 5, y1: at.y + y - 2, x2: at.x + WIDTH - X0 + 5, y2: at.y + y + 2, price: OVER_HOLES });
  }
  for (const part of plan.parts) {
    const at = places[part.board], x1 = at.x + X0 + (part.column - 1) * PITCH - 5, x2 = x1 + (part.width - 1) * PITCH + 10;
    if (part.kind === "dip") blocks.push({ x1, x2, y1: at.y + 87, y2: at.y + 111, price: OVER_PART });
    else { const y = at.y + (part.bottom ? ROW_Y[7] : ROW_Y[2]); blocks.push({ x1, x2, y1: y - 6, y2: y + 6, price: OVER_PART }); }
  }
  // A wire that crosses the plugged end of another one would look connected to it.
  for (const j of plan.jumpers) for (const hole of [j.a, j.b]) {
    const p = holePosition(hole, places);
    blocks.push({ x1: p.x - 4, x2: p.x + 4, y1: p.y - 4, y2: p.y + 4, price: OVER_PLUG });
  }
  const list: number[] = [], result = plan.jumpers.map((j, i) => {
    const a = holePosition(j.a, places), b = holePosition(j.b, places), own = arrangement.via && arrangement.via[jumperKey(j)];
    if (j.kind === "wire" && own) { const at = places[j.a.board]; return [a, ...own.map(([x, y]) => ({ x: at.x + x, y: at.y + y })), b]; }
    // A wire within a column is short and straight.
    if (j.kind === "wire" && a.x !== b.x) list.push(i);
    return [a, b];
  });
  const end = (p: Point) => ({ x: p.x, y: p.y, side: "any" as const });
  const found = route({ xs, ys, blocks }, list.map((i) => ({ a: end(result[i][0]), b: end(result[i][1]), net: String(plan.jumpers[i].net) })));
  list.forEach((i, k) => { result[i] = simplify([result[i][0], ...found[k], result[i][1]]); });
  return result;
}
