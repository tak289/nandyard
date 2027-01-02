// Tests of the breadboard planner: every example must yield a consistent plan.
//   node --experimental-strip-types tests/breadboard.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const content = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "content");
const { planBreadboard } = await import("../src/bb/plan.ts");
const { drawBreadboard } = await import("../src/bb/svg.ts");
const { boardOrder, boardPlaces, holePosition, jumperCourses, jumperKey } = await import("../src/bb/courses.ts");
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const chips = readJson(path.join(content, "parts", "chips.json")), defs = {};
for (const f of fs.readdirSync(path.join(content, "catalog", "definitions"))) { const d = readJson(path.join(content, "catalog", "definitions", f)); defs[d.id] = d; }
const plan = (a) => planBreadboard({ boards: a.boards, wires: a.wires || [], params: a.params }, defs, chips);

const HALF_ADDER = { boards: [{ ref: "H", module: "mainboard" }], wires: [["H.S0.Y", "H.XA1.A", "H.AA1.A"], ["H.S1.Y", "H.XA1.B", "H.AA1.B"], ["H.XA1.Y", "H.L0.A"], ["H.AA1.Y", "H.L1.A"]] };
let n = 0;
for (const f of fs.readdirSync(path.join(content, "catalog", "setups")).sort()) {
  const a = readJson(path.join(content, "catalog", "setups", f)), p = plan(a), where = f + ": ";
  // A finished board has nothing to wire and hence no breadboard plan.
  if (!(a.wires || []).length) { assert.equal(p.boards, 0, where + "a finished board needs no breadboard"); continue; }
  assert.ok(p.boards >= 1 && p.parts.length > 0 && p.jumpers.length > 0, where + "empty plan");
  const ids = new Set(p.parts.map((t) => t.id));
  assert.equal(ids.size, p.parts.length, where + "part names must be unique");
  for (const t of p.parts) {
    assert.ok(t.board >= 0 && t.board < p.boards, where + "part outside the boards: " + t.id);
    assert.ok(t.column >= 1 && t.column + t.width - 1 <= 63, where + "part outside the columns: " + t.id);
  }
  // no two parts on the same holes
  const occupied = new Set();
  for (const t of p.parts) for (let i = 0; i < t.width; i++) {
    const k = [t.board, t.kind === "dip" ? "m" : t.bottom ? "u" : "o", t.column + i].join("/");
    assert.ok(!occupied.has(k), where + "parts overlap at " + k);
    occupied.add(k);
  }
  assert.ok(p.partsList.every((s) => s.count > 0), where + "parts list with a zero count");
  // Every input on the plan gets its signal from somewhere: a net that only inputs are on has lost its source.
  const driven = new Set(), read = new Map();
  for (const t of p.parts) for (const pin of t.pins) {
    if (typeof pin.net !== "number") continue;
    const chip = t.kind === "dip" ? chips[t.type] : null;
    if (chip ? chip.outputs.includes(pin.name) || (chip.io || []).includes(pin.name) : ["switch", "button", "block", "transistor", "resistor"].includes(t.kind)) driven.add(pin.net);
    else read.set(pin.net, t.id + "." + pin.name);
  }
  // Nets between a part and its own resistors or the timing pins of a 555 have no driver.
  for (const t of p.parts) for (const extra of t.extras) for (const end of [extra.from, extra.to]) if (typeof end === "number") driven.add(t.pins[end - 1].net);
  for (const [net, pin] of read) assert.ok(driven.has(net), where + pin + " hangs on a net without a source: " + p.netNames.get(net));
  const svg = drawBreadboard(p);
  assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>"), where + "drawing");
  assert.ok(!/<filter|foreignObject|NaN|undefined/.test(svg), where + "drawing contains invalid content");
  assert.equal(drawBreadboard(plan(a)), svg, where + "drawing must be deterministic");
  // Labels are plates that cover neither each other nor a row of holes.
  const labels = [...svg.matchAll(/<g class="bb-label"><rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map((m) => m.slice(1).map(Number));
  assert.equal(labels.length, p.parts.filter((t) => t.kind !== "dip").length + p.jumpers.filter((j) => j.kind !== "wire" && j.value).length, where + "every small part and component value needs a label");
  labels.forEach(([x, y, w, h], i) => {
    const rows = boardPlaces(p.boards).filter((at) => y > at.y - 5 && y < at.y + 202).flatMap((at) => [14, 24, 44, 54, 64, 74, 84, 114, 124, 134, 144, 154, 174, 184].map((row) => at.y + row));
    assert.ok(rows.every((row) => row + 1.6 <= y + 0.1 || row - 1.6 >= y + h - 0.1), where + "a label covers a row of holes");
    for (const [x2, y2, w2, h2] of labels.slice(0, i)) assert.ok(x >= x2 + w2 || x2 >= x + w || y >= y2 + h2 || y2 >= y + h, where + "two labels overlap");
  });
  // Every wire runs from its first to its last hole along right angles, and only a few run over a chip.
  const places = boardPlaces(p.boards), courses = jumperCourses(p, places);
  p.jumpers.forEach((j, k) => {
    const c = courses[k];
    assert.deepEqual([c[0], c[c.length - 1]], [holePosition(j.a, places), holePosition(j.b, places)], where + "wire ends");
    if (j.kind === "wire") for (let q = 1; q < c.length; q++) assert.ok(c[q].x === c[q - 1].x || c[q].y === c[q - 1].y, where + "a wire without right angles");
  });
  n++;
}

// The plan is the same circuit as the bench: pins that are connected on the bench share a net on the plan, pins that
// are not connected do not, and no input is tied to a rail while something on the plan drives its net. The nets of
// the bench are worked out here once more, from the definitions and the wires alone.
{
  const { expand } = await import("../src/names.ts");
  const GATES = ["NAND", "NOR", "AND", "OR", "XOR", "XNOR", "NOT"];
  const rows = (list) => list.flatMap((row) => {
    const names = row.map(expand), width = Math.max(...names.map((x) => x.length));
    return Array.from({ length: width }, (_, i) => names.map((x) => (x.length > 1 ? x[i] : x[0])));
  });
  const problems = [];
  let compared = 0;
  for (const f of fs.readdirSync(path.join(content, "catalog", "setups")).sort()) {
    const a = readJson(path.join(content, "catalog", "setups", f));
    if (!(a.wires || []).length) continue;
    // ---- the bench: units with their pins, and the nets
    const parent = new Map();
    const find = (k) => { if (!parent.has(k)) parent.set(k, k); while (parent.get(k) !== k) k = parent.get(k); return k; };
    const join = (x, y) => { parent.set(find(x), find(y)); };
    const units = new Map();
    for (const board of a.boards) {
      const def = defs[board.module];
      for (const group of def.groups) for (const u of group.units) for (let k = 0; k < (u.count || 1); k++) {
        const inputs = [...Object.keys(u.inputs || {}), ...Object.keys(u.internal || {})].flatMap(expand), io = (u.io || []).flatMap(expand);
        units.set(board.ref + "." + u.ref + ("count" in u ? k + 1 : ""), { model: u.model, inputs: inputs.filter((x) => !io.includes(x)), pins: new Set([...inputs, ...io, ...(u.outputs || []).flatMap(expand)]) });
      }
      const full = (pin) => (pin.startsWith("BUS.") ? pin : board.ref + "." + pin);
      for (const row of rows(def.nets || [])) for (const pin of row.slice(1)) join(full(row[0]), full(pin));
      for (const key in def.bus || {}) { const lines = expand(def.bus[key]); expand(key).forEach((pin, i) => join("BUS." + (lines.length > 1 ? lines[i] : lines[0]), full(pin))); }
    }
    for (const row of rows(a.wires)) for (const pin of row.slice(1)) join(row[0], pin);
    // ---- the plan: which pin of the bench every pin of a part stands for
    const p = plan(a), seen = [];
    const note = (part, pin, benchPin) => { if (benchPin) seen.push({ benchPin, net: pin.net, at: part.id + "." + (pin.name || pin.number) }); };
    for (const part of p.parts) {
      if (part.kind === "dip") {
        const chip = chips[part.type];
        part.implements.forEach((from, i) => {
          const unit = units.get(from), map = chip.units[i];
          for (const name in map) {
            const pin = part.pins[map[name] - 1];
            if (!unit) {
              // the inverter behind an output: it reads Y and stands for nY
              assert.ok(chip.implements === "NOT/1" && from.endsWith(".nY"), f + ": " + part.id + " implements " + from);
              note(part, pin, name === "A" ? from.slice(0, -2) + "Y" : from);
            } else if (GATES.includes(unit.model)) note(part, pin, name === "Y" ? from + ".Y" : unit.inputs["ABCDEFGH".indexOf(name)] && from + "." + unit.inputs["ABCDEFGH".indexOf(name)]);
            else if (chip.implements === "555") {
              const mono = unit.model === "MONOSTABLE";
              note(part, pin, name === "OUT" ? from + (mono ? ".Q" : ".Y") : name === "TRIG" && mono ? from + ".nTRIG" : name === "RESET" && unit.model === "OSCILLATOR" ? from + ".EN" : "");
            } else if (unit.model === "DIGIT") note(part, pin, /^D\d$/.test(name) ? from + "." + name : "");
            else note(part, pin, unit.pins.has(name) ? from + "." + name : "");
          }
        });
        continue;
      }
      const from = part.implements[0], unit = units.get(from);
      for (const pin of part.pins) {
        if (part.kind === "led") note(part, pin, pin.name === "A" ? (unit ? from + "." + unit.inputs[0] : from) : "");
        else if (part.kind === "switch") note(part, pin, pin.name === "Y" ? from + ".Y" : "");
        else if (part.kind === "button") note(part, pin, pin.name === "Y" ? from + ".Y" : pin.name === "¬Y" ? from + ".nY" : "");
        else if (part.kind === "buzzer") note(part, pin, pin.name === "+" ? from + ".A" : "");
        else if (part.kind === "transistor" || part.kind === "block") note(part, pin, unit && unit.pins.has(pin.name) ? from + "." + pin.name : "");
      }
    }
    // ---- the comparison
    const rootOfNet = new Map(), netOfRoot = new Map();
    for (const { benchPin, net, at } of seen) {
      if (typeof net !== "number") continue;
      const root = find(benchPin);
      if (!rootOfNet.has(net)) rootOfNet.set(net, { root, at, benchPin });
      else if (rootOfNet.get(net).root !== root) problems.push(`${f}: net ${p.netNames.get(net)} joins ${rootOfNet.get(net).benchPin} (${rootOfNet.get(net).at}) and ${benchPin} (${at}), which the bench keeps apart`);
      if (!netOfRoot.has(root)) netOfRoot.set(root, { net, at, benchPin });
      else if (netOfRoot.get(root).net !== net) problems.push(`${f}: ${netOfRoot.get(root).benchPin} (${netOfRoot.get(root).at}) and ${benchPin} (${at}) are connected on the bench, but lie on the nets ${p.netNames.get(netOfRoot.get(root).net)} and ${p.netNames.get(net)}`);
    }
    for (const { benchPin, net, at } of seen) {
      const known = netOfRoot.get(find(benchPin));
      if (typeof net !== "number" && known) problems.push(`${f}: ${benchPin} (${at}) is ${net === null ? "left open" : "tied to " + net}, but belongs to the net ${p.netNames.get(known.net)} of ${known.benchPin}`);
      compared++;
    }
  }
  assert.deepEqual(problems, [], "plan and bench differ:\n" + problems.join("\n"));
  assert.ok(compared > 150, "pins compared: " + compared);
  console.log("plan and bench: " + compared + " pins compared");
}

/** number of nets: groups of pins connected by wires; a bus pin counts once per board it is plugged on */
function countNets(pairs) {
  const parent = new Map(), find = (k) => { while (parent.get(k) !== k) k = parent.get(k); return k; };
  const place = (p, q) => (p.startsWith("BUS.") ? (q.startsWith("BUS.") ? "H" : q.split(".")[0]) + "|" + p : p);
  for (const [x, y] of pairs) {
    const kx = place(x, y), ky = place(y, x);
    for (const k of [kx, ky]) if (!parent.has(k)) parent.set(k, k);
    parent.set(find(kx), find(ky));
  }
  return new Set([...parent.keys()].map(find)).size;
}

// Print drawing of the bench: complete and cropped to the used groups
const { drawBench, wirePairs } = await import("../src/print/bench.ts");
for (const f of fs.readdirSync(path.join(content, "catalog", "setups")).sort()) {
  const a = readJson(path.join(content, "catalog", "setups", f)), whole = drawBench(a, defs), cropped = drawBench(a, defs, { crop: true });
  for (const svg of [whole, cropped]) {
    assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>"), f + ": print drawing");
    assert.ok(!/<filter|foreignObject|NaN|undefined|Infinity/.test(svg), f + ": print drawing contains invalid content");
    assert.equal((svg.match(/stroke-linecap/g) || []).length, 2 * wirePairs(a).length, f + ": every wire must be drawn");
  }
  const tight = drawBench(a, defs, { crop: true, units: true });
  assert.ok(tight.length <= cropped.length && !/NaN|undefined|Infinity/.test(tight), f + ": drawing cropped to units");
  assert.equal((tight.match(/stroke-width="6" stroke-linecap/g) || []).length, wirePairs(a).length, f + ": every wire in the unit crop");
  const routed = drawBench(a, defs, { crop: true, units: true, wires: "ortho" });
  assert.ok(routed.startsWith("<svg") && !/NaN|undefined|Infinity/.test(routed), f + ": routed drawing");
  assert.equal((routed.match(/data-net=/g) || []).length, countNets(wirePairs(a)), f + ": every net must be routed");
  assert.equal(drawBench(a, defs, { crop: true, units: true, wires: "ortho" }), routed, f + ": routed drawing must be deterministic");
  const [wide, high] = [cropped, whole].map((svg) => /viewBox="([^"]+)"/.exec(svg)[1].split(" ").map(Number)).reduce((c, w) => [c[2] <= w[2], c[3] <= w[3]]);
  assert.ok(wide && high, f + ": the cropped drawing must not be larger");
  assert.equal(drawBench(a, defs, { crop: true }), cropped, f + ": print drawing must be deterministic");
}
const lit = drawBench(HALF_ADDER, defs, { crop: true, state: { "H.L0": 1 } });
assert.ok(lit.includes("Hauptplatine") && !lit.includes("NAND"), "cropped drawing shows only used groups");

// Bus lines as labels at the pin instead of wires
const labelled = drawBench({ boards: [{ ref: "H", module: "mainboard" }, { ref: "Z", module: "M06" }], wires: [["BUS.CLK", "Z.Z1.CLK"], ["BUS.CLK", "Z.Z2.CLK"], ["BUS.RESET", "Z.Z1.nCLR"], ["BUS.RESET", "Z.Z2.nCLR"], ["Z.Z1.Q0", "H.L0.A"], ["Z.Z2.Q0", "H.L1.A"]] }, defs, { crop: true, units: true, wires: "ortho", labels: ["CLK", "RESET"] });
assert.equal((labelled.match(/data-label=/g) || []).length, 4, "two clock and two reset labels");
assert.equal((labelled.match(/data-net=/g) || []).length, 2, "the remaining nets are routed");

// A half adder is one XOR and one AND chip
const ha = plan(HALF_ADDER);
assert.deepEqual(ha.parts.filter((t) => t.kind === "dip").map((t) => t.type).sort(), ["74HC08", "74HC86"]);
assert.equal(ha.boards, 1);
// Without wires there is nothing to build
assert.equal(plan({ boards: [{ ref: "H", module: "mainboard" }], wires: [] }).boards, 0);

// Netlist: every part appears once, every node names a pin of a listed part, and no pin is on two nets
const { kicadNetlist } = await import("../src/bb/netlist.ts");
for (const f of fs.readdirSync(path.join(content, "catalog", "setups")).sort()) {
  const p = plan(readJson(path.join(content, "catalog", "setups", f))), text = kicadNetlist(p, f, "Nandyard");
  assert.equal((text.match(/\(/g) || []).length, (text.match(/\)/g) || []).length, f + ": netlist brackets");
  const refs = [...text.matchAll(/\(comp \(ref "([^"]+)"\)/g)].map((m) => m[1]);
  assert.equal(new Set(refs).size, refs.length, f + ": netlist part names must be unique");
  const extras = p.parts.reduce((sum, t) => sum + t.extras.length, 0);
  assert.equal(refs.length, p.parts.length + extras + p.parts.filter((t) => t.kind === "dip").length + 7 * p.parts.filter((t) => t.kind === "display").length, f + ": netlist must list every part");
  const nodes = [...text.matchAll(/\(node \(ref "([^"]+)"\) \(pin "([^"]+)"\)\)/g)].map((m) => m[1] + "." + m[2]);
  assert.equal(new Set(nodes).size, nodes.length, f + ": a pin on two nets");
  assert.ok(nodes.every((k) => refs.includes(k.split(".")[0])), f + ": node of an unknown part");
  const connected = p.parts.reduce((sum, t) => sum + t.pins.filter((pin) => pin.net !== null).length, 0);
  assert.ok(nodes.length >= connected + 2 * extras, f + ": netlist must contain every connected pin");
  const names = [...text.matchAll(/\(net \(code "\d+"\) \(name "([^"]+)"\)/g)].map((m) => m[1]);
  assert.equal(new Set(names).size, names.length, f + ": net names must be unique");
  assert.ok(!/undefined|NaN|null/.test(text), f + ": netlist contains invalid content");
}

// A gate of which only the inverted output is used still passes its signal on
{
  const p = plan({ boards: [{ ref: "H", module: "mainboard" }], wires: [["H.S0.Y", "H.AA1.A"], ["H.S1.Y", "H.AA1.B"], ["H.AA1.nY", "H.L0.A"]] });
  const led = p.parts.find((t) => t.kind === "led").pins[0].net, on = (net, name) => p.parts.some((t) => t.kind === "dip" && t.pins.some((pin) => pin.net === net && pin.name === name));
  assert.ok(typeof led === "number" && on(led, "Y"), "¬(A·B) must reach the LED");
  // KiCad: pin 1 of an LED is the cathode, which goes to the resistor
  const text = kicadNetlist(p, "test", "Nandyard"), net = text.split("(net (code").find((part) => part.includes('(ref "LED1") (pin "2")'));
  assert.ok(net.includes('(ref "U'), "the anode of the LED belongs to the gate");
}

// Automatic arrangement: no overlaps, the first board stays first, connected boards end up adjacent
const { arrange, connectionWeights } = await import("../src/arrange.ts");
{
  const boxes = "ABCDEFGHIJK".split("").map((ref, i) => ({ ref, w: 300 + 40 * (i % 3), h: 200 + 30 * (i % 2) }));
  const result = arrange(boxes, connectionWeights([["A", "K"], ["A", "K"], ["K", "E"], ["B", "C"], ["A", "A"]]), 16 / 9);
  assert.equal(result.order[0], "A"); assert.equal(result.order[1], "K"); assert.equal(result.order.length, 11);
  const rects = boxes.map((b) => ({ ...b, ...result.positions[b.ref] }));
  for (const p of rects) for (const q of rects) if (p !== q)
    assert.ok(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y, "boards overlap: " + p.ref + q.ref);
  const width = Math.max(...rects.map((r) => r.x + r.w)), height = Math.max(...rects.map((r) => r.y + r.h));
  assert.ok(width / height > 0.8 && width / height < 4, "arrangement must suit a wide window: " + width + "x" + height);
  assert.ok(new Set(rects.map((r) => r.y)).size > 1, "eleven boards need more than one row");
  assert.deepEqual(arrange([], new Map(), 1), { positions: {}, order: [] });
}

// A prescribed layout names every board of its setup exactly once
for (const f of fs.readdirSync(path.join(content, "catalog", "setups")).sort()) {
  const a = readJson(path.join(content, "catalog", "setups", f));
  if (!a.layout) continue;
  assert.deepEqual(a.layout.flat().filter(Boolean).sort(), a.boards.map((b) => b.ref).sort(), f + ": layout");
}

// Shortest formulas for truth tables
const { minimize, formula, karnaugh } = await import("../src/logic.ts");
assert.deepEqual(karnaugh(4), { rows: [0, 1, 3, 2], columns: [0, 1, 3, 2], rowBits: 2, columnBits: 2 });
assert.deepEqual(karnaugh(3), { rows: [0, 1], columns: [0, 1, 3, 2], rowBits: 1, columnBits: 2 });
{
  const f = (names, minterms) => formula(minimize(names.length, minterms), names);
  assert.equal(f(["A", "B"], [1, 2]), "A·¬B + ¬A·B");            // XOR
  assert.equal(f(["A", "B"], [3]), "A·B");
  assert.equal(f(["A", "B"], [1, 2, 3]), "A + B");
  assert.equal(f(["A", "B"], []), "0");
  assert.equal(f(["A", "B"], [0, 1, 2, 3]), "1");
  assert.equal(f(["A", "B", "C"], [3, 5, 6, 7]), "A·B + A·C + B·C"); // majority
  // Every result must reproduce its table exactly, for random functions of up to six variables.
  let seed = 7; const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let round = 0; round < 200; round++) {
    const vars = 1 + (round % 6), rows = 1 << vars, minterms = [];
    for (let m = 0; m < rows; m++) if (random() < 0.5) minterms.push(m);
    const terms = minimize(vars, minterms);
    for (let m = 0; m < rows; m++)
      assert.equal(terms.some((t) => (m & ~t.mask & (rows - 1)) === t.value), minterms.includes(m), "formula differs from its table");
  }
}

// From formula to circuit: the chosen wires must compute the formula
// A case where taking the widest term first needs one term too many
assert.equal(minimize(4, [2, 3, 4, 5, 6, 8, 9, 11]).length, 4);
const { parseFormulas, synthesize, evaluate, FormulaError } = await import("../src/synth.ts");
{
  const supply = () => ({
    inputs: { A: "H.S0.Y", B: "H.S1.Y", C: "H.S2.Y" }, outputs: { X: "H.L0.A", Y: "H.L1.A" }, constants: { 0: "H.K0.Y", 1: "H.K1.Y" },
    gates: { and: ["H.AA1", "H.AA2", "H.AA3"], or: ["H.OR1", "H.OR2"], xor: ["H.XA1"], not: ["H.NT1", "H.NT2"] },
    pins: new Set(["AA1", "AA2", "AA3", "OR1", "OR2", "XA1", "NT1", "NT2"].flatMap((unit) => [`H.${unit}.Y`, `H.${unit}.nY`])),
  });
  // A tiny simulator for the wires: every gate pin is computed from the pins wired to its inputs.
  const simulate = (wires, levels) => {
    const source = new Map(wires.map(([from, to]) => [to, from]));
    const value = (pin) => {
      if (pin in levels) return levels[pin];
      const m = /^(H\.(AA|OR|XA|NT)\d)\.(Y|nY)$/.exec(pin);
      const a = value(source.get(m[1] + ".A")), b = m[2] === "NT" ? 0 : value(source.get(m[1] + ".B"));
      const y = m[2] === "AA" ? a & b : m[2] === "OR" ? a | b : m[2] === "XA" ? a ^ b : 1 - a;
      return m[3] === "Y" ? y : 1 - y;
    };
    return (pin) => value(source.get(pin));
  };
  for (const text of ["X = A·¬B + ¬A·B", "X = !(A & B) | C; Y = A ^ B", "X = (A + B)·C'\nY = ¬(A + B)", "X = A·B·C + 1·A", "X = ¬¬A"]) {
    const formulas = parseFormulas(text), result = synthesize(formulas, supply());
    for (let row = 0; row < 8; row++) {
      const names = { A: (row >> 2) & 1, B: (row >> 1) & 1, C: row & 1 };
      const read = simulate(result.wires, { "H.S0.Y": names.A, "H.S1.Y": names.B, "H.S2.Y": names.C, "H.K0.Y": 0, "H.K1.Y": 1 });
      for (const f of formulas) assert.equal(read(supply().outputs[f.output]), evaluate(f.tree, names), text + " at row " + row);
    }
  }
  // Equal parts are built once; the negation of a gate costs no gate
  assert.equal(synthesize(parseFormulas("X = A·B; Y = ¬(A·B)"), supply()).gates.length, 1);
  const fails = (text, key) => assert.throws(() => synthesize(parseFormulas(text), supply()), (e) => e instanceof FormulaError && e.key === key, text);
  fails("X = A ^ B ^ C", "formula.noGates"); fails("X = A + Q", "formula.unknownInput"); fails("Z = A", "formula.unknownOutput");
  fails("X = A +", "formula.syntax"); fails("A + B", "formula.noOutput"); fails("X = A; X = B", "formula.outputTwice");
  // names that every object knows are no inputs and no outputs
  fails("X = A + constructor", "formula.unknownInput"); fails("toString = A", "formula.unknownOutput");
}
// Arranging: boards side by side in a chosen order, own support points relative to the board
{
  assert.deepEqual(boardOrder(4, [2, 2, 9]), [2, 0, 1, 3]);
  const places = boardPlaces(3, { across: 2, order: [1, 0, 2] });
  assert.ok(places[1].x === 0 && places[0].x > 600 && places[0].y === 0 && places[2].x === 0 && places[2].y > 200);
  const p = plan(readJson(path.join(content, "catalog", "setups", "49-stopwatch.json"))), wire = p.jumpers.find((j) => j.kind === "wire" && j.a.board === 1);
  const own = { across: 3, via: { [jumperKey(wire)]: [[7, 9]] } }, at = boardPlaces(p.boards, own);
  assert.deepEqual(jumperCourses(p, at, own)[p.jumpers.indexOf(wire)][1], { x: at[1].x + 7, y: at[1].y + 9 });
}

// Cables on the bench: right angles from pin to pin, and the editing of a course
{
  const { computeLayout, wirePairs: pairsOf } = await import("../src/layout.ts"), { layCables } = await import("../src/lanes.ts");
  const { dropCorner, follow, moveCorner, movePiece } = await import("../src/cables.ts"), { simplify } = await import("../src/route.ts");
  const right = (c) => c.every((p, k) => !k || p.x === c[k - 1].x || p.y === c[k - 1].y);
  for (const f of fs.readdirSync(path.join(content, "catalog", "setups")).sort()) {
    const a = readJson(path.join(content, "catalog", "setups", f)), at = {};
    let x = 0;
    for (const b of a.boards) { const layout = computeLayout(defs[b.module]); at[b.ref] = { x, y: 0, layout }; x += layout.w + 90; }
    const end = (pin, other) => {
      const ref = pin.startsWith("BUS.") ? (other.startsWith("BUS.") ? a.boards[0].ref : other.split(".")[0]) : pin.split(".")[0], b = at[ref];
      const q = pin.startsWith("BUS.") ? b.layout.bus[pin] : b.layout.pins[pin.slice(ref.length + 1)];
      return { x: b.x + q.x, y: b.y + q.y, kind: q.kind };
    };
    const wires = (a.wires || []).flatMap(pairsOf).map(([p, q], net) => ({ a: end(p, q), b: end(q, p), net }));
    layCables(Object.values(at), wires).forEach((via, k) => {
      assert.ok(right([wires[k].a, ...via, wires[k].b]), f + ": a cable without right angles");
      // Out of an input to the left, out of an output to the right.
      const first = via[0] || wires[k].b, side = { in: -1, out: 1, bus: 0 }[wires[k].a.kind];
      assert.equal(Math.sign(first.x - wires[k].a.x), side, f + ": a cable leaves its pin on the wrong side");
    });
  }
  const p = (x, y) => ({ x, y }), course = [p(0, 0), p(50, 0), p(50, 80), p(100, 80)];
  assert.deepEqual(movePiece(course, 1, p(71, 40), true), [p(0, 0), p(70, 0), p(70, 80), p(100, 80)]);
  assert.deepEqual(movePiece(course, 0, p(20, 31), true), [p(0, 0), p(0, 30), p(50, 30), p(50, 80), p(100, 80)]);
  assert.deepEqual(movePiece([p(0, 0), p(100, 0)], 0, p(40, 42), false), [p(0, 0), p(40, 40), p(100, 0)]);
  assert.ok(right(moveCorner(course, 1, p(61, 22), true)) && right(moveCorner(course, 2, p(61, 22), true)));
  assert.deepEqual(dropCorner([p(0, 0), p(50, 0), p(50, 80)], 1, true), [p(0, 0), p(0, 80), p(50, 80)]);
  assert.deepEqual(dropCorner(course, 1, false), [p(0, 0), p(50, 80), p(100, 80)]);
  assert.deepEqual(follow([p(50, 0), p(50, 80)], [p(0, 0), p(100, 80)], [p(0, 10), p(100, 80)]), [p(50, 10), p(50, 80)]);
  assert.deepEqual(follow([p(50, 0)], [p(0, 0), p(50, 80)], [p(10, 5), p(60, 85)]), [p(60, 5)]);
  assert.deepEqual(simplify([p(0, 0), p(20, 0), p(20, 0), p(60, 0), p(60, 9)]), [p(0, 0), p(60, 0), p(60, 9)]);
}
console.log(`breadboard planner: ${n} examples OK`);
