/**
 * Data types: module definitions and setups (the formats of the module catalog), the bench in the editor,
 * and the messages exchanged with the simulation engine.
 */

import type { Arrangement } from "./bb/courses.ts";

// ---------------------------------------------------------------- catalog: module definitions

/** One unit of a module as written in its definition, for example a gate or a counter. */
export interface UnitDef {
  ref: string;
  model: string;
  /** Input pins with their level when nothing is connected; names may be vectors such as "D[0:3]". */
  inputs?: Record<string, unknown>;
  outputs?: string[];
  io?: string[];
  /** Inputs that are wired on the board and have no header pin. */
  internal?: Record<string, unknown>;
  /** Display names of pins that differ from the pin name. */
  labels?: Record<string, string>;
  /** Number of identical units; their references get the numbers 1..count appended. */
  count?: number;
  params?: Record<string, unknown>;
  note?: string;
}
/** A framed block of units on a board, usually one chip. */
export interface GroupDef {
  title: string; chip?: string; note?: string; units: UnitDef[];
  /** Place on a board built by a user, in steps of the grid. */
  at?: [number, number];
}
/** A complete module definition. */
export interface ModuleDef {
  id: string; name: string; level: string; purpose?: string; simulation?: string; groups: GroupDef[];
  /** Fixed traces between units of the board. */
  nets?: string[][];
  /** Wires that are plugged when the board is put on the bench. They are ordinary wires and can be pulled out. */
  wires?: string[][];
  /** Fixed connections to the bus cable: pin of the board -> bus line. */
  bus?: Record<string, string>;
  /** false: the board has no bus strip. */
  strip?: false;
  /** Drawing of a finished board, see content/panels. Without it the units stand in groups with header pins. */
  panel?: Panel;
}
/** Where a unit sits on a finished board. Which fields count depends on the model. */
export interface PanelUnit {
  /** Upper left corner; centre of switches and buttons; first lamp of a row. */
  x: number; y: number;
  /** Size of a chip. */
  w?: number; h?: number;
  /** Lamps: distance to the next one, or the position of each; colour. */
  dx?: number; xs?: number[]; color?: string;
  /** Print next to a switch or button: name, and its positions at 1 and 0. */
  text?: string; on?: string; off?: string;
  /** A lever of a DIP switch. */
  dip?: boolean;
}
/** Drawing of a finished board: framed blocks, units at their places, chips without a unit of their own, print. */
export interface Panel {
  w: number; h: number;
  /** Tracks of the data bus from B0 on. */
  bus?: { x: number; dx: number; y1: number; y2: number };
  blocks: { title: string; x: number; y: number; w: number; h: number }[];
  units: Record<string, PanelUnit>;
  chips?: { label: string; x: number; y: number; w: number; h: number }[];
  texts?: { text: string; x: number; y: number; size: number }[];
}
/** Short entry of the module list. */
export interface ModuleInfo { id: string; name: string; level: string; purpose?: string }

// ---------------------------------------------------------------- catalog: setups

/** One step of a test sequence: actions first, then the expectation. */
export interface Step {
  set?: Record<string, number | null>;
  press?: string;
  clock?: number;
  wait?: number;
  expect?: Record<string, number | boolean>;
  text?: string;
  source?: string;
}
/** Reference to the origin of a circuit. */
export interface Source { text: string; url?: string }
/** A named memory content that can be loaded into a setup, with its own test steps. */
export interface Program { name: string; text?: string; params: Params; steps?: Step[] }
/** Parameters per unit: "board.unit" -> values. */
export type Params = Record<string, Record<string, unknown>>;

/** What the editor adds to a setup when it is exported or shared. */
export interface EditorData {
  positions?: Record<string, [number, number]>;
  wires?: { boards: [string, string]; color: string; via?: [number, number][] }[];
  /** Disabled wires together with their place in the wire list. */
  disabledWires?: { index: number; boards: [string, string]; pins: [string, string]; color: string; via?: [number, number][] }[];
  /** Positions of switches and other inputs. */
  inputs?: Record<string, number>;
  /** Keys of the inputs; an empty text stands for an input without a key. */
  keys?: Record<string, string>;
  view?: View;
  /** Boards that are on the bench but not shown. */
  hidden?: string[];
  timing?: string[];
  timingHidden?: string[];
  timingOpen?: boolean;
}
/** A setup: boards, wires and test steps. Examples of the catalog and exported benches share this format. */
/** Courses of the cables: right-angled, or hanging in curves. */
export type Cables = "angled" | "hanging";
export interface Setup {
  format?: string;
  version?: number;
  name?: string;
  title?: string;
  folder?: string;
  sources?: Source[];
  programs?: Program[];
  /** Boards built by users that this setup needs; see own.ts. */
  modules?: ModuleDef[];
  /** Who made an entry of the user library, what it is about, and false if only its code leads to it. */
  author?: string;
  description?: string;
  listed?: boolean;
  boards: { ref: string; module: string }[];
  wires?: string[][];
  params?: Params;
  steps?: Step[];
  checkpoints?: number[];
  savepoints?: Savepoint[];
  /** Arrangement of the boards: rows of board references from top to bottom, null for an empty place. */
  layout?: (string | null)[][];
  /** How the cables of this circuit run, whatever the reader has chosen for the others. */
  cables?: Cables;
  target?: TruthTarget;
  /** Arrangement of the breadboards and support points of their wires. */
  breadboard?: Arrangement;
  /** Reference IDs of the states of an example; only in the catalog. */
  states?: CatalogState[];
  /** The bench opens at its first savepoint; only in links to a state. */
  atSavepoint?: boolean;
  clock?: unknown;
  /** Fixed eight-character code of a catalog example. */
  code?: string;
  /** True if the setup is opened as an exercise: boards without wires. */
  task?: boolean;
  /** The wires of the sample solution of an exercise, from which the hints are made. */
  solution?: string[][];
  editor?: EditorData;
}
/** Short entry of the example list. */
export interface ExampleInfo {
  /** Entries of the user library: who made them, and false if only the code leads to them. */
  author?: string; listed?: boolean;
  id: string; title: string; folder: string; steps: number; code?: string; sources?: Source[];
  /** Where the example stands in the tree: names of the folders and the rank among all places. */
  places?: { folder: string[]; order: number }[];
}

// ---------------------------------------------------------------- layout of a board

/** A unit with its expanded pins and its place on the board. */
export interface Unit {
  ref: string; model: string; labels: Record<string, string>; params?: Record<string, unknown>; note?: string;
  inputs: string[]; outputs: string[]; internalCount: number;
  /** Height, position inside the group (gx, gy) and on the board (x, y). */
  h: number; gx: number; gy: number; x: number; y: number;
}
/** A group with its place on the board; side 0 = inputs (left), 1 = logic, 2 = displays (right). */
export interface Group { title: string; chip?: string; note?: string; units: Unit[]; h: number; x: number; y: number; side: number; index: number }
/** Position of a header pin on the board. */
export interface Pin { x: number; y: number; kind: "in" | "out" | "bus" }
/** The computed layout of one module. */
export interface Layout { def: ModuleDef; groups: Group[]; w: number; h: number; pins: Record<string, Pin>; bus: Record<string, Pin> }

// ---------------------------------------------------------------- bench

/**
 * A board on the bench; g and gs are its drawing and the layer of its pins. A hidden board is not drawn, but
 * stays part of the circuit in every other respect.
 */
export interface Board { ref: string; module: string; x: number; y: number; hidden?: boolean; g?: SVGElement; gs?: SVGElement }
/** One end of a wire: the board that owns the pin and the full pin name. */
export interface WireEnd { board: string; pin: string }
/**
 * A jumper wire. A disabled wire is still plugged in but does not conduct. `via` holds the support points the
 * user has set; without them Nandyard chooses the course.
 */
export interface Wire { a: WireEnd; b: WireEnd; color: string; disabled?: boolean; via?: Point[] }
/** Everything a setup carries besides boards, wires and parameters. */
export interface Meta {
  /** Courses of the cables that this circuit asks for. */
  cables?: Cables;
  modules?: ModuleDef[]; author?: string; description?: string;
  name?: string; title?: string; folder?: string; sources?: Source[]; programs?: Program[]; steps?: Step[]; clock?: unknown; code?: string; task?: boolean; solution?: string[][];
  /** Numbers of the test steps (counted from 1) whose resulting states are offered as savepoints; without it Nandyard chooses. */
  checkpoints?: number[];
  /** States the user saved. */
  savepoints?: Savepoint[];
  /** Arrangement the setup prescribes; with a left and a right column the bus runs straight between them. */
  layout?: (string | null)[][];
  /** Arrangement of the breadboards and support points of their wires. */
  breadboard?: Arrangement;
  /** Truth table the circuit is meant to have, for exercises. */
  target?: TruthTarget;
}
/**
 * A truth table as a goal: the switches and buttons (unit references), the LED pins, and for every
 * combination of the inputs (counted up, first input = highest bit) the levels of the outputs.
 */
export interface TruthTarget { inputs: string[]; outputs: string[]; rows: number[][] }
/** A saved state of the circuit: its name, the engine snapshot and how many test steps had been run. */
export interface Savepoint {
  name: string; data: string;
  /** Number of test steps that had run, counted from the start. */
  step: number;
  /** Reference ID: code of the example or of the bench, and four characters for the state. */
  id?: string;
  /** What was done after the test steps; missing if the run cannot be repeated. */
  actions?: Action[];
  /** Disabled wires at the time of saving. */
  off?: [string, string][];
  /** Index of the chosen program. */
  program?: number;
}
/**
 * One action of a run: a test step, half clock periods of all clock generators, a restart, or a new set of
 * disabled wires.
 */
export interface Action extends Step { half?: number; restart?: number; off?: [string, string][] }
/**
 * A state of the catalog. Either the state after a test step (step, counted from 1; 0 is the start of a
 * program), or a named one: the test steps up to "after" and then the actions.
 */
export interface CatalogState { id: string; program?: number; step?: number; text?: string; after?: number; actions?: Action[] }
/** The bench: the circuit being edited. */
export interface Bench { boards: Board[]; wires: Wire[]; params: Params; meta: Meta; keys: Record<string, string> }
/** Pan (x, y) and zoom factor (k) of the bench view. */
export interface View { x: number; y: number; k: number }
export interface Point { x: number; y: number }

// ---------------------------------------------------------------- simulation engine

/** State that a unit reports besides its pin levels, for example the digit shown by a display. */
export interface UnitState { display?: number; Y?: number; input?: number; remaining?: number; d?: (number | null)[]; read?: number }
/** Snapshot of the simulated circuit. */
export interface EngineState {
  error: string | null;
  /** Level of every pin: "board.unit.pin" -> 0 or 1. */
  levels: Record<string, number>;
  units: Record<string, UnitState>;
  /** The pins of every net on which outputs drive against each other. */
  conflicts: string[][];
  oscillating: boolean;
  /** Who uses the bus right now. */
  bus?: BusActivity;
  /** Net number of every pin; pins with the same number are connected. */
  nets?: Record<string, number>;
}
/** What a unit does on the data lines of the bus: it drives them, takes data from them, or is connected but inactive. */
export type BusRole = "drive" | "listen" | "idle";
/** Use of the bus: the role of every unit connected to a data line, and the driving units of every driven line. */
export interface BusActivity { units: Record<string, BusRole>; lines: Record<string, string[]> }
/** One comparison of a test step. */
export interface Check { target: string; actual: number | boolean; expected: number | boolean; ok: boolean }
export interface StepResult { checks: Check[]; error?: string }
/** Messages from the engine worker; seq repeats the number of the command that caused the message. "done" answers modules and logLevel. */
export type EngineMessage =
  | { t: "ready" }
  | { t: "state"; state: EngineState; seq?: number; kind: string; step?: StepResult; steps?: StepResult[] }
  | { t: "snapshot"; data: string; seq?: number }
  | { t: "verified"; seq?: number; result: { error?: string; steps: StepResult[] } }
  | { t: "done"; seq?: number }
  | { t: "error"; text: string; seq?: number };
/** What the worker sends. The state travels as the text that the engine has written, so that it is read only once, by the page. */
export type EngineReply = Exclude<EngineMessage, { t: "state" }> | (Omit<Extract<EngineMessage, { t: "state" }>, "state"> & { json: string });
/** Commands to the engine worker. */
export type EngineCommand =
  | { t: "modules"; defs: Record<string, ModuleDef> }
  | { t: "load"; setup: Setup }
  | { t: "clear" } | { t: "clock" } | { t: "wait" } | { t: "restart" }
  | { t: "set"; ref: string; value: number | null }
  | { t: "inputs"; values: Record<string, number> }
  | { t: "step"; step: Step }
  | { t: "steps"; steps: Action[] }
  | { t: "snapshot" }
  | { t: "restore"; data: string }
  | { t: "verify"; setup: Setup }
  | { t: "logLevel"; level: string };
