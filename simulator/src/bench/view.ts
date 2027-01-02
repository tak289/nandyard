/** Pan and zoom of the bench. */
import { $ } from "../dom";
import * as panes from "../panes";
import type { Point, View } from "../types";
import { layout } from "./modules";
import { setView, shown, view } from "./state";

/** Shows another part of the bench. */
export function moveView(next: View): void {
  setView(next);
  $("world").setAttribute("transform", `translate(${view.x},${view.y}) scale(${view.k})`);
}

/** The part of the window that is not covered by toolbar, status line and docks. */
export function freeArea(): { x: number; y: number; w: number; h: number } {
  const margins = panes.margins();
  const top = $("toolbar").offsetHeight, bottom = $("status").offsetHeight + margins.bottom;
  return { x: 0, y: top, w: Math.max(200, window.innerWidth - margins.right), h: Math.max(150, window.innerHeight - top - bottom) };
}

/** Chooses pan and zoom so that all boards fit into the free area. */
export function showAll(): void {
  if (!shown().length) return moveView({ x: 30, y: 80, k: 0.6 });
  let x1 = 1e9, y1 = 1e9, x2 = -1e9, y2 = -1e9;
  for (const b of shown()) {
    const L = layout(b.module);
    // 60 units below each board leave room for hanging wires.
    x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y); x2 = Math.max(x2, b.x + L.w); y2 = Math.max(y2, b.y + L.h + 60);
  }
  const area = freeArea();
  const k = Math.max(0.12, Math.min(1.4, Math.min((area.w - 60) / (x2 - x1), (area.h - 40) / (y2 - y1))));
  moveView({ k, x: area.x + (area.w - (x2 - x1) * k) / 2 - x1 * k, y: area.y + (area.h - (y2 - y1) * k) / 2 - y1 * k });
}

/** Moves the picture, and makes it smaller if need be, so that all points lie in the free area. */
export function bringIntoView(points: Point[]): void {
  const area = freeArea(), EDGE = 50;
  const inside = points.every((p) => { const x = p.x * view.k + view.x, y = p.y * view.k + view.y; return x > area.x + EDGE && x < area.x + area.w - EDGE && y > area.y + EDGE && y < area.y + area.h - EDGE; });
  if (inside) return;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y), x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys);
  const k = Math.max(0.1, Math.min(view.k, (area.w - 2 * EDGE) / Math.max(1, x2 - x1), (area.h - 2 * EDGE) / Math.max(1, y2 - y1)));
  moveView({ k, x: area.x + area.w / 2 - ((x1 + x2) / 2) * k, y: area.y + area.h / 2 - ((y1 + y2) / 2) * k });
}
/** Zooms around a point of the window. */
export function zoomAt(x: number, y: number, factor: number): void {
  const k = Math.max(0.1, Math.min(3, view.k * factor));
  moveView({ k, x: x - ((x - view.x) * k) / view.k, y: y - ((y - view.y) * k) / view.k });
}
/** Zooms around the middle of the free area. */
export function zoom(factor: number): void { const area = freeArea(); zoomAt(area.x + area.w / 2, area.y + area.h / 2, factor); }
/** Shifts the picture of the bench, in pixels. */
export function pan(dx: number, dy: number): void { moveView({ ...view, x: view.x + dx, y: view.y + dy }); }
