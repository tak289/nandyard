/**
 * Breadboard plan: turns the setup on the bench into a circuit of single chips on breadboards.
 *
 * Steps: build the netlist from module definitions and wires, pick the units that are in use, assign them
 * to chips (several gates share a package), place the parts, wire them, and count the parts.
 * The file needs no browser, so that the same plan can be made on the command line.
 */
import { expand } from "../names.ts";
import type { ModuleDef } from "../types";

/** A chip of the parts library. */
export interface ChipDef {
  pins: number; vcc: number; gnd: number;
  /** The model, or model and input count ("NAND/2"), that this chip implements. */
  implements: string;
  name: string;
  /** For each unit in the package: pin name of the model -> pin number. */
  units: Record<string, number>[];
  /** Names of the outputs and of the pins that work in both directions. */
  outputs: string[]; io?: string[];
  /** Pins that the model does not know: tied to 0 or 1. */
  fixed?: Record<string, number>;
  /** The pinout has not been checked against a datasheet. */
  unverified?: boolean;
}
export type Chips = Record<string, ChipDef>;

/** A net: a number, a supply rail, or null for "not connected". */
export type Net = number | "VCC" | "GND" | null;
/** A pin of a part; offset is its column relative to the part, bottom its side of the centre gap. */
export interface PartPin { number: number; name: string; net: Net; offset: number; bottom: boolean }
export type PartKind = "dip" | "led" | "switch" | "button" | "buzzer" | "transistor" | "display" | "block" | "resistor";
/** A component between two holes that belongs to a part: series resistor, capacitor. */
export interface Extra { kind: "r" | "c"; value: string; from: number; to: number | "VCC" | "GND" }
export interface Part {
  id: string; kind: PartKind; type: string; text: string; width: number;
  pins: PartPin[]; extras: Extra[];
  /** The units of the bench that this part implements. */
  implements: string[];
  board: number; column: number; bottom: boolean; unverified?: boolean;
  /** Model of the unit, for parts that are no chip of the library. */
  model?: string;
  /** Parameters of the unit, for example the contents of a memory. */
  params?: Record<string, unknown>;
}
/**
 * A hole of a breadboard. Rows 0 to 4 are a to e (top half), 5 to 9 are f to j (bottom half);
 * -2 and -1 are the rails + and − at the top, 10 and 11 those at the bottom.
 */
export interface Hole { board: number; column: number; row: number }
/** A connection between two holes: a jumper wire, or a resistor or capacitor. */
export interface Jumper { net: Net; a: Hole; b: Hole; from: string; to: string; kind: "wire" | "r" | "c"; value?: string }
/** A line of the parts list. */
export interface Item { key: string; type: string; text: string; count: number }
export interface Plan {
  parts: Part[]; jumpers: Jumper[];
  /** Number of breadboards. */
  boards: number;
  partsList: Item[];
  netNames: Map<number, string>;
  /** Message keys of notes, optionally followed by ":" and a value. */
  notes: string[];
  /** Chip types with an unverified pinout that the plan uses. */
  unverified: string[];
}
export interface PlanInput { boards: { ref: string; module: string }[]; wires: string[][]; params?: Record<string, Record<string, unknown>> }

/** Shape of the parts where it differs from the drawing of Nandyard, for exports to other programs. */
export interface PlanShape {
  /** Columns of the pins of a small part, counted from its first pin. */
  offsets?: Partial<Record<PartKind, number[]>>;
  /** Small parts that always go to the bottom half. */
  bottom?: PartKind[];
  /** Models that are built as a changeover switch, because they only give a level that is set by hand. */
  switches?: string[];
  /** Tells whether a part may start at a column. */
  fits?: (part: Part, column: number) => boolean;
}

/** Columns of a full-size breadboard. */
export const COLUMNS = 63;
/** Levels of the bus lines when nothing drives them. */
const BUS_IDLE: Record<string, number> = { CLK: 0, NCLK: 1, RESET: 1 };
const GATES = ["NAND", "NOR", "AND", "OR", "XOR", "XNOR", "NOT"];
const DISPLAYS = ["LED", "DIGIT", "HEX_DISPLAY", "DECIMAL_DISPLAY", "BUZZER"];
/** Models whose outputs can be high impedance. */
const TRI_STATE = ["74541", "74125", "BRIDGE"];
/** Models that are not built from single chips here but plugged in as a finished assembly. */
const ASSEMBLIES = ["HEX_DISPLAY", "DECIMAL_DISPLAY", "BRIDGE", "DAC_COMPARATOR", "SENSOR", "ROTARY_ENCODER"];

/** Resolves rows such as ["A.Q[0:3]", "B.D[0:3]"] into single connections. */
function expandRows(rows: string[][]): string[][] {
  const result: string[][] = [];
  for (const row of rows) {
    const expanded = row.map(expand), width = Math.max(...expanded.map((names) => names.length));
    for (let i = 0; i < width; i++) result.push(expanded.map((names) => (names.length > 1 ? names[i] : names[0])));
  }
  return result;
}

/** A unit of the bench as the planner sees it. */
interface PlanUnit {
  ref: string; short: string; model: string; module: string; group: string;
  /** Inputs with their idle level (null: none). */
  inputs: Map<string, number | null>;
  outputs: Set<string>; io: Set<string>; params: Record<string, unknown>;
  /** True if the unit has header pins for its inputs, so that it can be left unconnected. */
  hasHeader: boolean;
}

/**
 * Plans the breadboard build of a setup.
 * @param input boards, wires and parameters of the setup
 * @param defs definitions of all modules that the setup uses
 * @param chips the parts library
 * @param shape other shapes of parts than those of the drawing
 * @returns parts with their places, all connections, the parts list and notes
 */
export function planBreadboard(input: PlanInput, defs: Record<string, ModuleDef>, chips: Chips, shape: PlanShape = {}): Plan {
  // ------------------------------------------------------------ netlist
  // Union-find over pin names: connected pins end up with the same root.
  const parent = new Map<string, string>();
  const find = (pin: string): string => {
    if (!parent.has(pin)) parent.set(pin, pin);
    let root = pin;
    while (parent.get(root) !== root) root = parent.get(root) as string;
    parent.set(pin, root);
    return root;
  };
  const union = (a: string, b: string): void => { const x = find(a), y = find(b); if (x !== y) parent.set(y, x); };
  const units = new Map<string, PlanUnit>();
  const unitOf = (pin: string): PlanUnit | undefined => units.get(pin.slice(0, pin.lastIndexOf(".")));

  for (const board of input.boards) {
    const def = defs[board.module];
    if (!def) continue;
    // Every unit of the board, with repeated units numbered and vector pins expanded.
    for (const group of def.groups) for (const u of group.units) {
      const n = u.count || 1;
      for (let k = 0; k < n; k++) {
        const short = u.ref + ("count" in u ? k + 1 : ""), ref = board.ref + "." + short;
        const inputs = new Map<string, number | null>();
        for (const source of [u.inputs || {}, u.internal || {}]) for (const key in source) for (const pin of expand(key)) {
          const idle = source[key];
          inputs.set(pin, typeof idle === "number" ? idle : null);
        }
        const io = new Set((u.io || []).flatMap(expand));
        const unit: PlanUnit = {
          ref, short, model: u.model, module: def.name, group: group.title, inputs, outputs: new Set((u.outputs || []).flatMap(expand)), io,
          params: { ...(u.params || {}), ...((input.params || {})[ref] || {}) }, hasHeader: Object.keys(u.inputs || {}).length > 0,
        };
        for (const pin of io) unit.inputs.delete(pin);
        units.set(ref, unit);
        for (const pin of [...inputs.keys(), ...unit.outputs, ...io]) find(ref + "." + pin);
      }
    }
    // Fixed traces and bus connections of the board. Traces may end at pins without a header;
    // such a pin is an output of its unit.
    const full = (pin: string): string => {
      const name = pin.startsWith("BUS.") ? pin : board.ref + "." + pin;
      const unit = unitOf(name);
      const last = name.slice(name.lastIndexOf(".") + 1);
      if (unit && !unit.inputs.has(last) && !unit.io.has(last)) unit.outputs.add(last);
      return name;
    };
    for (const row of expandRows(def.nets || [])) for (const pin of row.slice(1)) union(full(row[0]), full(pin));
    for (const key in def.bus || {}) {
      const pins = expand(key), lines = expand((def.bus as Record<string, string>)[key]);
      pins.forEach((pin, i) => union("BUS." + (lines.length > 1 ? lines[i] : lines[0]), full(pin)));
    }
  }
  // The jumper wires of the setup.
  const wired = new Set<string>();
  for (const row of expandRows(input.wires)) {
    for (const pin of row) { find(pin); wired.add(pin); }
    for (const pin of row.slice(1)) union(row[0], pin);
  }
  const netPins = new Map<string, string[]>();
  for (const pin of parent.keys()) { const root = find(pin); (netPins.get(root) || netPins.set(root, []).get(root)!).push(pin); }
  const isOutput = (unit: PlanUnit, pin: string): boolean => unit.outputs.has(pin) || unit.io.has(pin);

  // ------------------------------------------------------------ units in use
  // A unit is in use if a wire is plugged into it. From there the set grows along the nets: displays that
  // listen to a used net and units that drive one are needed as well.
  const used = new Set<PlanUnit>();
  for (const pin of wired) { const unit = unitOf(pin); if (unit) used.add(unit); }
  /** A unit with header pins that carry no wire does nothing, even if its outputs are fixed to the bus. */
  const unconnected = (unit: PlanUnit): boolean => unit.hasHeader && ![...unit.inputs.keys(), ...unit.outputs].some((p) => wired.has(unit.ref + "." + p));
  for (let grown = true; grown;) {
    grown = false;
    for (const pins of netPins.values()) {
      if (pins.length < 2 || !pins.some((p) => { const unit = unitOf(p); return !!unit && used.has(unit); })) continue;
      for (const p of pins) {
        const unit = unitOf(p);
        if (!unit || used.has(unit) || unit.model === "EMPTY") continue;
        const pin = p.slice(p.lastIndexOf(".") + 1);
        if (DISPLAYS.includes(unit.model) || (isOutput(unit, pin) && !unconnected(unit))) { used.add(unit); grown = true; }
      }
    }
  }

  // ------------------------------------------------------------ nets of the used pins
  // Each net of the bench becomes a numbered net, a supply rail (constants and undriven inputs), or nothing.
  const netOfRoot = new Map<string, Net>();
  const netNames = new Map<number, string>();
  const floatingNets: { net: number; level: number }[] = [];
  let netCount = 0;
  for (const [root, pins] of netPins) {
    const mine = pins.filter((p) => { const unit = unitOf(p); return !!unit && used.has(unit); });
    if (!mine.length) continue;
    const drivers = mine.filter((p) => isOutput(unitOf(p) as PlanUnit, p.slice(p.lastIndexOf(".") + 1)));
    const constant = drivers.map((p) => unitOf(p) as PlanUnit).find((unit) => unit.model === "CONSTANT");
    // The idle level of the net: 1 only if every input and bus line on it idles at 1.
    const idle: number[] = [];
    for (const p of mine) { const level = (unitOf(p) as PlanUnit).inputs.get(p.slice(p.lastIndexOf(".") + 1)); if (typeof level === "number") idle.push(level); }
    for (const p of pins) if (p.startsWith("BUS.")) idle.push(BUS_IDLE[p.slice(4)] ?? 0);
    const level = idle.length && idle.every((x) => x === 1) ? 1 : 0;
    if (constant) netOfRoot.set(root, constant.params.value ? "VCC" : "GND");
    else if (!drivers.length) netOfRoot.set(root, level ? "VCC" : "GND");
    else if (mine.length < 2) netOfRoot.set(root, null);
    else {
      const n = ++netCount;
      netOfRoot.set(root, n);
      const busPin = pins.find((p) => p.startsWith("BUS."));
      netNames.set(n, busPin ? busPin.slice(4) : drivers[0]);
      if (drivers.every((p) => TRI_STATE.includes((unitOf(p) as PlanUnit).model) || (unitOf(p) as PlanUnit).io.size > 0)) floatingNets.push({ net: n, level });
    }
  }
  const netOf = (unit: PlanUnit, pin: string): Net | undefined => (parent.has(unit.ref + "." + pin) ? netOfRoot.get(find(unit.ref + "." + pin)) : undefined);
  /** A new net that exists only on the breadboard, for example between an LED and its resistor. */
  const localNet = (name: string): number => { const n = ++netCount; netNames.set(n, name); return n; };

  // ------------------------------------------------------------ parts
  const parts: Part[] = [];
  const notes = new Set<string>(), unverified = new Set<string>();
  const idCounters: Record<string, number> = {};
  const newId = (prefix: string): string => prefix + (idCounters[prefix] = (idCounters[prefix] || 0) + 1);
  /** Adds a small part whose pins sit side by side. */
  const addPart = (kind: PartKind, prefix: string, type: string, text: string, pins: [string, Net][], from: string, extras: Extra[] = []): Part => {
    const offsets = pins.map((_, i) => shape.offsets?.[kind]?.[i] ?? i);
    const part: Part = {
      id: newId(prefix), kind, type, text, width: offsets[offsets.length - 1] + 1, extras, implements: [from], board: 0, column: 0, bottom: false,
      pins: pins.map(([name, net], i) => ({ number: i + 1, name, net, offset: offsets[i], bottom: false })),
    };
    parts.push(part);
    return part;
  };
  /** Packages with free units, per chip type. */
  const openPackages = new Map<string, { part: Part; free: number[] }[]>();
  const typeFor = new Map<string, string>();
  for (const type in chips) typeFor.set(chips[type].implements, type);
  /**
   * Reserves a unit in a package of the chip that implements the key, opening a new package if none is free.
   * @returns the package, its chip and the pin map of the reserved unit, or null if no chip implements the key
   */
  function reserve(key: string, from: string): { part: Part; chip: ChipDef; pins: Record<string, number> } | null {
    const type = typeFor.get(key);
    if (!type) return null;
    const chip = chips[type];
    let list = openPackages.get(type);
    if (!list) openPackages.set(type, (list = []));
    let entry = list.find((x) => x.free.length);
    if (!entry) {
      // A DIP package: pins 1..n/2 along the bottom from the left, the rest along the top from the right.
      const part: Part = {
        id: newId("U"), kind: "dip", type, text: chip.name, width: chip.pins / 2, extras: [], implements: [], board: 0, column: 0, bottom: false, unverified: chip.unverified,
        pins: Array.from({ length: chip.pins }, (_, i) => {
          const number = i + 1, bottom = number <= chip.pins / 2;
          return { number, name: "", net: null as Net, offset: bottom ? number - 1 : chip.pins - number, bottom };
        }),
      };
      part.pins[chip.vcc - 1].net = "VCC"; part.pins[chip.vcc - 1].name = "VCC";
      part.pins[chip.gnd - 1].net = "GND"; part.pins[chip.gnd - 1].name = "GND";
      for (const number in chip.fixed || {}) part.pins[+number - 1].net = (chip.fixed as Record<string, number>)[number] ? "VCC" : "GND";
      parts.push(part);
      if (chip.unverified) unverified.add(type);
      list.push((entry = { part, free: chip.units.map((_, i) => i) }));
    }
    entry.part.implements.push(from);
    return { part: entry.part, chip, pins: chip.units[entry.free.shift() as number] };
  }
  /**
   * Assigns a unit of a chip.
   * @param net returns the net of a pin name, or undefined for "not connected"
   * @returns the package, or null if no chip implements the key
   */
  function assign(key: string, from: string, net: (name: string) => Net | undefined): Part | null {
    const reserved = reserve(key, from);
    if (!reserved) return null;
    for (const name in reserved.pins) {
      const pin = reserved.part.pins[reserved.pins[name] - 1];
      pin.name = name;
      const n = net(name);
      if (n !== undefined) pin.net = n;
      else if (reserved.chip.outputs.includes(name) || (reserved.chip.io || []).includes(name)) pin.net = null;
      // An unconnected input is tied to its inactive level: active-low inputs to +, the others to ground.
      else pin.net = /^\d?n[A-Z]/.test(name) ? "VCC" : "GND";
    }
    return reserved.part;
  }
  const inverters: { input: Net; output: Net; from: string }[] = [];
  /** Notes an inverter for the inverted output nY of a unit whose chip does not have one. */
  const addInverted = (unit: PlanUnit, y: Net): void => {
    const n = netOf(unit, "nY");
    if (typeof n === "number" && y !== null) inverters.push({ input: y, output: n, from: unit.ref + ".nY" });
  };

  // Turn every used unit into parts, depending on its model.
  for (const unit of units.values()) {
    if (!used.has(unit)) continue;
    const model = unit.model, net = (pin: string): Net | undefined => netOf(unit, pin);
    /** The pins of the unit that lead somewhere, for assemblies that are plugged in as a whole. A pin left open reads 0. */
    const signalPins = (): [string, Net][] => [...unit.inputs.keys(), ...unit.outputs, ...unit.io].map((p) => [p, net(p) ?? null] as [string, Net]).filter((x) => x[1] !== null && x[1] !== "GND");
    if (GATES.includes(model)) {
      // The inputs of the unit go to A, B, C ... of the package in their order.
      const inputs = [...unit.inputs.keys()];
      const letters = "ABCDEFGH";
      // If only the inverted output is used, the plain one still needs a net of its own, which feeds the inverter.
      const y = net("Y") ?? (typeof net("nY") === "number" ? localNet(unit.ref + ".Y") : null);
      if (!assign(model + "/" + inputs.length, unit.ref, (name) => (name === "Y" ? y : net(inputs[letters.indexOf(name)]) ?? "GND"))) notes.add("bb.noPart:" + model + " " + inputs.length);
      addInverted(unit, y);
    } else if (model === "LED") {
      for (const pin of unit.inputs.keys()) {
        const n = net(pin);
        if (typeof n !== "number") continue;
        const cathode = localNet(unit.ref + " K");
        addPart("led", "LED", "LED", "", [["A", n], ["K", cathode]], unit.ref + (unit.inputs.size > 1 ? "." + pin : ""), [{ kind: "r", value: "330 Ω", from: 2, to: "GND" }]);
      }
    } else if (model === "SWITCH" || shape.switches?.includes(model)) {
      // A changeover switch between + and ground. If only the inverted output is used, it still needs a net of its own.
      const y = net("Y") ?? null;
      const own = typeof y === "number" ? y : typeof net("nY") === "number" ? localNet(unit.ref) : null;
      if (own !== null) { addPart("switch", "S", "SPDT", "", [["1", "VCC"], ["Y", own], ["0", "GND"]], unit.ref); addInverted(unit, own); }
    } else if (model === "BUTTON") {
      const y = net("Y"), ny = net("nY");
      if (typeof y === "number" || typeof ny === "number") notes.add("bb.noteDebounce");
      if (typeof y === "number") { addPart("button", "T", "", "", [["+", "VCC"], ["Y", y]], unit.ref, [{ kind: "r", value: "10 kΩ", from: 2, to: "GND" }]); addInverted(unit, y); }
      else if (typeof ny === "number") addPart("button", "T", "", "", [["−", "GND"], ["¬Y", ny]], unit.ref, [{ kind: "r", value: "10 kΩ", from: 2, to: "VCC" }]);
    } else if (model === "CLOCK" || model === "OSCILLATOR" || model === "MONOSTABLE") {
      // All three are built with a 555 timer.
      const mono = model === "MONOSTABLE", output = net(mono ? "Q" : "Y") ?? (typeof net("nY") === "number" ? localNet(unit.ref + ".Y") : null), timingNet = localNet(unit.ref + " RC");
      const discharge = mono ? timingNet : localNet(unit.ref + " DIS");
      const enable = model === "OSCILLATOR" ? net("EN") : undefined;
      const part = assign("555", unit.ref, (name) => ({ TRIG: mono ? net("nTRIG") ?? "VCC" : timingNet, OUT: output, RESET: enable === undefined || enable === null ? "VCC" : enable, CV: null, THR: timingNet, DIS: discharge } as Record<string, Net>)[name]);
      if (part) {
        part.text = mono ? "bb.monostable" : "bb.astable";
        // Pin 7 to +, pin 6 to ground; the astable circuit has R2 between pin 7 and pin 6.
        part.extras.push({ kind: "r", value: mono ? "100 kΩ" : "1 kΩ", from: 7, to: "VCC" }, { kind: "c", value: mono ? "10 µF" : "1 µF", from: 6, to: "GND" });
        if (!mono) part.extras.push({ kind: "r", value: "100 kΩ", from: 7, to: 6 });
        notes.add("bb.note555");
      }
      addInverted(unit, output);
    } else if (model === "DIGIT") {
      // A BCD decoder (4511) drives a seven-segment display through seven local nets.
      const segments = "abcdefg".split("").map((s) => localNet(unit.ref + " " + s));
      assign("4511", unit.ref, (name) => (/^D\d$/.test(name) ? net(name) ?? "GND" : segments["abcdefg".indexOf(name)]));
      addPart("display", "DS", "7-Segment", "bb.sevenSegment", [...segments.map((s, i) => ["abcdefg"[i], s] as [string, Net]), ["GND", "GND"]], unit.ref);
      notes.add("bb.noteSegments");
    } else if (model === "BUZZER") {
      const a = net("A");
      if (typeof a === "number") addPart("buzzer", "BZ", "", "bb.buzzer", [["+", a], ["−", "GND"]], unit.ref);
    } else if (model === "NMOS" || model === "PMOS") {
      addPart("transistor", "Q", model === "NMOS" ? "2N7000" : "BS250", model === "NMOS" ? "N-MOSFET" : "P-MOSFET", [["S", net("S") ?? null], ["G", net("G") ?? "GND"], ["D", net("D") ?? null]], unit.ref).model = model;
    } else if (ASSEMBLIES.includes(model)) {
      const pins = signalPins();
      if (pins.length) {
        const part = addPart("block", "M", unit.module, "bb.assembly", [["+5V", "VCC"], ...pins, ["GND", "GND"]], unit.ref);
        part.model = model; part.params = { order: [...unit.inputs.keys(), ...unit.io].sort(), ...unit.params };
        notes.add("bb.noteAssembly");
      }
    } else if (model !== "CONSTANT" && model !== "EMPTY") {
      // Everything else is a chip of the same name. Without one in the library the unit becomes an assembly.
      const part = assign(model, unit.ref, (name) => { const n = net(name); return n === undefined ? (unit.inputs.has(name) ? "GND" : undefined) : n; });
      if (part && ["RAM", "ROM", "LOGIC"].includes(model)) part.params = unit.params;
      if (!part) { const pins = signalPins(); if (pins.length) addPart("block", "M", model, "bb.assembly", [["+5V", "VCC"], ...pins, ["GND", "GND"]], unit.ref); notes.add("bb.noPart:" + model); }
    }
  }
  for (const inverter of inverters) assign("NOT/1", inverter.from, (name) => (name === "A" ? inverter.input : inverter.output));
  // Unused gates of a package get their inputs tied to ground.
  for (const [type, list] of openPackages) for (const entry of list) for (const i of entry.free) for (const name in chips[type].units[i]) {
    const pin = entry.part.pins[chips[type].units[i][name] - 1];
    if (!chips[type].outputs.includes(name) && !(chips[type].io || []).includes(name)) { pin.net = "GND"; pin.name = name; }
  }
  // Nets that are only driven by tri-state outputs need a resistor to their idle level.
  const usedNets = new Set<Net>();
  for (const part of parts) for (const pin of part.pins) usedNets.add(pin.net);
  for (const floating of floatingNets) if (usedNets.has(floating.net)) {
    addPart("resistor", "R", "10 kΩ", floating.level ? "bb.pullUp" : "bb.pullDown", [[netNames.get(floating.net) || "", floating.net], [floating.level ? "+" : "−", floating.level ? "VCC" : "GND"]], netNames.get(floating.net) || "");
  }
  // A pin that is alone in its net leads nowhere and gets no wire.
  const pinsPerNet = new Map<Net, number>();
  for (const part of parts) for (const pin of part.pins) if (typeof pin.net === "number") pinsPerNet.set(pin.net, (pinsPerNet.get(pin.net) || 0) + 1);

  // ------------------------------------------------------------ placement
  // Chips straddle the centre gap; small parts sit alternately in the top and bottom half.
  // topColumn and bottomColumn are the next free columns of the two halves.
  let boardIndex = 0, topColumn = 2, bottomColumn = 2;
  /** The first column from the given one on that suits the part. */
  const suitable = (part: Part, column: number): number => {
    while (shape.fits && column + part.width - 1 < COLUMNS && !shape.fits(part, column)) column++;
    return column;
  };
  for (const part of parts) {
    if (part.kind === "dip") {
      let column = suitable(part, Math.max(topColumn, bottomColumn));
      if (column + part.width - 1 > COLUMNS - 1) { boardIndex++; column = suitable(part, 2); }
      part.board = boardIndex; part.column = column; topColumn = bottomColumn = column + part.width + 1;
    } else {
      // Take the half with more room; if the part fits in neither, start a new board.
      const fixed = (shape.bottom || []).includes(part.kind), full = (column: number): boolean => column + part.width - 1 > COLUMNS - 1;
      let bottom = fixed || bottomColumn < topColumn, column = suitable(part, bottom ? bottomColumn : topColumn);
      if (full(column) && !fixed) { bottom = !bottom; column = suitable(part, bottom ? bottomColumn : topColumn); }
      if (full(column)) { boardIndex++; topColumn = bottomColumn = 2; bottom = fixed; column = suitable(part, 2); }
      part.board = boardIndex; part.bottom = bottom; part.column = column;
      for (const pin of part.pins) pin.bottom = bottom;
      if (bottom) bottomColumn = column + part.width + 1; else topColumn = column + part.width + 1;
    }
  }

  // ------------------------------------------------------------ wiring
  // A strip is the five connected holes of one column in one half. Track which holes are taken.
  const taken = new Map<string, Set<number>>();
  const strip = (board: number, column: number, bottom: boolean): Set<number> => {
    const key = board + "/" + column + "/" + (bottom ? 1 : 0);
    return taken.get(key) || taken.set(key, new Set()).get(key)!;
  };
  /** The hole in which a pin of a part sits. */
  const pinHole = (part: Part, pin: PartPin): Hole => ({ board: part.board, column: part.column + pin.offset, row: part.kind === "dip" ? (pin.bottom ? 5 : 4) : pin.bottom ? 7 : 2 });
  for (const part of parts) for (const pin of part.pins) { const hole = pinHole(part, pin); strip(hole.board, hole.column, pin.bottom).add(hole.row); }
  /** The nearest free hole in the strip of a pin; it is marked as taken. */
  const freeHole = (part: Part, pin: PartPin): Hole => {
    const hole = pinHole(part, pin), holes = strip(hole.board, hole.column, pin.bottom);
    const rows = (pin.bottom ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4]).filter((r) => !holes.has(r)).sort((a, b) => Math.abs(a - hole.row) - Math.abs(b - hole.row));
    if (!rows.length) { notes.add("bb.noteFull"); return hole; }
    holes.add(rows[0]);
    return { ...hole, row: rows[0] };
  };
  /** The hole of the supply rail next to a pin. */
  const railHole = (part: Part, pin: PartPin, net: "VCC" | "GND"): Hole => ({ board: part.board, column: part.column + pin.offset, row: pin.bottom ? (net === "VCC" ? 10 : 11) : net === "VCC" ? -2 : -1 });
  /** A pin in words for the wiring list: "U3 · 5 (¬CLR)". */
  const describe = (part: Part, pin: PartPin): string => part.id + (part.kind === "dip" ? " · " + pin.number : "")
    + (pin.name && pin.name !== "VCC" && pin.name !== "GND" ? " (" + pin.name.replace(/^(\d?)n(?=[A-Z0-9])/, "$1¬") + ")" : pin.name ? " " + pin.name : "");
  const jumpers: Jumper[] = [];
  const netEnds = new Map<number, { part: Part; pin: PartPin }[]>();
  for (const part of parts) {
    // Supply pins go straight to the nearest rail; signal pins are collected per net.
    for (const pin of part.pins) {
      if (pin.net === "VCC" || pin.net === "GND") jumpers.push({ net: pin.net, a: freeHole(part, pin), b: railHole(part, pin, pin.net), from: describe(part, pin), to: pin.net, kind: "wire" });
      else if (typeof pin.net === "number" && (pinsPerNet.get(pin.net) || 0) > 1) (netEnds.get(pin.net) || netEnds.set(pin.net, []).get(pin.net)!).push({ part, pin });
    }
    for (const extra of part.extras) {
      const from = part.pins[extra.from - 1];
      if (typeof extra.to === "number") {
        const to = part.pins[extra.to - 1];
        jumpers.push({ net: from.net, a: freeHole(part, from), b: freeHole(part, to), from: describe(part, from), to: describe(part, to), kind: extra.kind, value: extra.value });
      } else jumpers.push({ net: extra.to, a: freeHole(part, from), b: railHole(part, from, extra.to), from: describe(part, from), to: extra.to, kind: extra.kind, value: extra.value });
    }
  }
  // Each net becomes a chain of wires from left to right, which keeps the wires short.
  for (const [net, ends] of netEnds) {
    ends.sort((x, y) => x.part.board - y.part.board || (x.part.column + x.pin.offset) - (y.part.column + y.pin.offset));
    for (let i = 0; i + 1 < ends.length; i++) {
      const x = ends[i], y = ends[i + 1];
      jumpers.push({ net, a: freeHole(x.part, x.pin), b: freeHole(y.part, y.pin), from: describe(x.part, x.pin), to: describe(y.part, y.pin), kind: "wire" });
    }
  }

  // ------------------------------------------------------------ parts list
  const items = new Map<string, Item>();
  const count = (key: string, type: string, text: string, n = 1): void => {
    const item = items.get(key);
    if (item) item.count += n; else items.set(key, { key, type, text, count: n });
  };
  let chipCount = 0;
  for (const part of parts) {
    if (part.kind === "dip") { chipCount++; count("ic:" + part.type, part.type, chips[part.type].name); }
    else if (part.kind === "led") count("led", "LED", "bb.led");
    else if (part.kind === "switch") count("switch", "", "bb.switch");
    else if (part.kind === "button") count("button", "", "bb.button");
    else if (part.kind === "buzzer") count("buzzer", "", "bb.buzzer");
    else if (part.kind === "transistor") count("q:" + part.type, part.type, part.text);
    else if (part.kind === "display") { count("display", "", "bb.sevenSegment"); count("r:330 Ω", "330 Ω", "bb.resistor", 7); }
    else if (part.kind === "resistor") count("r:" + part.type, part.type, "bb.resistor");
    else count("block:" + part.type + part.implements[0], part.type + " " + part.implements[0], "bb.assembly");
  }
  for (const jumper of jumpers) if (jumper.kind !== "wire") count(jumper.kind + ":" + jumper.value, jumper.value || "", jumper.kind === "r" ? "bb.resistor" : "bb.capacitor");
  // One decoupling capacitor per chip.
  if (chipCount) { count("c:100 nF", "100 nF", "bb.capacitor", chipCount); notes.add("bb.noteDecoupling"); }
  const wireCount = jumpers.filter((j) => j.kind === "wire").length;
  if (wireCount) count("wire", "", "bb.jumper", wireCount);
  const boards = parts.length ? boardIndex + 1 : 0;
  if (boards) { count("board", "830", "bb.board", boards); notes.add("bb.notePower"); }
  if (boards > 1) notes.add("bb.noteRails");

  return { parts, jumpers, boards, partsList: [...items.values()], netNames, notes: [...notes], unverified: [...unverified] };
}
