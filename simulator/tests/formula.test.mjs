// Formulas with numbers: what synthesize wires must calculate what the formula says.
//   node --experimental-strip-types tests/formula.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expand } from "../src/names.ts";
import { FormulaError, parseFormulas, synthesize } from "../src/synth.ts";

const definitions = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "content", "catalog", "definitions");
const GATES = { AND: "and", OR: "or", XOR: "xor", NOT: "not" };

/** All units of the given boards: reference -> model, input levels and outputs. Each entry is "ref:module". */
function bench(...boards) {
  const units = new Map();
  for (const [board, module] of boards.map((b) => b.split(":"))) {
    const def = JSON.parse(fs.readFileSync(path.join(definitions, module + ".json"), "utf8"));
    for (const unit of def.groups.flatMap((g) => g.units)) for (let k = 1; k <= (unit.count || 1); k++)
      units.set(`${board}.${unit.ref}${unit.count ? k : ""}`, {
        model: unit.model, params: unit.params, outputs: (unit.outputs || []).flatMap(expand),
        inputs: Object.fromEntries(Object.entries(unit.inputs || {}).flatMap(([name, level]) => expand(name).map((pin) => [pin, level || 0]))),
      });
  }
  return units;
}
function supplyOf(units, { extra = {}, without = [] } = {}) {
  const s = { inputs: {}, outputs: {}, words: {}, constants: {}, chips: {}, idle: {}, pins: new Set(), gates: { and: [], or: [], xor: [], not: [] }, clock: "BUS.CLK", reset: "BUS.RESET", ...extra };
  for (const [ref, u] of units) {
    const short = ref.split(".")[1];
    for (const pin of u.outputs) s.pins.add(ref + "." + pin);
    for (const [pin, level] of Object.entries(u.inputs)) s.idle[ref + "." + pin] = level;
    if (["SWITCH", "BUTTON"].includes(u.model)) s.inputs[short] ??= ref + ".Y";
    else if (u.model === "LED") s.outputs[short] ??= ref + ".A";
    else if (u.model === "DIGIT") s.words[short] = u.params.order.map((pin) => ref + "." + pin);
    else if (u.model === "CONSTANT") s.constants[u.params.value] = ref + ".Y";
    else if (GATES[u.model] && Object.keys(u.inputs).join() === (u.model === "NOT" ? "A" : "A,B")) s.gates[GATES[u.model]].push(ref);
    else if (!without.includes(u.model)) (s.chips[u.model] ??= []).push(ref);
  }
  return s;
}

const number = (i, name, width) => Array.from({ length: width }, (_, k) => i[name + k] << k).reduce((a, b) => a + b, 0);
const bits = (name, value, width) => Object.fromEntries(Array.from({ length: width }, (_, k) => [name + k, (value >> k) & 1]));
const gate = (y) => ({ Y: y, nY: 1 - y });
/** The chips as the engine of the simulator defines them (content/catalog/modsim.py). */
const MODELS = {
  AND: (i) => gate(i.A & i.B), OR: (i) => gate(i.A | i.B), XOR: (i) => gate(i.A ^ i.B), NOT: (i) => gate(1 - i.A),
  74283: (i) => { const t = number(i, "A", 4) + number(i, "B", 4) + i.C0; return { ...bits("S", t & 15, 4), C4: t >> 4 }; },
  7485: (i) => {
    const a = number(i, "A", 4), b = number(i, "B", 4);
    if (a !== b) return { OGT: +(a > b), OEQ: 0, OLT: +(a < b) };
    return i.IEQ ? { OGT: 0, OEQ: 1, OLT: 0 } : { OGT: 1 - i.ILT, OEQ: 0, OLT: 1 - i.IGT };
  },
  74151: (i) => gate(i.nE ? 0 : i["D" + number(i, "S", 3)]),
  74153: (i) => ({ "1Y": i["1nG"] ? 0 : i["1C" + number(i, "S", 2)], "2Y": i["2nG"] ? 0 : i["2C" + number(i, "S", 2)] }),
  74157: (i) => bits("Y", i.nE ? 0 : number(i, i.SEL ? "B" : "A", 4), 4),
};
/** Runs the wired circuit; switches and buttons have the given levels. */
function circuit(units, wires) {
  const source = new Map();
  for (const [from, to] of wires) { assert.ok(!source.has(to), "two wires drive " + to); source.set(to, from); }
  for (const pin of wires.flat()) {
    if (pin.startsWith("BUS.")) continue;
    const dot = pin.lastIndexOf("."), unit = units.get(pin.slice(0, dot)), name = pin.slice(dot + 1);
    assert.ok(unit && (unit.outputs.includes(name) || name in unit.inputs), "no such pin: " + pin);
  }
  const state = new Map(), levels = {};
  let memo = new Map();
  const value = (pin) => {
    if (pin in levels) return levels[pin];
    const dot = pin.lastIndexOf("."), ref = pin.slice(0, dot), name = pin.slice(dot + 1), unit = units.get(ref);
    if (unit.model === "SWITCH" || unit.model === "BUTTON") return 0;
    if (unit.model === "CONSTANT") return unit.params.value;
    if (unit.model === "DFF" || unit.model === "74175") { const q = state.get(ref + "." + name.replace("n", "")) || 0; return name[0] === "n" ? 1 - q : q; }
    if (!memo.has(ref)) memo.set(ref, MODELS[unit.model](inputs(ref)));
    return memo.get(ref)[name];
  };
  const level = (pin) => { const dot = pin.lastIndexOf("."); return source.has(pin) ? value(source.get(pin)) : units.get(pin.slice(0, dot)).inputs[pin.slice(dot + 1)]; };
  const inputs = (ref) => Object.fromEntries(Object.keys(units.get(ref).inputs).map((pin) => [pin, level(ref + "." + pin)]));
  return {
    set(name, v) { for (const [pin, x] of Object.entries(name)) levels[pin] = x; if (v !== undefined) throw new Error("one argument"); memo = new Map(); },
    read: (pins) => pins.reduce((total, pin, k) => total + (level(pin) << k), 0),
    /** A rising edge at every flip-flop that hangs on the given signal. */
    clock(pin = "BUS.CLK") {
      const next = [];
      for (const [to, from] of source) {
        if (!to.endsWith(".CLK") || from !== pin) continue;
        const ref = to.slice(0, -4);
        for (const d of Object.keys(units.get(ref).inputs).filter((name) => /^D\d?$/.test(name))) next.push([ref + ".Q" + d.slice(1), level(ref + "." + d)]);
      }
      for (const [q, v] of next) state.set(q, v);
      memo = new Map();
    },
  };
}

const MAIN = "H:mainboard", ALL = [MAIN, "G:M02", "I:M02", "N:M04", "Q:M07", "R:M09", "T:M09", "U:M07"];
const switches = (supply, value) => Object.fromEntries(Array.from({ length: 8 }, (_, k) => [supply.inputs["S" + k], (value >> k) & 1]));
/** Builds formulas on a bench and compares the displays with the expected numbers for all 256 switch positions. */
function verify(text, boards, expected, options) {
  const units = bench(...boards), supply = supplyOf(units, options), plan = synthesize(parseFormulas(text), supply), run = circuit(units, plan.wires);
  assert.equal(new Set([...plan.gates, ...plan.chips]).size, plan.gates.length + plan.chips.length, "a unit is used twice");
  for (let x = 0; x < 256; x++) {
    run.set(switches(supply, x));
    for (const [name, f] of Object.entries(expected)) {
      const m = /^(\w+)\[(\d+):0\]$/.exec(name);
      const pins = m ? Array.from({ length: +m[2] + 1 }, (_, k) => supply.outputs[m[1] + k]) : supply.words[name] || [supply.outputs[name]];
      assert.equal(run.read(pins), Number(f(x & 15, x >> 4, x)), `${text} on ${boards}: ${name} for A=${x & 15}, B=${x >> 4}`);
    }
  }
  return plan;
}
const A = "S[3:0]", B = "S[7:4]";

// Every block with chips, and the same with gates alone
{
  const plan = verify(`L[4:0] = ${A} + ${B}`, [MAIN, "R:M09"], { "L[4:0]": (a, b) => a + b });
  assert.deepEqual([plan.gates, plan.chips], [[], ["R.AD1"]]);
  assert.equal(verify(`L[4:0] = ${A} + ${B}`, [MAIN], { "L[4:0]": (a, b) => a + b }).chips.length, 0);
  // the indices may stand in either order
  verify("L[0:4] = S[0:3] + S[4:7]", [MAIN], { "L[4:0]": (a, b) => a + b });
}
for (const boards of [ALL, [MAIN, "G:M02", "I:M02", "J:M02", "K:M02"]]) {
  const both = (text, expected) => verify(text, boards, expected);
  both(`L[3:0] = ${A} - ${B}`, { "L[3:0]": (a, b) => (a - b) & 15 });
  both(`L0 = ${A} > ${B}; L1 = ${A} = ${B}; L2 = ${A} < ${B}`, { L0: (a, b) => a > b, L1: (a, b) => a === b, L2: (a, b) => a < b });
  both(`L0 = ${A} ≥ ${B}; L1 = ${B} ≤ ${A}; L2 = ${A} ≠ ${B}`, { L0: (a, b) => a >= b, L1: (a, b) => b <= a, L2: (a, b) => a !== b });
  both(`L0 = ${A} > 9`, { L0: (a) => a > 9 });
  both("L0 = S[7:0] >= 200", { L0: (a, b, x) => x >= 200 });
  both("Z = S7 ? S[3:0] : 5", { Z: (a, b) => (b & 8 ? a : 5) });
  both("L0 = MUX(S[7:6], S0, S1, S2, S3)", { L0: (a, b) => (a >> (b >> 2)) & 1 });
  both("L0 = MUX(S[7:6], S0, S1, S2)", { L0: (a, b) => (a >> (b >> 2)) & 1 && b >> 2 < 3 });
  both("L[1:0] = SUM(S0, S1, S2)", { "L[1:0]": (a) => (a & 1) + ((a >> 1) & 1) + ((a >> 2) & 1) });
  both("L[3:0] = S[1:0] · S[3:2]", { "L[3:0]": (a) => (a & 3) * (a >> 2) });
  both("L[3:0] = S[3:0] · S4; L[7:4] = S[3:0] ^ S4", { "L[3:0]": (a, b) => a * (b & 1), "L[7:0]": (a, b) => a * (b & 1) + ((b & 1 ? a ^ 15 : a) << 4) });
  both("L[3:0] = S[3:0] + 1", { "L[3:0]": (a) => (a + 1) & 15 });
  both("Z = ¬S[3:0] & 6", { Z: (a) => ~a & 6 });
}
verify("L[7:0] = S[3:0] · S[7:4]", [...ALL, "J:M02", "K:M02", "V:M02"], { "L[7:0]": (a, b) => a * b });
verify("L[5:0] = S[3:0] + S[7:4] + S[1:0] + S2", ALL, { "L[5:0]": (a, b) => a + b + (a & 3) + ((a >> 2) & 1) });
verify("L[7:0] = 0x1F + 0b11", ALL, { "L[7:0]": () => 34 });
// Intermediate results, and the display of another formula as a source
verify(`sum = ${A} + ${B}; carry = sum > 9; Z = carry ? sum - 10 : sum; L0 = carry; L1 = L0 & sum[0]`, ALL, {
  L0: (a, b) => a + b > 9, L1: (a, b) => a + b > 9 && (a + b) & 1, Z: (a, b) => (a + b > 9 ? a + b - 10 : a + b) & 15,
});
// The true carry of a 4-bit sum is free; two sums of the same numbers share an adder
assert.equal(verify(`L[4:0] = ${A} + ${B}; L7 = (${A} + ${B}) > 20`, ALL, { "L[4:0]": (a, b) => a + b, L7: (a, b) => a + b > 20 }).chips.filter((c) => c.includes("AD")).length, 1);
// A 74157 serves four places
{
  const units = bench(MAIN); units.set("X.SE", { model: "74157", outputs: expand("Y[0:3]"), inputs: { ...Object.fromEntries([...expand("A[0:3]"), ...expand("B[0:3]")].map((p) => [p, 0])), SEL: 0, nE: 1 } });
  const supply = supplyOf(units), plan = synthesize(parseFormulas("L[2:0] = S7 ? S[2:0] : S[5:3]"), supply), run = circuit(units, plan.wires);
  assert.deepEqual([plan.gates, plan.chips], [[], ["X.SE"]]);
  for (let x = 0; x < 256; x++) { run.set(switches(supply, x)); assert.equal(run.read(expand("L[0:2]").map((n) => supply.outputs[n])), x & 128 ? x & 7 : (x >> 3) & 7); }
}

// Gates without an inverted output get a NOT gate behind them
{
  const units = bench("G:M02", "E:M05"), supply = supplyOf(units), plan = synthesize(parseFormulas("L0 = ¬(S0 · S1); L1 = ¬¬(S0 · S1)"), supply), run = circuit(units, plan.wires);
  for (let x = 0; x < 4; x++) { run.set(switches(supply, x)); assert.deepEqual([run.read([supply.outputs.L0]), run.read([supply.outputs.L1])], [+(x !== 3), +(x === 3)]); }
}

// Random formulas against the calculation in JavaScript
{
  let seed = 11; const random = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 65537 % n;
  const numbers = [["S[3:0]", (x) => x & 15, 4], ["S[7:4]", (x) => x >> 4, 4], ["S[2:1]", (x) => (x >> 1) & 3, 2], ["S[6:0]", (x) => x & 127, 7], ["5", () => 5, 3], ["12", () => 12, 4]];
  const make = (depth) => {
    if (!depth || random(4) === 0) return numbers[random(numbers.length)];
    const [s, f, w] = make(depth - 1), [t, g, v] = make(depth - 1), width = Math.max(w, v), mask = 2 ** width - 1;
    switch (random(6)) {
      case 0: return [`(${s} + ${t})`, (x) => f(x) + g(x), Math.ceil(Math.log2(2 ** w + 2 ** v - 1))];
      case 1: return [`(${s} - ${t})`, (x) => (f(x) - g(x)) & mask, width];
      case 2: return [`(${s} & ${t})`, (x) => f(x) & g(x), width];
      case 3: return [`(${s} | ${t})`, (x) => f(x) | g(x), width];
      case 4: return [`(${s} ^ ${t})`, (x) => f(x) ^ g(x), width];
      default: return [`(S0 ? ${s} : ${t})`, (x) => (x & 1 ? f(x) : g(x)), width];
    }
  };
  const many = [MAIN, ..."abcdefghijklmnopqrstuvwxyz".split("").map((c, i) => c + ":M0" + [2, 2, 2, 7, 9][i % 5])];
  const signs = { ">": (p, q) => p > q, "<": (p, q) => p < q, "=": (p, q) => p === q, "≤": (p, q) => p <= q };
  for (let round = 0; round < 150; round++) {
    const [s, f] = make(2), [t, g] = make(1), sign = Object.keys(signs)[round % 4];
    // every other round without chips
    verify(`L0 = ${s} ${sign} ${t}; r = ${s}; L1 = r[1] ^ r[0]`, many, { L0: (a, b, x) => signs[sign](f(x), g(x)), L1: (a, b, x) => ((f(x) >> 1) ^ f(x)) & 1 }, { without: round % 2 ? ["74283", "7485", "74151", "74153"] : [] });
  }
}

// Registers
{
  const units = bench(MAIN, "N:M04", "R:M09", "Q:M07"), supply = supplyOf(units);
  const plan = synthesize(parseFormulas("L[3:0] := S7 ? S[3:0] : L[3:0] + 1; Z = L[3:0]"), supply), run = circuit(units, plan.wires);
  assert.ok(plan.chips.includes("N.R") && plan.chips.includes("R.AD1"));
  assert.ok(plan.wires.some(([a, b]) => a === "BUS.CLK" && b === "N.R.CLK") && plan.wires.some(([a, b]) => a === "BUS.RESET" && b === "N.R.nCLR"));
  run.set(switches(supply, 0));
  for (let n = 1; n < 20; n++) { run.clock(); assert.equal(run.read(supply.words.Z), n & 15); }
  run.set(switches(supply, 0x8b)); run.clock(); assert.equal(run.read(supply.words.Z), 11);
}
{ // A hidden register of four single flip-flops, and one that follows a button
  const units = bench(MAIN), supply = supplyOf(units);
  const plan = synthesize(parseFormulas("n[2:0] := n + 1; L0 = n = 5; L1 := ¬L1 @ T1"), supply), run = circuit(units, plan.wires);
  assert.equal(plan.chips.length, 4);
  for (let n = 1; n < 12; n++) { run.clock(); assert.equal(run.read([supply.outputs.L0]), +(n % 8 === 5)); }
  assert.equal(run.read([supply.outputs.L1]), 0);
  run.clock(supply.inputs.T1); assert.equal(run.read([supply.outputs.L1]), 1);
}
{ // Registers with the same clock share a chip
  const plan = synthesize(parseFormulas("L[2:0] := S[2:0]; L3 := S3"), supplyOf(bench(MAIN, "N:M04")));
  assert.deepEqual(plan.chips, ["N.R"]);
}

// Boolean formulas keep their meaning and their gates: + between two signals is OR
verify("L0 = S0 + S1; L1 = S0·S1 + S2'", [MAIN], { L0: (a) => (a & 3) > 0, L1: (a) => (a & 3) === 3 || !(a & 4) });
assert.equal(synthesize(parseFormulas("L0 = S0·1"), supplyOf(bench(MAIN))).gates.length, 1);

// Errors
const fails = (text, key, boards = [MAIN], options = {}) => assert.throws(() => synthesize(parseFormulas(text), supplyOf(bench(...boards), options)), (e) => e instanceof FormulaError && e.key === key, text + " must fail with " + key);
fails("L[2:0] = S[3:0]", "formula.width"); fails("L0 = S[3:0] ? S0 : S1", "formula.width"); fails("L0 = MUX(S0, S1, S2, S3)", "formula.width");
fails("n = S[3:0]; L0 = n[4]", "formula.width"); fails("n := n + 1; L0 = n[0]", "formula.width"); fails("L0 = S[99:0] > 1", "formula.width"); fails("L0 = S[3:0] > 99999999999", "formula.width");
fails("L0 = L1; L1 = L0", "formula.loop"); fails("x = x + 1; L0 = x", "formula.loop");
fails("L0 = S[3:0] > 5 & S4", "formula.brackets"); fails("L0 := S0", "formula.noClock", [MAIN], { extra: { clock: undefined } });
fails("L[7:0] := S[7:0]", "formula.addBoard"); fails("L[7:0] = S[7:0] + S[7:0] + 3", "formula.addBoard");
fails("L[9:0] = S[3:0]", "formula.unknownOutput"); fails("sum = S0", "formula.unknownOutput"); fails("S[3:0] = L0", "formula.unknownOutput"); fails("Z[5:0] = S[3:0]", "formula.unknownOutput");
fails("L0 = S[9:6] > 1", "formula.unknownInput"); fails("L0 = L1", "formula.unknownInput"); fails("L0 = Z > 1", "formula.unknownInput");
fails("L[3:0] = S[3:0]; L2 = S0", "formula.outputTwice"); fails("x = S0; x = S1; L0 = x", "formula.outputTwice");
for (const bad of ["L0 = S[3:0", "L0 = S[a]", "L0 = S0 ? S1", "L0 = MUX(S0, S1)", "L0 = SUM()", "L0 = S0 @ T1", "L0 := S0 @ T1 @ T2", "L0 = 2x", "L0 = 1 < 2 < 3", "L0 := "]) fails(bad, "formula.syntax");
fails("L[1:0", "formula.noOutput"); fails("L[1:0]x = S0", "formula.noOutput");
console.log("ok      formulas with numbers, comparisons, selections and registers are built correctly");
