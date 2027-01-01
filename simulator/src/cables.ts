/**
 * Editing the course of a cable: moving its corners and pieces, and keeping it in shape when a board moves.
 * All functions take the course as a list of points including both ends and return a new one. In right-angled
 * mode the pieces stay horizontal and vertical. Uses no browser API.
 */
import { simplify } from "./route.ts";
import type { Point } from "./types.ts";

/** Points dragged by hand lie on a grid of this size, and catch the line of a neighbour within CATCH units. */
const GRID = 5, CATCH = 9;
const copy = (points: Point[]): Point[] => points.map((p) => ({ x: p.x, y: p.y }));
const snap = (v: number): number => Math.round(v / GRID) * GRID;

/**
 * Moves the piece between point k and k + 1.
 * @param to where the pointer is
 * @param angled true: the piece is shifted sideways as a whole; false: a new point is inserted
 */
export function movePiece(course: Point[], k: number, to: Point, angled: boolean): Point[] {
  const points = copy(course), a = points[k], b = points[k + 1];
  const level = a.y === b.y, upright = a.x === b.x;
  if (!angled || (!level && !upright)) {
    points.splice(k + 1, 0, near({ x: snap(to.x), y: snap(to.y) }, a, b));
    return points;
  }
  // The ends stay in their pins: a piece that touches one gets a corner there.
  if (k + 2 === points.length) points.push({ x: b.x, y: b.y });
  if (k === 0) { points.unshift({ x: a.x, y: a.y }); k = 1; }
  if (level) points[k].y = points[k + 1].y = snap(to.y); else points[k].x = points[k + 1].x = snap(to.x);
  return points;
}

/** Puts a point on the vertical or horizontal line of a neighbour if it is close to it. */
function near(p: Point, a: Point, b: Point): Point {
  for (const q of [a, b]) if (Math.abs(p.x - q.x) < CATCH) { p.x = q.x; break; }
  for (const q of [a, b]) if (Math.abs(p.y - q.y) < CATCH) { p.y = q.y; break; }
  return p;
}

/** Moves the support point k; in right-angled mode the neighbouring pieces follow. */
export function moveCorner(course: Point[], k: number, to: Point, angled: boolean): Point[] {
  const points = copy(course), old = course[k], target = { x: snap(to.x), y: snap(to.y) };
  if (!angled) { points[k] = near(target, points[k - 1], points[k + 1]); return points; }
  points[k] = target;
  // Backwards first, so that inserted points do not shift the index of the other neighbour.
  for (const side of [1, -1]) {
    const n = k + side, neighbour = points[n], isEnd = n === 0 || n === points.length - 1;
    const upright = neighbour.x === old.x, level = neighbour.y === old.y;
    if (!upright && !level) continue;
    const moved = upright ? { x: target.x, y: neighbour.y } : { x: neighbour.x, y: target.y };
    if (!isEnd) points[n] = moved;
    else if (moved.x !== neighbour.x || moved.y !== neighbour.y) points.splice(side > 0 ? n : 1, 0, moved);
  }
  return points;
}

/**
 * Takes a support point away. In right-angled mode a missing right angle is put on the other side, so that a
 * corner flips over.
 */
export function dropCorner(course: Point[], k: number, angled: boolean): Point[] {
  const points = copy(course), [old] = points.splice(k, 1), a = points[k - 1], b = points[k];
  if (angled && a.x !== b.x && a.y !== b.y) points.splice(k, 0, old.x === a.x ? { x: b.x, y: a.y } : { x: a.x, y: b.y });
  return simplify(points);
}

/**
 * Lets the course of a cable follow its ends after boards were moved.
 * @param via support points without the ends
 * @param before the ends before the move
 * @param after the ends after it
 */
export function follow(via: Point[], before: [Point, Point], after: [Point, Point]): Point[] {
  const points = copy(via), d = before.map((p, i) => ({ x: after[i].x - p.x, y: after[i].y - p.y }));
  if (d[0].x === d[1].x && d[0].y === d[1].y) return points.map((p) => ({ x: p.x + d[0].x, y: p.y + d[0].y }));
  for (const i of [0, 1]) {
    const p = points[i ? points.length - 1 : 0];
    if (!p) continue;
    const q = via[i ? via.length - 1 : 0];
    // The piece next to the pin stays horizontal or vertical if it was so.
    if (q.y === before[i].y) p.y = after[i].y; else if (q.x === before[i].x) p.x = after[i].x;
  }
  return points;
}
