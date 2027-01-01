/**
 * Lays cables along right angles, as on a carefully wired breadboard computer: out of the pin, along the
 * free lanes between the parts, and into the other pin. Uses no browser API.
 *
 * The router searches the cheapest way on a grid of lanes (A*). Lanes lie where the caller wants them, so
 * there are only a few hundred of them even on a large bench. Length, corners, crossings, running over parts
 * and sharing a lane with another cable all have their price.
 */
import type { Point } from "./types.ts";

/** Side on which a cable leaves a pin. */
export type Side = "left" | "right" | "up" | "down" | "any";
export interface RouteEnd { x: number; y: number; side: Side }
/** A cable to lay; cables of the same net may share a lane if there is no room. */
export interface RouteWire { a: RouteEnd; b: RouteEnd; net: number | string }
/** A rectangle that costs `price` times the normal length to cross. */
export interface Block { x1: number; y1: number; x2: number; y2: number; price: number }
/** The lanes and obstacles: x positions of vertical lanes, y positions of horizontal ones. */
export interface Scene { xs: number[]; ys: number[]; blocks: Block[] }

/** Prices in units of length: a corner, a crossing, and per unit running on top of another cable. */
const CORNER = 30, CROSSING = 7, ON_OTHER = 9, ON_SAME = 1.2;
/** Search steps after which a cable is laid with a simple bend instead. */
const LIMIT = 400000;

/** Sorted distinct values. */
const distinct = (values: number[]): number[] => [...new Set(values)].sort((p, q) => p - q);
/** Index of a value in a sorted list that contains it. */
function indexOf(list: number[], value: number): number {
  let low = 0, high = list.length - 1;
  while (low < high) { const mid = (low + high) >> 1; if (list[mid] < value) low = mid + 1; else high = mid; }
  return low;
}

/** Removes points that do not change the course: doubled ones and those in the middle of a straight line. */
export function simplify(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1], before = out[out.length - 2];
    if (last && last.x === p.x && last.y === p.y) continue;
    if (before && ((before.x === last.x && last.x === p.x) || (before.y === last.y && last.y === p.y))) out.pop();
    out.push({ x: p.x, y: p.y });
  }
  return out;
}

/** A course with one or two corners, for cables without a usable way through the lanes. */
export function plainBend(a: RouteEnd, b: RouteEnd): Point[] {
  if (a.x === b.x || a.y === b.y) return [];
  const upright = (end: RouteEnd): boolean => end.side === "up" || end.side === "down";
  if (upright(a) !== upright(b)) return [upright(a) ? { x: a.x, y: b.y } : { x: b.x, y: a.y }];
  const x = Math.round((a.x + b.x) / 2), y = Math.round((a.y + b.y) / 2);
  return upright(a) ? [{ x: a.x, y }, { x: b.x, y }] : [{ x, y: a.y }, { x, y: b.y }];
}

/** Smallest-first queue of numbered states, as a binary heap. */
class Queue {
  private keys: number[] = [];
  private items: number[] = [];
  get size(): number { return this.items.length; }
  clear(): void { this.keys.length = 0; this.items.length = 0; }
  push(key: number, item: number): void {
    const { keys, items } = this;
    let i = items.length;
    keys.push(key); items.push(item);
    while (i) {
      const up = (i - 1) >> 1;
      if (keys[up] <= key) break;
      keys[i] = keys[up]; items[i] = items[up]; i = up;
    }
    keys[i] = key; items[i] = item;
  }
  pop(): number {
    const { keys, items } = this, top = items[0], key = keys.pop() as number, item = items.pop() as number, n = items.length;
    if (n) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && keys[child + 1] < keys[child]) child++;
        if (keys[child] >= key) break;
        keys[i] = keys[child]; items[i] = items[child]; i = child;
      }
      keys[i] = key; items[i] = item;
    }
    return top;
  }
}

/**
 * Lays all cables, short ones first.
 * @returns the support points of every cable in order, without its two ends
 */
export function route(scene: Scene, wires: RouteWire[]): Point[][] {
  const xs = distinct([...scene.xs, ...wires.flatMap((w) => [w.a.x, w.b.x])]), ys = distinct([...scene.ys, ...wires.flatMap((w) => [w.a.y, w.b.y])]);
  const nx = xs.length, ny = ys.length, nodes = nx * ny;
  // Price per unit of length of the piece from a node to its right and to its lower neighbour.
  const right = new Float32Array(nodes).fill(1), down = new Float32Array(nodes).fill(1);
  for (const b of scene.blocks) {
    for (let j = 0; j < ny; j++) {
      const y = ys[j], below = j + 1 < ny ? (y + ys[j + 1]) / 2 : y;
      const across = y > b.y1 && y < b.y2, along = below > b.y1 && below < b.y2;
      if (!across && !along) continue;
      for (let i = Math.max(0, indexOf(xs, b.x1) - 1); i < nx && xs[i] < b.x2; i++) {
        const node = j * nx + i, middle = i + 1 < nx ? (xs[i] + xs[i + 1]) / 2 : xs[i];
        if (across && middle > b.x1 && middle < b.x2) right[node] = Math.max(right[node], b.price);
        if (along && xs[i] > b.x1 && xs[i] < b.x2) down[node] = Math.max(down[node], b.price);
      }
    }
  }
  // Which net already uses a piece: 0 none, -1 several.
  const usedRight = new Int32Array(nodes), usedDown = new Int32Array(nodes);
  const nets = new Map<number | string, number>();
  const netOf = (net: number | string): number => { if (!nets.has(net)) nets.set(net, nets.size + 1); return nets.get(net) as number; };

  // State = node * 4 + direction of the last piece (0 right, 1 down, 2 left, 3 up).
  const cost = new Float64Array(nodes * 4), from = new Int32Array(nodes * 4), seen = new Int32Array(nodes * 4), done = new Int32Array(nodes * 4);
  const queue = new Queue();
  const SIDES: Record<Side, number[]> = { right: [0], down: [1], left: [2], up: [3], any: [0, 1, 2, 3] };
  const result: Point[][] = wires.map(() => []);

  const length = (w: RouteWire): number => Math.abs(w.a.x - w.b.x) + Math.abs(w.a.y - w.b.y);
  const order = wires.map((_, i) => i).sort((p, q) => length(wires[p]) - length(wires[q]) || p - q);
  order.forEach((index, round) => {
    const wire = wires[index], stamp = round + 1, net = netOf(wire.net);
    const startX = indexOf(xs, wire.a.x), startY = indexOf(ys, wire.a.y), start = startY * nx + startX;
    const goalX = indexOf(xs, wire.b.x), goalY = indexOf(ys, wire.b.y), goal = goalY * nx + goalX;
    if (start === goal) return;
    // The last piece arrives from the side on which the pin is open, so it runs the other way.
    const arrive = SIDES[wire.b.side].map((d) => (d + 2) % 4), leave = SIDES[wire.a.side];
    queue.clear();
    /** Tries to go on from a state into a direction. */
    const step = (node: number, base: number, last: number, direction: number, state: number): void => {
      const i = node % nx, j = (node - i) / nx;
      let next: number, piece: number, size: number, price: number, used: number, cross: number;
      if (direction === 0) { if (i + 1 >= nx) return; next = node + 1; piece = node; size = xs[i + 1] - xs[i]; }
      else if (direction === 2) { if (!i) return; next = node - 1; piece = next; size = xs[i] - xs[i - 1]; }
      else if (direction === 1) { if (j + 1 >= ny) return; next = node + nx; piece = node; size = ys[j + 1] - ys[j]; }
      else { if (!j) return; next = node - nx; piece = next; size = ys[j] - ys[j - 1]; }
      if (next === goal && !arrive.includes(direction)) return;
      if (direction % 2) { price = down[piece]; used = usedDown[piece]; cross = usedRight[next] || (next % nx ? usedRight[next - 1] : 0); }
      else { price = right[piece]; used = usedRight[piece]; cross = usedDown[next] || (next >= nx ? usedDown[next - nx] : 0); }
      let total = base + size * price;
      if (used) total += size * (used === net ? ON_SAME : ON_OTHER);
      if (cross && cross !== net) total += CROSSING;
      if (last >= 0 && last !== direction) total += CORNER;
      const target = next * 4 + direction;
      if (seen[target] === stamp && cost[target] <= total) return;
      seen[target] = stamp; cost[target] = total; from[target] = state;
      const gx = next % nx, gy = (next - gx) / nx;
      queue.push(total + Math.abs(xs[gx] - wire.b.x) + Math.abs(ys[gy] - wire.b.y), target);
    };
    for (const direction of leave) step(start, 0, -1, direction, -1);
    let found = -1, steps = 0;
    while (queue.size && steps++ < LIMIT) {
      const state = queue.pop();
      if (done[state] === stamp) continue;
      done[state] = stamp;
      const direction = state % 4, node = (state - direction) / 4;
      if (node === goal) { found = state; break; }
      for (let turn = 0; turn < 4; turn++) if (turn !== (direction + 2) % 4) step(node, cost[state], direction, turn, state);
    }
    if (found < 0) { result[index] = plainBend(wire.a, wire.b); return; }
    const points: Point[] = [];
    for (let state = found; state >= 0; state = from[state]) {
      const direction = state % 4, node = (state - direction) / 4;
      points.push({ x: xs[node % nx], y: ys[Math.floor(node / nx)] });
      const piece = direction === 0 ? node - 1 : direction === 1 ? node - nx : node, used = direction % 2 ? usedDown : usedRight;
      used[piece] = used[piece] && used[piece] !== net ? -1 : net;
    }
    points.push({ x: wire.a.x, y: wire.a.y });
    result[index] = simplify(points.reverse()).slice(1, -1);
  });
  return result;
}

/**
 * Path of a cable through its support points, with rounded corners.
 * @param points ends and support points in order
 */
export function roundedPath(points: Point[], radius = 7): string {
  const n = (v: number): string => String(Math.round(v * 10) / 10);
  let d = `M${n(points[0].x)} ${n(points[0].y)}`;
  for (let i = 1; i + 1 < points.length; i++) {
    const p = points[i - 1], q = points[i], r = points[i + 1];
    const before = Math.hypot(q.x - p.x, q.y - p.y), after = Math.hypot(r.x - q.x, r.y - q.y), cut = Math.min(radius, before / 2, after / 2);
    if (cut < 0.5) { d += `L${n(q.x)} ${n(q.y)}`; continue; }
    d += `L${n(q.x + ((p.x - q.x) * cut) / before)} ${n(q.y + ((p.y - q.y) * cut) / before)}`;
    d += `Q${n(q.x)} ${n(q.y)} ${n(q.x + ((r.x - q.x) * cut) / after)} ${n(q.y + ((r.y - q.y) * cut) / after)}`;
  }
  const end = points[points.length - 1];
  return d + `L${n(end.x)} ${n(end.y)}`;
}
