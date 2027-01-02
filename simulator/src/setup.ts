/**
 * From a setup (file, link, catalog, browser storage) to a bench and back. Uses no browser API, so that the tests can
 * go through every example: a stored bench has to open again exactly as it was left.
 */
import { assignKeys, inputsOf, isKeyTable, usedInputs, type Input } from "./input-keys.ts";
import { wirePairs } from "./layout.ts";
import { upgradeSetup } from "./legacy.ts";
import { isPinName, setupProblem, withoutMalformed } from "./names.ts";
import { cleanModules, isOwn } from "./own.ts";
import type { Bench, Board, EditorData, EngineState, Layout, ModuleDef, Point, Savepoint, Setup, Unit, View, Wire } from "./types.ts";

export const MAINBOARD = "mainboard";
/** What the names of all mini boards begin with. */
export const MINIBOARD = "mini";
/** The example with a finished circuit that greets a first visit: it runs as soon as the clock does. */
export const START_EXAMPLE = "60-mini-start";
/** Colours of the wires in the order in which they are plugged. */
const COLORS = ["#ff9f1c", "#2ec4b6", "#f15bb5", "#fee440", "#00bbf9", "#9b5de5", "#f3f3f3", "#8ac926", "#ff595e", "#c9ada7"];
/** Colour of the wire with this place in the list. */
export const wireColor = (index: number): string => COLORS[index % COLORS.length];
const VALID_COLOR = /^#[0-9a-fA-F]{3,8}$/;
/** Free room between two boards that lie side by side. */
const GAP = 90;
/** Models whose position is part of an exported bench. */
const STATEFUL_INPUTS = ["SWITCH", "SENSOR", "ROTARY_ENCODER"];

/** A setup that cannot be used, with the key of the message and the values to insert. */
export class SetupError extends Error {
  key: string;
  values: (string | number)[];
  constructor(key: string, ...values: (string | number)[]) { super([key, ...values].join(" ")); this.key = key; this.values = values; }
}

// ---------------------------------------------------------------- reading

/**
 * Checks a setup that comes from outside and brings it into the present form.
 * @param data a setup in the current format or in the German format of early development versions
 * @returns the setup, and the names of the optional parts that were left out because they have the wrong form
 * @throws SetupError if it cannot be used
 */
export function readSetup(data: Setup): { setup: Setup; dropped: string[] } {
  const { setup, dropped } = withoutMalformed(upgradeSetup(data));
  if (!setup || !Array.isArray(setup.boards)) throw new SetupError("import.noSetup");
  const refs = new Set<string>();
  for (const b of setup.boards) {
    if (typeof b.ref !== "string" || !/^[A-Za-z0-9_]+$/.test(b.ref) || b.ref === "BUS" || b.ref in {} || refs.has(b.ref)) throw new SetupError("import.badBoardName", String(b.ref));
    refs.add(b.ref);
  }
  const problem = setupProblem(setup);
  if (problem !== null) throw problem ? new SetupError("import.badPin", problem) : new SetupError("import.tooLarge");
  // Boards built by users come with the setup. One that has not the right form is missing below, like an unknown module.
  const { modules, ...rest } = setup, own = cleanModules(modules);
  if (Array.isArray(modules) && own.length < modules.length) dropped.push("modules");
  return { setup: own.length ? { ...rest, modules: own } : rest, dropped };
}

/**
 * The boards a setup opens without showing: those it names, or, if it has never been on a bench (an example or an
 * exercise made from one), a mainboard that no wire touches.
 */
export function hiddenIn(d: Setup): Set<string> {
  if (d.editor) return new Set(Array.isArray(d.editor.hidden) ? d.editor.hidden : []);
  const pins = [...(d.wires || []), ...(d.solution || [])].flat();
  if (!pins.length) return new Set();
  return new Set(d.boards.filter((b) => b.module === MAINBOARD && !pins.some((pin) => String(pin).startsWith(b.ref + "."))).map((b) => b.ref));
}

/** What a board of this module is called on the bench: H for the main board, P for a mini board and for one built by a user, otherwise the module. */
export const baseRef = (module: string): string => (module === MAINBOARD ? "H" : module.startsWith(MINIBOARD) || isOwn(module) ? "P" : module);

/** The wires that a board of this module brings along, with the names of the pins on the bench. */
export function suppliedWires(def: ModuleDef, ref: string): [string, string][] {
  const full = (pin: string): string => (pin.startsWith("BUS.") ? pin : ref + "." + pin);
  return (def.wires || []).flatMap(wirePairs).map(([a, b]) => [full(a), full(b)]);
}

/** Accepts the inputs on boards that are shown: only these get a key without being in use. */
export const isShown = (boards: Board[]) => (input: Input): boolean => !boards.find((b) => b.ref === input.unit.split(".")[0])?.hidden;

/** Reads stored support points; anything else than pairs of numbers counts as none. */
function readVia(via: unknown): { via?: Point[] } {
  if (!Array.isArray(via) || via.length > 200 || !via.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))) return {};
  return { via: via.map((p: number[]) => ({ x: p[0], y: p[1] })) };
}

/** The wires of a setup in the order of its list, with the boards on which their ends are drawn. */
function readWires(d: Setup, boards: Board[]): Wire[] {
  const editor: EditorData = d.editor || {}, refs = new Set(boards.map((b) => b.ref)), wires: Wire[] = [];
  // A bus pin exists on every board. A wire end on the bus is drawn on the board at the other end of the
  // wire, or on the first board if both ends are bus pins.
  const first = boards.length ? boards[0].ref : "";
  const owner = (pin: string, other?: string): string => pin.startsWith("BUS.")
    ? (other && !other.startsWith("BUS.") ? other.split(".")[0] : first) : pin.split(".")[0];
  const rows = d.wires || [], rowInfo = editor.wires || [];
  rows.forEach((row, rowIndex) => {
    if (!Array.isArray(row) || row.some((p) => typeof p !== "string")) throw new SetupError("import.badWire", rowIndex + 1);
    const info = rowInfo[rowIndex], pairs = wirePairs(row);
    // The editor section applies only if it describes exactly this row: one plain wire per row.
    const exact = !!info && Array.isArray(info.boards) && row.length === 2 && pairs.length === 1 && rowInfo.length === rows.length
      && refs.has(info.boards[0]) && refs.has(info.boards[1]);
    // Wires of one row share a colour if there are several.
    for (const [a, b] of pairs) wires.push({
      a: { pin: a, board: exact ? info.boards[0] : owner(a, b) }, b: { pin: b, board: exact ? info.boards[1] : owner(b, a) },
      color: exact && VALID_COLOR.test(info.color) ? info.color : wireColor(pairs.length > 1 ? rowIndex : wires.length),
      ...(exact ? readVia(info.via) : {}),
    });
  });
  // Disabled wires return to their old place in the list.
  for (const w of [...(Array.isArray(editor.disabledWires) ? editor.disabledWires : [])].sort((p, q) => p.index - q.index)) {
    if (!w || !Array.isArray(w.pins) || !Array.isArray(w.boards) || w.pins.length !== 2 || !w.pins.every(isPinName)) continue;
    const wire: Wire = {
      a: { pin: w.pins[0], board: refs.has(w.boards[0]) ? w.boards[0] : owner(w.pins[0], w.pins[1]) },
      b: { pin: w.pins[1], board: refs.has(w.boards[1]) ? w.boards[1] : owner(w.pins[1], w.pins[0]) },
      color: VALID_COLOR.test(w.color) ? w.color : wireColor(wires.length), disabled: true, ...readVia(w.via),
    };
    wires.splice(Math.max(0, Math.min(wires.length, Number(w.index) || 0)), 0, wire);
  }
  return wires;
}

/**
 * Builds the bench that a setup describes.
 * @param d a setup that readSetup has returned
 * @param layout the layout of a module; the definitions of all its modules have to be there
 * @throws SetupError if a wire cannot be read
 */
export function benchOf(d: Setup, layout: (module: string) => Layout): Bench {
  const positions = d.editor?.positions || {}, hidden = hiddenIn(d), boards: Board[] = [];
  // Boards: at their stored positions, otherwise side by side.
  let x = 0;
  for (const b of d.boards) {
    const at = positions[b.ref] || [x, 0];
    boards.push({ ref: b.ref, module: b.module, x: Number(at[0]) || 0, y: Number(at[1]) || 0, ...(hidden.has(b.ref) ? { hidden: true } : {}) });
    x += layout(b.module).w + GAP;
  }
  const { name, title, folder, sources, programs, steps, clock, code, task, solution, checkpoints, savepoints, layout: grid, cables, target, breadboard, modules, author, description } = d;
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  // Keys of the inputs: the stored ones, and for the others those that suit what the setup works with.
  const all = inputsOf(boards, layout), stored = d.editor?.keys;
  return {
    boards, wires: readWires(d, boards), params: copy(d.params || {}),
    meta: copy({ name, title, folder, sources, programs, steps, clock, code, task, solution, checkpoints, savepoints, layout: grid, cables, target, breadboard, modules, author, description }),
    keys: assignKeys(all, isKeyTable(stored) ? stored as Record<string, string> : {}, usedInputs(d, all), isShown(boards)),
  };
}

/** The view stored in a setup, or null if there is none that can be used. */
export function viewOf(d: Setup): View | null {
  const v = d.editor?.view;
  return v && isFinite(v.x) && isFinite(v.y) && v.k > 0.05 && v.k < 5 ? { x: Number(v.x), y: Number(v.y), k: Number(v.k) } : null;
}

// ---------------------------------------------------------------- writing

/** The support points of a wire as they are stored. */
const viaOf = (w: Wire): { via?: [number, number][] } => (w.via ? { via: w.via.map((p): [number, number] => [p.x, p.y]) } : {});

/** Positions of switches and analogue inputs, so that a loaded bench looks as it was left. */
export function inputPositions(units: Iterable<[string, Unit]>, state: EngineState | null): Record<string, number> {
  const inputs: Record<string, number> = {};
  if (state) for (const [ref, unit] of units) {
    const u = state.units[ref];
    if (!u) continue;
    if (STATEFUL_INPUTS.includes(unit.model) && u.Y) inputs[ref] = u.Y;
    if (unit.model === "DAC_COMPARATOR" && u.input !== undefined) inputs[ref] = u.input;
  }
  return inputs;
}

/**
 * The bench as a setup that can be stored, shared and loaded again.
 * Besides the circuit it carries an editor section with board positions, wire colours, disabled wires,
 * switch positions and the view.
 */
export function setupOf(bench: Bench, inputs: Record<string, number>, view: View): Setup & { editor: EditorData } {
  const positions: Record<string, [number, number]> = {};
  for (const b of bench.boards) positions[b.ref] = [b.x, b.y];
  // Enabled wires go into the setup itself. Disabled ones are kept only in the editor section, so that
  // every other reader of the format sees exactly the circuit that conducts.
  const enabled = bench.wires.filter((w) => !w.disabled);
  const editor: EditorData = { positions, wires: enabled.map((w) => ({ boards: [w.a.board, w.b.board], color: w.color, ...viaOf(w) })), inputs, view };
  const disabled = bench.wires.flatMap((w, index) => (w.disabled
    ? [{ index, boards: [w.a.board, w.b.board] as [string, string], pins: [w.a.pin, w.b.pin] as [string, string], color: w.color, ...viaOf(w) }] : []));
  if (disabled.length) editor.disabledWires = disabled;
  if (Object.keys(bench.keys).length) editor.keys = bench.keys;
  // Always present, so that a bench on which everything is shown opens the same way.
  editor.hidden = bench.boards.filter((b) => b.hidden).map((b) => b.ref);
  // Only the own boards that are in use travel along.
  const modules = bench.meta.modules?.filter((def) => bench.boards.some((b) => b.module === def.id)), { modules: _all, ...meta } = bench.meta;
  return {
    ...meta, ...(modules?.length ? { modules } : {}),
    format: "bitbench", version: 2,
    boards: bench.boards.map((b) => ({ ref: b.ref, module: b.module })),
    wires: enabled.map((w) => [w.a.pin, w.b.pin]),
    params: bench.params, editor,
  };
}

/**
 * The bench as the engine needs it: boards, enabled wires and parameters.
 * @param without a wire that looks plugged in but does not conduct
 */
export function circuitOf(bench: Bench, without: Wire | null = null): Setup {
  const s: Setup = {
    boards: bench.boards.map((b) => ({ ref: b.ref, module: b.module })),
    wires: bench.wires.filter((w) => !w.disabled && w !== without).map((w) => [w.a.pin, w.b.pin]), params: bench.params,
  };
  if (bench.meta.clock) s.clock = bench.meta.clock;
  return s;
}

/** Text that changes when circuit, test steps or savepoints do, but not with the language or the view. */
export function fingerprint(s: Setup): string {
  const text = JSON.stringify([s.boards, s.wires, s.params, s.savepoints, s.target, s.breadboard, s.steps?.map((step) => ({ ...step, text: undefined })), ...(s.modules?.length ? [s.modules] : [])]);
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  return text.length + ":" + hash;
}

/** True if a bench holds more than the one it starts with: wires, further boards or saved states. */
export const hasWork = (s: Setup): boolean => !!(s.wires?.length || (s.boards?.length ?? 0) > 1 || s.savepoints?.length);

/**
 * A bench as it travels in a link.
 * @param data an exported bench; it is changed
 * @param asTask as an exercise: without its wires
 * @param at the state at which the link opens
 */
export function linkSetup(data: Setup, asTask = false, at?: Savepoint): Setup {
  if (data.editor) delete data.editor.view;
  // An exercise carries boards, test steps and the target table, but no wires on the bench: the wiring is the task.
  // The hints need the solution, so it travels along in a part of its own.
  if (asTask) { if (data.wires?.length) data.solution = data.wires; data.wires = []; data.task = true; if (data.editor) { data.editor.wires = []; delete data.editor.disabledWires; } }
  // Saved states can be large; a link carries the circuit only.
  delete data.savepoints;
  // ... except for a link to one state.
  if (at) { data.savepoints = [at]; data.atSavepoint = true; }
  return data;
}
