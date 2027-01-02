// Tests of boards built by users: what is accepted from outside, parts and grid, test steps from actions, library entries.
//   node --experimental-strip-types tests/own.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { entryName, entryOf, newCode, uploadAddress } from "../src/entry.ts";
import { computeLayout } from "../src/layout.ts";
import { busSources, chipParts, cleanModule, cleanModules, fits, gridPoint, innerWires, isOwn, newId, unitKey, withCount, withPart, withPlace, withoutPart } from "../src/own.ts";
import { stepsOf } from "../src/record.ts";
import { benchOf, circuitOf, readSetup, setupOf } from "../src/setup.ts";

const content = new URL("../content/", import.meta.url), json = (path) => JSON.parse(readFileSync(new URL(path, content), "utf8"));
const done = (text) => console.log("ok      " + text);
const copy = (value) => JSON.parse(JSON.stringify(value));
const switches = { title: "Switch", base: "S", max: 8, start: 0, side: 0, unit: { model: "SWITCH", outputs: ["Y"] } };
const leds = { title: "LED", base: "L", max: 8, start: 0, side: 2, unit: { model: "LED", inputs: { A: 0 } } };
const clock = { title: "Clock", base: "CLK", max: 1, start: -1, side: 0, unit: { model: "CLOCK", outputs: ["Y"] } };
const chips = chipParts(readdirSync(new URL("catalog/definitions/", content)).map((f) => json("catalog/definitions/" + f)));
const nand = chips.find((p) => p.chip === "7400"), empty = { id: "own_test1", name: "Test", level: "own", groups: [] };
const refs = (def) => def.groups.map((g) => g.units.map((u) => u.ref).join());

{
  assert.ok(nand && nand.max === 4 && !/^\d/.test(nand.title));
  assert.equal(new Set(chips.map((p) => unitKey(p.unit))).size, chips.length);
  assert.ok(chips.length > 20 && chips.every((p) => p.base && p.chip));
  done("palette: every chip of the catalog once");
}
{
  let def = withPart(withPart(withPart(empty, switches, 2), nand, 4), leds, 1);
  const [s, n, l] = computeLayout(def).groups;
  assert.ok(s.x < n.x && n.x < l.x);
  assert.ok(def.groups.every((_, i) => fits(def, i)));
  def = withPart(def, switches, 2);
  assert.deepEqual(refs(def), ["S0,S1", "NA1,NA2,NA3,NA4".replaceAll("NA", nand.base), "L0", "S2,S3"]);
  def = withoutPart(def, 0);
  def = withCount(def, 2, switches, 4);
  assert.deepEqual(refs(def)[2], "S2,S3,S0,S1", "numbers that became free are used again, names in use stay");
  assert.equal(withCount(def, 0, nand, 9).groups[0].units.length, 4);
  assert.equal(withCount(def, 0, nand, 2).groups[0].title, "2 × " + nand.title);
  assert.equal(fits(withPlace(def, 0, def.groups[1].at), 0), false);
  for (let i = 0; i < 30; i++) def = withPart(def, nand, 4);
  assert.ok(def.groups.every((_, i) => fits(def, i)), "parts never cover each other");
  assert.deepEqual(gridPoint(-50, 49), [0, 0]);
  const clocked = withPart(withPart(empty, clock), clock);
  assert.deepEqual(refs(clocked), ["CLK", "CLK2"]);
  assert.deepEqual(busSources(clocked), { "CLK.Y": "CLK" });
  assert.equal(withoutPart({ ...clocked, bus: { "CLK.Y": "CLK" } }, 0).bus, undefined);
  done("parts get names and free places, and keep both");
}
{
  const good = withPart(withPart({ ...empty, purpose: "p" }, switches, 2), leds, 2), wires = [["S0.Y", "L0.A"], ["S1.Y", "BUS.B0"]];
  assert.deepEqual(cleanModule(copy({ ...good, wires, bus: { "S0.Y": "B1" }, evil: 1 })), { ...good, wires, bus: { "S0.Y": "B1" } });
  const group = (units, at = [0, 0]) => ({ ...empty, groups: [{ title: "x", at, units }] });
  for (const [what, bad] of Object.entries({
    "an id of the catalog": { ...good, id: "mainboard" }, "a path as id": { ...good, id: "own_../../x" }, "no groups": { ...good, groups: 1 },
    "no place": group([{ ref: "A", model: "LED" }], null), "a place far away": group([{ ref: "A", model: "LED" }], [0, 1e9]), "a broken place": group([{ ref: "A", model: "LED" }], [0.5, 0]),
    "a name twice": group([{ ref: "A", model: "LED" }, { ref: "A", model: "LED" }]), "the bus as name": group([{ ref: "BUS", model: "LED" }]), "a name of the prototype": group([{ ref: "constructor", model: "LED" }]),
    "a huge range": group([{ ref: "A", model: "LED", inputs: { "A[0:9999]": 0 } }]), "a pin twice": group([{ ref: "A", model: "NOT", inputs: { A: 0 }, outputs: ["A"] }]),
    "a level that is none": group([{ ref: "A", model: "LED", inputs: { A: "<b>" } }]), "a model that is none": group([{ ref: "A", model: "../x" }]), "a pin with a dot": group([{ ref: "A", model: "LED", inputs: { "B.C": 0 } }]),
    "too many units": group(Array.from({ length: 400 }, (_, i) => ({ ref: "A" + i, model: "LED" }))), nothing: null,
  })) assert.equal(cleanModule(copy(bad)), null, what);
  assert.deepEqual(cleanModule({ ...good, wires: [["S0.Y", "L9.A"], ["S0.Y"], "x", ["S0.Y", "L0.A"]], bus: { "X.Y": "CLK", "S0.Y": "NONE" } }), { ...good, wires: [["S0.Y", "L0.A"]] });
  assert.equal(cleanModules([good, good, null]).length, 1);
  assert.ok(isOwn(newId()) && !isOwn("M01"));
  done("boards from outside: only the known form is accepted");
}
{
  const def = withPart(withPart(empty, switches, 1), leds, 1), setup = { boards: [{ ref: "P", module: def.id }], modules: [def, { ...def, id: "own_unused" }], wires: [["P.S0.Y", "P.L0.A"]] };
  const { setup: read, dropped } = readSetup(copy(setup)), layoutOf = (id) => computeLayout(read.modules.find((m) => m.id === id));
  assert.deepEqual(dropped, []);
  const bench = benchOf(read, layoutOf), stored = copy(setupOf(bench, {}, { x: 0, y: 0, k: 1 }));
  assert.deepEqual(stored.modules, [def], "only boards in use travel along");
  assert.deepEqual(copy(benchOf(readSetup(copy(stored)).setup, layoutOf).boards), copy(bench.boards));
  assert.equal(circuitOf(bench).modules, undefined);
  assert.deepEqual(readSetup({ ...copy(setup), modules: [{ id: "x" }] }).dropped, ["modules"]);
  assert.deepEqual(innerWires([["P.S0.Y", "P.L0.A"], ["P.S0.Y", "Q.A"], ["BUS.CLK", "P.L0.A"], ["BUS.CLK", "BUS.B0"]], "P"), [["S0.Y", "L0.A"], ["BUS.CLK", "L0.A"]]);
  const flat = computeLayout({ ...def, strip: false }), full = computeLayout(def);
  assert.ok(Object.keys(flat.bus).length === 0 && flat.h < full.h && flat.w < full.w);
  assert.ok(computeLayout(empty).w > 0);
  done("an own board travels inside the setup");
}
{
  const button = (ref) => ref === "P.T1", steps = (...actions) => stepsOf(actions, button);
  assert.deepEqual(steps({ set: { a: 1 } }, { set: { b: 1 } }, { half: 4 }), [{ set: { a: 1, b: 1 }, clock: 2 }]);
  assert.deepEqual(steps({ set: { "P.T1": 1 } }, { set: { "P.T1": 0 } }, { half: 1 }), [{ press: "P.T1", clock: 1 }]);
  assert.deepEqual(steps({ half: 2 }, { set: { a: 0 } }, { half: 2 }), [{ clock: 1 }, { set: { a: 0 }, clock: 1 }]);
  assert.deepEqual(steps({ set: { "P.T1": 1 } }, { half: 2 }, { set: { "P.T1": 0 } }), [{ set: { "P.T1": 1 }, clock: 1 }, { set: { "P.T1": 0 } }]);
  assert.deepEqual(steps({ press: "P.T1" }, { press: "P.T1" }, { wait: 2 }), [{ press: "P.T1" }, { press: "P.T1", wait: 2 }]);
  assert.deepEqual(steps({ restart: 1 }), []);
  done("actions on the bench become test steps");
}
{
  const bench = { boards: [{ ref: "P", module: "own_a1b2" }], modules: [{}], wires: [["a", "b"]], steps: [{}], editor: { positions: {}, view: { x: 1 }, inputs: { a: 1 } }, savepoints: [{ name: "s", id: "AAAABBBBCCCC", data: "", step: 0 }], title: "old" };
  const code = newCode([]), entry = entryOf(bench, { title: " Ämpel: Größe! ", description: "", author: "", listed: false, code });
  assert.match(code, /^[2-9A-HJ-NP-Z]{8}$/);
  assert.equal(entry.name, "aempel-groesse-" + code.toLowerCase());
  assert.equal(entry.listed, false);
  assert.ok(!("author" in entry) && !entry.editor.view && !entry.editor.inputs);
  assert.equal(entry.savepoints[0].id, code + "CCCC");
  assert.equal(entryName({ title: "电路", code }), "circuit-" + code.toLowerCase());
  const address = new URL(uploadAddress(entry));
  assert.equal(address.hostname, "github.com");
  assert.deepEqual(JSON.parse(address.searchParams.get("value")), copy(entry));
  assert.equal(uploadAddress({ ...entry, description: "x".repeat(8000) }), null);
  done("a bench becomes an entry of the library");
}
{
  const files = readdirSync(new URL("library/", content)).filter((f) => f.endsWith(".json"));
  for (const file of files) {
    const entry = json("library/" + file), { setup, dropped } = readSetup(copy(entry));
    assert.deepEqual(dropped, [], file);
    assert.deepEqual(setup.modules || [], entry.modules || [], file + ": boards in the form that Nandyard writes");
    assert.ok(JSON.stringify(entry).length < 300_000, file + " is too large");
    const own = new Map((setup.modules || []).map((def) => [def.id, computeLayout(def)]));
    const bench = benchOf(setup, (id) => own.get(id) || computeLayout(json(`catalog/definitions/${id}.json`)));
    for (const def of setup.modules || []) assert.ok(def.groups.every((_, i) => fits(def, i)), file + ": parts cover each other");
    for (const text of [entry.title, entry.author, entry.description]) assert.ok(text === undefined || (typeof text === "string" && text.length <= 300), file);
    assert.ok(bench.wires.length, file);
  }
  done("user library: " + files.length + " entries have the right form");
}
