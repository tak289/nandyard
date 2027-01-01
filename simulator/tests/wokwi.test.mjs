// Tests of the export for the Wokwi simulator: every example must arrive there with the same connections.
//   node --experimental-strip-types tests/wokwi.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const content = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "content");
const { planBreadboard } = await import("../src/bb/plan.ts");
const { SHAPE, railHole, wokwiProject } = await import("../src/bb/wokwi.ts");
const { hasChip, pinNames, wokwiChip } = await import("../src/bb/wokwi-chips.ts");
const { crc32, zip } = await import("../src/zip.ts");
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const chips = readJson(path.join(content, "parts", "chips.json")), defs = {};
for (const f of fs.readdirSync(path.join(content, "catalog", "definitions"))) { const d = readJson(path.join(content, "catalog", "definitions", f)); defs[d.id] = d; }
const inputOf = (a) => ({ boards: a.boards, wires: a.wires || [], params: a.params });
const setups = path.join(content, "catalog", "setups");

/** Connects names with each other; find gives the same answer for all that are connected. */
function unionFind() {
  const parent = new Map();
  const find = (x) => { while (parent.has(x) && parent.get(x) !== x) x = parent.get(x); return x; };
  return { find, join: (a, b) => { const p = find(a), q = find(b); if (p !== q) parent.set(p, q); } };
}
const HOLE = /^bb(\d+):(?:([1-9]|[1-5]\d|6[0-3])(?:t\.[a-e]|b\.[f-j])|[tb][pn]\.([1-9]|[1-4]\d|50))$/;
/** All holes of a strip or rail are one contact. */
const contact = (name) => (HOLE.test(name) ? name.replace(/\.\w+$/, "") : name);

/** The pins of a part in Wokwi, in the order of the pins in the plan. */
const PINS = { led: ["A", "C"], switch: ["1", "2", "3"], button: ["2.l", "1.l"], display: ["A", "B", "C", "D", "E", "F", "G", "COM.1"], buzzer: ["2", "1"] };

let examples = 0, pins = 0;
for (const f of fs.readdirSync(setups).sort()) {
  const a = readJson(path.join(setups, f)), where = f + ": ";
  if (!(a.wires || []).length) continue;
  const project = wokwiProject(inputOf(a), defs, chips), plan = planBreadboard(inputOf(a), defs, chips, SHAPE);
  assert.deepEqual(wokwiProject(inputOf(a), defs, chips).files, project.files, where + "the export must be deterministic");
  const diagram = JSON.parse(project.files["diagram.json"]), ids = new Map(diagram.parts.map((part) => [part.id, part]));
  assert.equal(ids.size, diagram.parts.length, where + "part names must be unique");
  assert.ok(!/NaN|undefined|null|Infinity/.test(project.files["diagram.json"]), where + "invalid content");
  for (const part of diagram.parts) if (part.type.startsWith("chip-")) for (const end of [".chip.json", ".chip.c"]) assert.ok(project.files[part.type.slice(5) + end], where + part.type + end + " is missing");

  // Every end of a wire is a hole that exists or a pin of a part, and no hole is used twice.
  const nets = unionFind(), holes = new Set();
  for (const [from, to, , route] of diagram.connections) {
    for (const end of [from, to]) {
      if (!HOLE.test(end)) { assert.ok(ids.has(end.split(":")[0]) && !end.startsWith("bb"), where + "unknown end " + end); continue; }
      assert.ok(!holes.has(end), where + "hole used twice: " + end);
      holes.add(end);
    }
    if (route[0] === "$bb") assert.ok(HOLE.test(to), where + "a plugged pin needs a hole: " + from);
    nets.join(contact(from), contact(to));
  }
  // A resistor is no connection, and the two legs of a button contact are one.
  for (const part of diagram.parts) if (part.type === "wokwi-pushbutton-6mm") { nets.join(part.id + ":1.l", part.id + ":1.r"); nets.join(part.id + ":2.l", part.id + ":2.r"); }

  // The pins of the plan that are on one net must be connected in Wokwi, and no others.
  const netOf = new Map(), rootOf = new Map();
  for (const part of plan.parts) {
    const id = part.id.toLowerCase(), names = part.kind === "dip" ? pinNames(chips[part.type] || { units: [] }) : PINS[part.kind];
    if (part.kind === "resistor") continue;
    if (ids.get(id)?.type === "wokwi-text") { assert.ok(project.missing.some((name) => name.includes(part.implements.join(", "))), where + part.id + " is missing without notice"); continue; }
    part.pins.forEach((pin, i) => {
      if (pin.net === null) return;
      const root = nets.find(`${id}:${names[i]}`), net = String(pin.net);
      pins++;
      if (rootOf.has(net)) assert.equal(root, rootOf.get(net), where + `${part.id} pin ${pin.number} is cut off from its net`);
      else { assert.ok(!netOf.has(root), where + `short circuit at ${part.id} pin ${pin.number}`); rootOf.set(net, root); netOf.set(root, net); }
    });
  }
  const supply = { VCC: nets.find("vcc1:VCC"), GND: nets.find("gnd1:GND") };
  assert.notEqual(supply.VCC, supply.GND, where + "short circuit of the supply");
  for (const net in supply) if (rootOf.has(net)) assert.equal(rootOf.get(net), supply[net], where + net + " is not connected");
  // Series resistors and pull-ups: as many as in the plan, each from a strip to a rail.
  const resistors = diagram.parts.filter((part) => part.type === "wokwi-resistor");
  for (const r of resistors) assert.ok(Number(r.attrs.value) >= 100 && Object.values(supply).includes(nets.find(r.id + ":2")) && !Object.values(supply).includes(nets.find(r.id + ":1")), where + r.id);
  const shown = plan.parts.filter((part) => ids.get(part.id.toLowerCase())?.type !== "wokwi-text");
  assert.equal(resistors.length, plan.parts.filter((part) => part.kind === "resistor").length + shown.filter((part) => part.kind === "led" || part.kind === "button").reduce((sum, part) => sum + part.extras.filter((e) => e.kind === "r").length, 0), where + "number of resistors");
  examples++;
}
assert.ok(examples > 5 && pins > 300, "too few examples were compared");

// The supply rails have gaps.
assert.deepEqual([1, 2, 3, 7, 8, 9, 61, 62].map(railHole), [false, false, true, true, false, true, true, false]);

// Switches start as they stand on the bench.
{
  const a = readJson(path.join(setups, "43-majority.json"));
  const values = (levels) => wokwiProject(inputOf(a), defs, chips, levels).parts.filter((part) => part.type === "wokwi-slide-switch").map((part) => part.attrs.value);
  assert.notDeepEqual(values({}), values({ "H.S0": 1 }));
  assert.equal(values({ "H.S0": 1 }).filter((v, i) => v !== values({})[i]).length, 1);
}
// Parameters can come from a link: nothing of them may get into the source text of a chip except numbers and known names.
{
  const bad = '*/ system("x"); /*';
  for (const f of fs.readdirSync(setups).sort()) {
    const a = readJson(path.join(setups, f));
    if (!(a.wires || []).length) continue;
    for (const values of Object.values(a.params || {})) for (const key in values) if (Array.isArray(values[key])) { values[key] = [bad, 1e99, -5, null, 300]; }
    for (const text of Object.values(wokwiProject(inputOf(a), defs, chips).files)) assert.ok(!text.includes("system("), f + ": text of a parameter in the source");
  }
  // No example has a memory, so its chips are made directly.
  for (const type of Object.keys(chips).filter((t) => ["RAM", "ROM"].includes(chips[t].implements))) {
    const made = wokwiChip(type, chips[type], { contents: [bad, 1e99, -5, null, 300] });
    assert.ok(!made.c.includes("system(") && !/NaN|undefined|null,|1e/.test(made.c.split("memory[")[1].split("};")[0]), type + ": text of a parameter in the source");
  }
}
// Chips that Wokwi cannot show are named.
assert.ok(Object.keys(chips).filter((type) => hasChip(chips[type])).length >= 40);

// The archive is read by another program.
{
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const files = { "diagram.json": "{}\n", "größe.txt": "Umlaute: äöü\n", "leer.txt": "" }, dir = fs.mkdtempSync(path.join(os.tmpdir(), "zip-"));
  fs.writeFileSync(path.join(dir, "a.zip"), zip(files, new Date(2027, 0, 2, 3, 4, 6)));
  const read = spawnSync("python3", ["-c", "import sys, zipfile, json\nz = zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(json.dumps([[i.filename, z.read(i).decode(), list(i.date_time)] for i in z.infolist()]))", path.join(dir, "a.zip")], { encoding: "utf8" });
  fs.rmSync(dir, { recursive: true });
  assert.equal(read.status, 0, read.stderr);
  assert.deepEqual(JSON.parse(read.stdout), Object.entries(files).map(([name, text]) => [name, text, [2027, 1, 2, 3, 4, 6]]));
}
console.log(`wokwi: ${examples} examples, ${pins} pins on the right nets`);
