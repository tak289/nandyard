/**
 * Boards that users build themselves: their form, the parts they are made of, and the grid on which the parts sit.
 * Such a board travels inside the setup that uses it (`modules`), so a file or a link carries everything. What comes
 * from outside is not trusted: cleanModule() keeps only what has the right form. Uses no browser API.
 */
import { BUS_LINES, GAP, GRID, GROUP_W, HEADER, computeLayout, wirePairs } from "./layout.ts";
import { expand, isPinName } from "./names.ts";
import type { GroupDef, ModuleDef, UnitDef } from "./types.ts";

const OWN_ID = /^own_[a-z0-9]{4,16}$/;
/** True for the id of a board built by a user; such a board is never asked from the catalog. */
export const isOwn = (module: string): boolean => OWN_ID.test(module);
/** A new id that no other board has. */
export const newId = (): string => "own_" + Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => (n % 36).toString(36)).join("");

/** Most boards in a setup, parts and units on a board, pins of a unit, steps of the grid, and size of the parameters as text. */
const MAX_MODULES = 50, MAX_PARTS = 80, MAX_UNITS = 300, MAX_PINS = 80, MAX_STEPS = 200, MAX_PARAMS = 100_000;
const REF = /^[A-Za-z][A-Za-z0-9_]{0,15}$/, MODEL = /^[A-Z0-9_]{2,20}$/;

// ---------------------------------------------------------------- reading

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, length: number): string => (typeof value === "string" ? value.slice(0, length) : "");
/** A pin of a unit, without the unit: no dot, and no name that every object has. */
const isPin = (name: unknown): name is string => isPinName(name) && !String(name).includes(".") && !(String(name) in {});

function cleanUnit(value: unknown): UnitDef | null {
  if (!isRecord(value) || typeof value.ref !== "string" || !REF.test(value.ref) || value.ref === "BUS" || value.ref in {}) return null;
  if (typeof value.model !== "string" || !MODEL.test(value.model)) return null;
  const unit: UnitDef = { ref: value.ref, model: value.model };
  if (value.inputs !== undefined) {
    if (!isRecord(value.inputs)) return null;
    const entries = Object.entries(value.inputs);
    if (entries.length > MAX_PINS || !entries.every(([pin, idle]) => isPin(pin) && (idle === 0 || idle === 1 || idle === null))) return null;
    unit.inputs = Object.fromEntries(entries);
  }
  if (value.outputs !== undefined) {
    if (!Array.isArray(value.outputs) || value.outputs.length > MAX_PINS || !value.outputs.every(isPin)) return null;
    unit.outputs = [...value.outputs] as string[];
  }
  const pins = [...Object.keys(unit.inputs || {}), ...(unit.outputs || [])].flatMap(expand);
  if (pins.length > MAX_PINS || new Set(pins).size !== pins.length) return null;
  if (isRecord(value.labels)) unit.labels = Object.fromEntries(Object.entries(value.labels).filter(([pin, label]) => isPin(pin) && typeof label === "string").slice(0, MAX_PINS).map(([pin, label]) => [pin, text(label, 20)]));
  if (isRecord(value.params) && JSON.stringify(value.params).length <= MAX_PARAMS) unit.params = value.params;
  if (typeof value.note === "string") unit.note = text(value.note, 300);
  return unit;
}

/**
 * Takes over a board from a file or a link.
 * @returns the board with nothing but the known fields, or null if it cannot be used
 */
export function cleanModule(value: unknown): ModuleDef | null {
  if (!isRecord(value) || typeof value.id !== "string" || !isOwn(value.id)) return null;
  if (!Array.isArray(value.groups) || value.groups.length > MAX_PARTS) return null;
  const groups: GroupDef[] = [], refs = new Set<string>();
  for (const group of value.groups as unknown[]) {
    if (!isRecord(group) || !Array.isArray(group.units) || !group.units.length || group.units.length > MAX_UNITS) return null;
    const at = group.at;
    if (!Array.isArray(at) || at.length !== 2 || !at.every((n) => Number.isInteger(n) && n >= 0 && n <= MAX_STEPS)) return null;
    const units = group.units.map(cleanUnit);
    for (const unit of units) {
      if (!unit || refs.has(unit.ref) || refs.size >= MAX_UNITS) return null;
      refs.add(unit.ref);
    }
    groups.push({ title: text(group.title, 60), ...(typeof group.chip === "string" ? { chip: text(group.chip, 20) } : {}), at: [at[0], at[1]] as [number, number], units: units as UnitDef[] });
  }
  const pins = new Set(groups.flatMap((g) => g.units).flatMap((u) => [...Object.keys(u.inputs || {}), ...(u.outputs || [])].flatMap(expand).map((pin) => u.ref + "." + pin)));
  const def: ModuleDef = { id: value.id, name: text(value.name, 60), level: "own", groups };
  if (typeof value.purpose === "string" && value.purpose) def.purpose = text(value.purpose, 500);
  if (value.strip === false) def.strip = false;
  if (isRecord(value.bus)) {
    const bus = Object.entries(value.bus).filter((entry): entry is [string, string] => pins.has(entry[0]) && BUS_LINES.includes(entry[1] as string));
    if (bus.length) def.bus = Object.fromEntries(bus);
  }
  if (Array.isArray(value.wires)) {
    const known = (pin: unknown): boolean => typeof pin === "string" && (pins.has(pin) || BUS_LINES.includes(pin.replace(/^BUS\./, "")) && pin.startsWith("BUS."));
    def.wires = (value.wires as unknown[]).filter((row): row is string[] => Array.isArray(row) && row.length === 2 && row.every(known)).slice(0, 2000);
  }
  return def;
}

/** The usable boards of a list from outside, each id once. */
export function cleanModules(value: unknown): ModuleDef[] {
  const found = new Map<string, ModuleDef>();
  if (Array.isArray(value)) for (const entry of value.slice(0, MAX_MODULES) as unknown[]) { const def = cleanModule(entry); if (def) found.set(def.id, def); }
  return [...found.values()];
}

// ---------------------------------------------------------------- parts

/** A part of the palette: a block of equal units, of which up to `max` fit on one chip or are useful in one block. */
export interface Part { key: string; title: string; chip?: string; base: string; max: number; start: number; side: 0 | 1 | 2; unit: Omit<UnitDef, "ref"> }

/** Title of a block: a part of which several fit on a chip says how many there are. */
export const partTitle = (part: Part, count: number): string => (part.side === 1 && part.max > 1 ? count + " × " : "") + part.title;

/** What a unit is, apart from its name: by this a block on a board finds its part in the palette again. */
export const unitKey = (unit: Omit<UnitDef, "ref">): string => JSON.stringify([unit.model, Object.keys(unit.inputs || {}), unit.outputs || [], unit.params ?? null]);

/** The chips of the catalog as parts: every kind once. Gates and flip-flops come first. Chips that only work with fixed traces on their board are left out. */
export function chipParts(modules: ModuleDef[]): Part[] {
  const parts = new Map<string, Part>();
  for (const def of modules) for (const group of def.groups) {
    const [first] = group.units;
    if (!group.chip || group.units.length !== 1 || first.internal || first.io || ["LED", "DIGIT", "SWITCH", "BUTTON"].includes(first.model)) continue;
    const { ref, count, internal: _internal, io: _io, ...unit } = first, title = group.title.replace(/^\d+ × /, "");
    const key = unitKey(unit), known = parts.get(key);
    if (known) known.max = Math.max(known.max, count || 1);
    else parts.set(key, { key, title: count ? title : group.title, chip: group.chip, base: ref.replace(/\d+$/, "") || "U", max: count || 1, start: 1, side: 1, unit });
  }
  // Of two gates that differ only in a further inverted output, the board gets the one like the real chip.
  const plain = [...parts.values()].filter((part, _, all) => !all.some((other) => other.title === part.title && other.chip === part.chip
    && (other.unit.outputs ?? []).length < (part.unit.outputs ?? []).length));
  return plain.sort((a, b) => Number(b.max > 1) - Number(a.max > 1) || a.title.localeCompare(b.title));
}

/** Free names for further units of a part: the first numbers that no unit of the board has. */
export function freeRefs(def: ModuleDef, part: Pick<Part, "base" | "start">, count: number): string[] {
  const taken = new Set(def.groups.flatMap((group) => group.units.map((unit) => unit.ref))), refs: string[] = [];
  // Two kinds of parts may share a letter; the numbers then simply go on.
  for (let n = part.start; refs.length < count; n++) { const ref = n < 0 ? part.base : part.base + n; if (!taken.has(ref)) refs.push(ref); if (n < 0) n = 1; }
  return refs;
}

const makeUnit = (part: Part, ref: string): UnitDef => ({ ref, ...(JSON.parse(JSON.stringify(part.unit)) as Omit<UnitDef, "ref">) });

// ---------------------------------------------------------------- grid

interface Box { x: number; y: number; w: number; h: number }
const boxes = (def: ModuleDef): Box[] => { const L = computeLayout(def); return def.groups.map((_, i) => { const g = L.groups[i]; return { x: g.x, y: g.y, w: GROUP_W, h: g.h }; }); };
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** True if the block covers none of the others. */
export function fits(def: ModuleDef, index: number): boolean {
  const all = boxes(def);
  return all.every((box, i) => i === index || !overlap(box, all[index]));
}

/** A copy of the board in which the block sits at another place. */
export const withPlace = (def: ModuleDef, index: number, at: [number, number]): ModuleDef => ({ ...def, groups: def.groups.map((group, i) => (i === index ? { ...group, at } : group)) });
/** The grid point nearest to a position on the board. */
export const gridPoint = (x: number, y: number): [number, number] => {
  const step = (value: number, zero: number): number => Math.max(0, Math.min(MAX_STEPS, Math.round((value - zero) / GRID)));
  return [step(x, GAP), step(y, HEADER + GAP)];
};

/** Width of a column of blocks in steps of the grid, and the height up to which a column is filled. */
const COLUMN = Math.ceil(GROUP_W / GRID), FULL = 20;
/** Moves the block to the first free place: inputs on the left, displays on the right, chips between them. */
export function placeFreely(def: ModuleDef, index: number, side: 0 | 1 | 2): ModuleDef {
  // Displays go to the right of everything that is no display.
  const others = def.groups.filter((_, i) => i !== index), right = Math.max(1, ...others.filter((g) => !g.units.every((u) => ["LED", "DIGIT", "HEX_DISPLAY", "BUZZER"].includes(u.model))).map((g) => Math.ceil(((g.at || [0, 0])[0] + COLUMN) / COLUMN)));
  const first = side === 0 ? 0 : side === 1 ? 1 : right;
  for (let column = first; column * COLUMN <= MAX_STEPS; column++) for (let y = 0; y <= FULL; y++) {
    const moved = withPlace(def, index, [column * COLUMN, y]);
    if (fits(moved, index)) return moved;
  }
  return def;
}

/** Puts a new block of a part on the board. */
export function withPart(def: ModuleDef, part: Part, count = 1): ModuleDef {
  const group: GroupDef = { title: partTitle(part, count), ...(part.chip ? { chip: part.chip } : {}), at: [0, 0], units: freeRefs(def, part, count).map((ref) => makeUnit(part, ref)) };
  return placeFreely({ ...def, groups: [...def.groups, group] }, def.groups.length, part.side);
}

/** Changes the number of units in a block. If it then covers a neighbour, it moves to a free place. */
export function withCount(def: ModuleDef, index: number, part: Part, count: number): ModuleDef {
  const group = def.groups[index], n = Math.max(1, Math.min(part.max, count));
  const units = group.units.slice(0, n);
  for (const ref of freeRefs(def, part, n - units.length)) units.push(makeUnit(part, ref));
  const title = group.title === partTitle(part, group.units.length) ? partTitle(part, n) : group.title;
  const changed = tidyBus({ ...def, groups: def.groups.map((g, i) => (i === index ? { ...g, title, units } : g)) });
  return fits(changed, index) ? changed : placeFreely(changed, index, part.side);
}

/** Takes a block away. */
export const withoutPart = (def: ModuleDef, index: number): ModuleDef => tidyBus({ ...def, groups: def.groups.filter((_, i) => i !== index) });

/** Drops connections to the bus whose unit is gone. */
function tidyBus(def: ModuleDef): ModuleDef {
  if (!def.bus) return def;
  const refs = new Set(def.groups.flatMap((g) => g.units.map((u) => u.ref))), { bus, ...rest } = def;
  const left = Object.entries(bus).filter(([pin]) => refs.has(pin.split(".")[0]));
  return left.length ? { ...rest, bus: Object.fromEntries(left) } : rest;
}

/** The connections that put clock and reset of the board on the bus: the first clock and the first reset button. */
export function busSources(def: ModuleDef): Record<string, string> {
  const units = def.groups.flatMap((g) => g.units), bus: Record<string, string> = {};
  const clock = units.find((u) => u.model === "CLOCK"), reset = units.find((u) => u.model === "BUTTON" && u.outputs?.includes("nY"));
  if (clock) bus[clock.ref + ".Y"] = "CLK";
  if (reset) bus[reset.ref + ".nY"] = "RESET";
  return bus;
}

/** True if the board has a clock or a reset button that could feed the bus. */
export const canFeedBus = (def: ModuleDef): boolean => Object.keys(busSources(def)).length > 0;

/** The wires of a bench that lie within one board or lead from it to the bus, as the board itself keeps them. */
export function innerWires(wires: string[][], ref: string): string[][] {
  const inner = (pin: string): string | null => (pin.startsWith("BUS.") ? pin : pin.startsWith(ref + ".") ? pin.slice(ref.length + 1) : null);
  return wires.flatMap(wirePairs).map((pair) => pair.map(inner)).filter((pair): pair is string[] => pair.every((pin) => pin !== null) && !pair.every((pin) => pin?.startsWith("BUS.")));
}
