// Tests of the way from a setup to a bench and back, of links, and of undo.
//   node --experimental-strip-types tests/setup.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { computeLayout, wirePairs } from "../src/layout.ts";
import { SetupError, benchOf, circuitOf, fingerprint, hasWork, hiddenIn, inputPositions, linkSetup, readSetup, setupOf, suppliedWires, viewOf, wireColor } from "../src/setup.ts";
import { readLink, writeLink } from "../src/link.ts";
import { History } from "../src/history.ts";

const catalog = new URL("../content/catalog/", import.meta.url), json = (path) => JSON.parse(readFileSync(new URL(path, catalog), "utf8"));
const layouts = {}, layoutOf = (id) => (layouts[id] ??= computeLayout(json(`definitions/${id}.json`)));
const copy = (value) => JSON.parse(JSON.stringify(value));
const load = (data) => benchOf(readSetup(copy(data)).setup, layoutOf);
const view = { x: 1, y: 2, k: 0.5 };
const store = (bench, inputs = {}) => copy(setupOf(bench, inputs, view));

{ // every example opens and comes back from the browser storage as it was
  const names = readdirSync(new URL("setups/", catalog)).filter((f) => f.endsWith(".json"));
  for (const name of names) {
    const example = json("setups/" + name), bench = load(example), stored = store(bench);
    assert.deepEqual(load(stored), bench, name);
    assert.deepEqual(store(load(stored)), stored, name);
    assert.deepEqual(stored.wires, (example.wires || []).flatMap(wirePairs), name);
    assert.equal(fingerprint(stored), fingerprint(store(load(stored))), name);
  }
  console.log("examples opened and stored:", names.length);
}

{ // a board that brings its wires along is the same circuit as the example made of it, or a part of one with several boards
  const supplied = readdirSync(new URL("definitions/", catalog)).map((f) => json("definitions/" + f)).filter((def) => def.wires);
  const examples = readdirSync(new URL("setups/", catalog)).map((f) => json("setups/" + f));
  for (const def of supplied) {
    const example = examples.find((e) => e.boards.length === 1 && e.boards[0].module === def.id) || examples.find((e) => e.boards.some((b) => b.module === def.id));
    assert.ok(example, def.id + " has an example");
    const { ref } = example.boards.find((b) => b.module === def.id), others = example.boards.filter((b) => b.ref !== ref).map((b) => b.ref + ".");
    const inside = example.wires.flatMap(wirePairs).filter((pair) => !pair.some((pin) => others.some((other) => pin.startsWith(other))));
    assert.deepEqual(suppliedWires(def, ref), inside, def.id);
  }
  assert.ok(supplied.length >= 6);
}

const main = { boards: [{ ref: "H", module: "mainboard" }, { ref: "M", module: "M06" }], wires: [["H.S[0:1].Y", "BUS.B[0:1]"], ["H.S2.Y", "H.L0.A"], ["BUS.B3", "BUS.B4"]] };
{ // names of vectors become single wires of one colour, the others get a colour of their own each
  const { wires, boards, keys } = load(main);
  assert.deepEqual(wires.map((w) => [w.a.pin, w.b.pin]), [["H.S0.Y", "BUS.B0"], ["H.S1.Y", "BUS.B1"], ["H.S2.Y", "H.L0.A"], ["BUS.B3", "BUS.B4"]]);
  assert.deepEqual(wires.map((w) => w.color), [wireColor(0), wireColor(0), wireColor(2), wireColor(3)]);
  // an end on the bus is drawn on the board at the other end, or on the first one
  assert.deepEqual(wires.map((w) => w.b.board), ["H", "H", "H", "H"]);
  assert.ok(boards[1].x > layoutOf("mainboard").w);
  assert.equal(keys["H.S0"], "1");
}

{ // what only the editor section carries: disabled wires in their place, support points, colours, hidden boards, keys
  const bench = load(main);
  bench.wires[1].disabled = true; bench.wires[2].via = [{ x: 5, y: 6 }]; bench.wires[2].color = "#123456";
  bench.boards[1].hidden = true; bench.boards[1].x = 77; bench.keys["H.S0"] = "";
  const stored = store(bench, { "H.S1": 1 });
  assert.deepEqual(stored.wires.length, 3);
  assert.deepEqual(load(stored), bench);
  assert.deepEqual(stored.editor.inputs, { "H.S1": 1 });
  assert.deepEqual(viewOf(stored), view);
  assert.deepEqual(circuitOf(bench).wires, stored.wires);
  // the wire with a hidden fault is missing for the engine only
  assert.deepEqual(circuitOf(bench, bench.wires[0]).wires, stored.wires.slice(1));
  // an editor section that does not fit the wires is not used for them
  const other = { ...stored, wires: stored.wires.slice(1) };
  assert.deepEqual(load(other).wires.filter((w) => !w.disabled).map((w) => w.via), [undefined, undefined]);
}

{ // data from outside: what cannot be used is refused with a message, what is merely odd is left out
  const problem = (data) => { try { load(data); return null; } catch (error) { assert.ok(error instanceof SetupError, String(error)); return [error.key, ...error.values]; } };
  assert.deepEqual(problem(null), ["import.noSetup"]);
  assert.deepEqual(problem({}), ["import.noSetup"]);
  for (const ref of ["BUS", "a b", "toString", 5]) assert.deepEqual(problem({ boards: [{ ref, module: "mainboard" }] }), ["import.badBoardName", String(ref)]);
  assert.deepEqual(problem({ boards: [main.boards[0], main.boards[0]] }), ["import.badBoardName", "H"]);
  assert.deepEqual(problem({ boards: main.boards, wires: [["H.S0.Y", "H.L0.A"], ["H.S0.Y", 5]] }), ["import.badWire", 2]);
  assert.deepEqual(problem({ boards: main.boards, wires: [["H.A[0:99999999999]", "H.L0.A"]] }), ["import.badPin", "H.A[0:99999999999]"]);
  assert.deepEqual(problem({ boards: main.boards, wires: 7 }), ["import.tooLarge"]);
  const { boards } = main, wires = [["H.S0.Y", "H.L0.A"]];
  const plain = load({ boards, wires });
  for (const editor of [
    { wires: [{ boards: ["H", "X"], color: "red" }] }, { wires: [{}] }, { disabledWires: [{ index: 0, pins: ["a b", 1], boards: [] }] },
    { positions: {} }, { hidden: 5 }, { keys: { "H.S0": "<img>" } }, { view: { x: 0, y: 0, k: 99 } },
  ]) { assert.deepEqual(load({ boards, wires, editor }), plain, JSON.stringify(editor)); assert.equal(viewOf({ boards, editor }), null); }
  assert.deepEqual(load({ boards, wires, editor: { wires: [{ boards: ["H", "H"], color: "#fff", via: [["x", 1]] }] } }).wires[0], { ...plain.wires[0], color: "#fff" });
}

{ // a mainboard that no wire touches is hidden, but only if the setup was never on a bench
  const boards = main.boards, wires = [["M.M06.Z1.CLK", "BUS.CLK"]];
  assert.deepEqual([...hiddenIn({ boards, wires })], ["H"]);
  assert.deepEqual([...hiddenIn({ boards, wires: [], solution: wires })], ["H"]);
  assert.deepEqual([...hiddenIn({ boards, wires: [] })], []);
  assert.deepEqual([...hiddenIn({ boards, wires, editor: {} })], []);
}

{ // positions of inputs: switches that are on, and analogue inputs always
  const units = [["H.S0", { model: "SWITCH" }], ["H.S1", { model: "SWITCH" }], ["M.DA", { model: "DAC_COMPARATOR" }], ["H.B0", { model: "BUTTON" }]];
  assert.deepEqual(inputPositions(units, { units: { "H.S0": { Y: 1 }, "H.S1": { Y: 0 }, "M.DA": { input: 0 }, "H.B0": { Y: 1 } } }), { "H.S0": 1, "M.DA": 0 });
  assert.deepEqual(inputPositions(units, null), {});
}

{ // links: with and without compression, as an exercise, and to a saved state
  const stored = store(load(main));
  stored.savepoints = [{ name: "a", data: "{}", step: 0 }];
  assert.ok(hasWork(stored));
  assert.ok(!hasWork({ boards: [main.boards[0]], wires: [] }));
  const plain = linkSetup(copy(stored));
  assert.equal(plain.savepoints, undefined);
  assert.equal(plain.editor.view, undefined);
  for (const compress of [true, false]) {
    const text = await writeLink(plain, compress);
    assert.match(text, compress ? /^#z=[\w-]+$/ : /^#j=[\w-]+$/);
    assert.deepEqual(await readLink(text), plain);
  }
  const task = linkSetup(copy(stored), true);
  assert.deepEqual([task.wires, task.task, task.solution, task.editor.wires], [[], true, stored.wires, []]);
  // an exercise without wires keeps the solution it has
  assert.deepEqual(linkSetup(copy(task), true).solution, stored.wires);
  const state = linkSetup(copy(stored), false, stored.savepoints[0]);
  assert.deepEqual([state.savepoints, state.atSavepoint], [stored.savepoints, true]);
  for (const none of ["", "#", "#new", "#K7M2-Q9XD", "#x=abc"]) assert.equal(await readLink(none), null);
  await assert.rejects(readLink("#z=AAAA"));
  // the form of links that are already out in the world
  assert.deepEqual(await readLink("#j=" + Buffer.from(JSON.stringify(main)).toString("base64url")), main);
}

{ // undo and redo, also when called faster than a state loads
  let state = "0", changes = 0;
  const shown = [], history = new History(() => state, async (entry) => { await new Promise((r) => setTimeout(r, 2)); state = entry; shown.push(entry); }, () => changes++);
  for (const next of ["1", "2", "3"]) { history.remember(); state = next; }
  assert.deepEqual([history.canUndo, history.canRedo], [true, false]);
  await Promise.all([history.undo(), history.undo(), history.redo()]);
  assert.deepEqual([shown, state], [["2", "1", "2"], "2"]);
  await history.undo(); history.remember(); state = "4";
  assert.deepEqual([history.canRedo, changes > 0], [false, true]);
  await history.redo();
  assert.equal(state, "4");
  await history.undo(); assert.equal(state, "1");
  for (let i = 0; i < 100; i++) history.remember(String(i));
  let count = 0;
  while (history.canUndo) { await history.undo(); count++; }
  assert.deepEqual([count, state], [80, "20"]);
  // a state that does not load does not block the others
  const broken = new History(() => "now", async (entry) => { if (entry === "bad") throw new Error("bad"); shown.push(entry); });
  broken.remember("good"); broken.remember("bad");
  await assert.rejects(broken.undo());
  await broken.undo();
  assert.equal(shown.at(-1), "good");
}
console.log("setups, links and undo: all OK");
