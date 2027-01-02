/** Arrangement of a board derived from its module definition: groups in columns, header pins, bus strip. */
import { expand } from "./names.ts";
import type { Group, GroupDef, Layout, ModuleDef, Panel, Pin, Unit } from "./types.ts";

/** Lines of the bus cable in the order of the bus strip. */
export const BUS_LINES = ["CLK", "NCLK", "RESET", "B0", "B1", "B2", "B3", "B4", "B5", "B6", "B7", "X0", "X1", "X2"];
/** Dimensions in drawing units: pin pitch, unit width and header, group padding, width and title, board header, bus strip. */
export const PITCH = 24, UNIT_W = 170, UNIT_HEAD = 16, GROUP_PAD = 7, GROUP_W = UNIT_W + 2 * GROUP_PAD, GROUP_TITLE = 22,
  HEADER = 38, BUS_H = 60, GAP = 10, BUS_PITCH = 36;
/** Step of the grid on which users place the parts of their own boards. */
export const GRID = 24;
/** Models that the user operates, and models that only show something. */
export const INPUT_MODELS = ["SWITCH", "BUTTON", "CLOCK", "CONSTANT", "SENSOR", "ROTARY_ENCODER"];
export const OUTPUT_MODELS = ["LED", "DIGIT", "HEX_DISPLAY", "DECIMAL_DISPLAY", "BUZZER"];

/** The single wires of a row, which may name vectors ("A[0:3]") and more than two pins; all start at the first pin. */
export function wirePairs(row: string[]): [string, string][] {
  const names = row.map(expand), width = Math.max(...names.map((n) => n.length));
  return Array.from({ length: width }, (_, i) => names.map((n) => (n.length > 1 ? n[i] : n[0])))
    .flatMap((pins) => pins.slice(1).map((pin): [string, string] => [pins[0], pin]));
}
const expandAll = (list: string[] | undefined): string[] => (list || []).flatMap(expand);

/**
 * Display name of a pin.
 * @param pin pin name as used in the data
 * @param labels own names from the module definition, which win
 * @returns the label; an active-low pin such as nCLR is shown as ¬CLR
 */
export function pinLabel(pin: string, labels?: Record<string, string>): string {
  if (labels && labels[pin]) return labels[pin];
  return pin.replace(/^n(?=[A-Z0-9])/, "¬").replace(/^(\d)n(?=[A-Z])/, "$1¬");
}

/** Title of a module. The boards with a word as their id, such as the main board, are known by their name alone. */
export const moduleTitle = (module: { id: string; name: string }): string => (/^[a-z]/.test(module.id) ? "" : module.id + " · ") + module.name;

/** Number of pin rows a unit needs; displays need room for their picture even with few pins. */
function rows(unit: Unit): number {
  let n = Math.max(unit.inputs.length, unit.outputs.length, 1);
  if (unit.model === "DIGIT") n = Math.max(n, 3);
  if (unit.model === "HEX_DISPLAY" || unit.model === "ROTARY_ENCODER" || unit.model === "DECIMAL_DISPLAY") n = Math.max(n, 2);
  if (unit.model === "DAC_COMPARATOR") n = Math.max(n, 4);
  return n;
}

/** Builds the units of a group: repeated units are numbered and vector pins are expanded. */
function unitsOf(group: GroupDef): Unit[] {
  const list: Unit[] = [];
  for (const def of group.units) {
    const n = def.count || 1;
    for (let k = 0; k < n; k++) {
      const labels: Record<string, string> = {};
      for (const key in def.labels || {}) for (const pin of expand(key)) labels[pin] = (def.labels as Record<string, string>)[key];
      list.push({
        ref: def.ref + ("count" in def ? k + 1 : ""), model: def.model, labels, params: def.params, note: def.note,
        inputs: expandAll(Object.keys(def.inputs || {})), outputs: expandAll(def.outputs),
        internalCount: expandAll(Object.keys(def.internal || {})).length,
        h: 0, gx: 0, gy: 0, x: 0, y: 0,
      });
    }
  }
  return list;
}

/** Side of a group: 0 if it holds only input parts (left), 2 if only displays (right), 1 for everything else. */
function sideOf(units: Unit[]): number {
  const visible = units.filter((u) => u.inputs.length || u.outputs.length || OUTPUT_MODELS.includes(u.model) || INPUT_MODELS.includes(u.model));
  if (visible.length && visible.every((u) => INPUT_MODELS.includes(u.model))) return 0;
  if (visible.length && visible.every((u) => OUTPUT_MODELS.includes(u.model))) return 2;
  return 1;
}

/** Pins of the bus strip, centred at the bottom edge of a board. */
function busStrip(w: number, h: number): Record<string, Pin> {
  const busX = (w - 13 * BUS_PITCH) / 2;
  return Object.fromEntries(BUS_LINES.map((line, i) => ["BUS." + line, { x: busX + i * BUS_PITCH, y: h - 20, kind: "bus" as const }]));
}

/** The layout of a finished board: its panel says where everything sits, and only the bus strip has pins. */
function panelLayout(def: ModuleDef, panel: Panel): Layout {
  const groups: Group[] = def.groups.map((group, index) => ({ title: group.title, units: unitsOf(group), h: 0, x: GAP, y: HEADER, side: 1, index }));
  const w = panel.w, h = HEADER + panel.h + BUS_H;
  return { def, groups, w, h, pins: {}, bus: busStrip(w, h) };
}

/**
 * Computes where everything on a board goes.
 * @param def module definition
 * @returns groups and units with positions, the board size and the position of every header and bus pin
 */
export function computeLayout(def: ModuleDef): Layout {
  if (def.panel) return panelLayout(def, def.panel);
  // Stack the units inside each group and note the total height of all groups.
  let total = 0;
  const groups: Group[] = def.groups.map((groupDef, index) => {
    const units = unitsOf(groupDef);
    let y = GROUP_TITLE;
    for (const unit of units) {
      unit.h = UNIT_HEAD + rows(unit) * PITCH + 4;
      unit.gx = GROUP_PAD; unit.gy = y;
      y += unit.h + 5;
    }
    const h = y + GROUP_PAD - 5;
    total += h + GAP;
    return { title: groupDef.title, chip: groupDef.chip, note: groupDef.note, units, h, x: 0, y: 0, side: sideOf(units), index };
  });

  if (groups.length ? def.groups.every((group) => group.at) : def.level === "own") return placedLayout(def, groups);

  // Inputs (switches, buttons, clock) go to the left, displays to the right, logic in between.
  groups.sort((p, q) => p.side - q.side || p.index - q.index);

  // Choose a number of columns that gives a board of roughly 4:3, then fill the columns from the left.
  // A new column starts when the side changes or the column has reached its share of the height.
  let columns = Math.max(2, Math.min(7, Math.round(Math.sqrt(total / GROUP_W / 0.75))));
  if (total < 420) columns = 2;
  const target = total / columns;
  let column = 0, y = 0, maxH = 0;
  let previous: Group | null = null;
  for (const group of groups) {
    const sideChanges = previous !== null && group.side !== previous.side;
    if (y > 0 && (sideChanges || (y + group.h / 2 > target && column < columns - 1))) { column++; y = 0; }
    previous = group;
    group.x = GAP + column * (GROUP_W + GAP); group.y = HEADER + GAP + y;
    y += group.h + GAP;
    maxH = Math.max(maxH, y);
  }
  const strip = def.strip !== false;
  const w = Math.max((column + 1) * (GROUP_W + GAP) + GAP, strip ? 13 * BUS_PITCH + 60 : 2 * (GROUP_W + GAP) + GAP);
  const h = HEADER + GAP + maxH + (strip ? BUS_H : 0);
  return { def, groups, w, h, pins: headerPins(groups), bus: strip ? busStrip(w, h) : {} };
}

/** Header pins: inputs on the left edge of a unit, outputs on the right edge. Also gives the units their places. */
function headerPins(groups: Group[]): Record<string, Pin> {
  const pins: Record<string, Pin> = {};
  for (const group of groups) for (const unit of group.units) {
    unit.x = group.x + unit.gx; unit.y = group.y + unit.gy;
    unit.inputs.forEach((p, i) => (pins[unit.ref + "." + p] = { x: unit.x + 13, y: unit.y + UNIT_HEAD + PITCH / 2 + i * PITCH, kind: "in" }));
    unit.outputs.forEach((p, i) => (pins[unit.ref + "." + p] = { x: unit.x + UNIT_W - 13, y: unit.y + UNIT_HEAD + PITCH / 2 + i * PITCH, kind: "out" }));
  }
  return pins;
}

/** The layout of a board built by a user: every block sits where it was put. The blocks keep their order. */
function placedLayout(def: ModuleDef, groups: Group[]): Layout {
  let right = 0, bottom = 0;
  def.groups.forEach((group, i) => {
    const [x, y] = group.at as [number, number];
    groups[i].x = GAP + x * GRID; groups[i].y = HEADER + GAP + y * GRID;
    right = Math.max(right, groups[i].x + GROUP_W); bottom = Math.max(bottom, groups[i].y + groups[i].h);
  });
  const strip = def.strip !== false;
  const w = Math.max(right + GAP, strip ? 13 * BUS_PITCH + 60 : 2 * (GROUP_W + GAP) + GAP), h = Math.max(bottom, HEADER + GAP + 4 * GRID) + GAP + (strip ? BUS_H : 0);
  return { def, groups, w, h, pins: headerPins(groups), bus: strip ? busStrip(w, h) : {} };
}
