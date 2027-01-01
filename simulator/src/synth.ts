/**
 * From a formula to a circuit: reads Boolean formulas such as "L0 = S0·¬S1 + S2" and chooses gates and
 * wires that realize them. Uses no browser API.
 */

/** A node of a formula. */
export type Node =
  | { kind: "var"; name: string }
  | { kind: "const"; value: 0 | 1 }
  | { kind: "not"; of: Node }
  | { kind: "and" | "or" | "xor"; left: Node; right: Node };
/** One formula: the output it drives and its right side. */
export interface Formula { output: string; tree: Node }

/** An error in a formula, with the key of its message and a value to insert. */
export class FormulaError extends Error {
  key: string;
  detail: string;
  constructor(key: string, detail = "") { super(key + (detail ? ": " + detail : "")); this.key = key; this.detail = detail; }
}

const NOT = "¬!~", AND = "·*&∧", OR = "+|∨", XOR = "^⊕";

/**
 * Reads formulas, one per line or separated by semicolons.
 * Operators by rising strength: OR (+ | ∨), XOR (^ ⊕), AND (· * & ∧), NOT (¬ ! ~ in front, ' behind).
 * @throws FormulaError if a formula cannot be read
 */
export function parseFormulas(text: string): Formula[] {
  const formulas: Formula[] = [];
  for (const line of text.split(/[\n;]/)) {
    if (!line.trim()) continue;
    const at = line.indexOf("=");
    if (at < 0) throw new FormulaError("formula.noOutput", line.trim());
    const output = line.slice(0, at).trim();
    if (!/^[A-Za-z_][\w.]*$/.test(output)) throw new FormulaError("formula.noOutput", line.trim());
    formulas.push({ output, tree: parseExpression(line.slice(at + 1)) });
  }
  if (!formulas.length) throw new FormulaError("formula.empty");
  return formulas;
}

/** Reads the right side of a formula. */
function parseExpression(text: string): Node {
  let i = 0;
  const skip = (): void => { while (i < text.length && /\s/.test(text[i])) i++; };
  const peek = (): string => { skip(); return text[i] || ""; };
  const binary = (symbols: string, kind: "and" | "or" | "xor", next: () => Node): Node => {
    let left = next();
    while (peek() && symbols.includes(peek())) { i++; left = { kind, left, right: next() }; }
    return left;
  };
  const or = (): Node => binary(OR, "or", xor), xor = (): Node => binary(XOR, "xor", and), and = (): Node => binary(AND, "and", unary);
  const unary = (): Node => {
    const c = peek();
    if (c && NOT.includes(c)) { i++; return { kind: "not", of: unary() }; }
    let node: Node;
    if (c === "(") {
      i++; node = or();
      if (peek() !== ")") throw new FormulaError("formula.syntax", text.trim());
      i++;
    } else {
      const m = /^[A-Za-z_][\w.]*|^[01]/.exec(text.slice(i));
      if (!m) throw new FormulaError("formula.syntax", text.trim());
      i += m[0].length;
      node = m[0] === "0" || m[0] === "1" ? { kind: "const", value: m[0] === "1" ? 1 : 0 } : { kind: "var", name: m[0] };
    }
    // A trailing apostrophe negates as well: A'.
    while (peek() === "'") { i++; node = { kind: "not", of: node }; }
    return node;
  };
  const tree = or();
  if (peek()) throw new FormulaError("formula.syntax", text.trim());
  return tree;
}

/** The value of a formula for given levels of its variables. */
export function evaluate(node: Node, levels: Record<string, number>): number {
  switch (node.kind) {
    case "var": return levels[node.name] ? 1 : 0;
    case "const": return node.value;
    case "not": return evaluate(node.of, levels) ? 0 : 1;
    case "and": return evaluate(node.left, levels) & evaluate(node.right, levels);
    case "or": return evaluate(node.left, levels) | evaluate(node.right, levels);
    case "xor": return evaluate(node.left, levels) ^ evaluate(node.right, levels);
  }
}

/** What the bench offers for building: pins of the inputs and outputs, constants, and free gates per kind. */
export interface Supply {
  /** Name as written in a formula -> pin that carries the signal. */
  inputs: Record<string, string>;
  /** Name -> input pin of the display. */
  outputs: Record<string, string>;
  /** Pins that something drives already; a formula must not drive them as well. */
  taken?: Set<string>;
  /** Pins with a fixed level, if the bench has them. */
  constants: { 0?: string; 1?: string };
  /** Free gates: unit references such as "H.AA1"; a gate has the pins A, B (not NOT), Y and the inverted nY. */
  gates: Record<"and" | "or" | "xor" | "not", string[]>;
}

/**
 * Chooses gates and wires for the formulas.
 * Equal parts are built once, and the inverted output of a gate serves as its negation.
 * @returns the wires as pairs of pins, and the gates used
 * @throws FormulaError for unknown names or when the free gates do not suffice
 */
export function synthesize(formulas: Formula[], supply: Supply): { wires: [string, string][]; gates: string[] } {
  const wires: [string, string][] = [], used: string[] = [];
  const free = { and: [...supply.gates.and], or: [...supply.gates.or], xor: [...supply.gates.xor], not: [...supply.gates.not] };
  /** Text of a part -> the pin that carries it, so equal parts share their gates. */
  const built = new Map<string, string>();
  const text = (node: Node): string => {
    switch (node.kind) {
      case "var": return node.name;
      case "const": return String(node.value);
      case "not": return "!(" + text(node.of) + ")";
      default: { const sides = [text(node.left), text(node.right)].sort(); return node.kind + "(" + sides[0] + "," + sides[1] + ")"; }
    }
  };
  const take = (kind: "and" | "or" | "xor" | "not"): string => {
    const gate = free[kind].shift();
    if (!gate) throw new FormulaError("formula.noGates", kind.toUpperCase());
    used.push(gate);
    return gate;
  };
  const build = (node: Node): string => {
    const key = text(node), known = built.get(key);
    if (known) return known;
    let pin: string;
    if (node.kind === "var") {
      pin = Object.hasOwn(supply.inputs, node.name) ? supply.inputs[node.name] : "";
      if (!pin) throw new FormulaError("formula.unknownInput", node.name);
    } else if (node.kind === "const") {
      const fixed = supply.constants[node.value];
      if (!fixed) throw new FormulaError("formula.noConstant", String(node.value));
      pin = fixed;
    } else if (node.kind === "not") {
      const source = build(node.of);
      // A gate already has its inverted output; a double negation leads back to the plain one.
      if (/\.Y$/.test(source) && node.of.kind !== "var" && node.of.kind !== "const") pin = source.replace(/\.Y$/, ".nY");
      else if (/\.nY$/.test(source)) pin = source.replace(/\.nY$/, ".Y");
      else { const gate = take("not"); wires.push([source, gate + ".A"]); pin = gate + ".Y"; }
    } else {
      const left = build(node.left), right = build(node.right), gate = take(node.kind);
      wires.push([left, gate + ".A"], [right, gate + ".B"]);
      pin = gate + ".Y";
    }
    built.set(key, pin);
    return pin;
  };
  const driven = new Set<string>();
  for (const formula of formulas) {
    const target = Object.hasOwn(supply.outputs, formula.output) ? supply.outputs[formula.output] : "";
    if (!target) throw new FormulaError("formula.unknownOutput", formula.output);
    if (supply.taken?.has(target)) throw new FormulaError("formula.outputTaken", formula.output);
    if (driven.has(target)) throw new FormulaError("formula.outputTwice", formula.output);
    driven.add(target);
    wires.push([build(formula.tree), target]);
  }
  return { wires, gates: used };
}
