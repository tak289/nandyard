/**
 * Draws a breadboard plan as plain SVG (text as text, no filters, light background): for the screen, for
 * print and for inclusion in documents. Needs no browser.
 */
import { roundedPath } from "../route.ts";
import type { Point } from "../types.ts";
import { HEIGHT, PITCH, RAIL_Y, ROW_Y, WIDTH, X0, boardPlaces, jumperCourses, type Arrangement } from "./courses.ts";
import { COLUMNS, type Hole, type Jumper, type Part, type Plan } from "./plan.ts";

const COLORS = ["#1f6fd1", "#e08a00", "#2a9d4b", "#8a4fd1", "#c2410c", "#0e8f9b", "#b5179e", "#6b7a00", "#7a5230", "#3d5a80"];
const ROW_LETTERS = "abcdefghij";

/** Name of a breadboard: A, B, ..., Z, A1, B1, ... */
export const boardName = (index: number): string => String.fromCharCode(65 + (index % 26)) + (index >= 26 ? Math.floor(index / 26) : "");
/**
 * Name of a hole as printed on a breadboard.
 * @returns place such as "A12c"; for a rail hole the board and column, the rail (+ or −) and its side
 */
export function holeName(hole: Hole): { place: string; rail: "" | "+" | "−"; bottom: boolean } {
  const base = boardName(hole.board) + hole.column;
  if (hole.row < 0 || hole.row > 9) return { place: base, rail: hole.row === -2 || hole.row === 10 ? "+" : "−", bottom: hole.row > 9 };
  return { place: base + ROW_LETTERS[hole.row], rail: "", bottom: hole.row > 4 };
}
/** Colour of a jumper wire: red for +, black for ground, otherwise one colour per net. */
export function jumperColor(jumper: Jumper): string {
  if (jumper.net === "VCC") return "#d21f1f";
  if (jumper.net === "GND") return "#1a1a1a";
  return typeof jumper.net === "number" ? COLORS[jumper.net % COLORS.length] : "#777";
}
const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** A number with at most one decimal. */
const num = (x: number): string => String(Math.round(x * 10) / 10);

/** Colour of the print on a breadboard, dark enough to be read in small type, and of the text on a label. */
const PRINT = "#59523f", INK = "#1b1b1f", BOARD = "#f6f3ea";

/** Draws the printed column numbers 1, 5, 10, ... and the row letters. They lie above the wires, with an outline. */
function drawPrint(at: Point): string {
  const mark = (x: number, y: number, text: string | number): string => {
    const attrs = `x="${num(at.x + x)}" y="${num(at.y + y)}" font-size="5.8" text-anchor="middle"`;
    return `<text ${attrs} fill="none" stroke="${BOARD}" stroke-width="2" stroke-linejoin="round">${text}</text><text ${attrs} fill="${PRINT}">${text}</text>`;
  };
  let s = "";
  for (let c = 1; c <= COLUMNS; c += c === 1 ? 4 : 5) for (const y of [36.4, 168]) s += mark(X0 + (c - 1) * PITCH, y, c);
  ROW_Y.forEach((rowY, i) => { for (const x of [-12, (COLUMNS - 1) * PITCH + 12]) s += mark(X0 + x, rowY + 2, ROW_LETTERS[i]); });
  return s;
}

/** Draws an empty breadboard: body, supply rails, the two hole fields and the centre gap. */
function drawBoard(index: number, at: Point): string {
  const x1 = X0 - 5, w = (COLUMNS - 1) * PITCH + 10;
  let s = `<g transform="translate(${at.x},${at.y})"><rect x="6" y="2" width="${WIDTH - 12}" height="${HEIGHT - 4}" rx="6" fill="${BOARD}" stroke="#b9b3a2"/>`;
  s += `<text x="16" y="103.5" font-size="13" font-weight="700" fill="${PRINT}" text-anchor="middle">${boardName(index)}</text>`;
  for (const [railY, color] of [[14, "#d21f1f"], [24, "#1f4fd1"], [174, "#d21f1f"], [184, "#1f4fd1"]] as [number, string][]) {
    s += `<line x1="${x1}" y1="${railY - 5}" x2="${x1 + w}" y2="${railY - 5}" stroke="${color}" stroke-width="0.6"/><rect x="${x1}" y="${railY - 3}" width="${w}" height="6" fill="url(#hole)"/>`;
    s += `<text x="${x1 - 5}" y="${railY + 2.5}" font-size="7" fill="${color}" text-anchor="middle">${color === "#d21f1f" ? "+" : "−"}</text>`;
  }
  s += `<rect x="${x1}" y="39" width="${w}" height="50" fill="url(#hole)"/><rect x="${x1}" y="109" width="${w}" height="50" fill="url(#hole)"/>`;
  s += `<rect x="${x1}" y="95" width="${w}" height="8" rx="2" fill="#e4dfd0"/>`;
  return s + "</g>";
}

/** Draws the body of a part: a chip across the centre gap, or a small part in one half. */
function drawPart(part: Part, at: Point): string {
  const y0 = at.y, xa = at.x + X0 + (part.column - 1) * PITCH, xb = xa + (part.width - 1) * PITCH;
  let s = `<g>`;
  if (part.kind === "dip") {
    s += `<rect x="${xa - 4.5}" y="${y0 + 88}" width="${xb - xa + 9}" height="22" rx="1.5" fill="#2b2b2f"/>`;
    // Notch at the left end and a dot at pin 1.
    s += `<path d="M${xa - 4.5} ${y0 + 95.5} a3.5 3.5 0 0 1 0 7z" fill="#5a5a60"/><circle cx="${xa}" cy="${y0 + 106.5}" r="1.1" fill="#d8d8d8"/>`;
    for (const pin of part.pins) s += `<rect x="${xa + pin.offset * PITCH - 1.6}" y="${y0 + (pin.bottom ? 110 : 82)}" width="3.2" height="6" fill="#b8bcc4"/>`;
  } else {
    const y = y0 + (part.bottom ? ROW_Y[7] : ROW_Y[2]);
    const fill: Record<string, string> = { led: "#e23b3b", switch: "#3a3f49", button: "#3a3f49", buzzer: "#222", transistor: "#222", display: "#222", block: "#1f5f3a", resistor: "#c9a66b" };
    if (part.kind === "led") s += `<line x1="${xa}" y1="${y}" x2="${xb}" y2="${y}" stroke="#999" stroke-width="1"/><circle cx="${(xa + xb) / 2}" cy="${y}" r="4.6" fill="${fill.led}" stroke="#8f1d1d" stroke-width="0.6"/>`;
    else if (part.kind === "resistor") s += `<line x1="${xa}" y1="${y}" x2="${xb}" y2="${y}" stroke="#999" stroke-width="1"/><rect x="${xa + 2}" y="${y - 2.2}" width="${xb - xa - 4}" height="4.4" rx="1.6" fill="${fill.resistor}" stroke="#8a6a35" stroke-width="0.5"/>`;
    else {
      s += `<rect x="${xa - 4}" y="${y - 5}" width="${xb - xa + 8}" height="10" rx="2" fill="${fill[part.kind]}"/>`;
      if (part.kind === "switch") s += `<rect x="${xa + 1}" y="${y - 2.5}" width="9" height="5" rx="1" fill="#e8e8e8"/>`;
      if (part.kind === "button") s += `<circle cx="${(xa + xb) / 2}" cy="${y}" r="3.2" fill="#d94c4c"/>`;
      for (const pin of part.pins) s += `<circle cx="${xa + pin.offset * PITCH}" cy="${y}" r="1.2" fill="#c9cdd4"/>`;
    }
  }
  return s + "</g>";
}

/** Draws the name and type of a chip on its body. Narrow packages need two lines. */
function drawChipName(part: Part, at: Point): string {
  const midX = at.x + X0 + (part.column - 1) * PITCH + (part.width - 1) * PITCH / 2 + 1.5, narrow = part.width < 5;
  const line = (text: string, y: number, size: number, bold: boolean): string => {
    const attrs = `x="${midX}" y="${at.y + y}" font-size="${size}" text-anchor="middle"${bold ? ' font-weight="700"' : ""}`;
    return `<text ${attrs} fill="none" stroke="#2b2b2f" stroke-width="2.4" stroke-linejoin="round">${esc(text)}</text><text ${attrs} fill="#fff">${esc(text)}</text>`;
  };
  return narrow ? line(part.id, 97.5, 5, true) + line(part.type, 104, 4.6, false) : line(part.id + "  " + part.type, 101.3, 6.5, true);
}

/** A label: an opaque plate with dark text, given by its centre and width. */
interface Label { x: number; y: number; width: number; text: string }
/** Height and type size of a label. It fits between two rows of holes, so that it covers none. */
const LABEL_HEIGHT = 6.6, LABEL_SIZE = 5.6;

function drawLabel(label: Label): string {
  const { x, y, width, text } = label;
  return `<g class="bb-label"><rect x="${num(x - width / 2)}" y="${num(y - LABEL_HEIGHT / 2)}" width="${num(width)}" height="${LABEL_HEIGHT}" rx="1.4" fill="#fffef9" stroke="${PRINT}" stroke-width="0.4"/>`
    + `<text x="${num(x)}" y="${num(y + LABEL_SIZE * 0.36)}" font-size="${LABEL_SIZE}" text-anchor="middle" font-weight="700" fill="${INK}">${esc(text)}</text></g>`;
}

/**
 * Finds places for the names of the small parts and for the values of resistors and capacitors.
 * Every label has several possible places, best first; one that covers another label, a component or
 * plugged wire ends is only taken if nothing better is left.
 */
function placeLabels(plan: Plan, places: Point[], courses: Point[][]): { board: number; label: Label }[] {
  const result: { board: number; label: Label }[] = [], plugs: Point[] = [], bodies: Point[] = [];
  plan.jumpers.forEach((j, i) => {
    const course = courses[i], a = course[0], b = course[course.length - 1];
    plugs.push(a, b);
    if (j.kind !== "wire") bodies.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  });
  const price = (l: Label): number => {
    const near = (p: Point, dx: number, dy: number): boolean => Math.abs(p.x - l.x) < l.width / 2 + dx && Math.abs(p.y - l.y) < LABEL_HEIGHT / 2 + dy;
    let sum = 0;
    for (const { label: o } of result) if (near(o, o.width / 2 + 0.4, LABEL_HEIGHT / 2 + 0.4)) sum += 100;
    for (const p of bodies) if (near(p, 2, 4)) sum += 30;
    for (const p of plugs) if (near(p, 1.5, 1.5)) sum += 10;
    return sum;
  };
  const place = (board: number, text: string, spots: Point[]): void => {
    const width = [...text].length * LABEL_SIZE * 0.72 + 3;
    let best: Label | undefined, least = Infinity;
    spots.forEach((spot, i) => {
      const label = { ...spot, width, text }, sum = price(label) + i;
      if (sum < least) { best = label; least = sum; }
    });
    if (best) result.push({ board, label: best });
  };
  for (const part of plan.parts) {
    if (part.kind === "dip") continue;
    const at = places[part.board], x = at.x + X0 + (part.column - 1) * PITCH + (part.width - 1) * PITCH / 2;
    // Between the two outer rows of its half, else on the side of the centre gap.
    const spots = part.bottom ? [ROW_Y[8] + 5, ROW_Y[5] + 5] : [ROW_Y[0] + 5, ROW_Y[3] + 5];
    place(part.board, part.id, spots.map((y) => ({ x, y: at.y + y })));
  }
  plan.jumpers.forEach((j, i) => {
    if (j.kind === "wire" || !j.value) return;
    const at = places[j.a.board], { x, y } = { x: (courses[i][0].x + courses[i][1].x) / 2, y: (courses[i][0].y + courses[i][1].y) / 2 };
    const side = ([...j.value].length * LABEL_SIZE * 0.72 + 3) / 2 + 3.2, spots: Point[] = [];
    // Beside the component, between the rows of holes and the rails.
    const lanes = [(RAIL_Y[-1] + ROW_Y[0]) / 2 - 4.4, ...ROW_Y.slice(0, 4).map((row) => row + 5), ...ROW_Y.slice(5, 9).map((row) => row + 5), (ROW_Y[9] + RAIL_Y[10]) / 2 - 3.4]
      .map((lane) => at.y + lane).filter((lane) => Math.abs(lane - y) < 22).sort((p, q) => Math.abs(p - y) - Math.abs(q - y));
    for (const lane of lanes) spots.push({ x: x + side, y: lane }, { x: x - side, y: lane });
    place(j.a.board, j.value, spots);
  });
  return result;
}

/**
 * Draws a jumper: a wire with a light outline, or a resistor or capacitor on its leads.
 * @param course its points from hole to hole
 */
function drawJumper(jumper: Jumper, course: Point[]): string {
  const a = course[0], b = course[course.length - 1], color = jumperColor(jumper);
  let s: string;
  if (jumper.kind !== "wire") {
    const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2, angle = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
    s = `<line x1="${num(a.x)}" y1="${num(a.y)}" x2="${num(b.x)}" y2="${num(b.y)}" stroke="#999" stroke-width="1"/>`;
    s += jumper.kind === "r"
      ? `<rect x="${num(midX - 4.5)}" y="${num(midY - 2.2)}" width="9" height="4.4" rx="1.6" fill="#c9a66b" stroke="#8a6a35" stroke-width="0.5" transform="rotate(${num(angle)} ${num(midX)} ${num(midY)})"/>`
      : `<circle cx="${num(midX)}" cy="${num(midY)}" r="3.4" fill="#6fa8dc" stroke="#2f5f8f" stroke-width="0.5"/>`;
  } else {
    const path = `<path d="${roundedPath(course, 4)}" fill="none" stroke-linecap="round"`;
    s = `${path} stroke="#f6f3ea" stroke-width="3"/>${path} stroke="${color}" stroke-width="1.9"/>`;
  }
  const endColor = jumper.kind === "wire" ? color : "#777";
  return s + `<circle cx="${num(a.x)}" cy="${num(a.y)}" r="1.7" fill="${endColor}"/><circle cx="${num(b.x)}" cy="${num(b.y)}" r="1.7" fill="${endColor}"/>`;
}

/** How a plan is drawn. */
export interface DrawOptions {
  /** Index of a single breadboard to draw; left out, all are drawn. */
  only?: number;
  arrangement?: Arrangement;
  /** Courses computed before with jumperCourses() for the same arrangement. */
  courses?: Point[][];
  /** For the screen: every wire gets a wide invisible line that can be tapped, every board a grip. */
  interactive?: boolean;
}

/** Draws a plan as SVG. */
export function drawBreadboard(plan: Plan, options: DrawOptions = {}): string {
  const { only, arrangement = {} } = options, places = boardPlaces(plan.boards, arrangement);
  const courses = options.courses || jumperCourses(plan, places, arrangement);
  const boards = only === undefined ? Array.from({ length: plan.boards }, (_, i) => i) : [only];
  let x = 0, y = 0, w = WIDTH, h = 10;
  if (only !== undefined) { ({ x, y } = places[only]); h = HEIGHT; }
  else if (plan.boards) {
    // Wires may run around the boards, so a narrow margin belongs to the picture.
    const points = courses.flat(), margin = 4;
    x = Math.min(0, ...points.map((p) => p.x - margin)); y = Math.min(0, ...points.map((p) => p.y - margin));
    w = Math.max(...places.map((p) => p.x + WIDTH), ...points.map((p) => p.x + margin)) - x;
    h = Math.max(...places.map((p) => p.y + HEIGHT), ...points.map((p) => p.y + margin)) - y;
  }
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${num(x)} ${num(y)} ${num(w)} ${num(h)}" font-family="DejaVu Sans, Verdana, sans-serif">`;
  s += `<defs><pattern id="hole" width="${PITCH}" height="${PITCH}" patternUnits="userSpaceOnUse" x="${X0 - 5}" y="-1"><rect x="3.4" y="3.4" width="3.2" height="3.2" rx="0.6" fill="#3b3b3b"/></pattern></defs>`;
  for (const b of boards) s += drawBoard(b, places[b]);
  const shows = (hole: Hole): boolean => only === undefined || hole.board === only;
  for (const part of plan.parts) if (only === undefined || part.board === only) s += drawPart(part, places[part.board]);
  // Supply wires and components first, signal wires above them, labels on top.
  for (const signal of [false, true]) {
    plan.jumpers.forEach((j, i) => { if ((shows(j.a) || shows(j.b)) && (typeof j.net === "number") === signal) s += drawJumper(j, courses[i]); });
  }
  for (const b of boards) s += drawPrint(places[b]);
  for (const part of plan.parts) if (part.kind === "dip" && (only === undefined || part.board === only)) s += drawChipName(part, places[part.board]);
  for (const { board, label } of placeLabels(plan, places, courses)) if (only === undefined || board === only) s += drawLabel(label);
  if (options.interactive) {
    plan.jumpers.forEach((j, i) => { if (j.kind === "wire") s += `<path class="bb-hit" data-jumper="${i}" d="${roundedPath(courses[i], 4)}"/>`; });
    if (plan.boards > 1) for (const b of boards) s += `<rect class="bb-grip" data-board="${b}" x="${places[b].x + 7}" y="${places[b].y + 84}" width="18" height="32" rx="4"/>`;
  }
  return s + "</svg>";
}
