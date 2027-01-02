/**
 * Pin names of setups, and the limits that data from links and files has to keep. Such data is not trusted:
 * a name like "A[0:99999999999]" must not freeze the page. Uses no browser API.
 */
import type { Setup } from "./types.ts";

/** Widest range a name may cover; the widest in the catalog has 12 members. */
export const MAX_RANGE = 64;
/** Most boards, wires, test steps and programs of a setup. */
const MAX_BOARDS = 200, MAX_WIRES = 10_000, MAX_STEPS = 5_000, MAX_PROGRAMS = 200;
/** Longest pin name and its form: references separated by dots, where each may end with a range. */
const MAX_NAME = 100, NAME = /^[\p{L}\p{N}_+\-¬/.]+(?:\[\d{1,4}:\d{1,4}\][\p{L}\p{N}_+\-¬/.]*)?$/u;

/**
 * Expands a vector name into single names.
 * @param name a pin name, possibly with a range: "Q[0:3]" or "nI[7:0]"
 * @returns the single names in the order of the range: Q0, Q1, Q2, Q3
 * @throws if the range is wider than MAX_RANGE
 */
export function expand(name: string): string[] {
  const m = /^(.*)\[(\d+):(\d+)\](.*)$/.exec(name);
  if (!m) return [name];
  const from = +m[2], to = +m[3], names: string[] = [];
  if (!(Math.abs(to - from) < MAX_RANGE)) throw new RangeError("range too wide: " + name.slice(0, MAX_NAME));
  for (let i = from; from <= to ? i <= to : i >= to; i += from <= to ? 1 : -1) names.push(m[1] + i + m[4]);
  return names;
}

/** True if the text can be a pin name with a range of bearable width. */
export function isPinName(name: unknown): boolean {
  if (typeof name !== "string" || name.length > MAX_NAME || !NAME.test(name)) return false;
  try { expand(name); return true; } catch { return false; }
}

/**
 * Checks size and names of a setup before anything works with it.
 * @returns null if it can be used, otherwise what is wrong: a name that cannot be one, or "" if it is too large
 */
export function setupProblem(setup: Setup): string | null {
  const { boards, wires = [], programs = [] } = setup;
  if (!Array.isArray(boards) || !Array.isArray(wires) || !Array.isArray(programs)) return "";
  if (boards.length > MAX_BOARDS || programs.length > MAX_PROGRAMS) return "";
  let count = 0;
  for (const row of wires) {
    // A row that is no list of names is reported with its number by the import.
    if (!Array.isArray(row)) continue;
    for (const pin of row) if (typeof pin === "string" && !isPinName(pin)) return pin.slice(0, MAX_NAME);
    count += Math.max(1, ...row.slice(0, 100).map((pin) => (typeof pin === "string" ? expand(pin).length : 1))) * Math.max(1, row.length - 1);
    if (count > MAX_WIRES) return "";
  }
  for (const steps of [setup.steps, ...programs.map((program) => program?.steps)]) {
    if (steps === undefined || steps === null) continue;
    if (!Array.isArray(steps) || steps.length > MAX_STEPS) return "";
    for (const step of steps) {
      for (const pin of Object.keys({ ...step?.set, ...step?.expect })) if (!isPinName(pin)) return pin.slice(0, MAX_NAME);
    }
  }
  return null;
}

/** True for a plain object: neither null nor a list. */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** True for a list whose entries all pass the test. */
const isListOf = (value: unknown, test: (entry: unknown) => boolean): boolean => Array.isArray(value) && value.every(test);
/** True if the value is missing or passes the test. */
const isOptional = (value: unknown, test: (value: unknown) => boolean): boolean => value === undefined || value === null || test(value);
const isText = (value: unknown): boolean => typeof value === "string";
const isNumber = (value: unknown): boolean => Number.isFinite(value);
/** True for a point given as [x, y]. */
const isPoint = (value: unknown): boolean => Array.isArray(value) && value.length === 2 && value.every(isNumber);
/** True for a list of wires, each given by its two pins. */
const isPairList = (value: unknown): boolean => isListOf(value, (pair) => Array.isArray(pair) && pair.length === 2 && pair.every(isPinName));
/** True for a test step: what it sets and expects are given by pin. */
const isStep = (value: unknown): boolean => isRecord(value) && isOptional(value.set, isRecord) && isOptional(value.expect, isRecord);
const isStepList = (value: unknown): boolean => isListOf(value, isStep);

/** The form that each optional part of a setup must have for the rest of the program to work with it. */
const PARTS: Record<string, (value: unknown) => boolean> = {
  name: isText, title: isText, folder: isText, code: isText,
  params: (value) => isRecord(value) && Object.values(value).every(isRecord),
  steps: isStepList,
  programs: (value) => isListOf(value, (p) => isRecord(p) && isText(p.name) && isOptional(p.params, isRecord) && isOptional(p.steps, isStepList)),
  checkpoints: (value) => isListOf(value, isNumber),
  sources: (value) => isListOf(value, (s) => isRecord(s) && isText(s.text) && isOptional(s.url, isText)),
  layout: (value) => isListOf(value, Array.isArray),
  cables: (value) => value === "angled" || value === "hanging",
  solution: (value) => Array.isArray(value) && value.every((row) => isListOf(row, isPinName)) && setupProblem({ boards: [], wires: value as string[][] }) === null,
  target: (value) => isRecord(value) && isListOf(value.inputs, isText) && isListOf(value.outputs, isText)
    && isListOf(value.rows, (row) => isListOf(row, isNumber) && (row as number[]).length === (value.outputs as string[]).length),
  savepoints: (value) => isListOf(value, (s) => isRecord(s) && isText(s.name) && isText(s.data) && isNumber(s.step) && isOptional(s.off, isPairList)
    && isOptional(s.actions, (actions) => isListOf(actions, (a) => isStep(a) && isOptional((a as Record<string, unknown>).off, isPairList)))),
  breadboard: (value) => isRecord(value) && isOptional(value.across, isNumber) && isOptional(value.order, (order) => isListOf(order, isNumber))
    && isOptional(value.via, (via) => isRecord(via) && Object.values(via).every((points) => isListOf(points, isPoint))),
  editor: (value) => isRecord(value) && isOptional(value.positions, (p) => isRecord(p) && Object.values(p).every(isPoint))
    && isOptional(value.wires, (wires) => isListOf(wires, isRecord)) && isOptional(value.disabledWires, (wires) => isListOf(wires, isRecord))
    && isOptional(value.inputs, isRecord) && isOptional(value.view, isRecord),
};

/**
 * Leaves out the optional parts of a setup that do not have the right form, so that a damaged file or link still
 * opens with the circuit it holds and no later code stumbles over the rest.
 * @returns the setup, as a copy without those parts if there are any, and their names
 */
export function withoutMalformed(setup: Setup): { setup: Setup; dropped: string[] } {
  if (!isRecord(setup)) return { setup, dropped: [] };
  const parts = setup as unknown as Record<string, unknown>;
  const dropped = Object.keys(PARTS).filter((part) => !isOptional(parts[part], PARTS[part]));
  if (!dropped.length) return { setup, dropped };
  return { setup: Object.fromEntries(Object.entries(parts).filter(([part]) => !dropped.includes(part))) as unknown as Setup, dropped };
}
