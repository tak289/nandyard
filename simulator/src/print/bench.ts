/**
 * Print drawing of the bench: boards, pins and wires as stand-alone SVG, light, and producible without a browser.
 * Made for typesetting: no filters, no embedded HTML, text stays text, and the same input gives the same output.
 * With `crop`, every board shows only the groups that carry a wire; the font size stays the same.
 */
import { BUS_PITCH, GAP, GROUP_PAD, GROUP_TITLE, GROUP_W, HEADER, PITCH, UNIT_HEAD, UNIT_W, computeLayout, pinLabel } from "../layout.ts";
import { expand } from "../names.ts";
import type { Group, ModuleDef, Setup, Unit } from "../types.ts";

export interface Options {
  /** Draw only the groups that carry a wire. */
  crop?: boolean;
  /** With crop: inside the groups, draw only the units that carry a wire; three dots mark what was left out. */
  units?: boolean;
  /** State of the parts, e.g. { "H.L0": 1, "H.S1": 1 }: lit LEDs, switch positions, digits. */
  state?: Record<string, number>;
  /** "ortho": wires as right-angled lines in tracks of their own, one colour per net. Always draws the cropped view. */
  wires?: "curved" | "ortho";
  /** Only with wires "ortho": bus lines such as ["CLK", "RESET"] that are shown as a label at the pin instead of a line. */
  labels?: string[];
}

interface PinAt { x: number; y: number; kind: "in" | "out" | "bus" }
/** A board as it is drawn: possibly cropped, with the positions of its pins. */
interface Plate { ref: string; def: ModuleDef; x: number; y: number; w: number; h: number; groups: Group[]; pins: Map<string, PinAt>; busY: number }

// Colours that carry on paper, and dash patterns that tell wires apart even without colour.
const COLORS = ["#c0392b", "#1f6fb2", "#1e8449", "#8e44ad", "#d35400", "#0e7c86", "#5d6d7e", "#7d6608"];
const DASHES = ["", "11 5", "3 5", "15 5 3 5"];
/** Models that are drawn as a part of their own and not labelled as a chip. */
const NOT_A_CHIP = ["SWITCH", "BUTTON", "CLOCK", "LED", "CONSTANT", "DIGIT", "BUZZER", "EMPTY"];
/** Models that get no small chip picture between their pins. */
const NO_PICTURE = [...NOT_A_CHIP, "HEX_DISPLAY", "DECIMAL_DISPLAY", "DAC_COMPARATOR", "SENSOR", "ROTARY_ENCODER"];
const FONT = 'font-family="DejaVu Sans, Verdana, sans-serif"';
const MAINBOARD = "mainboard";

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** A number with at most two decimals. */
const num = (x: number): string => String(Math.round(x * 100) / 100);
const text = (x: number, y: number, s: string, size: number, more = ""): string => `<text x="${num(x)}" y="${num(y)}" font-size="${size}"${more}>${esc(s)}</text>`;

/**
 * The wires of a setup as pairs of single pins.
 * Rows with more than two pins and vectors such as Q[0:3] are resolved.
 */
export function wirePairs(setup: Setup): [string, string][] {
  const pairs: [string, string][] = [];
  for (const row of setup.wires || []) {
    const expanded = row.map(expand), width = Math.max(...expanded.map((names) => names.length));
    for (let i = 0; i < width; i++) {
      const pins = expanded.map((names) => (names.length > 1 ? names[i] : names[0]));
      for (let j = 1; j < pins.length; j++) if (pins[j - 1] && pins[j]) pairs.push([pins[j - 1], pins[j]]);
    }
  }
  return pairs;
}

/** Text with a white outline, so that it stays readable above wires. */
function label(x: number, y: number, s: string, size: number, more = ""): string {
  // The outline copy must not carry the fill of the text itself.
  const attrs = `x="${num(x)}" y="${num(y)}" font-size="${size}"`, noFill = more.replace(/ fill="[^"]*"/, "");
  return `<text ${attrs}${noFill} fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round">${esc(s)}</text><text ${attrs}${more}>${esc(s)}</text>`;
}

/** Reference and pin names of a unit; they are drawn in the top layer, above the wires. */
function unitLabels(unit: Unit, x: number, y: number): string {
  const isChip = !NOT_A_CHIP.includes(unit.model);
  let s = label(x + UNIT_W / 2, y + 12, unit.ref + (isChip ? " · " + unit.model : ""), 10, ' fill="#444" text-anchor="middle"');
  unit.inputs.forEach((p, i) => (s += label(x + 25, y + UNIT_HEAD + PITCH / 2 + i * PITCH + 4, pinLabel(p, unit.labels), 11)));
  unit.outputs.forEach((p, i) => (s += label(x + UNIT_W - 25, y + UNIT_HEAD + PITCH / 2 + i * PITCH + 4, pinLabel(p, unit.labels), 11, ' text-anchor="end"')));
  return s;
}

/**
 * Draws the frame of a unit and the picture of its model in black and white.
 * @param ref full reference "board.unit", used to look up its state
 */
function drawUnit(unit: Unit, ref: string, x: number, y: number, state: Record<string, number>): string {
  const model = unit.model, midY = y + UNIT_HEAD + (unit.h - UNIT_HEAD - 4) / 2, value = state[ref] || 0;
  let s = `<rect x="${num(x)}" y="${num(y)}" width="${UNIT_W}" height="${unit.h}" rx="4" fill="#fff" stroke="#8a8f98" stroke-width="0.8"/>`;
  if (model === "SWITCH" || model === "SENSOR") {
    s += `<rect x="${num(x + 16)}" y="${num(midY - 11)}" width="46" height="22" rx="11" fill="${value ? "#cfd4da" : "#fff"}" stroke="#222"/>`;
    s += `<circle cx="${num(x + (value ? 51 : 27))}" cy="${num(midY)}" r="9" fill="#222"/>`;
  } else if (model === "BUTTON") {
    s += `<circle cx="${num(x + 30)}" cy="${num(midY)}" r="12" fill="${value ? "#222" : "#fff"}" stroke="#222" stroke-width="2"/>`;
  } else if (model === "CLOCK") {
    // A square wave.
    s += `<path d="M${num(x + 16)} ${num(midY + 6)}h8v-12h10v12h10v-12h8" fill="none" stroke="#222" stroke-width="1.5"/>`;
  } else if (model === "CONSTANT") {
    s += text(x + 18, midY + 4, String((unit.params && (unit.params as Record<string, unknown>).value) ?? ""), 11, ' font-family="DejaVu Sans Mono, monospace"');
  } else if (model === "LED" || model === "BUZZER") {
    const count = Math.max(1, unit.inputs.length + unit.internalCount);
    for (let i = 0; i < count; i++) {
      const cx = count === 1 ? x + UNIT_W - 30 : x + UNIT_W - 18 - i * 19, on = (value >> i) & 1;
      s += `<circle cx="${num(cx)}" cy="${num(midY)}" r="${count === 1 ? 10 : 7}" fill="${on ? "#222" : "#fff"}" stroke="#222" stroke-width="1.5"/>`;
      // A single lit LED gets rays, which reads better in print than a filled circle alone.
      if (on && count === 1) for (let k = 0; k < 8; k++) {
        const angle = (k * Math.PI) / 4;
        s += `<line x1="${num(cx + 13 * Math.cos(angle))}" y1="${num(midY + 13 * Math.sin(angle))}" x2="${num(cx + 17 * Math.cos(angle))}" y2="${num(midY + 17 * Math.sin(angle))}" stroke="#222" stroke-width="1.2"/>`;
      }
    }
  } else if (model === "DIGIT") {
    const SEGMENTS: Record<string, number[]> = { a: [8, 5, 20, 4], b: [28, 9, 4, 18], c: [28, 31, 4, 18], d: [8, 49, 20, 4], e: [6, 31, 4, 18], f: [6, 9, 4, 18], g: [8, 27, 20, 4] };
    const DIGITS = ["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg"];
    // Without a known state the digit stays dark instead of showing 0.
    const dx = x + UNIT_W - 52, dy = midY - 28, lit = ref in state ? DIGITS[value] || "" : "";
    s += `<rect x="${num(dx)}" y="${num(dy)}" width="38" height="56" rx="4" fill="#fff" stroke="#222"/>`;
    for (const k in SEGMENTS) s += `<rect x="${num(dx + SEGMENTS[k][0])}" y="${num(dy + SEGMENTS[k][1])}" width="${SEGMENTS[k][2]}" height="${SEGMENTS[k][3]}" rx="1.5" fill="${lit.includes(k) ? "#222" : "#dcdfe4"}"/>`;
  } else if (model === "HEX_DISPLAY" || model === "DECIMAL_DISPLAY") {
    const width = model === "HEX_DISPLAY" ? 60 : 78;
    s += `<rect x="${num(x + UNIT_W / 2 - width / 2)}" y="${num(midY - 16)}" width="${width}" height="32" rx="4" fill="#fff" stroke="#222"/>`;
    if (ref in state) s += text(x + UNIT_W / 2, midY + 8, model === "HEX_DISPLAY" ? (value & 255).toString(16).toUpperCase().padStart(2, "0") : String(value), 22, ' text-anchor="middle" font-family="DejaVu Sans Mono, monospace"');
  } else if (unit.inputs.length && unit.outputs.length && !NO_PICTURE.includes(model)) {
    // A small chip picture between inputs and outputs.
    const legs = Math.min(7, Math.max(3, Math.max(unit.inputs.length, unit.outputs.length) + 1)), width = 15, height = legs * 5 + 3, cx = x + UNIT_W / 2 + 2, y0 = midY - height / 2;
    for (let i = 0; i < legs; i++) s += `<rect x="${num(cx - width / 2 - 4)}" y="${num(y0 + 3 + i * 5)}" width="${width + 8}" height="2.4" fill="#777"/>`;
    s += `<rect x="${num(cx - width / 2)}" y="${num(y0)}" width="${width}" height="${num(height)}" rx="1.5" fill="#333"/><path d="M${num(cx - 2.5)} ${num(y0)} a2.5 2.5 0 0 0 5 0z" fill="#999"/>`;
  }
  return s;
}

/** Pin symbol: input open, output filled, bus as a diamond. The kind stays recognisable without colour. */
function pinSymbol(pin: PinAt): string {
  if (pin.kind === "bus") return `<path d="M${num(pin.x)} ${num(pin.y - 8)}l8 8l-8 8l-8-8z" fill="#fff" stroke="#222" stroke-width="2"/>`;
  return `<circle cx="${num(pin.x)}" cy="${num(pin.y)}" r="7" fill="${pin.kind === "out" ? "#222" : "#fff"}" stroke="#222" stroke-width="2.2"/>`;
}

/** Three dots at the bottom of a group from which units were left out. */
function omissionMark(x: number, y: number): string {
  return `<path d="M${num(x - 9)} ${num(y)}h0M${num(x)} ${num(y)}h0M${num(x + 9)} ${num(y)}h0" stroke="#555" stroke-width="3" stroke-linecap="round"/>`;
}

/** The board that a wire end is drawn on: bus pins belong to the board at the other end, or to the first board. */
function ownerOf(pin: string, other: string, first: string): string {
  return pin.startsWith("BUS.") ? (other.startsWith("BUS.") ? first : other.split(".")[0]) : pin.split(".")[0];
}

/**
 * Draws a setup as SVG.
 * @param setup boards and wires; with an editor section the boards keep their positions (unless cropped)
 * @param defs definitions of all modules of the setup
 * @param options what to show and how to draw the wires
 * @throws if a module of the setup is missing in defs
 */
export function drawBench(setup: Setup, defs: Record<string, ModuleDef>, options: Options = {}): string {
  if (options.wires === "ortho") return drawRouted(setup, defs, options);
  const pairs = wirePairs(setup), state = options.state || {};
  const first = setup.boards.length ? setup.boards[0].ref : "";
  // The pins in use on each board.
  const usedPins = new Map<string, Set<string>>();
  const note = (ref: string, pin: string) => { if (!usedPins.has(ref)) usedPins.set(ref, new Set()); (usedPins.get(ref) as Set<string>).add(pin); };
  const ends = pairs.map(([a, b]) => {
    const boardA = ownerOf(a, b, first), boardB = ownerOf(b, a, first);
    note(boardA, a); note(boardB, b);
    return { a, b, boardA, boardB };
  });

  // Lay out the boards. A cropped board keeps only its wired groups and closes the gaps.
  const plates: Plate[] = [];
  const shortened = new Set<Group>();
  let x = 0;
  for (const b of setup.boards) {
    const def = defs[b.module];
    if (!def) throw new Error("unknown module " + b.module);
    const L = computeLayout(def), mine = usedPins.get(b.ref) || new Set<string>();
    const isWired = (unit: Unit): boolean => [...unit.inputs, ...unit.outputs].some((pin) => mine.has(b.ref + "." + unit.ref + "." + pin));
    const pins = new Map<string, PinAt>();
    let groups = L.groups, w = L.w, h = L.h, busY = L.h - 20;
    const busPins = Object.keys(L.bus).filter((p) => !options.crop || mine.has(p));
    if (options.crop) {
      groups = L.groups.filter((g) => g.units.some(isWired));
      if (!groups.length && !busPins.length) continue;
      if (options.units) for (const g of groups) {
        // Keep only the wired units and restack them.
        const all = g.units.length;
        g.units = g.units.filter(isWired);
        let y = GROUP_TITLE;
        for (const unit of g.units) { unit.gy = y; y += unit.h + 5; }
        const missing = all - g.units.length;
        g.h = y + GROUP_PAD - 5 + (missing ? 12 : 0);
        if (missing) shortened.add(g);
      }
      // Push the remaining groups together, column by column.
      const columns = [...new Set(groups.map((g) => g.x))].sort((p, q) => p - q);
      let maxH = 0;
      columns.forEach((columnX, index) => {
        let y = HEADER + GAP;
        for (const g of groups.filter((q) => q.x === columnX).sort((p, q) => p.y - q.y)) {
          g.x = GAP + index * (GROUP_W + GAP); g.y = y;
          for (const unit of g.units) { unit.x = g.x + unit.gx; unit.y = g.y + unit.gy; }
          y += g.h + GAP;
        }
        maxH = Math.max(maxH, y);
      });
      w = Math.max(columns.length * (GROUP_W + GAP) + GAP, busPins.length ? (busPins.length - 1) * BUS_PITCH + 60 : 0, 150);
      h = Math.max(maxH, HEADER + GAP) + (busPins.length ? 50 : 0);
      busY = h - 20;
    }
    for (const g of groups) for (const unit of g.units) {
      unit.inputs.forEach((pin, i) => pins.set(b.ref + "." + unit.ref + "." + pin, { x: unit.x + 13, y: unit.y + UNIT_HEAD + PITCH / 2 + i * PITCH, kind: "in" }));
      unit.outputs.forEach((pin, i) => pins.set(b.ref + "." + unit.ref + "." + pin, { x: unit.x + UNIT_W - 13, y: unit.y + UNIT_HEAD + PITCH / 2 + i * PITCH, kind: "out" }));
    }
    if (options.crop) busPins.forEach((p, i) => pins.set(p, { x: (w - (busPins.length - 1) * BUS_PITCH) / 2 + i * BUS_PITCH, y: busY, kind: "bus" }));
    else for (const p of busPins) pins.set(p, { x: L.bus[p].x, y: L.bus[p].y, kind: "bus" });
    const at = !options.crop && setup.editor && setup.editor.positions ? setup.editor.positions[b.ref] : undefined;
    plates.push({ ref: b.ref, def, x: at ? Number(at[0]) || 0 : x, y: at ? Number(at[1]) || 0 : 0, w, h, groups, pins, busY });
    x += w + (options.crop ? 60 : 90);
  }

  // Three layers: boards (s), wires, and the labels on top.
  let s = "", top = "";
  const plateOf = new Map(plates.map((p) => [p.ref, p]));
  // Bus cable between neighbouring boards.
  for (let i = 0; i + 1 < plates.length; i++) {
    const a = plates[i], b = plates[i + 1];
    if (![...a.pins.keys(), ...b.pins.keys()].some((k) => k.startsWith("BUS."))) continue;
    const x1 = a.x + a.w, y1 = a.y + a.h - 24, x2 = b.x, y2 = b.y + b.h - 24, bend = Math.max(30, Math.abs(x2 - x1) / 2);
    const path = `M${num(x1)} ${num(y1)} C${num(x1 + bend)} ${num(y1)},${num(x2 - bend)} ${num(y2)},${num(x2)} ${num(y2)}`;
    s += `<path d="${path}" fill="none" stroke="#9aa0a6" stroke-width="20"/><path d="${path}" fill="none" stroke="#fff" stroke-width="1" stroke-dasharray="2 4"/>`;
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of plates) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x + p.w); maxY = Math.max(maxY, p.y + p.h);
    let labels = "";
    s += `<g transform="translate(${num(p.x)},${num(p.y)})">`;
    s += `<rect width="${num(p.w)}" height="${num(p.h)}" rx="12" fill="#eef1f5" stroke="#222" stroke-width="1.6"/>`;
    s += text(14, 25, (p.def.id === MAINBOARD ? "" : p.def.id + " · ") + p.def.name + "   [" + p.ref + "]", 15, ' font-weight="700"');
    for (const g of p.groups) {
      s += `<rect x="${num(g.x)}" y="${num(g.y)}" width="${GROUP_W}" height="${num(g.h)}" rx="6" fill="#f8f9fb" stroke="#555" stroke-width="0.9"/>`;
      labels += label(g.x + GROUP_PAD, g.y + 15, g.title, 12, ' font-weight="700"');
      if (g.chip) s += text(g.x + GROUP_W - GROUP_PAD, g.y + 15, g.chip, 10, ' fill="#444" text-anchor="end"');
      if (shortened.has(g)) s += omissionMark(g.x + GROUP_W / 2, g.y + g.h - 8);
      for (const unit of g.units) { s += drawUnit(unit, p.ref + "." + unit.ref, unit.x, unit.y, state); labels += unitLabels(unit, unit.x, unit.y); }
    }
    for (const [name, pin] of p.pins) if (pin.kind === "bus") labels += label(pin.x, pin.y - 14, pinLabel(name.slice(4)), 10, ' text-anchor="middle"');
    if ([...p.pins.values()].some((pin) => pin.kind === "bus")) s += text(14, p.busY + 4, "Bus", 10, ' fill="#444"');
    for (const pin of p.pins.values()) s += pinSymbol(pin);
    s += "</g>";
    top += `<g transform="translate(${num(p.x)},${num(p.y)})">${labels}</g>`;
  }

  // Wires hang like on the screen. A white outline below each keeps crossings readable.
  let wires = "";
  ends.forEach((end, i) => {
    const plateA = plateOf.get(end.boardA), plateB = plateOf.get(end.boardB);
    const pinA = plateA && plateA.pins.get(end.a), pinB = plateB && plateB.pins.get(end.b);
    if (!plateA || !plateB || !pinA || !pinB) return;
    const ax = plateA.x + pinA.x, ay = plateA.y + pinA.y, bx = plateB.x + pinB.x, by = plateB.y + pinB.y;
    const sag = 25 + Math.min(110, Math.hypot(bx - ax, by - ay) * 0.18);
    const path = `M${num(ax)} ${num(ay)} C${num(ax)} ${num(ay + sag)},${num(bx)} ${num(by + sag)},${num(bx)} ${num(by)}`;
    maxY = Math.max(maxY, Math.max(ay, by) + sag * 0.75 + 4);
    // Shifting the dash pattern with every round of colours gives 32 distinct combinations.
    const color = COLORS[i % COLORS.length], dash = DASHES[(i + Math.floor(i / COLORS.length)) % DASHES.length];
    wires += `<path d="${path}" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/>`;
    wires += `<path d="${path}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
    wires += `<circle cx="${num(ax)}" cy="${num(ay)}" r="2.6" fill="${color}"/><circle cx="${num(bx)}" cy="${num(by)}" r="2.6" fill="${color}"/>`;
  });
  if (!plates.length) { minX = minY = 0; maxX = maxY = 10; }
  const margin = 6, viewBox = [minX - margin, minY - margin, maxX - minX + 2 * margin, maxY - minY + 2 * margin];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox.map(num).join(" ")}" width="${num(viewBox[2])}" height="${num(viewBox[3])}" ${FONT} fill="#111">${s}${wires}${top}</svg>`;
}

// ---------------------------------------------------------------- right-angled wire routing

/** A pin in the routed drawing; channel is the index of the channel it opens into (-1 for bus pins). */
interface RoutedPin { ref: string; name: string; kind: "in" | "out" | "bus"; channel: number; x: number; y: number }
/** A group of the routed drawing; shortened marks groups from which units were left out. */
type RoutedGroup = Group & { shortened?: boolean };
/** A board of the routed drawing: columns of groups with a channel before, between and after them. */
interface RoutedPlate {
  ref: string; def: ModuleDef; columns: RoutedGroup[][]; pins: RoutedPin[]; bus: RoutedPin[]; x: number; w: number;
  /** Left edge (relative to the board) and width of every channel. */
  channelX: number[]; channelW: number[];
  /** y below the lowest group. */
  bottom: number;
}
/** A net of the routed drawing. */
interface RoutedNet {
  index: number; pins: RoutedPin[];
  /** x of the vertical track of this net in each channel it uses, keyed "board/channel". */
  trackX: Map<string, number>;
  /** Index of its horizontal track below the groups, or -1 if it needs none. */
  crossTrack: number;
}

/** Distance between two lines in a channel. */
const TRACK = 7;
/** Room for a label in a channel. */
const LABEL_W = 28;

/**
 * Draws the cropped view with routed lines.
 *
 * Between the columns lie channels in which every net has a vertical track of its own. Outputs leave to the
 * right into a channel, inputs to the left. Nets that reach several channels or the bus strip are joined on a
 * horizontal track of their own below the groups. This way no two lines ever lie on top of each other, even
 * if many lead to the same pin.
 */
function drawRouted(setup: Setup, defs: Record<string, ModuleDef>, options: Options): string {
  const state = options.state || {}, pairs = wirePairs(setup);
  const first = setup.boards.length ? setup.boards[0].ref : "";

  // Nets: pins that hang together through wires (union-find). A bus pin counts once per board it is wired on.
  const parent = new Map<string, string>();
  const find = (key: string): string => { let root = key; while (parent.get(root) !== root) root = parent.get(root) as string; parent.set(key, root); return root; };
  const keyOf = (pin: string, ref: string): string => ref + "|" + pin;
  // Bus lines that appear as a label at the pin instead of a line: their wires join no net.
  const labelled = new Set((options.labels || []).map((line) => "BUS." + line)), labelAt = new Map<string, string>();
  for (const [a, b] of pairs) {
    const keyA = keyOf(a, ownerOf(a, b, first)), keyB = keyOf(b, ownerOf(b, a, first));
    for (const key of [keyA, keyB]) if (!parent.has(key)) parent.set(key, key);
    if (labelled.has(a) && !b.startsWith("BUS.")) { labelAt.set(keyB, pinLabel(a.slice(4))); continue; }
    if (labelled.has(b) && !a.startsWith("BUS.")) { labelAt.set(keyA, pinLabel(b.slice(4))); continue; }
    parent.set(find(keyA), find(keyB));
  }
  const isUsed = (ref: string, pin: string): boolean => parent.has(keyOf(pin, ref));

  // Boards: the used groups (and units) in columns, stacked vertically.
  const plates: RoutedPlate[] = [];
  for (const b of setup.boards) {
    const def = defs[b.module];
    if (!def) throw new Error("unknown module " + b.module);
    const L = computeLayout(def);
    const isWired = (unit: Unit): boolean => [...unit.inputs, ...unit.outputs].some((pin) => isUsed(b.ref, b.ref + "." + unit.ref + "." + pin));
    const groups: RoutedGroup[] = L.groups.filter((g) => g.units.some(isWired));
    const bus = Object.keys(L.bus).filter((p) => isUsed(b.ref, p) && !labelled.has(p));
    if (!groups.length && !bus.length) continue;
    const columnXs = [...new Set(groups.map((g) => g.x))].sort((p, q) => p - q);
    const columns = columnXs.map((columnX) => groups.filter((g) => g.x === columnX).sort((p, q) => p.y - q.y));
    const pins: RoutedPin[] = [];
    let bottom = HEADER + GAP;
    columns.forEach((column, index) => {
      let y = HEADER + GAP;
      for (const g of column) {
        const all = g.units.length;
        if (options.units) g.units = g.units.filter(isWired);
        let gy = GROUP_TITLE;
        for (const unit of g.units) { unit.gy = gy; gy += unit.h + 5; }
        g.shortened = all > g.units.length;
        g.h = gy + GROUP_PAD - 5 + (g.shortened ? 12 : 0);
        g.y = y;
        // Inputs open into the channel left of their column, outputs into the one on the right.
        for (const unit of g.units) {
          unit.y = g.y + unit.gy;
          unit.inputs.forEach((pin, i) => pins.push({ ref: b.ref, name: b.ref + "." + unit.ref + "." + pin, kind: "in", channel: index, x: 0, y: unit.y + UNIT_HEAD + PITCH / 2 + i * PITCH }));
          unit.outputs.forEach((pin, i) => pins.push({ ref: b.ref, name: b.ref + "." + unit.ref + "." + pin, kind: "out", channel: index + 1, x: 0, y: unit.y + UNIT_HEAD + PITCH / 2 + i * PITCH }));
        }
        y += g.h + GAP;
      }
      bottom = Math.max(bottom, y);
    });
    plates.push({ ref: b.ref, def, columns, pins, bus: bus.map((p) => ({ ref: b.ref, name: p, kind: "bus" as const, channel: -1, x: 0, y: 0 })), x: 0, w: 0, channelX: [], channelW: [], bottom });
  }

  // Collect the pins of each net. Nets with a single pin are not drawn.
  const netOfRoot = new Map<string, RoutedNet>();
  for (const p of plates) for (const pin of [...p.pins, ...p.bus]) {
    const key = keyOf(pin.name, p.ref);
    if (!parent.has(key)) continue;
    const root = find(key);
    if (!netOfRoot.has(root)) netOfRoot.set(root, { index: netOfRoot.size, pins: [], trackX: new Map(), crossTrack: -1 });
    (netOfRoot.get(root) as RoutedNet).pins.push(pin);
  }
  const nets = [...netOfRoot.values()].filter((net) => net.pins.length > 1);

  // Tracks per channel. Nets that only come from the left get the leftmost tracks, then nets from both sides,
  // then nets that only come from the right. That way stubs rarely lie on each other.
  let x = 0;
  for (const p of plates) {
    const channels = p.columns.length + 1;
    p.x = x;
    let left = 0;
    for (let c = 0; c < channels; c++) {
      const inside = nets.filter((net) => net.pins.some((pin) => pin.ref === p.ref && pin.channel === c));
      const rank = (net: RoutedNet): number => {
        const here = net.pins.filter((pin) => pin.ref === p.ref && pin.channel === c);
        const fromLeft = here.some((pin) => pin.kind === "out"), fromRight = here.some((pin) => pin.kind === "in");
        return fromLeft && fromRight ? 1 : fromLeft ? 0 : 2;
      };
      inside.sort((a, b) => rank(a) - rank(b) || a.index - b.index);
      // Labels stand in the channel right at the pin: on the right for inputs of the next column, on the left for outputs of the previous one.
      const hasLabel = (kind: string): boolean => p.pins.some((pin) => pin.channel === c && pin.kind === kind && labelAt.has(keyOf(pin.name, p.ref)));
      const labelLeft = hasLabel("out") ? LABEL_W : 0, labelRight = hasLabel("in") ? LABEL_W : 0;
      const tracksW = inside.length ? 2 * TRACK + (inside.length - 1) * TRACK : 0;
      const width = Math.max(GAP, tracksW + labelLeft + labelRight);
      inside.forEach((net, i) => net.trackX.set(p.ref + "/" + c, p.x + left + labelLeft + (width - labelLeft - labelRight - (inside.length - 1) * TRACK) / 2 + i * TRACK));
      p.channelX.push(left); p.channelW.push(width);
      left += width + (c < p.columns.length ? GROUP_W : 0);
    }
    p.w = Math.max(left, 150, p.bus.length ? (p.bus.length - 1) * BUS_PITCH + 60 : 0);
    for (const pin of p.pins) {
      // The column of a pin starts after the channel on its left.
      const c = pin.kind === "in" ? pin.channel : pin.channel - 1;
      pin.x = p.x + p.channelX[c] + p.channelW[c] + GROUP_PAD + (pin.kind === "in" ? 13 : UNIT_W - 13);
    }
    // Spread the bus pins below the columns, never below a channel.
    const slots: number[] = [];
    p.columns.forEach((_, index) => { for (let bx = 22; bx < GROUP_W - 10; bx += BUS_PITCH) slots.push(p.x + p.channelX[index] + p.channelW[index] + bx); });
    const below = slots.length;
    for (let i = below; i < p.bus.length; i++) slots.push(p.x + p.w - 20 - (i - below) * BUS_PITCH);
    p.bus.forEach((pin, i) => (pin.x = slots[i]));
    x += p.w + 50;
  }

  // Horizontal tracks below all groups, at the same height for all boards.
  const floor = Math.max(...plates.map((p) => p.bottom), HEADER + GAP);
  let crossTracks = 0;
  for (const net of nets) {
    const channels = new Set(net.pins.filter((pin) => pin.kind !== "bus").map((pin) => pin.ref + "/" + pin.channel));
    if (channels.size > 1 || net.pins.some((pin) => pin.kind === "bus")) net.crossTrack = crossTracks++;
  }
  const crossY = (net: RoutedNet): number => floor + 4 + net.crossTrack * TRACK;
  const hasBus = plates.some((p) => p.bus.length > 0);
  const height = floor + (crossTracks ? 4 + crossTracks * TRACK + 4 : 0) + (hasBus ? 56 : 0);
  for (const p of plates) for (const pin of p.bus) pin.y = height - 32;

  // Draw the boards.
  let s = "", top = "";
  for (let i = 0; i + 1 < plates.length; i++) {
    const a = plates[i], b = plates[i + 1];
    if (!a.bus.length || !b.bus.length) continue;
    s += `<path d="M${num(a.x + a.w)} ${num(height - 32)}H${num(b.x)}" fill="none" stroke="#9aa0a6" stroke-width="18"/>`;
  }
  for (const p of plates) {
    let labels = "";
    s += `<rect x="${num(p.x)}" width="${num(p.w)}" height="${num(height)}" rx="12" fill="#eef1f5" stroke="#222" stroke-width="1.6"/>`;
    s += text(p.x + 14, 25, (p.def.id === MAINBOARD ? "" : p.def.id + " · ") + p.def.name + "   [" + p.ref + "]", 15, ' font-weight="700"');
    p.columns.forEach((column, index) => {
      const gx = p.x + p.channelX[index] + p.channelW[index];
      for (const g of column) {
        s += `<rect x="${num(gx)}" y="${num(g.y)}" width="${GROUP_W}" height="${num(g.h)}" rx="6" fill="#f8f9fb" stroke="#555" stroke-width="0.9"/>`;
        labels += label(gx + GROUP_PAD, g.y + 15, g.title, 12, ' font-weight="700"');
        if (g.chip) s += text(gx + GROUP_W - GROUP_PAD, g.y + 15, g.chip, 10, ' fill="#444" text-anchor="end"');
        if (g.shortened) s += omissionMark(gx + GROUP_W / 2, g.y + g.h - 8);
        for (const unit of g.units) { s += drawUnit(unit, p.ref + "." + unit.ref, gx + GROUP_PAD, unit.y, state); labels += unitLabels(unit, gx + GROUP_PAD, unit.y); }
      }
    });
    for (const pin of p.bus) labels += label(pin.x, pin.y + 21, pinLabel(pin.name.slice(4)), 10, ' text-anchor="middle"');
    for (const pin of [...p.pins, ...p.bus]) if (isUsed(p.ref, pin.name) || pin.kind !== "bus") s += pinSymbol(pin);
    // Labels for bus lines: a short stub at the pin and the name of the line.
    for (const pin of p.pins) {
      const name = labelAt.get(keyOf(pin.name, p.ref));
      if (!name) continue;
      const direction = pin.kind === "in" ? -1 : 1;
      s += `<path d="M${num(pin.x + direction * 7)} ${num(pin.y)}h${direction * 7}" stroke="#222" stroke-width="1.6" data-label="${esc(name)}"/>`;
      labels += label(pin.x + direction * 16, pin.y + 3.2, name, 9, ` font-weight="700" text-anchor="${direction < 0 ? "end" : "start"}"`);
    }
    top += labels;
  }

  // Lines: one path per net with a white outline, and dots where lines branch.
  let wires = "";
  for (const net of nets) {
    const color = COLORS[net.index % COLORS.length], dash = DASHES[(net.index + Math.floor(net.index / COLORS.length)) % DASHES.length];
    const trackY = net.crossTrack >= 0 ? crossY(net) : 0;
    let path = "", dots = "";
    const dot = (px: number, py: number) => { dots += `<circle cx="${num(px)}" cy="${num(py)}" r="2.8" fill="${color}"/>`; };
    /** x of everything that reaches the horizontal track. */
    const reachX: number[] = [];
    const byChannel = new Map<string, RoutedPin[]>();
    for (const pin of net.pins) if (pin.kind !== "bus") { const key = pin.ref + "/" + pin.channel; if (!byChannel.has(key)) byChannel.set(key, []); (byChannel.get(key) as RoutedPin[]).push(pin); }
    for (const [key, pins] of byChannel) {
      // In each channel: a vertical piece spanning the pins (down to the horizontal track if there is one),
      // and a horizontal stub from every pin to it.
      const tx = net.trackX.get(key) as number, ys = pins.map((pin) => pin.y);
      const y1 = Math.min(...ys), y2 = net.crossTrack >= 0 ? trackY : Math.max(...ys);
      if (y2 > y1) path += `M${num(tx)} ${num(y1)}V${num(y2)}`;
      for (const pin of pins) {
        path += `M${num(pin.x)} ${num(pin.y)}H${num(tx)}`;
        if (pin.y > y1 && pin.y < y2) dot(tx, pin.y);
      }
      reachX.push(tx);
    }
    for (const pin of net.pins) if (pin.kind === "bus") { path += `M${num(pin.x)} ${num(pin.y - 8)}V${num(trackY)}`; reachX.push(pin.x); }
    if (net.crossTrack >= 0) {
      const x1 = Math.min(...reachX), x2 = Math.max(...reachX);
      if (x2 > x1) path += `M${num(x1)} ${num(trackY)}H${num(x2)}`;
      for (const tx of reachX) if (tx > x1 && tx < x2) dot(tx, trackY);
    }
    wires += `<path d="${path}" fill="none" stroke="#fff" stroke-width="5.5" stroke-linecap="round"/>`;
    wires += `<path d="${path}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" data-net="${net.index}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>${dots}`;
  }
  const width = plates.length ? plates[plates.length - 1].x + plates[plates.length - 1].w : 10, margin = 6;
  const viewBox = [-margin, -margin, width + 2 * margin, (plates.length ? height : 10) + 2 * margin];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox.map(num).join(" ")}" width="${num(viewBox[2])}" height="${num(viewBox[3])}" ${FONT} fill="#111">${s}${wires}${top}</svg>`;
}
