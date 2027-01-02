/** Places for the boards: by the layout of a setup, automatically, and for boards that come back into sight. */
import { arrange, connectionWeights } from "../arrange";
import { logger } from "../log";
import type { Board } from "../types";
import { moveBoards } from "./courses";
import { layout } from "./modules";
import { current, shown } from "./state";
import { freeArea } from "./view";

const log = logger("bench");

/**
 * Places the boards on the grid a setup prescribes, for circuits with a well-known arrangement.
 * Every column is as wide as its widest board and every row as high as its highest one.
 * @param grid rows of board references from top to bottom, null for an empty place
 * @returns false if there is no usable grid; boards the grid does not name stay where they are
 */
export function placeByLayout(grid: unknown): boolean {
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
export function placeAutomatically(): void {
  const area = freeArea();
  const boxes = shown().map((b) => { const L = layout(b.module); return { ref: b.ref, w: L.w, h: L.h }; });
  const weights = connectionWeights(current.wires.map((w) => [w.a.board, w.b.board]));
  const result = arrange(boxes, weights, area.w / area.h);
  for (const b of current.boards) { const at = result.positions[b.ref]; if (at) { b.x = at.x; b.y = at.y; } }
}

/** True if the two boards cover each other at least in part. */
function overlap(a: Board, b: Board): boolean {
  const A = layout(a.module), B = layout(b.module);
  return a.x < b.x + B.w && b.x < a.x + A.w && a.y < b.y + B.h && b.y < a.y + A.h;
}

/** Marks boards as shown. One whose place has been taken meanwhile goes to the right of the others. */
export function reveal(refs: string[]): boolean {
  const back = current.boards.filter((b) => b.hidden && refs.includes(b.ref));
  for (const b of back) {
    const others = shown();
    if (others.some((other) => overlap(b, other))) moveBoards(() => { b.x = Math.max(...others.map((other) => other.x + layout(other.module).w + 90)); b.y = Math.min(...others.map((other) => other.y)); });
    delete b.hidden;
  }
  return back.length > 0;
}
