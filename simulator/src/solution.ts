/**
 * Compares a wiring with the sample solution of an exercise and finds the next step. Uses no browser API.
 *
 * It is the circuit that counts, not the chosen parts: one NAND gate of a board is as good as another one, and the
 * inputs of a gate can be swapped. So the parts of the user are first matched with those of the solution.
 */
import { wirePairs } from "./layout.ts";
import type { Layout, Setup } from "./types.ts";

/** A unit that can take the place of others of its kind. */
export interface Part { ref: string; kind: string; inputs: string[]; outputs: string[]; symmetric: boolean }
export type Pair = [string, string];
export interface Comparison {
  /** Indices of wires that connect what the solution keeps apart. */
  wrong: number[];
  /** Connections that are missing, in the order of the solution, with the pins as the user would take them. */
  missing: Pair[];
}

/** Gates whose inputs all do the same. */
const SYMMETRIC = ["AND", "NAND", "OR", "NOR", "XOR", "XNOR"];
/** Limit for the search in large circuits, in compared wires. */
const MAX_WORK = 3_000_000;

/** Fixed connections of the boards, with the full names of the pins. */
export function tracesOf(boards: Setup["boards"], layoutOf: (module: string) => Layout): Pair[] {
  return boards.flatMap(({ ref, module }) => {
    const { nets: rows = [], bus = {} } = layoutOf(module).def, full = (pin: string): string => (pin.startsWith("BUS.") ? pin : ref + "." + pin);
    return [...rows.map((row) => row.map(full)), ...Object.entries(bus).map(([pin, line]) => [full(pin), "BUS." + line])].flatMap(wirePairs);
  });
}

/**
 * The units of a setup that can stand in for each other: those that nothing but the wires tells apart. Whatever a
 * test step, the target table, a parameter or a fixed connection names has its place.
 */
export function partsOf(setup: Setup, layoutOf: (module: string) => Layout, traces: Pair[]): Part[] {
  const named = new Set<string>(), name = (pin: string): void => { named.add(pin.split(".").slice(0, 2).join(".")); };
  for (const step of [...(setup.steps || []), ...(setup.programs || []).flatMap((program) => program.steps || [])]) {
    for (const pin of [...Object.keys(step.set || {}), ...Object.keys(step.expect || {}), ...(step.press ? [step.press] : [])]) name(pin);
  }
  for (const pin of [...Object.keys(setup.params || {}), ...(setup.target?.inputs || []), ...(setup.target?.outputs || []), ...traces.flat()]) name(pin);
  return setup.boards.flatMap((board) => layoutOf(board.module).groups.flatMap((group) => group.units).map((unit) => ({ unit, ref: board.ref + "." + unit.ref })))
    .filter(({ unit, ref }) => !named.has(ref) && unit.inputs.length > 0 && unit.outputs.length > 0)
    .map(({ unit, ref }) => ({
      ref, kind: [unit.model, ...unit.inputs, "", ...unit.outputs, JSON.stringify(unit.params || null)].join(),
      inputs: unit.inputs.map((pin) => ref + "." + pin), outputs: unit.outputs.map((pin) => ref + "." + pin), symmetric: SYMMETRIC.includes(unit.model),
    }));
}

/** Groups of connected pins. */
function nets(pairs: Pair[]): (pin: string) => string {
  const parent = new Map<string, string>();
  const root = (pin: string): string => { let p = pin; for (let q = parent.get(p); q !== undefined; q = parent.get(p)) p = q; return p; };
  for (const [a, b] of pairs) { const p = root(a), q = root(b); if (p !== q) parent.set(p, q); }
  return root;
}

/**
 * @param solution rows of connected pins
 * @param wires the wires that conduct now
 * @param candidates units that may take each other's place, if their kind is the same
 * @param traces fixed connections of the boards
 */
export function compareWiring(solution: string[][], wires: Pair[], candidates: Part[], traces: Pair[]): Comparison {
  const wanted = solution.flatMap(wirePairs), wantedNet = nets([...wanted, ...traces]);
  const wiredPins = new Set(wires.flat()), usedPins = new Set(wanted.flat());
  const touched = (part: Part, pins: Set<string>): boolean => [...part.inputs, ...part.outputs].some((pin) => pins.has(pin));
  // Units that neither side uses play no part.
  const parts = candidates.filter((part) => touched(part, wiredPins) || touched(part, usedPins));
  /** What the pins of the user stand for in the solution, and the unit that each unit stands for. */
  const meaning = new Map<string, string>(), place = new Map(parts.map((part) => [part, part]));
  for (const part of parts) for (const pin of [...part.inputs, ...part.outputs]) meaning.set(pin, pin);
  const mean = (pin: string): string => meaning.get(pin) ?? pin;
  const isRight = ([a, b]: Pair): boolean => wantedNet(mean(a)) === wantedNet(mean(b));
  let work = 0;
  const score = (): number => { work += wires.length; return wires.reduce((sum, wire) => sum + (isRight(wire) ? 1 : 0), 0); };
  const assign = (part: Part, as: Part, order: string[]): void => {
    place.set(part, as);
    order.forEach((pin, i) => meaning.set(part.inputs[i], pin));
    part.outputs.forEach((pin, i) => meaning.set(pin, as.outputs[i]));
  };
  /** Gives a unit its place with the order of inputs that suits the wires best. */
  const settle = (part: Part, as: Part): number => {
    let order = as.inputs;
    assign(part, as, order);
    let best = score();
    if (!part.symmetric) return best;
    // Exchanging two inputs at a time is enough, however many a gate has.
    for (let i = 0; i < order.length; i++) for (let k = i + 1; k < order.length; k++) {
      const next = [...order];
      [next[i], next[k]] = [next[k], next[i]];
      assign(part, as, next);
      const s = score();
      if (s > best) { best = s; order = next; }
    }
    assign(part, as, order);
    return best;
  };

  const mine = parts.filter((part) => touched(part, wiredPins)), theirs = parts.filter((part) => touched(part, usedPins));
  const swaps = mine.flatMap((part) => theirs.filter((as) => as.kind === part.kind).map((as): [Part, Part] => [part, as]));
  const keep = (): [Map<string, string>, Map<Part, Part>] => [new Map(meaning), new Map(place)];
  const restore = ([m, p]: [Map<string, string>, Map<Part, Part>]): void => { for (const [pin, meant] of m) meaning.set(pin, meant); for (const [part, as] of p) place.set(part, as); };
  const swap = (part: Part, as: Part): number => {
    const old = place.get(part) as Part, other = parts.find((p) => place.get(p) === as) as Part;
    if (other !== part) settle(other, old);
    return settle(part, as);
  };
  let best = score(), found = keep(), random = 1;
  // Exchange units as long as more wires become right by it. If that leads nowhere, start again from a shuffled order.
  for (let round = 0; best < wires.length && swaps.length && work < MAX_WORK; round++) {
    if (round) for (const [part, as] of swaps) { random = (random * 48271) % 2147483647; if (random % 3 === 0) swap(part, as); }
    let now = score();
    for (let improved = true; improved && now < wires.length && work < MAX_WORK;) {
      improved = false;
      for (const [part, as] of swaps) {
        const before = keep(), then = swap(part, as);
        if (then > now) { now = then; improved = true; } else if (then < now) restore(before);
        if (now === wires.length || work > MAX_WORK) break;
      }
    }
    if (now > best) { best = now; found = keep(); }
  }
  restore(found);

  const back = new Map([...meaning].map(([pin, meant]) => [meant, pin])), net = nets([...wires, ...traces]);
  return {
    wrong: wires.flatMap((wire, i) => (isRight(wire) ? [] : [i])),
    missing: wanted.map(([a, b]): Pair => [back.get(a) ?? a, back.get(b) ?? b]).filter(([a, b]) => net(a) !== net(b)),
  };
}
