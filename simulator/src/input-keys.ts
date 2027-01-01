/**
 * Keys of the inputs: which inputs a bench has, and which key each of them gets as long as nobody has chosen another
 * one. Without browser API, so that the tests can go through every example.
 */
import { benchShortcuts } from "./bench-keys.ts";
import { expand } from "./names.ts";
import type { Bench, Layout, Setup } from "./types.ts";

/** What a key does: flip a switch, hold a push button, turn or count by one step, go through the levels of a pin. */
export type InputKind = "switch" | "button" | "step" | "pin";
/**
 * One input that a key can operate. `id` is the unit, such as "H.S0"; where a unit has several controls their sign or
 * pin follows: "S.DG+" and "S.DG-", "M.MC.D0".
 */
export interface Input { id: string; unit: string; kind: InputKind; act: string; pin?: string; bit?: number }

/** Nine keys in a row for the inputs; 0 is kept for the reset button. */
const DIGITS = [..."123456789"];
/** Rows that take a whole group of switches, so that neighbours lie side by side. The third row is the same on most keyboards. */
const ROWS = [DIGITS, DIGITS.map((digit) => "Shift+" + digit), [..."asdfghjk"].map((letter) => "Shift+" + letter)];
/** The form of a key: one character, with Shift only for letters and digits. */
const KEY = /^(?:Shift\+[a-z0-9]|[^\sA-Z])$/u;
/** The form of an input's name. */
const ID = /^[A-Za-z0-9_]+\.[A-Za-z0-9_]+(?:[+-]|\.[A-Za-z0-9_]+)?$/;
/** More keys than a keyboard has are not stored. */
const MAX_KEYS = 200;

/** Keys with a fixed meaning on the bench and the text that explains it. */
const FIXED = new Map(benchShortcuts().flatMap((shortcut) => shortcut.keys.map((key): [string, string] => [key, shortcut.text])));
/** Single letters without a fixed meaning, the ones close at hand first. */
const LETTERS = [..."qwertuiopasdfghjklvbyzxcnm"].filter((letter) => !FIXED.has(letter));

/** The message key of what a key always does on the bench, or "" if it is free. */
export const fixedMeaning = (key: string): string => FIXED.get(key) || "";
/** True if an input may have this key. */
export const isInputKey = (key: unknown): key is string => typeof key === "string" && KEY.test(key) && !FIXED.has(key);
/** True for a table of keys as it may come from a file or link; an empty text stands for an input without a key. */
export const isKeyTable = (value: unknown): boolean => typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length <= MAX_KEYS && Object.entries(value).every(([id, key]) => ID.test(id) && (key === "" || (typeof key === "string" && KEY.test(key))));

/** The inputs of the boards in the order of boards and units. */
export function inputsOf(boards: Bench["boards"], layout: (module: string) => Layout): Input[] {
  const list: Input[] = [];
  for (const board of boards) for (const group of layout(board.module).groups) for (const { ref, model, outputs } of group.units) {
    const unit = board.ref + "." + ref;
    if (model === "SWITCH" || model === "SENSOR") list.push({ id: unit, unit, kind: "switch", act: "switch" });
    else if (model === "BUTTON") list.push({ id: unit, unit, kind: "button", act: "button" });
    else if (model === "ROTARY_ENCODER") for (const sign of "-+") list.push({ id: unit + sign, unit, kind: "step", act: "turn" + sign });
    else if (model === "DAC_COMPARATOR") for (const sign of "-+") list.push({ id: unit + sign, unit, kind: "step", act: "dac" + sign });
    else if (model === "BRIDGE") outputs.forEach((pin, bit) => list.push({ id: unit + "." + pin, unit, kind: "pin", act: "bridge", pin, bit }));
  }
  return list;
}

/** The inputs a setup works with: wired ones and those that its test steps or its target table operate. */
export function usedInputs(setup: Setup, inputs: Input[]): Set<string> {
  const names = new Set<string>(), add = (name: string): void => { for (const pin of expand(name)) names.add(pin); };
  for (const row of [...(setup.wires || []), ...(setup.solution || [])]) row.forEach(add);
  for (const steps of [setup.steps, ...(setup.programs || []).map((program) => program.steps)]) for (const step of steps || []) {
    Object.keys(step.set || {}).forEach(add);
    if (typeof step.press === "string") add(step.press);
  }
  setup.target?.inputs.forEach(add);
  const units = new Set([...names].map((name) => name.split(".").slice(0, 2).join(".")));
  return new Set(inputs.filter((input) => (input.kind === "pin" ? names.has(input.id) || names.has(input.unit) : units.has(input.unit))).map((input) => input.id));
}

/** Neighbours of one kind and name, such as the switches S0 to S7 of a board, belong together. */
function groupsOf(inputs: Input[]): Input[][] {
  const groups: Input[][] = [], family = (input: Input): string => input.kind + (input.kind === "pin" ? input.id : input.unit).replace(/\d+$/, "");
  for (const input of inputs) {
    const last = groups[groups.length - 1];
    if (last && family(last[0]) === family(input)) last.push(input); else groups.push([input]);
  }
  return groups;
}

/**
 * Gives every input a key. Keys that are already chosen stay, so that a wire or board more changes none of them.
 * The inputs in use come first: up to nine of them get 1 to 9. More than that, and groups get a row of their own (1 to 9,
 * then the same with Shift, then Shift with the letters from A on) and single inputs a letter. A reset button gets 0.
 * @param chosen keys by input; an empty text keeps an input without a key
 * @param used inputs the circuit works with
 * @param wanted tells whether an input that is not in use gets a key as well
 * @returns all keys by input; inputs for which none is left are missing
 */
export function assignKeys(inputs: Input[], chosen: Record<string, string>, used: Set<string>, wanted: (input: Input) => boolean = () => true): Record<string, string> {
  const keys: Record<string, string> = {}, taken = new Set<string>();
  const give = (input: Input, key: string): void => { keys[input.id] = key; if (key) taken.add(key); };
  for (const input of inputs) {
    const key = Object.hasOwn(chosen, input.id) ? chosen[input.id] : undefined;
    if (key === "" || (isInputKey(key) && !taken.has(key))) give(input, key);
  }
  /** The keys of a row behind the last one taken. */
  const rest = (row: string[]): string[] => row.slice(Math.max(-1, ...row.map((key, i) => (taken.has(key) ? i : -1))) + 1);
  const inRow = (group: Input[], rows: string[][]): boolean => {
    const row = rows.map(rest).find((keys) => keys.length >= group.length);
    if (row) group.forEach((input, i) => give(input, row[i]));
    return !!row;
  };
  const byLetter = (group: Input[]): void => {
    const free = [...LETTERS, ...ROWS.flat()].filter((key) => !taken.has(key));
    group.forEach((input, i) => { if (free[i]) give(input, free[i]); });
  };
  const open = inputs.filter((input) => !(input.id in keys)), isReset = (input: Input): boolean => input.kind === "button" && input.unit.endsWith(".RST");
  for (const reset of open.filter(isReset)) { const key = ["0", "Shift+0"].find((k) => !taken.has(k)); if (key && (used.has(reset.id) || wanted(reset))) give(reset, key); }
  const others = open.filter((input) => !isReset(input)), first = others.filter((input) => used.has(input.id));
  if (!inRow(first, [DIGITS])) for (const group of groupsOf(first)) if (group.length < 3 || !inRow(group, ROWS)) byLetter(group);
  for (const group of groupsOf(others.filter((input) => !used.has(input.id) && wanted(input)))) if (group.length < 3 || !inRow(group, ROWS)) byLetter(group);
  // In the order of the inputs, so that the same keys always give the same file.
  return Object.fromEntries(inputs.filter(({ id }) => id in keys).map(({ id }) => [id, keys[id]]));
}
