// Tests of the limits for data from links and files.
//   node --experimental-strip-types tests/untrusted.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const { MAX_RANGE, expand, isPinName, setupProblem, withoutMalformed } = await import("../src/names.ts");
const { deflate, fromBase64Url, inflate, sha256, toBase64Url } = await import("../src/packing.ts");

assert.deepEqual(expand("H.Q[2:0]"), ["H.Q2", "H.Q1", "H.Q0"]);
assert.deepEqual(expand("H.FF[1:2].D"), ["H.FF1.D", "H.FF2.D"]);
assert.equal(expand(`A[0:${MAX_RANGE - 1}]`).length, MAX_RANGE);
for (const name of [`A[0:${MAX_RANGE}]`, "A[0:99999999999]", "A[99999999999:0]", `A[0:${"9".repeat(400)}]`]) {
  assert.throws(() => expand(name), RangeError, name);
  assert.ok(!isPinName(name), name);
}
for (const name of ["", "A B", "<img>", 'A"', "A[0:1][0:1]", "A".repeat(101), 5, null]) assert.ok(!isPinName(name), String(name));

const boards = [{ ref: "H", module: "mainboard" }];
assert.equal(setupProblem({ boards, wires: [["H.S0.Y", "H.L0.A"]] }), null);
assert.equal(setupProblem({ boards, steps: [{ expect: { "H.L[0:999]": 1 } }] }), "H.L[0:999]");
assert.equal(setupProblem({ boards, programs: [{ steps: [{ set: { "a b": 1 } }] }] }), "a b");
assert.equal(setupProblem({ boards, wires: 7 }), "");
assert.equal(setupProblem({ boards, wires: Array(200).fill(["H.A[0:63]", "H.B[0:63]"]) }), "");
assert.equal(setupProblem({ boards: Array(1000).fill(boards[0]) }), "");

// Optional parts in a wrong form are left out, the circuit stays.
for (const [part, value] of Object.entries({
  name: 5, params: { "H.S0": 1 }, steps: [null], programs: [{}], checkpoints: ["1"], sources: [{ text: 1 }], layout: [null], editor: "x",
  target: { inputs: [], outputs: [], rows: [null] }, savepoints: [{ name: "a", data: "", step: 1, off: 3 }], breadboard: { via: { "A>B": [["1", 2]] } },
})) {
  const { setup, dropped } = withoutMalformed({ boards, [part]: value });
  assert.deepEqual([setup, dropped], [{ boards }, [part]], part);
}
const whole = { boards, name: "a", steps: [{ clock: 1, expect: { "H.L0": 1 } }], target: { inputs: ["H.S0"], outputs: ["H.L0.A"], rows: [[0], [1]] },
  savepoints: [{ name: "a", data: "{}", step: 0, off: [["H.S0.Y", "H.L0.A"]], actions: [{ half: 1 }] }], breadboard: { across: 2, order: [1, 0], via: { "A>B": [[1, 2]] } },
  editor: { positions: { H: [0, 0] }, wires: [], view: { x: 0, y: 0, k: 1 } } };
assert.equal(withoutMalformed(whole).setup, whole);
for (const nothing of [null, 5, "x", []]) assert.equal(withoutMalformed(nothing).setup, nothing);

// Every setup of the catalog stays within the limits and is complete.
const setups = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "content", "catalog", "setups");
for (const file of fs.readdirSync(setups)) {
  const setup = JSON.parse(fs.readFileSync(path.join(setups, file), "utf8"));
  assert.equal(setupProblem(setup), null, file);
  assert.deepEqual(withoutMalformed(setup).dropped, [], file);
}

// Text from outside stays text in the drawings.
const { drawBench } = await import("../src/print/bench.ts");
const def = JSON.parse(fs.readFileSync(path.join(setups, "..", "definitions", "mainboard.json"), "utf8"));
const evil = `"><img src=x onerror=alert(1)>&`;
const drawing = drawBench({ boards, wires: [] }, { mainboard: { ...def, name: evil } });
assert.ok(!drawing.includes("<img") && drawing.includes("&quot;&gt;&lt;img src=x onerror=alert(1)&gt;&amp;"));

const pack = (size) => new Uint8Array(zlib.deflateRawSync(Buffer.alloc(size)));
assert.equal((await inflate(pack(1000))).length, 1000);
await assert.rejects(inflate(pack(50_000_000)), /too large/);
await assert.rejects(inflate(new Uint8Array([255, 255, 255])));
// Long links: every byte arrives, and the hash of our own equals the one of the browser.
const long = Uint8Array.from({ length: 300_000 }, (_, i) => (i * i) & 255);
assert.deepEqual(await inflate(fromBase64Url(toBase64Url(await deflate(long)))), long);
for (const length of [0, 1, 55, 56, 63, 64, 119, 1000]) assert.deepEqual(await sha256(long.slice(0, length), true), await sha256(long.slice(0, length), false), "sha256 of " + length);
console.log("limits for untrusted data: all OK");
