// Tests of small parts of the page that work without a browser: tabs by keyboard, and flags that are only touched when they change.
//   node --experimental-strip-types tests/page.test.mjs
import assert from "node:assert/strict";
import { Changes, Marks } from "../src/marks.ts";
import { nextTab } from "../src/tabs.ts";

assert.deepEqual(["ArrowRight", "ArrowLeft", "Home", "End", "a", "ArrowUp"].map((key) => nextTab(key, 1, 4)), [2, 0, 0, 3, -1, -1]);
assert.deepEqual([nextTab("ArrowRight", 3, 4), nextTab("ArrowLeft", 0, 4), nextTab("ArrowRight", 0, 1)], [0, 3, 0]);
// from right to left the next tab lies to the left
assert.deepEqual(["ArrowRight", "ArrowLeft", "Home", "End"].map((key) => nextTab(key, 1, 4, true)), [0, 2, 0, 3]);
assert.equal(nextTab("End", 0, 0), -1);

/** An element that notes what is done to its class list. */
const element = () => { const log = []; return { log, classList: { toggle: (name, on) => log.push((on ? "+" : "-") + name) } }; };
{
  const marks = new Marks("high", "selected", "hint"), a = element(), b = element();
  assert.deepEqual([marks.set(a, false, false, false), a.log], [false, []]);
  assert.deepEqual([marks.set(a, true, false, true), a.log], [true, ["+high", "+hint"]]);
  assert.deepEqual([marks.set(a, true, false, true), a.log.length], [false, 2]);
  marks.set(a, false, true, true); marks.set(b, true, false, false);
  assert.deepEqual([a.log.slice(2), b.log], [["-high", "+selected"], ["+high"]]);
}
{
  const changes = new Changes(), a = {}, b = {};
  assert.deepEqual([undefined, undefined, { Y: 1 }, { Y: 1 }, { Y: 0 }, undefined].map((value) => changes.differs(a, value)), [true, false, true, false, true, true]);
  assert.ok(changes.differs(b, { Y: 0 }));
}
console.log("parts of the page: all OK");
