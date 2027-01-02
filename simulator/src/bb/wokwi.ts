/**
 * Export of the breadboard build as a project for the Wokwi simulator (https://wokwi.com): the breadboards
 * with all parts and wires (diagram.json) and a custom chip for every chip type. Uses no browser API.
 *
 * The parts of Wokwi have other sizes than those of the drawing in Nandyard, so the build is planned anew
 * with their shape. The result has the same chips and nets, but other holes.
 */
import { jumperColor } from "./svg.ts";
import { planBreadboard, type Chips, type Hole, type Part, type PartKind, type PlanInput, type PlanShape } from "./plan.ts";
import type { ModuleDef } from "../types";
import { BORDER, PITCH, assembly, hasChip, pinNames, wokwiChip } from "./wokwi-chips.ts";

// Sizes in the pixels of Wokwi (96 per inch), read from the running simulator.
const X1 = 26, ROW_Y = [51, 60.6, 70.2, 79.8, 89.4, 118.2, 127.8, 137.4, 147, 156.6];
const RAIL_Y = { tp: 12.3, tn: 22.3, bp: 186.3, bn: 196.3 }, RAIL_X1 = 46, RAIL_HOLES = 50;
const HEIGHT = 208.6, LANE = 5, MARGIN = 30, TRUNK = 14, TRUNK_LANE = 4;
/** A custom chip is a small board: pin 1 from its corner, distance of the two rows of pins, width and border. */
const CHIP = { x: 4.8, y: 8.58, rows: 103.79, width: 113.4, border: BORDER };
const RESISTOR = { width: 58.8, height: 11.3 };
/** A part that stands beside the breadboards, with its size and the names of its pins per pin of the plan. */
interface Beside { type: string; width: number; height: number; pins: string[]; attrs: Record<string, string>; rotate?: number;
  /** Distance of the pins from the left edge, if they are all there. */
  inset?: number }
const BESIDE: Partial<Record<PartKind, Beside>> = {
  display: { type: "wokwi-7segment", width: 48, height: 84, pins: ["A", "B", "C", "D", "E", "F", "G", "COM.1"], attrs: { common: "cathode", color: "red" } },
  buzzer: { type: "wokwi-buzzer", width: 75, height: 84, pins: ["2", "1"], attrs: { volume: "0.1" } },
};
/** The rotary encoder of Wokwi: its two outputs rest at 1, and a click runs through all four positions. */
const ENCODER = { type: "wokwi-ky-040", width: 116, height: 70, rotate: 180, inset: 0, pins: { "+5V": "VCC", A: "CLK", B: "DT", GND: "GND" } as Record<string, string> };
/** Left edge of the cables to the parts beside the breadboards, right of the wires that link the boards. */
const CABLE_X = 712;

/** Colour of the cables to a display or buzzer. */
const CABLE = "#8a4fd1";

type Rail = keyof typeof RAIL_Y;
export interface WokwiPart { type: string; id: string; left: number; top: number; rotate?: number; attrs: Record<string, string> }
/** From, to, colour and course of a wire; `["$bb"]` marks a pin that sits in a hole. */
export type WokwiConnection = [string, string, string, string[]];
export interface WokwiProject {
  /** File name -> content. */
  files: Record<string, string>;
  parts: WokwiPart[]; connections: WokwiConnection[];
  /** Parts that Wokwi cannot show; their places on the breadboard stay empty. */
  missing: string[];
  boards: number;
}

const round = (x: number): number => Math.round(x * 100) / 100;
const columnX = (column: number): number => X1 + (column - 1) * PITCH;
const railX = (index: number): number => RAIL_X1 + (index - 1 + Math.floor((index - 1) / 5)) * PITCH;
/** True if the supply rails have a hole at a column. They have gaps, and they are shorter than the board. */
export const railHole = (column: number): boolean => column >= 3 && column <= 61 && column % 6 !== 2;
/** The rail that a resistor from a pin of a part reaches, or null if it does not go to a rail. */
const toRail = (part: Part): { pin: number }[] => [
  ...(part.kind === "dip" ? [] : part.extras.filter((extra) => extra.kind === "r" && typeof extra.to === "string").map((extra) => ({ pin: extra.from }))),
  ...(part.kind === "resistor" ? [{ pin: 1 }] : []),
];
export const SHAPE: PlanShape = {
  offsets: { button: [0, 2] }, bottom: ["led", "button"], switches: ["SENSOR"],
  // A resistor stands upright between its strip and the rail, so there must be a hole in the rail.
  fits: (part, column) => toRail(part).every(({ pin }) => railHole(column + part.pins[pin - 1].offset)),
};

/**
 * Builds the project.
 * @param input boards, wires and parameters of the setup
 * @param defs definitions of all modules that the setup uses
 * @param chips the parts library
 * @param levels what is set by hand: unit of the bench -> 0 or 1 for a switch, the measured value for a converter;
 *   "unit.D3" -> level of an output of a microcontroller
 */
export function wokwiProject(input: PlanInput, defs: Record<string, ModuleDef>, chips: Chips, levels: Record<string, number> = {}): WokwiProject {
  const plan = planBreadboard(input, defs, chips, SHAPE);
  const parts: WokwiPart[] = [], connections: WokwiConnection[] = [], files: Record<string, string> = {}, missing: string[] = [];
  const chipTypes = new Map<string, string>();
  /** The type of a custom chip. Chips with contents of their own are types of their own; the files are written once. */
  const typeOf = (name: string, key: string, special: boolean, make: () => { json: string; c: string }): string => {
    let type = chipTypes.get(key);
    if (!type) {
      type = name.toLowerCase() + (special ? "-" + (chipTypes.size + 1) : "");
      chipTypes.set(key, type);
      const made = make();
      files[type + ".chip.json"] = made.json; files[type + ".chip.c"] = made.c;
    }
    return type;
  };
  /** What stands beside the breadboards for a part, or null if it sits on them or cannot be shown. */
  const besideOf = (part: Part): Beside | null => {
    const shape = BESIDE[part.kind];
    if (shape) return shape;
    if (part.model === "ROTARY_ENCODER") return { ...ENCODER, attrs: {}, pins: part.pins.map((pin) => ENCODER.pins[pin.name]) };
    const found = assembly(part);
    if (!found) return null;
    const { title, chip, params } = found, unit = part.implements[0], attrs: Record<string, string> = {};
    for (const id of found.controls) {
      const level = levels[id === "input" ? unit : `${unit}.${id.toUpperCase()}`] ?? (id === "input" ? params.input : undefined);
      if (typeof level === "number" && Number.isInteger(level) && level >= 0 && level < 256) attrs[id] = String(level);
    }
    const type = typeOf(title, JSON.stringify([title, chip, params]), part.kind === "block", () => wokwiChip(title, chip, params, true));
    return { type: "chip-" + type, width: CHIP.width, height: found.height, inset: CHIP.x, attrs, pins: part.pins.map((pin) => found.pin(pin.name)) };
  };
  const besides = new Map<Part, Beside>();
  for (const part of plan.parts) { const shape = besideOf(part); if (shape) besides.set(part, shape); }
  const exported = (part: Part): boolean => besides.has(part) || (part.kind === "dip" ? hasChip(chips[part.type]) : part.kind !== "block" && part.kind !== "transistor");

  // ------------------------------------------------------------ holes
  const taken = new Set<string>();
  const nameOf = (hole: Hole): string => `bb${hole.board + 1}:${hole.column}${hole.row < 5 ? "t" : "b"}.${"abcdefghij"[hole.row]}`;
  /** Takes a hole of a strip: the wished one, or the next free one from there. A full strip gives its last hole twice. */
  const take = (hole: Hole): Hole => {
    const first = hole.row < 5 ? 0 : 5, rows = [0, 1, 2, 3, 4].map((i) => first + i).sort((a, b) => Math.abs(a - hole.row) - Math.abs(b - hole.row));
    const row = rows.find((r) => !taken.has(nameOf({ ...hole, row: r }))) ?? hole.row;
    taken.add(nameOf({ ...hole, row }));
    return { ...hole, row };
  };
  /** Takes the free hole of a rail that is nearest to a column. */
  const takeRail = (board: number, rail: Rail, column: number): { name: string; x: number } => {
    const x = columnX(column), order = Array.from({ length: RAIL_HOLES }, (_, i) => i + 1).sort((a, b) => Math.abs(railX(a) - x) - Math.abs(railX(b) - x));
    const name = (i: number): string => `bb${board + 1}:${rail}.${i}`, index = order.find((i) => !taken.has(name(i))) ?? order[0];
    taken.add(name(index));
    return { name: name(index), x: railX(index) };
  };
  const plug = (pin: string, hole: string): void => { connections.push([pin, hole, "", ["$bb"]]); };
  const railOf = (bottom: boolean, net: unknown): Rail => (bottom ? (net === "VCC" ? "bp" : "bn") : net === "VCC" ? "tp" : "tn");
  // The ends of the rails connect the breadboards with each other.
  for (let board = 1; board <= plan.boards; board++) for (const rail in RAIL_Y) for (const i of [1, RAIL_HOLES - 1, RAIL_HOLES]) taken.add(`bb${board}:${rail}.${i}`);

  // ------------------------------------------------------------ wires: which, and how much room they need
  /** The jumpers of the plan that become wires; a resistor to a rail is a part, and the parts of a 555 have no effect. */
  const byLabel = new Map(plan.parts.map((part) => [part.id, part]));
  const partOf = (label: string): Part | undefined => byLabel.get(label.split(" ")[0]);
  const wires = plan.jumpers.filter((j) => j.kind === "wire" && !(partOf(j.from)?.kind === "resistor" && (j.net === "VCC" || j.net === "GND")));
  const toTheRail = wires.filter((j) => j.b.row < 0 || j.b.row > 9), signals = wires.filter((j) => j.b.row >= 0 && j.b.row <= 9);
  // Signal wires run in lanes outside the breadboards, the shortest in the nearest lane, so that none hides another.
  signals.sort((a, b) => Math.abs(a.a.column - a.b.column) - Math.abs(b.a.column - b.b.column));
  const lanes: { t: number; b: number }[] = Array.from({ length: plan.boards }, () => ({ t: 0, b: 0 }));
  const sideOf = (hole: Hole): "t" | "b" => (hole.row < 5 ? "t" : "b");
  const plans = signals.map((jumper) => {
    const same = jumper.a.board === jumper.b.board && sideOf(jumper.a) === sideOf(jumper.b);
    return { jumper, same, a: ++lanes[jumper.a.board][sideOf(jumper.a)], b: same ? 0 : ++lanes[jumper.b.board][sideOf(jumper.b)] };
  });
  // Cables to the parts beside the breadboards get lanes of their own.
  const cables = [...besides].map(([part, shape]) => ({ part, shape, lanes: part.pins.map(() => ++lanes[part.board][part.bottom ? "b" : "t"]) }));
  const tops: number[] = [];
  let y = 0;
  lanes.forEach((lane, i) => { y += i ? lane.t * LANE + MARGIN : 0; tops.push(y); y += HEIGHT + lane.b * LANE + MARGIN; });

  // ------------------------------------------------------------ parts
  const add = (type: string, id: string, left: number, top: number, attrs: Record<string, string> = {}, rotate?: number): void => {
    parts.push({ type, id, left: round(left), top: round(top), ...(rotate ? { rotate } : {}), attrs });
  };
  const label = (id: string, text: string, left: number, top: number): void => add("wokwi-text", id, left, top, { text });
  tops.forEach((top, i) => add("wokwi-breadboard", `bb${i + 1}`, 0, top));
  const resistors: { board: number; column: number; net: unknown; bottom: boolean; value: string }[] = [];
  for (const part of plan.parts) {
    const top = tops[part.board], holes = part.pins.map((pin) => ({ board: part.board, column: part.column + pin.offset, row: 0 }));
    const text = part.implements.join(", ");
    if (!exported(part)) {
      const name = `${part.type || part.kind} (${text})`;
      missing.push(name);
      label(part.id.toLowerCase(), name, columnX(part.column), top + (part.bottom ? 158 : 26));
      // The strips stay: wires may pass through them.
      continue;
    }
    if (part.kind === "dip") {
      const chip = chips[part.type], mono = part.text === "bb.monostable", special = part.params || part.type === "NE555";
      const type = typeOf(part.type, JSON.stringify([part.type, part.params || "", mono]), Boolean(special), () => wokwiChip(part.type, chip, { ...(part.params || {}), mono }));
      // Turned by 270 degrees around its centre: pin 1 comes to the lower left, as on a breadboard.
      const width = CHIP.width, height = (chip.pins / 2) * PITCH + CHIP.border, x = columnX(part.column), middle = top + (ROW_Y[0] + ROW_Y[9]) / 2;
      add("chip-" + type, part.id.toLowerCase(), x - (CHIP.y - height / 2) - width / 2, middle - height / 2, {}, 270);
      const names = pinNames(chip);
      part.pins.forEach((pin, i) => plug(`${part.id.toLowerCase()}:${names[i]}`, nameOf(take({ ...holes[i], row: pin.bottom ? 9 : 0 }))));
      continue;
    }
    const id = part.id.toLowerCase(), row = part.bottom ? 5 : 2, x = columnX(part.column);
    if (part.kind === "led") {
      add("wokwi-led", id, x - 15, top + ROW_Y[row] - 42, { color: "red", flip: "1" });
      plug(id + ":A", nameOf(take({ ...holes[0], row }))); plug(id + ":C", nameOf(take({ ...holes[1], row })));
    } else if (part.kind === "switch") {
      const at = part.bottom ? 7 : 2;
      add("wokwi-slide-switch", id, x - 6.5, top + ROW_Y[at] - 34, { value: levels[part.implements[0]] ? "" : "1", bounce: "0" });
      holes.forEach((hole, i) => plug(`${id}:${i + 1}`, nameOf(take({ ...hole, row: at }))));
    } else if (part.kind === "button") {
      // Turned by 90 degrees, so that its two contacts lie in columns two apart. Every contact has two legs.
      const upper = part.bottom ? 5 : 0;
      add("wokwi-pushbutton-6mm", id, x - 5.8, top + ROW_Y[upper] + 1.2, { color: "green", bounce: "0" }, 90);
      plug(id + ":2.l", nameOf(take({ ...holes[0], row: upper }))); plug(id + ":1.l", nameOf(take({ ...holes[1], row: upper })));
      plug(id + ":2.r", nameOf(take({ ...holes[0], row: upper + 3 }))); plug(id + ":1.r", nameOf(take({ ...holes[1], row: upper + 3 })));
    }
    const short = text.replace(/^.*\.(?=[^.]*$)/, "");
    if (part.kind === "switch") label(id + "name", short, x - 2, top + ROW_Y[part.bottom ? 7 : 2] + 4);
    else if (part.kind === "led" || part.kind === "button") label(id + "name", short, x - 2, top + 58);
    for (const { pin } of toRail(part)) {
      const extra = part.extras.find((e) => e.from === pin), net = part.kind === "resistor" ? part.pins[1].net : extra?.to;
      resistors.push({ board: part.board, column: part.column + part.pins[pin - 1].offset, net, bottom: part.bottom, value: part.kind === "resistor" ? part.type : extra?.value || "" });
    }
  }
  // What comes first lies below: a button must not be covered by its resistor.
  const above = parts.splice(plan.boards);
  resistors.forEach((r, i) => {
    const id = `r${i + 1}`, rail = railOf(r.bottom, r.net), row = r.bottom ? (r.net === "VCC" ? 6 : 7) : r.net === "VCC" ? 2 : 3;
    const hole = take({ board: r.board, column: r.column, row }), end = takeRail(r.board, rail, r.column);
    const value = parseFloat(r.value) * (/k/.test(r.value) ? 1000 : 1), middle = tops[r.board] + (ROW_Y[hole.row] + RAIL_Y[rail]) / 2;
    add("wokwi-resistor", id, columnX(r.column) - RESISTOR.width / 2, middle - RESISTOR.height / 2, { value: String(value) }, r.bottom ? 90 : 270);
    plug(id + ":1", nameOf(hole)); plug(id + ":2", end.name);
  });
  parts.push(...above);

  // ------------------------------------------------------------ wires
  for (const jumper of toTheRail) {
    const hole = take({ ...jumper.a, row: jumper.a.row < 5 ? 1 : 8 }), rail = takeRail(hole.board, railOf(hole.row > 4, jumper.net), hole.column);
    connections.push([nameOf(hole), rail.name, jumperColor(jumper), ["v0"]]);
  }
  const out = (hole: Hole, lane: number): number => (hole.row < 5 ? -ROW_Y[hole.row] - lane * LANE - 4 : HEIGHT - ROW_Y[hole.row] + lane * LANE + 4);
  const v = (n: number): string => "v" + round(n), h = (n: number): string => "h" + round(n);
  plans.forEach(({ jumper, same, a, b }, i) => {
    // From the hole straight out of the board to the lane, along it, and back in.
    const from = take({ ...jumper.a, row: jumper.a.row < 5 ? 1 : 8 }), to = take({ ...jumper.b, row: jumper.b.row < 5 ? 1 : 8 });
    const x1 = columnX(from.column), x2 = columnX(to.column);
    // Between the halves or between boards a wire goes around the left edge, each in a column of its own.
    const trunk = -TRUNK - i * TRUNK_LANE, leave = out(from, a), rowY = (hole: Hole): number => tops[hole.board] + ROW_Y[hole.row];
    connections.push([nameOf(from), nameOf(to), jumperColor(jumper), same ? [v(leave), h(x2 - x1)]
      : [v(leave), h(trunk - x1), v(rowY(to) + out(to, b) - rowY(from) - leave), h(x2 - trunk)]]);
  });
  // The parts stand below each other, each at the height of its board if there is room; every cable has a column of its own.
  let besideAt = 0, cable = cables.reduce((sum, { part }) => sum + part.pins.length, 0);
  const besideX = CABLE_X + cable * TRUNK_LANE + 10;
  for (const { part, shape, lanes: own } of cables) {
    const id = part.id.toLowerCase(), top = Math.max(besideAt, tops[part.board]);
    add(shape.type, id, besideX, top, shape.attrs, shape.rotate);
    label(id + "name", part.implements.join(", "), besideX + shape.width + 8, top + 10);
    besideAt = top + shape.height + 30;
    part.pins.forEach((pin, i) => {
      const hole = take({ board: part.board, column: part.column + pin.offset, row: part.bottom ? 7 : 2 });
      const x = CABLE_X + --cable * TRUNK_LANE;
      // What follows the star is the end of the course, read from the pin: from its column straight into the pin.
      connections.push([nameOf(hole), `${id}:${shape.pins[i]}`, pin.net === "GND" ? "#1a1a1a" : pin.net === "VCC" ? "#d21f1f" : CABLE,
        [v(out(hole, own[i])), h(x - columnX(hole.column)), ...(shape.inset === undefined ? [] : ["*", h(x - besideX - shape.inset), "v0"])]]);
    });
  }
  if (plan.boards) {
    // One source for all rails: top and bottom of every board, and from board to board.
    const red = "#d21f1f", black = "#1a1a1a", end = RAIL_HOLES;
    const left = -TRUNK - plans.length * TRUNK_LANE - 50;
    add("wokwi-vcc", "vcc1", left, -40); add("wokwi-gnd", "gnd1", left, 40);
    connections.push(["vcc1:VCC", "bb1:tp.1", red, ["v0"]], ["gnd1:GND", "bb1:tn.1", black, ["v0"]]);
    for (let board = 1; board <= plan.boards; board++) {
      connections.push([`bb${board}:tp.${end}`, `bb${board}:bp.${end}`, red, ["h38"]], [`bb${board}:tn.${end - 1}`, `bb${board}:bn.${end - 1}`, black, ["h52"]]);
      if (board > 1) connections.push([`bb${board - 1}:bp.${end - 1}`, `bb${board}:tp.${end - 1}`, red, ["h66"]], [`bb${board - 1}:bn.${end}`, `bb${board}:tn.${end}`, black, ["h66"]]);
    }
  }
  files["diagram.json"] = JSON.stringify({ version: 1, author: "Nandyard", editor: "wokwi", parts, connections, dependencies: {} }, null, 2) + "\n";
  return { files, parts, connections, missing, boards: plan.boards };
}
