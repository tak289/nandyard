/**
 * Reference IDs for states of a circuit.
 *
 * Every example has a code of eight characters, "K7M2-Q9XD", which names its starting point. Four more
 * characters, "K7M2-Q9XD-HJKL", name a state of that circuit: the configuration (enabled and disabled wires,
 * chosen program) and the point in the run that led there. The IDs of the catalog are fixed in
 * content/states.json. States the user saves get an ID computed from their contents; it is known to the
 * browser that saved it, and the full link carries the state anywhere else.
 *
 * To know whether the bench is at a known point, this module follows the commands sent to the engine: how many
 * test steps ran since the start, and what was done besides.
 */
import * as api from "./api";
import * as bench from "./bench";
import { $, copyText } from "./dom";
import { onLanguageChange, tr } from "./i18n";
import { wirePairs } from "./layout";
import { logger } from "./log";
import { tests } from "./tests";
import type { Action, CatalogState, EngineCommand, Savepoint, Setup, Step } from "./types";

const log = logger("states");
const STORE = "bitbench.states";
/** How many own states the browser keeps, and how many single actions a state records at most. */
const MAX_OWN = 40, MAX_ACTIONS = 400;
/** The characters of codes, without the ones that are easily confused. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** The example on the bench as the catalog has it. */
let origin: Setup | null = null;
/** Test steps run since the start, and everything done after or instead of them. */
let progress = 0, actions: Action[] = [];
/** True if the run cannot be repeated from the records: the circuit was rewired on the way, or it got too long. */
let unrepeatable = false;
/** The ID of the state that was loaded, as long as nothing has happened since. */
let loadedId: string | null = null;
let lastWiring = "", lastOff = "";

/** An ID as it is printed: groups of four. */
export const idText = (id: string): string => (id.match(/.{1,4}/g) || []).join("-");

/** Hash of a text (cyrb53), written with the characters of the codes. */
function hashCode(text: string, length: number): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  let number = 4294967296 * (2097151 & h2) + (h1 >>> 0), code = "";
  for (let i = 0; i < length; i++) { code += ALPHABET[number % ALPHABET.length]; number = Math.floor(number / ALPHABET.length); }
  return code;
}

/** Wires as sorted text, so that order and direction do not matter. */
function wiringText(rows: string[][]): string {
  return rows.flatMap(wirePairs).map((pair) => pair.sort().join("=")).sort().join(" ");
}
/** The present wires, including disabled ones, and the boards. */
const benchWiring = (): string =>
  bench.current.boards.map((b) => b.ref + ":" + b.module).join(" ") + "|" + wiringText(bench.current.wires.map((w) => [w.a.pin, w.b.pin]));
/** Object as text with sorted keys, to compare parameters. */
const sorted = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) =>
  (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
/** What a step does, without its explanation. */
const bare = (step: Step): string => { const { text, ...rest } = step; return sorted(rest); };

/** The disabled wires as pairs of pins. */
const disabledPairs = (): [string, string][] => bench.current.wires.filter((w) => w.disabled).map((w) => [w.a.pin, w.b.pin]);

/**
 * Compares the bench with the example it came from.
 * @returns the index of the chosen program (-1 for none), or null if circuit, parameters or steps were changed
 */
function programOfOrigin(): number | null {
  const o = origin;
  if (!o || benchWiring() !== o.boards.map((b) => b.ref + ":" + b.module).join(" ") + "|" + wiringText(o.wires || [])) return null;
  const programs = o.programs || [], params = sorted(bench.current.params), steps = tests.steps().map(bare).join();
  for (let p = -1; p < programs.length; p++) {
    const expected = JSON.parse(JSON.stringify(o.params || {})) as Record<string, Record<string, unknown>>;
    if (p >= 0) for (const ref in programs[p].params) expected[ref] = { ...(expected[ref] || {}), ...(programs[p].params || {})[ref] };
    const expectedSteps = (p >= 0 && programs[p].steps) || o.steps || [];
    if (sorted(expected) === params && expectedSteps.map(bare).join() === steps) return p;
  }
  return null;
}

/** Result of catalogStates() for the rest of the present task; drawing asks once for every step. */
let known: { program: number; list: CatalogState[] } | null = null;
/** The catalog states of the example on the bench, or an empty list if the circuit was changed. */
function catalogStates(): { program: number; list: CatalogState[] } {
  if (known) return known;
  const program = programOfOrigin();
  known = program === null || !origin ? { program: -1, list: [] } : { program, list: origin.states || [] };
  queueMicrotask(() => { known = null; });
  return known;
}

/** The ID of the state after a test step (counted from 1; 0 is the start), or null if it has none. */
export function stepId(step: number): string | null {
  if (!origin || !origin.code) return null;
  const { program, list } = catalogStates();
  if (!list.length) return null;
  if (step === 0 && program < 0) return origin.code;
  const state = list.find((s) => s.step === step && (s.program ?? -1) === program);
  return state ? origin.code + state.id : null;
}
/** The named states of the catalog for the chosen program: runs that go beyond the test steps. */
export function namedStates(): CatalogState[] {
  const { program, list } = catalogStates();
  return list.filter((s) => s.step === undefined && (s.program ?? -1) === program);
}
/** Full ID of a catalog state of the present example. */
export const fullId = (state: CatalogState): string => (origin?.code || "") + state.id;

/** The ID of the point at which the bench is right now, or null if it is not a known one. */
export function currentId(): string | null {
  if (loadedId) return loadedId;
  if (unrepeatable || actions.length || disabledPairs().length) return null;
  return stepId(progress);
}

// ---------------------------------------------------------------- following the run

/** Records an action; clock pulses and waiting times in a row are added up. */
function record(action: Action): void {
  const last = actions[actions.length - 1];
  if (last && action.half && last.half) { last.half += action.half; return; }
  if (last && action.wait && last.wait && Object.keys(action).length === 1 && Object.keys(last).length === 1) { last.wait += action.wait; return; }
  if (actions.length >= MAX_ACTIONS) { unrepeatable = true; return; }
  actions.push(action);
}

/** Starts the records over, for a circuit without memory of the past. */
function startRecords(): void {
  progress = 0; actions = []; unrepeatable = false; loadedId = null;
  lastWiring = benchWiring(); lastOff = JSON.stringify(disabledPairs());
  if (lastOff !== "[]") actions.push({ off: disabledPairs() });
}

/** Saved states on their way to the engine, by the command that restores them. */
const restoring = new WeakMap<EngineCommand, Savepoint>();

/** Follows a command on its way to the engine. */
function follow(command: EngineCommand): void {
  switch (command.t) {
    case "clear": startRecords(); break;
    case "load": {
      const wiring = benchWiring(), off = JSON.stringify(disabledPairs());
      if (wiring === lastWiring && off === lastOff) return;
      if (wiring !== lastWiring) unrepeatable = true; else record({ off: disabledPairs() });
      lastWiring = wiring; lastOff = off; loadedId = null;
      break;
    }
    case "restore": {
      const saved = restoring.get(command);
      if (!saved) return;
      progress = saved.step || 0;
      actions = saved.actions ? (JSON.parse(JSON.stringify(saved.actions)) as Action[]) : [];
      unrepeatable = !saved.actions;
      loadedId = saved.id || null;
      break;
    }
    case "set": record({ set: { [command.ref]: command.value } }); loadedId = null; break;
    case "inputs": {
      if (!Object.keys(command.values).length) return;
      record({ set: { ...command.values } }); loadedId = null;
      break;
    }
    case "clock": record({ half: 1 }); loadedId = null; break;
    case "wait": record({ wait: 1 }); loadedId = null; break;
    case "restart": record({ restart: 1 }); loadedId = null; break;
    case "step": case "steps": {
      const own = tests.steps();
      for (const step of command.t === "step" ? [command.step] : command.steps) {
        if (!actions.length && own[progress] && bare(own[progress]) === bare(step)) progress++;
        else { const { text, expect, ...rest } = step; record(rest); }
      }
      loadedId = null;
      break;
    }
    default: return;
  }
  showId();
}
bench.onSend.push(follow);

/**
 * What was done since the last of the test steps, or null if the bench is not at their end or was rewired on the way.
 * @param after number of test steps that have to have run
 */
export const sinceStep = (after: number): Action[] | null => (unrepeatable || progress !== after ? null : actions);

// ---------------------------------------------------------------- own states

type Store = Record<string, Setup>;
/** The states saved in this browser: ID -> bench with this one savepoint. */
function readStore(): Store {
  try { return JSON.parse(localStorage.getItem(STORE) || "{}") as Store; } catch { return {}; }
}

/**
 * Completes a new savepoint: configuration, the run that led to it, and its ID. The browser remembers it
 * under the ID.
 */
export function complete(saved: Savepoint): void {
  saved.off = disabledPairs();
  saved.step = progress;
  const program = programOfOrigin();
  if (program !== null && program >= 0) saved.program = program;
  if (!unrepeatable) saved.actions = JSON.parse(JSON.stringify(actions)) as Action[];
  // At a known point the state has an ID already; otherwise it follows from the contents.
  const present = currentId();
  const base = program !== null && origin?.code ? origin.code : hashCode(benchWiring() + sorted(bench.current.params), 8);
  saved.id = present && present.length === 12 ? present : base + hashCode(sorted([saved.program ?? -1, saved.off, saved.actions ? [saved.step, saved.actions] : saved.data]), 4);
  loadedId = saved.id;
  const data = bench.exportBench();
  data.savepoints = [saved];
  let store = readStore();
  delete store[saved.id];
  store = Object.fromEntries([...Object.entries(store).slice(1 - MAX_OWN), [saved.id, data]]);
  try { localStorage.setItem(STORE, JSON.stringify(store)); } catch (e) { log.warn("own states not stored", e); }
  showId();
}

/** Puts the bench into a saved state: configuration first, then the inner state of the circuit. */
export function restore(saved: Savepoint): void {
  if (saved.off) bench.setDisabledWires(saved.off);
  const command: EngineCommand & { t: "restore" } = { t: "restore", data: saved.data };
  // The records follow when the command goes out: before the engine has started, others are still ahead of it.
  restoring.set(command, saved);
  bench.send(command);
}

// ---------------------------------------------------------------- going to a state

/** Runs the circuit from the start to a state of the catalog. */
export async function goTo(state: CatalogState): Promise<void> {
  const id = fullId(state);
  const program = state.program ?? -1;
  if (program >= 0 && tests.program !== program) tests.selectProgram(program);
  const arrived = await (state.step === undefined ? tests.play(state.after || 0, state.actions || []) : state.step > 0 ? tests.goTo(state.step - 1) : tests.startOver());
  // Somebody may have gone elsewhere in the meantime.
  if (!arrived) return;
  loadedId = id;
  showId();
}

/**
 * Finds the state with a full ID of twelve characters: first in the catalog, then among the own ones.
 * @returns what was found; "start" if only the example is known, "unknown" if nothing is
 */
export async function open(id: string, load: (setup: Setup) => Promise<void>): Promise<"state" | "start" | "unknown"> {
  const own = readStore()[id];
  let name: string | undefined;
  try { name = (await api.codes())[id.slice(0, 8)]; } catch { /* treated as unknown */ }
  if (name) {
    const example = await api.example(name), state = (example.states || []).find((s) => s.id === id.slice(8));
    // Entries of the user library bring the states along that their authors saved.
    const saved = (example.savepoints || []).find((s) => s.id === id);
    if (saved) { await load(example); openLinked({ ...example, savepoints: [saved] }); return "state"; }
    if (state || !own) await load(example);
    if (state) { await resolveOrigin(); await goTo(state); return "state"; }
    if (!own) return "start";
  }
  if (!own) return "unknown";
  await load(own);
  openLinked(own);
  return "state";
}

/** After loading a bench that is meant to be opened at its savepoint (own state or link), goes there. */
export function openLinked(setup: Setup): void {
  const saved = (setup.savepoints || [])[0];
  if (!saved) return;
  const program = saved.program ?? -1;
  if (program >= 0) tests.program = program;
  restore(saved);
  tests.show(true);
}

// ---------------------------------------------------------------- the ID field of the toolbar

/** Called when the ID in the field is confirmed with Enter; set by dialogs.ts. */
export const ui = { open: (_id: string): void => {} };

/** Shows the ID of the present point; the field stays as it is while the user types in it. */
export function showId(): void {
  const field = $<HTMLInputElement>("id-field"), id = currentId();
  $<HTMLButtonElement>("id-copy").disabled = !id;
  if (document.activeElement !== field) field.value = id ? idText(id) : "";
}

/** Copies an ID to the clipboard and says so. */
export async function copyId(id: string): Promise<void> {
  const text = idText(id);
  await copyText(text);
  bench.notify(tr("id.copied", text));
}

/** Looks up the example the bench came from. */
async function resolveOrigin(): Promise<void> {
  const { code, name } = bench.current.meta;
  let found: Setup | null = null;
  if (code && name) try { const example = await api.example(name); if (example.code === code) found = example; } catch { /* not in this catalog */ }
  if (bench.current.meta.name !== name) return;
  origin = found; known = null;
  showId();
  tests.draw();
}

const field = $<HTMLInputElement>("id-field");
field.onfocus = () => field.select();
field.onkeydown = (e) => {
  if (e.key === "Enter") { const text = field.value.trim(); field.blur(); if (text) ui.open(text); }
  else if (e.key === "Escape") field.blur();
};
field.onblur = () => setTimeout(showId, 0);
$("id-copy").onclick = () => { const id = currentId(); if (id) void copyId(id); };
bench.onBench.push((_setup, options) => { if (!options.keep) startRecords(); origin = null; void resolveOrigin(); });
bench.onWires.push(showId);
onLanguageChange(() => { void resolveOrigin(); });
