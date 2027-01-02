// Tests of the connection to the simulation engine, with a worker of its own that answers when the test says so.
//   node --experimental-strip-types tests/engine.test.mjs
import assert from "node:assert/strict";
import { Engine, opened } from "../src/engine.ts";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
/** An engine whose worker collects the commands; `answer` replies to the oldest one, or to the one with this index. */
function setUp() {
  const port = { got: [], onmessage: null, onerror: null, postMessage(m) { this.got.push(m); } }, log = [];
  let created = 0;
  const engine = new Engine(() => { created++; return port; });
  engine.onReady = () => log.push("ready");
  engine.onSend = (c) => log.push("> " + c.t);
  engine.onAnswer = (m) => log.push("< " + (m.kind ?? m.t) + (m.text ? " " + m.text : ""));
  engine.onIdle = () => log.push("idle");
  return {
    engine, port, log, created: () => created,
    ready: async () => { port.onmessage({ data: { t: "ready" } }); await tick(); },
    answer: async (extra = {}, index = 0) => {
      const [m] = port.got.splice(index, 1);
      port.onmessage({ data: { t: "state", kind: m.t, seq: m.seq, json: JSON.stringify({ levels: {}, n: m.seq }), ...extra } });
      await tick();
      return m;
    },
  };
}

{ // no worker before the first command; what comes before the engine is ready runs in its order
  const { engine, port, log, created, ready, answer } = setUp();
  assert.equal(created(), 0);
  engine.tell({ t: "modules", defs: {} });
  assert.deepEqual([created(), port.got.length, engine.pending], [1, 1, 0]);
  await answer({ t: "done" });
  engine.send({ t: "load", setup: {} });
  const step = engine.ask({ t: "step", step: {} });
  assert.deepEqual([port.got.length, engine.pending, engine.holds("load"), engine.holds("clear")], [0, 2, true, false]);
  await ready();
  assert.deepEqual([created(), port.got.map((m) => m.t), engine.pending, log], [1, ["load", "step"], 2, ["ready", "> load", "> step"]]);
  await answer(); await answer({ step: "result" });
  assert.deepEqual([(await step).step, (await step).state.levels, "json" in await step], ["result", {}, false]);
  assert.deepEqual([engine.pending, log.slice(3)], [0, ["< load", "< step", "idle"]]);
}

{ // every question gets its own answer, even if another one comes first
  const { engine, ready, answer } = setUp();
  engine.send({ t: "clear" }); await ready(); await answer();
  const first = engine.ask({ t: "verify", setup: {} }), second = engine.ask({ t: "snapshot" }), third = engine.ask({ t: "clock" });
  assert.ok(engine.busy);
  await answer({ t: "snapshot", data: "x" }, 1);
  await answer({}, 1);
  await answer({ t: "verified", result: "all" });
  assert.deepEqual([(await first).result, (await second).data, (await third).kind], ["all", "x", "clock"]);
  assert.ok(!engine.busy);
}

{ // a fresh start drops the setups before it, and whoever waits for one of them gets the answer to the start
  const { engine, port, ready, answer } = setUp();
  const load = engine.ask({ t: "load", setup: {} });
  engine.send({ t: "set", ref: "H.S0", value: 1 }); engine.send({ t: "clear" }); engine.send({ t: "load", setup: {} });
  assert.equal(engine.pending, 2);
  await ready();
  assert.deepEqual(port.got.map((m) => m.t), ["clear", "load"]);
  await answer();
  assert.equal((await load).kind, "clear");
  // but not the steps that somebody waits for
  const other = setUp();
  other.engine.send({ t: "load", setup: {} }); other.engine.send({ t: "step", step: {} }); other.engine.send({ t: "clear" });
  await other.ready();
  assert.deepEqual(other.port.got.map((m) => m.t), ["load", "step", "clear"]);
}

{ // a command that fails reports the problem until the next state; the others go on
  const { engine, log, ready, answer } = setUp();
  engine.send({ t: "clear" }); await ready(); await answer();
  const bad = engine.ask({ t: "restore", data: "?" }), good = engine.ask({ t: "clock" });
  bad.catch(() => {});
  await answer({ t: "error", text: "no" });
  await assert.rejects(bad, /^Error: no$/);
  assert.deepEqual(engine.problem, { text: "no", lost: false });
  await answer(); await good;
  assert.equal(engine.problem, null);
  assert.deepEqual(log.slice(-3), ["< error no", "< clock", "idle"]);
}

{ // the engine does not start, or its worker breaks down: nobody waits for ever, and later commands fail at once
  for (const end of ["start", "crash"]) {
    const { engine, port, ready } = setUp();
    if (end === "crash") { engine.send({ t: "clear" }); await ready(); }
    const waits = [engine.ask({ t: "clock" }), engine.ask({ t: "snapshot" })];
    engine.tell({ t: "logLevel", level: "info" });
    const ends = Promise.allSettled(waits);
    if (end === "start") port.onmessage({ data: { t: "error", text: "no wasm" } }); else port.onerror({ message: "no wasm" });
    assert.deepEqual((await ends).map((e) => e.reason.message), ["no wasm", "no wasm"], end);
    await tick();
    assert.deepEqual([engine.problem, engine.ready, engine.pending], [{ text: "no wasm", lost: true }, false, 0], end);
    await assert.rejects(engine.ask({ t: "clock" }), /no wasm/);
    engine.send({ t: "clock" });
  }
}
// an answer that is complete stays as it is
const whole = { t: "state", kind: "clock", state: { levels: {} } };
assert.equal(opened(whole), whole);
console.log("connection to the engine: all OK");
