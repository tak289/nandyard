/**
 * The building blocks of formulas: sums, differences, products, comparisons, selections and registers. Each block
 * takes free chips where the bench has them and is made of gates otherwise. Uses no browser API.
 */
import { FormulaError, type Supply } from "./synth.ts";

/** One signal of a circuit in the making: a pin that exists, a fixed level, or gates still to be chosen. */
export type Bit =
  | { kind: "pin"; pin: string }
  | { kind: "const"; value: 0 | 1 }
  | { kind: "not"; of: Bit }
  | { kind: Gate; left: Bit; right: Bit };
type Gate = "and" | "or" | "xor";

const ZERO: Bit = { kind: "const", value: 0 }, ONE: Bit = { kind: "const", value: 1 };
/** Places of an adder, comparator or register chip. */
const SLICE = 4;
/** Flip-flops: a 74175 holds four bits with a common clock, a DFF one. */
const QUAD = "74175", SINGLE = "DFF";

/** How a multiplexer chip is used: pins of its select inputs, and per channel the data pins, the output and the enable. */
interface Mux { model: string; select: string[]; channels: { data: string[]; out: string; enable: string }[] }
const four = [0, 1, 2, 3], eight = [0, 1, 2, 3, 4, 5, 6, 7];
/** The multiplexers, the one with the fewest select inputs first. */
const MUXES: Mux[] = [
  { model: "74157", select: ["SEL"], channels: four.map((k) => ({ data: ["A" + k, "B" + k], out: "Y" + k, enable: "nE" })) },
  { model: "74153", select: ["S0", "S1"], channels: [1, 2].map((c) => ({ data: four.map((k) => `${c}C${k}`), out: c + "Y", enable: c + "nG" })) },
  { model: "74151", select: ["S0", "S1", "S2"], channels: [{ data: eight.map((k) => "D" + k), out: "Y", enable: "nE" }] },
];

/** Result of a comparison. */
interface Order { greater: Bit; equal: Bit; less: Bit }

/** Collects gates, chips and wires while the formulas are translated. */
export class Blocks {
  wires: [string, string][] = [];
  gates: string[] = [];
  chips: string[] = [];
  private supply: Supply;
  private freeGates: Record<Gate | "not", string[]>;
  private freeChips = new Map<string, string[]>();
  /** Blocks for which no chip was free, so that an error can name the missing board. */
  private missing: string[] = [];
  /** Text of a part -> the pin that carries it, so equal parts share their gates. */
  private built = new Map<string, string>();
  private sums = new Map<string, { sum: Bit[]; carry: Bit }>();
  private orders = new Map<string, Order>();
  /** Multiplexers and registers with unused channels: key of their common inputs -> what is left. */
  private openMuxes = new Map<string, { unit: string; channels: Mux["channels"] }>();
  private openRegisters = new Map<string, { unit: string; at: number }>();
  /** Clock pins that are wired already. */
  private clocked = new Set<string>();

  constructor(supply: Supply) {
    this.supply = supply;
    const { and, or, xor, not } = supply.gates;
    this.freeGates = { and: [...and], or: [...or], xor: [...xor], not: [...not] };
    for (const [model, units] of Object.entries(supply.chips || {})) this.freeChips.set(model, [...units]);
  }

  // ---------------------------------------------------------------- signals

  /** Extends a number with zeros. */
  pad(bits: Bit[], width: number): Bit[] { return bits.length >= width ? bits : [...bits, ...Array<Bit>(width - bits.length).fill(ZERO)]; }

  /** Negation that needs no gate for constants and double negations. */
  not(bit: Bit): Bit { return bit.kind === "const" ? (bit.value ? ZERO : ONE) : bit.kind === "not" ? bit.of : { kind: "not", of: bit }; }

  /** Joins two signals and leaves the gate out where a constant decides or changes nothing. */
  join(kind: Gate, left: Bit, right: Bit): Bit {
    if (left.kind === "const") [left, right] = [right, left];
    if (right.kind === "const") {
      if (kind === "xor") return right.value ? this.not(left) : left;
      const decides = kind === "and" ? 0 : 1;
      return right.value === decides ? right : left;
    }
    return { kind, left, right };
  }

  /** Text of a signal; equal texts mean equal signals. */
  private text(bit: Bit): string {
    switch (bit.kind) {
      case "pin": return bit.pin;
      case "const": return String(bit.value);
      case "not": return "!(" + this.text(bit.of) + ")";
      default: { const sides = [this.text(bit.left), this.text(bit.right)].sort(); return bit.kind + "(" + sides[0] + "," + sides[1] + ")"; }
    }
  }

  private takeGate(kind: Gate | "not"): string {
    const gate = this.freeGates[kind].shift();
    if (!gate) throw this.missing.length ? new FormulaError("formula.addBoard", this.missing[0]) : new FormulaError("formula.noGates", kind.toUpperCase());
    this.gates.push(gate);
    return gate;
  }

  /** Takes a free chip of the given model, if there is one. */
  private takeChip(model: string): string | null {
    const unit = this.freeChips.get(model)?.shift();
    if (unit) this.chips.push(unit);
    return unit || null;
  }

  /** The pin that carries the opposite of a pin, if its unit has one: Y and nY, Q0 and nQ0. */
  private opposite(pin: string): string | null {
    const dot = pin.lastIndexOf("."), name = pin.slice(dot + 1);
    const other = pin.slice(0, dot + 1) + (/^n[A-Z]/.test(name) ? name.slice(1) : "n" + name);
    return this.supply.pins.has(pin) && this.supply.pins.has(other) ? other : null;
  }

  /** Chooses the gates for a signal and returns the pin that carries it. */
  build(bit: Bit): string {
    if (bit.kind === "pin") return bit.pin;
    const key = this.text(bit), known = this.built.get(key);
    if (known) return known;
    let pin: string;
    if (bit.kind === "const") {
      const fixed = this.supply.constants[bit.value];
      if (!fixed) throw new FormulaError("formula.noConstant", String(bit.value));
      pin = fixed;
    } else if (bit.kind === "not") {
      const source = this.build(bit.of), other = this.opposite(source);
      if (other) pin = other;
      else { const gate = this.takeGate("not"); this.wires.push([source, gate + ".A"]); pin = gate + ".Y"; }
    } else {
      const left = this.build(bit.left), right = this.build(bit.right), gate = this.takeGate(bit.kind);
      this.wires.push([left, gate + ".A"], [right, gate + ".B"]);
      pin = gate + ".Y";
    }
    this.built.set(key, pin);
    return pin;
  }

  /** Wires a signal to an input pin. */
  connect(bit: Bit, pin: string): void { this.wires.push([this.build(bit), pin]); }

  /** Like connect, but an open pin that has the fixed level anyway stays open. */
  tie(bit: Bit, pin: string): void {
    if (bit.kind !== "const" || (this.supply.idle?.[pin] ?? 0) !== bit.value) this.connect(bit, pin);
  }

  // ---------------------------------------------------------------- calculating

  /** Sum of several numbers, cut to the given width. Single signals serve as carry inputs. */
  sum(numbers: Bit[][], width: number): Bit[] {
    const rest = [...numbers].sort((a, b) => b.length - a.length);
    let total = rest.shift() as Bit[];
    while (rest.length) {
      const next = rest[0].length > 1 || rest.length > 1 ? rest.shift() as Bit[] : [];
      const single = rest.length && rest[rest.length - 1].length === 1 ? (rest.pop() as Bit[])[0] : ZERO;
      total = this.add(total, next, single, Math.min(width, Math.max(total.length, next.length) + 1));
    }
    return this.pad(total, width).slice(0, width);
  }

  /** Difference in two's complement: a plus the inverted b plus 1. */
  subtract(a: Bit[], b: Bit[], width: number): Bit[] {
    return this.add(this.pad(a, width), this.pad(b, width).map((bit) => this.not(bit)), ONE, width);
  }

  /** Product by adding shifted copies; a factor of one signal switches the other one on and off. */
  multiply(a: Bit[], b: Bit[], singleA: boolean, singleB: boolean, width: number): Bit[] {
    if (singleA) return this.pad(b, width).map((bit) => this.join("and", bit, a[0]));
    if (singleB) return this.pad(a, width).map((bit) => this.join("and", bit, b[0]));
    // Each place of the second factor costs an addition, so that is the shorter one, or the constant.
    const fixed = (bits: Bit[]): boolean => bits.every((bit) => bit.kind === "const");
    if (!fixed(b) && (fixed(a) || b.length > a.length)) [a, b] = [b, a];
    let total: Bit[] = this.pad([], width);
    b.forEach((factor, shift) => {
      if (shift >= width || (factor.kind === "const" && !factor.value)) return;
      const row = a.slice(0, width - shift).map((bit) => this.join("and", bit, factor));
      const upper = total.slice(shift);
      const used = upper.length - [...upper].reverse().findIndex((bit) => bit !== ZERO), filled = upper.some((bit) => bit !== ZERO) ? used : 0;
      const result = filled ? this.sum([upper.slice(0, filled), row], width - shift) : row;
      total = this.pad([...total.slice(0, shift), ...result], width).slice(0, width);
    });
    return total;
  }

  /** Adds two numbers and a carry, four places at a time. */
  private add(a: Bit[], b: Bit[], carry: Bit, width: number): Bit[] {
    const result: Bit[] = [], left = this.pad(a, width), right = this.pad(b, width);
    for (let low = 0; low < width; low += SLICE) {
      const part = this.addSlice(left.slice(low, Math.min(low + SLICE, width)), right.slice(low, Math.min(low + SLICE, width)), carry);
      result.push(...part.sum); carry = part.carry;
    }
    return result;
  }

  private addSlice(a: Bit[], b: Bit[], carry: Bit): { sum: Bit[]; carry: Bit } {
    // One place or only constants: gates do, and most of them fall away.
    const wanted = a.length > 1 && [...a, ...b].some((bit) => bit.kind !== "const");
    if (!wanted) return this.addGates(a, b, carry);
    const key = [...a, ...b, carry].map((bit) => this.text(bit)).join("|"), known = this.sums.get(key);
    if (known) return known;
    const unit = this.takeChip("74283");
    let result: { sum: Bit[]; carry: Bit };
    if (unit) {
      a.forEach((bit, k) => this.tie(bit, `${unit}.A${k}`));
      b.forEach((bit, k) => this.tie(bit, `${unit}.B${k}`));
      this.tie(carry, unit + ".C0");
      const out = (name: string): Bit => ({ kind: "pin", pin: `${unit}.${name}` });
      // With fewer places than the chip has, the carry appears in the next place of the sum.
      result = { sum: a.map((_, k) => out("S" + k)), carry: out(a.length === SLICE ? "C4" : "S" + a.length) };
    } else { this.missing.push("adder"); result = this.addGates(a, b, carry); }
    this.sums.set(key, result);
    return result;
  }

  /** Half and full adders. */
  private addGates(a: Bit[], b: Bit[], carry: Bit): { sum: Bit[]; carry: Bit } {
    const sum = a.map((bit, k) => {
      const half = this.join("xor", bit, b[k]), one = this.join("xor", half, carry);
      carry = this.join("or", this.join("and", bit, b[k]), this.join("and", half, carry));
      return one;
    });
    return { sum, carry };
  }

  // ---------------------------------------------------------------- comparing

  /** Compares two numbers, four places at a time from the lowest on. */
  compare(a: Bit[], b: Bit[]): Order {
    const width = Math.max(a.length, b.length), left = this.pad(a, width), right = this.pad(b, width);
    const key = (x: Bit[], y: Bit[]): string => [...x, ZERO, ...y].map((bit) => this.text(bit)).join("|");
    const known = this.orders.get(key(left, right));
    if (known) return known;
    const swapped = this.orders.get(key(right, left));
    if (swapped) return { greater: swapped.less, equal: swapped.equal, less: swapped.greater };
    let order: Order = { greater: ZERO, equal: ONE, less: ZERO };
    for (let low = 0; low < width; low += SLICE) order = this.compareSlice(left.slice(low, low + SLICE), right.slice(low, low + SLICE), order);
    this.orders.set(key(left, right), order);
    return order;
  }

  private compareSlice(a: Bit[], b: Bit[], lower: Order): Order {
    if (a.length > 1 && [...a, ...b].some((bit) => bit.kind !== "const")) {
      const unit = this.takeChip("7485");
      if (unit) {
        a.forEach((bit, k) => this.tie(bit, `${unit}.A${k}`));
        b.forEach((bit, k) => this.tie(bit, `${unit}.B${k}`));
        this.tie(lower.greater, unit + ".IGT"); this.tie(lower.equal, unit + ".IEQ"); this.tie(lower.less, unit + ".ILT");
        const out = (name: string): Bit => ({ kind: "pin", pin: `${unit}.${name}` });
        return { greater: out("OGT"), equal: out("OEQ"), less: out("OLT") };
      }
      this.missing.push("comparator");
    }
    // With gates, a higher place decides unless it is equal; then the places below it do.
    return a.reduce((order, bit, k) => {
      const other = b[k], equal = this.not(this.join("xor", bit, other));
      return {
        greater: this.join("or", this.join("and", bit, this.not(other)), this.join("and", equal, order.greater)),
        equal: this.join("and", equal, order.equal),
        less: this.join("or", this.join("and", this.not(bit), other), this.join("and", equal, order.less)),
      };
    }, lower);
  }

  // ---------------------------------------------------------------- selecting

  /** Passes on the number whose index stands at the select inputs; an index without a number gives 0. */
  select(select: Bit[], data: Bit[][], width: number): Bit[] {
    const all = Array.from({ length: 2 ** select.length }, (_, k) => data[k] || this.pad([], width));
    return Array.from({ length: width }, (_, place) => this.selectBit(select, all.map((number) => number[place])));
  }

  private selectBit(select: Bit[], data: Bit[]): Bit {
    if (data.every((bit) => this.text(bit) === this.text(data[0]))) return data[0];
    const size = select.length, top = select[size - 1];
    if (top.kind === "const") { const half = data.length / 2; return this.pick(select.slice(0, -1), top.value ? data.slice(half) : data.slice(0, half)); }
    // A selection between constants needs a gate at most.
    if (size === 1 && data.some((bit) => bit.kind === "const")) {
      const simple = this.selectGates(top, data[0], data[1]);
      if (simple.kind !== "or") return simple;
    }
    const key = select.map((bit) => this.text(bit)).join("|");
    for (const mux of MUXES) {
      if (mux.select.length < size) continue;
      const open = this.openMuxes.get(mux.model + "|" + key);
      let unit = open?.unit, channels = open?.channels || [];
      if (!unit) {
        const fresh = this.takeChip(mux.model);
        if (!fresh) continue;
        unit = fresh; channels = [...mux.channels];
        mux.select.forEach((pin, k) => this.tie(select[k] || ZERO, `${fresh}.${pin}`));
      }
      const [channel, ...rest] = channels;
      if (rest.length) this.openMuxes.set(mux.model + "|" + key, { unit, channels: rest }); else this.openMuxes.delete(mux.model + "|" + key);
      // All channels of a chip may share one enable input.
      const enable = `${unit}.${channel.enable}`;
      if (!this.wires.some(([, to]) => to === enable)) this.tie(ZERO, enable);
      data.forEach((bit, k) => this.tie(bit, `${unit}.${channel.data[k]}`));
      return { kind: "pin", pin: `${unit}.${channel.out}` };
    }
    this.missing.push("mux");
    const half = data.length / 2, below = select.slice(0, -1);
    return this.selectGates(top, this.pick(below, data.slice(0, half)), this.pick(below, data.slice(half)));
  }

  /** Like selectBit, for what is left after the highest select input. */
  private pick(select: Bit[], data: Bit[]): Bit { return select.length ? this.selectBit(select, data) : data[0]; }

  private selectGates(select: Bit, zero: Bit, one: Bit): Bit {
    return this.join("or", this.join("and", one, select), this.join("and", zero, this.not(select)));
  }

  // ---------------------------------------------------------------- registers

  /**
   * Reserves flip-flops.
   * @param clock text that is equal for registers with the same clock, so that they can share a chip
   * @returns their outputs, lowest bit first; load wires their inputs
   */
  register(width: number, clock: string): Bit[] {
    return Array.from({ length: width }, (_, k): Bit => {
      const shared = this.openRegisters.get(clock);
      // Up to two bits left and nothing to share: single flip-flops, and a chip with four only if they run out.
      const order = shared || width - k > 2 ? [QUAD, SINGLE] : [SINGLE, QUAD];
      for (const model of order) {
        if (model === SINGLE) { const unit = this.takeChip(SINGLE); if (unit) return { kind: "pin", pin: unit + ".Q" }; continue; }
        const unit = shared?.unit || this.takeChip(QUAD), at = shared?.at || 0;
        if (!unit) continue;
        if (at + 1 < SLICE) this.openRegisters.set(clock, { unit, at: at + 1 }); else this.openRegisters.delete(clock);
        return { kind: "pin", pin: `${unit}.Q${at}` };
      }
      throw new FormulaError("formula.addBoard", "register");
    });
  }

  /** Wires the data inputs, the clock and the reset of reserved flip-flops. */
  load(outputs: Bit[], data: Bit[], clock: Bit): void {
    outputs.forEach((out, k) => {
      if (out.kind !== "pin") return;
      const dot = out.pin.lastIndexOf("."), unit = out.pin.slice(0, dot);
      this.connect(data[k], unit + ".D" + out.pin.slice(dot + 2));
      if (this.clocked.has(unit)) return;
      this.clocked.add(unit);
      this.connect(clock, unit + ".CLK");
      if (this.supply.reset) this.wires.push([this.supply.reset, unit + ".nCLR"]);
    });
  }
}
