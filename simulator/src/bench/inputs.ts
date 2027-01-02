/** The inputs of the bench: their keys, and the values they have or will have once the engine has answered. */
import { assignKeys, inputsOf, usedInputs, type Input } from "../input-keys";
import { isShown } from "../setup";
import type { UnitState } from "../types";
import { layout } from "./modules";
import { current } from "./state";

/** Values sent to units whose answer is still on its way, so that a quick second tap builds on the first. */
export const sent = new Map<string, number>();
/** Switch positions of a loaded bench until the engine shows them: whatever is stored or exported before that must not lose them. */
export let importedInputs: Record<string, number> | null = null;
export function setImportedInputs(values: Record<string, number> | null): void { importedInputs = values; }

/** What a switch or button shows while the engine is still loading: the position it will have. */
export function expected(ref: string): UnitState | undefined {
  const value = sent.get(ref) ?? importedInputs?.[ref];
  return value === undefined ? undefined : { Y: value, input: value };
}
/** The value a unit has or will have once the engine has answered. */
export const valueNow = (ref: string, level: number | undefined): number => sent.get(ref) ?? level ?? importedInputs?.[ref] ?? 0;

/** All inputs of the bench, also those of hidden boards. */
export const inputs = (): Input[] => inputsOf(current.boards, layout);
/** Gives inputs that came onto the bench a key; all others keep theirs. */
export function completeKeys(chosen = current.keys): void {
  const all = inputs(), { steps, programs, target, solution } = current.meta;
  const used = usedInputs({ boards: [], wires: current.wires.map((w) => [w.a.pin, w.b.pin]), steps, programs, target, solution }, all);
  current.keys = assignKeys(all, chosen, used, isShown(current.boards));
}
