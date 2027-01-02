/**
 * From a formula to a circuit: reads formulas such as "L0 = S0·¬S1 + S2" or "Z = S[3:0] + S[7:4]" and chooses
 * gates, chips and wires that realize them. Uses no browser API. How sums, comparisons, selections and registers
 * are made of chips or gates stands in blocks.ts.
 */
import { Blocks, type Bit } from "./blocks.ts";

/** Comparisons as they are written in a formula. */
export type Comparison = "==" | "!=" | "<" | ">" | "<=" | ">=";
/** Indices of a word: the signals from low to high. */
export interface Range { high: number; low: number }
/** A node of a formula. */
export type Node =
  | { kind: "var"; name: string; range?: Range }
  | { kind: "const"; value: number }
  | { kind: "not"; of: Node }
  /** arithmetic: written with + or ·, which mean addition and multiplication as soon as a number is involved. */
  | { kind: "and" | "or" | "xor"; left: Node; right: Node; arithmetic?: boolean }
  | { kind: "minus"; left: Node; right: Node }
  | { kind: "compare"; how: Comparison; left: Node; right: Node }
  | { kind: "sum"; parts: Node[] }
  /** data[n] is passed on while select has the value n. */
  | { kind: "select"; select: Node; data: Node[]; text: string };
/** One formula: the output it drives and its right side. A formula with := is a register. */
export interface Formula {
  output: string; range?: Range; tree: Node; text: string;
  register?: boolean;
  /** Signal whose rising edge the register follows, if it is not the clock of the bench. */
  clock?: Node;
}

/** An error in a formula, with the key of its message and a value to insert. */
export class FormulaError extends Error {
  key: string;
  detail: string;
  constructor(key: string, detail = "") { super(key + (detail ? ": " + detail : "")); this.key = key; this.detail = detail; }
}

const NOT = "¬!~", AND = "·*×&∧", OR = "+|∨", XOR = "^⊕";
/** Widest number a formula may work with. */
const MAX_WIDTH = 24;
/** Comparison signs, longer ones first. */
const COMPARISONS: [string, Comparison][] = [["==", "=="], ["!=", "!="], ["≠", "!="], ["<=", "<="], ["≤", "<="], [">=", ">="], ["≥", ">="], ["=", "=="], ["<", "<"], [">", ">"]];
const NAME = /^[A-Za-z_][\w.]*/;
/** A name with one index "[3]" or a range "[3:0]" behind it. */
const TARGET = /^([A-Za-z_][\w.]*)\s*(?:\[\s*(\d{1,3})\s*(?::\s*(\d{1,3})\s*)?\])?$/;

/** The range for two indices in any order; the higher index always counts more. */
function rangeOf(first: string | undefined, second: string | undefined, text: string): Range | undefined {
  if (first === undefined) return undefined;
  const a = Number(first), b = second === undefined ? a : Number(second), range = { high: Math.max(a, b), low: Math.min(a, b) };
  if (range.high - range.low >= MAX_WIDTH) throw new FormulaError("formula.width", text);
  return range;
}

/**
 * Reads formulas, one per line or separated by semicolons.
 * Operators by rising strength: selection (? :), comparison (= ≠ < > ≤ ≥), OR (+ | ∨) and minus, XOR (^ ⊕),
 * AND (· * × & ∧), NOT (¬ ! ~ in front, ' behind).
 * @throws FormulaError if a formula cannot be read
 */
export function parseFormulas(text: string): Formula[] {
  const formulas: Formula[] = [];
  for (const line of text.split(/[\n;]/)) {
    const whole = line.trim();
    if (!whole) continue;
    const at = line.indexOf("=");
    if (at < 0) throw new FormulaError("formula.noOutput", whole);
    const register = line[at - 1] === ":";
    const target = TARGET.exec(line.slice(0, register ? at - 1 : at).trim());
    if (!target) throw new FormulaError("formula.noOutput", whole);
    const formula: Formula = { output: target[1], range: rangeOf(target[2], target[3], whole), tree: { kind: "const", value: 0 }, text: whole };
    const [right, clock, ...more] = line.slice(at + 1).split("@");
    if (more.length || (clock !== undefined && !register)) throw new FormulaError("formula.syntax", whole);
    formula.tree = parseExpression(right);
    if (register) { formula.register = true; if (clock !== undefined) formula.clock = parseExpression(clock); }
    formulas.push(formula);
  }
  if (!formulas.length) throw new FormulaError("formula.empty");
  return formulas;
}

/** Reads the right side of a formula. */
function parseExpression(text: string): Node {
  let i = 0;
  const wrong = (): FormulaError => new FormulaError("formula.syntax", text.trim());
  const skip = (): void => { while (i < text.length && /\s/.test(text[i])) i++; };
  const peek = (): string => { skip(); return text[i] || ""; };
  const expect = (c: string): void => { if (peek() !== c) throw wrong(); i++; };
  /** Nodes that stand in brackets, and those joined by a sign that is never arithmetic. */
  const bracketed = new Set<Node>(), logical = new Set<Node>();
  const binary = (symbols: string, kind: "and" | "or" | "xor", next: () => Node): Node => {
    let left = next();
    for (let c = peek(); c && (symbols.includes(c) || (kind === "or" && (c === "-" || c === "−"))); c = peek()) {
      i++;
      const right = next();
      if (c === "-" || c === "−") left = { kind: "minus", left, right };
      else left = "+·*×".includes(c) ? { kind, left, right, arithmetic: true } : { kind, left, right };
      if ("&|^∧∨⊕".includes(c)) logical.add(left);
    }
    return left;
  };
  const or = (): Node => binary(OR, "or", xor), xor = (): Node => binary(XOR, "xor", and), and = (): Node => binary(AND, "and", unary);
  const comparison = (): Node => {
    const left = or();
    skip();
    const sign = COMPARISONS.find(([s]) => text.startsWith(s, i));
    if (!sign) return left;
    i += sign[0].length;
    const right = or();
    // "a > 5 & b" would compare with "5 & b", which hardly anyone means.
    if ([left, right].some((side) => logical.has(side) && !bracketed.has(side))) throw new FormulaError("formula.brackets", text.trim());
    return { kind: "compare", how: sign[1], left, right };
  };
  const choice = (): Node => {
    const condition = comparison();
    if (peek() !== "?") return condition;
    i++;
    const yes = choice();
    expect(":");
    return { kind: "select", select: condition, data: [choice(), yes], text: text.trim() };
  };
  /** The arguments of MUX(...) or SUM(...), after the opening bracket. */
  const list = (): Node[] => {
    const nodes = [choice()];
    while (peek() === ",") { i++; nodes.push(choice()); }
    expect(")");
    return nodes;
  };
  const operand = (): Node => {
    const c = peek();
    if (c === "(") { i++; const node = choice(); expect(")"); bracketed.add(node); return node; }
    const digits = /^(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d+)(?!\w)/.exec(text.slice(i));
    if (digits) {
      i += digits[0].length;
      const value = Number(digits[0]);
      if (value >= 2 ** MAX_WIDTH) throw new FormulaError("formula.width", text.trim());
      return { kind: "const", value };
    }
    const m = NAME.exec(text.slice(i));
    if (!m) throw wrong();
    i += m[0].length;
    const call = m[0].toUpperCase();
    if (peek() === "(" && (call === "MUX" || call === "SUM")) {
      i++;
      const nodes = list();
      if (call === "SUM") return { kind: "sum", parts: nodes };
      if (nodes.length < 3) throw wrong();
      return { kind: "select", select: nodes[0], data: nodes.slice(1), text: text.trim() };
    }
    if (peek() !== "[") return { kind: "var", name: m[0] };
    const end = text.indexOf("]", i), target = end < 0 ? null : TARGET.exec(m[0] + text.slice(i, end + 1));
    if (!target) throw wrong();
    i = end + 1;
    return { kind: "var", name: m[0], range: rangeOf(target[2], target[3], text.trim()) };
  };
  const unary = (): Node => {
    const c = peek();
    if (c && NOT.includes(c)) { i++; return { kind: "not", of: unary() }; }
    let node = operand();
    // A trailing apostrophe negates as well: A'.
    while (peek() === "'") { i++; node = { kind: "not", of: node }; }
    return node;
  };
  const tree = choice();
  if (peek()) throw wrong();
  return tree;
}

/** The value of a Boolean formula, one without numbers, for given levels of its variables. */
export function evaluate(node: Node, levels: Record<string, number>): number {
  switch (node.kind) {
    case "var": return levels[node.name] ? 1 : 0;
    case "const": return node.value;
    case "not": return evaluate(node.of, levels) ? 0 : 1;
    case "and": return evaluate(node.left, levels) & evaluate(node.right, levels);
    case "or": return evaluate(node.left, levels) | evaluate(node.right, levels);
    case "xor": return evaluate(node.left, levels) ^ evaluate(node.right, levels);
    default: throw new FormulaError("formula.syntax", node.kind);
  }
}

/** What the bench offers for building: pins of the inputs and outputs, constants, free gates and free chips. */
export interface Supply {
  /** Name as written in a formula -> pin that carries the signal. */
  inputs: Record<string, string>;
  /** Name -> input pin of the display. */
  outputs: Record<string, string>;
  /** Displays for numbers: name -> input pins, lowest place first. */
  words?: Record<string, string[]>;
  /** Pins that something drives already; a formula must not drive them as well. */
  taken?: Set<string>;
  /** Pins with a fixed level, if the bench has them. */
  constants: { 0?: string; 1?: string };
  /** Free gates: unit references such as "H.AA1"; a gate has the pins A, B (not NOT) and Y. */
  gates: Record<"and" | "or" | "xor" | "not", string[]>;
  /** Free chips by model, for example "74283" -> ["R.AD1", "R.AD2"]. */
  chips?: Record<string, string[]>;
  /** Output pins of the gates and chips. They tell which units have an inverted output as well. */
  pins: Set<string>;
  /** Level of input pins that nothing is connected to. */
  idle?: Record<string, number>;
  /** Pins that carry the clock and the reset (active low), if the bench has a clock. */
  clock?: string;
  reset?: string;
}
/** The result: wires as pairs of pins, and the gates and chips used. */
export interface Plan { wires: [string, string][]; gates: string[]; chips: string[] }

/** A number in the making: its bits, lowest first. */
type Word = Bit[];
/** Width of a node, and how many of its bits must not be cut off; the rest is carry. */
interface Shape { width: number; need: number }
/** What a formula defines: a register or an intermediate result, or a row of LEDs, or a display. */
interface Definition { formula: Formula; pins: string[] | null; width: number | null; value?: Word; busy?: boolean }

/**
 * Chooses gates, chips and wires for the formulas.
 * Equal parts are built once, and an inverted output serves as negation where a unit has one.
 * @throws FormulaError for unknown names, widths that do not fit, or when the free parts do not suffice
 */
export function synthesize(formulas: Formula[], supply: Supply): Plan {
  const blocks = new Blocks(supply);
  /** Intermediate results by name, and the formula and place behind every output pin. */
  const named = new Map<string, Definition>(), byPin = new Map<string, { definition: Definition; at: number }>();
  const own = <T>(table: Record<string, T> | undefined, name: string): T | undefined => (table && Object.hasOwn(table, name) ? table[name] : undefined);
  const indices = (range: Range): number[] => Array.from({ length: range.high - range.low + 1 }, (_, k) => range.low + k);

  /** The display pins with this name, lowest first; null if there is no such display. */
  const displayPins = (name: string, range?: Range): string[] | null => {
    const word = own(supply.words, name);
    if (word) return range ? (range.high < word.length ? word.slice(range.low, range.high + 1) : null) : word;
    if (!range) { const pin = own(supply.outputs, name); return pin ? [pin] : null; }
    const pins = indices(range).map((k) => own(supply.outputs, name + k));
    if (pins.every((pin) => pin === undefined)) return null;
    const missing = pins.indexOf(undefined);
    if (missing >= 0) throw new FormulaError("formula.unknownOutput", name + (range.low + missing));
    return pins as string[];
  };

  const definitions = formulas.map((formula): Definition => {
    const { output, range } = formula, pins = displayPins(output, range);
    const label = formula.text.slice(0, formula.text.search(/:?=/)).trim();
    if (pins) {
      const definition: Definition = { formula, pins, width: pins.length };
      pins.forEach((pin, at) => {
        if (supply.taken?.has(pin)) throw new FormulaError("formula.outputTaken", label);
        if (byPin.has(pin)) throw new FormulaError("formula.outputTwice", label);
        byPin.set(pin, { definition, at });
      });
      return definition;
    }
    // No display of that name: an intermediate result, as long as another formula uses it.
    if (own(supply.words, output) || own(supply.inputs, output) || (range && indices(range).some((k) => own(supply.inputs, output + k))) || (range && range.low > 0)) throw new FormulaError("formula.unknownOutput", label);
    if (named.has(output)) throw new FormulaError("formula.outputTwice", output);
    const definition: Definition = { formula, pins: null, width: range ? range.high + 1 : null };
    named.set(output, definition);
    return definition;
  });
  const used = new Set<string>();
  const names = (node: Node): void => {
    switch (node.kind) {
      case "var": used.add(node.name); break;
      case "const": break;
      case "not": names(node.of); break;
      case "sum": node.parts.forEach(names); break;
      case "select": names(node.select); node.data.forEach(names); break;
      default: names(node.left); names(node.right);
    }
  };
  for (const f of formulas) { names(f.tree); if (f.clock) names(f.clock); }
  for (const name of named.keys()) if (!used.has(name)) throw new FormulaError("formula.unknownOutput", name);

  /** Width of a definition; without a stated width it is that of its right side. */
  const widthOf = (d: Definition): number => {
    if (d.width !== null) return d.width;
    if (d.formula.register) throw new FormulaError("formula.width", d.formula.text);
    if (d.busy) throw new FormulaError("formula.loop", d.formula.output);
    d.busy = true;
    try { return (d.width = shape(d.formula.tree).width); } finally { d.busy = false; }
  };
  const bitsFor = (value: number): number => Math.max(1, Math.ceil(Math.log2(value + 1)));
  const shapes = new Map<Node, Shape>();
  /** True if + and · calculate here instead of joining two single signals. */
  const calculates = (node: Node & { left: Node; right: Node }): boolean => shape(node.left).width > 1 || shape(node.right).width > 1;
  /** The summands of a chain of additions. */
  const summands = (node: Node): Node[] => (node.kind === "sum" ? node.parts.flatMap(summands)
    : node.kind === "or" && node.arithmetic && calculates(node) ? [...summands(node.left), ...summands(node.right)] : [node]);
  const shape = (node: Node): Shape => {
    const known = shapes.get(node);
    if (known) return known;
    const result = measure(node);
    if (result.width > MAX_WIDTH) throw new FormulaError("formula.width", formulas.length === 1 ? formulas[0].text : String(result.width));
    shapes.set(node, result);
    return result;
  };
  const measure = (node: Node): Shape => {
    const same = (width: number): Shape => ({ width, need: width });
    const widest = (nodes: Node[]): Shape => ({ width: Math.max(...nodes.map((n) => shape(n).width)), need: Math.max(...nodes.map((n) => shape(n).need)) });
    const added = (node: Node): Shape => {
      const parts = summands(node);
      return { width: bitsFor(parts.reduce((total, n) => total + 2 ** shape(n).width - 1, 0)), need: widest(parts).need };
    };
    switch (node.kind) {
      case "var": {
        if (node.range) return same(node.range.high - node.range.low + 1);
        const definition = named.get(node.name);
        if (!definition) return same(own(supply.words, node.name)?.length ?? 1);
        // The carry of an intermediate result may be cut off later, like that of a sum written in place.
        const width = widthOf(definition);
        return definition.formula.range || definition.formula.register ? same(width) : shape(definition.formula.tree);
      }
      case "const": return same(bitsFor(node.value));
      case "not": return shape(node.of);
      case "compare": return same(1);
      case "sum": return added(node);
      case "select": return widest(node.data);
      case "or": if (node.arithmetic && calculates(node)) return added(node); break;
      case "and":
        if (node.arithmetic && calculates(node)) {
          const a = shape(node.left), b = shape(node.right);
          return a.width > 1 && b.width > 1 ? { width: a.width + b.width, need: Math.max(a.need, b.need) } : widest([node.left, node.right]);
        }
    }
    return widest([node.left, node.right]);
  };

  /** The bits of a name. */
  const variable = (name: string, range?: Range): Word => {
    const definition = named.get(name);
    if (definition) {
      const bits = valueOf(definition);
      if (range && range.high >= bits.length) throw new FormulaError("formula.width", `${name}[${range.high}]`);
      return range ? bits.slice(range.low, range.high + 1) : bits;
    }
    const single = (one: string, pin: string | undefined): Bit => {
      if (pin) return { kind: "pin", pin };
      const display = own(supply.outputs, one), from = display ? byPin.get(display) : undefined;
      if (!from) throw new FormulaError("formula.unknownInput", one);
      return valueOf(from.definition)[from.at];
    };
    const word = own(supply.words, name);
    if (word) return (range ? indices(range) : [...word.keys()]).map((k) => {
      const from = byPin.get(word[k]);
      if (!from) throw new FormulaError("formula.unknownInput", `${name}[${k}]`);
      return valueOf(from.definition)[from.at];
    });
    return range ? indices(range).map((k) => single(name + k, own(supply.inputs, name + k))) : [single(name, own(supply.inputs, name))];
  };
  /** The bits a definition carries; for a register those of its flip-flops. */
  const valueOf = (d: Definition): Word => {
    if (d.value) return d.value;
    if (d.busy) throw new FormulaError("formula.loop", d.formula.output);
    const width = widthOf(d);
    d.busy = true;
    try { return (d.value = fitted(d.formula, width)); } finally { d.busy = false; }
  };
  /** The right side of a formula in the width of its left side. */
  const fitted = (formula: Formula, width: number): Word => {
    if (shape(formula.tree).need > width) throw new FormulaError("formula.width", formula.text);
    return blocks.pad(word(formula.tree, width), width);
  };

  /** The lowest bits of a node, at most the given number. */
  const word = (node: Node, limit: number): Word => {
    const width = Math.min(limit, shape(node).width);
    const pair = (n: { left: Node; right: Node }): [Word, Word] => [word(n.left, width), word(n.right, width)];
    /** A single signal next to a number acts on all its places; a constant does not. */
    const spread = (n: Node, bits: Word): Word => (shape(n).width === 1 && n.kind !== "const" ? Array<Bit>(width).fill(bits[0]) : blocks.pad(bits, width));
    switch (node.kind) {
      case "var": return variable(node.name, node.range).slice(0, width);
      case "const": return Array.from({ length: width }, (_, k) => ({ kind: "const", value: ((node.value >> k) & 1) as 0 | 1 }));
      case "not": { const bits = word(node.of, width); return bits.map((b) => (bits.length === 1 && node.of.kind !== "compare" ? { kind: "not", of: b } : blocks.not(b))); }
      case "minus": { const [a, b] = pair(node); return blocks.subtract(a, b, width); }
      case "sum": return blocks.sum(summands(node).map((n) => word(n, width)), width);
      case "compare": {
        const a = word(node.left, Infinity), b = word(node.right, Infinity), result = blocks.compare(a, b);
        switch (node.how) {
          case "==": return [result.equal];
          case "!=": return [blocks.not(result.equal)];
          case ">": return [result.greater];
          case "<": return [result.less];
          case "<=": return [blocks.not(result.greater)];
          default: return [blocks.not(result.less)];
        }
      }
      case "select": {
        const select = word(node.select, Infinity), count = node.data.length;
        if (count > 2 ** select.length || (count === 2 && select.length > 1)) throw new FormulaError("formula.width", node.text);
        return blocks.select(select, node.data.map((n) => blocks.pad(word(n, width), width)), width);
      }
      case "or": if (node.arithmetic && calculates(node)) return blocks.sum(summands(node).map((n) => word(n, width)), width); break;
      case "and": if (node.arithmetic && calculates(node)) { const [a, b] = pair(node); return blocks.multiply(a, b, shape(node.left).width === 1, shape(node.right).width === 1, width); }
    }
    const [a, b] = pair(node), kind = node.kind;
    // A Boolean formula is built as it is written; among numbers, needless gates at constant places are left out.
    if (!calculates(node)) return [{ kind, left: a[0], right: b[0] }];
    const left = spread(node.left, a), right = spread(node.right, b);
    return left.map((bit, k) => blocks.join(kind, bit, right[k]));
  };

  // Registers first: other formulas and they themselves read their outputs.
  const registers = definitions.filter((d) => d.formula.register);
  for (const d of registers) {
    const { clock, text } = d.formula;
    if (!clock && !supply.clock) throw new FormulaError("formula.noClock", text);
    d.value = blocks.register(widthOf(d), clock ? "@" + JSON.stringify(clock) : "");
  }
  for (const d of registers) {
    const { clock, text } = d.formula;
    let source: Bit = { kind: "pin", pin: supply.clock || "" };
    if (clock) { if (shape(clock).width > 1) throw new FormulaError("formula.width", text); source = word(clock, 1)[0]; }
    blocks.load(d.value as Word, fitted(d.formula, widthOf(d)), source);
  }
  for (const d of definitions) {
    if (!d.pins) continue;
    const bits = valueOf(d), width = Math.max(1, Math.min(bits.length, shape(d.formula.tree).width));
    // Places above the result stay 0 without a wire.
    d.pins.forEach((pin, k) => { if (d.formula.register || k < width) blocks.connect(bits[k], pin); else blocks.tie(bits[k], pin); });
  }
  return { wires: blocks.wires, gates: blocks.gates, chips: blocks.chips };
}
