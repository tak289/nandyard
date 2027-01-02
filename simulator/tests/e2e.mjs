// Browser test of Nandyard with Chrome (puppeteer-core).
//   node tests/e2e.mjs [URL]        default: http://127.0.0.1:8080/
//   CHROME=/path/to/chrome selects the browser, SCREENSHOT=/path.png the place of the final screenshot.
import puppeteer from "puppeteer-core";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const chrome = process.env.CHROME || "/usr/bin/google-chrome";
const browser = await puppeteer.launch({ executablePath: chrome, args: ["--no-sandbox"], headless: "new" });
const page = await browser.newPage();
await page.setViewport({ width: 1180, height: 820, hasTouch: true, isMobile: true });
const problems = [], consoleLines = [];
page.on("console", (m) => { consoleLines.push(m.type() + " " + m.text()); if (m.type() === "error") problems.push("console: " + m.text()); });
page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
page.on("response", (r) => { if (r.status() >= 400) problems.push("http " + r.status() + ": " + r.url()); });

let failures = 0;
/** Compares a value with its expectation and prints one line. */
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log((ok ? "ok      " : "FAILED  ") + name + (ok ? "" : "   got " + JSON.stringify(actual) + ", expected " + JSON.stringify(expected)));
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Waits until the engine has answered every command. */
const idle = async () => { await sleep(60); await page.waitForFunction("window.bitbench.pending === 0"); };
const center = (selector) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, selector);
const tap = async (selector) => { const [x, y] = await center(selector); await page.touchscreen.tap(x, y); };
const pin = (key) => `[data-key="${key}"]`;
const click = async (id) => { await page.evaluate((i) => document.getElementById(i).click(), id); await idle(); };
// The code runs with window.bitbench as its scope: current, state, bench, tests, timing, api, panes
const js = (code) => page.evaluate(`with (window.bitbench) { ${code} }`);
/** Loads a circuit of this test. */
const load = async (setup) => { await js(`bench.loadFresh(${JSON.stringify(setup)})`); await idle(); };
const MAIN = { ref: "H", module: "mainboard" };
const HALF_ADDER = { boards: [MAIN], wires: [["H.S0.Y", "H.XA1.A", "H.AA1.A"], ["H.S1.Y", "H.XA1.B", "H.AA1.B"], ["H.XA1.Y", "H.L0.A"], ["H.AA1.Y", "H.L1.A"]] };
const COUNTER = { boards: [MAIN, { ref: "Z", module: "M06" }], wires: [["BUS.CLK", "Z.Z1.CLK"], ["Z.Z1.Q0", "H.L0.A"], ["Z.Z1.Q1", "H.L1.A"], ["Z.Z1.Q2", "H.L2.A"]] };
// 37 test steps, one clock pulse each, of which the setup names nine as checkpoints
const LONG = { ...COUNTER, steps: Array.from({ length: 37 }, (_, i) => ({ clock: 1, expect: { "H.L0": (i + 1) & 1 } })), checkpoints: [1, 4, 8, 12, 16, 20, 24, 28, 31] };
// Nine boards on both sides of a straight bus
const WIDE = { boards: [MAIN, ...["M01", "M02", "M03", "M04", "M05", "M06", "M07", "M08"].map((module, i) => ({ ref: "ABCDEFGI"[i], module }))],
  wires: [["H.S0.Y", "A.NA1.A"]], layout: [["H", null, "A"], ["B", null, "C"], ["D", null, "E"], ["F", null, "G"], ["I", null, null]] };
const READY = "window.bitbench && bitbench.ready && bitbench.state";

await page.goto(url);
// The page stores the bench when it is left; without that the next visit is the first one.
await js("localStorage.clear(); Storage.prototype.setItem = () => {}");
await page.reload();
const t0 = Date.now();
await page.waitForFunction(READY + " && Object.keys(bitbench.state.levels).length > 10", { timeout: 90000 });
console.log("        engine ready after " + (Date.now() - t0) + " ms");

// The first visit: two mini boards with a finished circuit, for which the play button is enough
{
  const count = () => js("state.units['D.Z'].display");
  check("first visit shows two mini boards, wired", await js("[current.boards.map((b) => b.module), current.wires.length]"), [["mini_count", "mini_show"], 7]);
  check("with hanging cables", await js("bench.angled"), false);
  check("its title has no id in front", (await js("document.querySelector('#l-boards .title').textContent")).includes("·"), false);
  check("the play button asks to be pressed", await js("document.getElementById('b-play').classList.contains('invite')"), true);
  await js("document.getElementById('s-speed').value = '20'; document.getElementById('b-play').click()");
  const seen = new Set();
  for (let i = 0; i < 80 && seen.size < 8; i++) { await sleep(25); seen.add(await count()); }
  await js("document.getElementById('b-play').click(); document.getElementById('s-speed').value = '1'"); await idle();
  check("play makes it count from 0 to 7", [...seen].sort(), [0, 1, 2, 3, 4, 5, 6, 7]);
  check("and the invitation is gone", await js("document.getElementById('b-play').classList.contains('invite')"), false);
  await js("bench.addBoard('mini')"); await idle();
  check("another mini board brings its wires along", await js("[current.boards.map((b) => b.ref), current.wires.length]"), [["C", "D", "P"], 17]);
  await js("bench.undo()"); await idle();
  check("undo takes board and wires away", await js("[current.boards.length, current.wires.length]"), [2, 7]);
  await js("bench.setAngled(true)");
  check("the button lays its cables at right angles", await js("[bench.angled, bench.exportBench().cables]"), [true, "angled"]);
  await js("localStorage.removeItem('bitbench.cables'); bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
  check("other benches have right-angled cables", await js("bench.angled"), true);
  await js("bench.addWires([['H.S0.Y', 'H.L0.A']])"); await idle();
  await page.evaluate(() => { location.hash = "#start"; }); await page.waitForFunction("bitbench.current.boards.length === 2"); await idle();
  check("the address #start opens the start example, with the play button asking", await js("[current.meta.name, bench.angled, document.getElementById('b-play').classList.contains('invite')]"), ["60-mini-start", false, true]);
  await js("bench.undo()"); await idle();
  check("undo brings the former bench back", await js("[current.boards[0].ref, current.wires.length, bench.angled]"), ["H", 1, true]);
  await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
}

// Nandyard Creator: a board of one's own, out of parts, with wires, test steps and an entry for the library
{
  const press = async (text) => { // by the text in the language of the page
    await page.evaluate((t) => [...document.querySelectorAll("#p-creator button")].find((b) => b.textContent.trim().startsWith(t)).click(), text); await idle(); };
  const own = "bench.moduleDef(current.boards[0].module)", groups = () => js(`${own}.groups.map((g) => g.units.map((u) => u.ref).join(" "))`);
  await js("bench.loadFresh({ boards: [] })"); await idle();
  await click("b-creator"); await click("creator-new");
  await page.waitForFunction("document.querySelectorAll('#p-creator .palette-part').length > 20");
  for (const text of ["Clock", "D flip-flop", "+", "LED", "+"]) await press(text);
  check("the Creator puts parts on a new board", await groups(), ["CLK", "FF1 FF2", "L0 L1"]);
  await js("bench.undo()"); await idle();
  check("undo takes back the last change of the board", await groups(), ["CLK", "FF1 FF2", "L0"]);
  await js("bench.redo()"); await idle();
  const [x, y] = await center(".part[data-index='2'] .group-title"), before = await js(`${own}.groups[2].at`), zoom = await js("document.querySelector('.part[data-index=\"2\"] .group').getBoundingClientRect().width / 184");
  await page.touchscreen.touchStart(x, y); await page.touchscreen.touchMove(x, y + 60 * zoom); await page.touchscreen.touchMove(x + 3, y + 100 * zoom); await page.touchscreen.touchEnd(); await idle();
  const after = await js(`${own}.groups[2].at`);
  check("a dragged part snaps to the grid", [after[0] - before[0], after[1] - before[1]], [0, 4]);
  await page.evaluate(() => [...document.querySelectorAll("#p-creator .check input")][0].click()); await idle();
  check("a board without the bus strip", await js(`[${own}.strip, document.querySelectorAll("#l-boards .socket").length]`), [false, 0]);
  await js("bench.addWires([['P.CLK.Y', 'P.FF1.CLK'], ['P.FF1.nQ', 'P.FF1.D'], ['P.FF1.nQ', 'P.FF2.CLK'], ['P.FF2.nQ', 'P.FF2.D'], ['P.FF1.Q', 'P.L0.A'], ['P.FF2.Q', 'P.L1.A']])"); await idle();
  await click("creator-keep");
  check("the board is kept with its wires", await js("creator.myBoards().map((b) => [b.groups.length, b.wires.length])"), [[3, 6]]);
  await click("b-tests"); await click("tests-build");
  for (let i = 0; i < 4; i++) { if (i) await click("b-step"); await click("tests-add"); await sleep(150); await idle(); }
  check("what was done becomes test steps", await js("tests.steps().map((s) => [s.clock || 0, s.expect['P.L1'] * 2 + s.expect['P.L0']])"), [[0, 0], [1, 1], [1, 2], [1, 3]]);
  await click("tests-build"); await js("tests.runAll()"); await idle();
  check("and they pass", await js("tests.results.length === 4 && tests.results.every((r) => !r.error && r.checks.every((c) => c.ok))"), true);
  const link = await js("bench.createLink()"), id = await js("current.boards[0].module");
  await js("window.open = (address) => { window.opened = address; }");
  await click("b-submit");
  await page.evaluate(() => { const title = document.getElementById("submit-title"); title.value = "Two bits"; title.dispatchEvent(new Event("input")); document.getElementById("submit-listed").click(); });
  await click("submit-github");
  const address = new URL(await js("window.opened")), entry = JSON.parse(address.searchParams.get("value"));
  check("submitting opens GitHub with the entry", [address.origin + address.pathname.split("/").slice(0, 4).join("/"), address.searchParams.get("filename") === entry.name + ".json", entry.listed, entry.steps.length, entry.modules.length, entry.code.length],
    ["https://github.com/tak289/nandyard/new", true, false, 4, 1, 8]);
  await js("document.querySelectorAll('dialog[open]').forEach((d) => d.close())");
  await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
  await js(`creator.addMine(creator.myBoards()[0])`); await idle();
  check("a kept board comes back with its wires, beside the main board", await js("[current.boards.map((b) => b.ref), current.wires.length]"), [["H", "P"], 6]);
  const other = await browser.newPage();
  await other.goto("about:blank"); await other.goto(link); await other.waitForFunction(READY, { timeout: 90000 });
  check("a link carries the board, its wires and its test steps", await other.evaluate("[bitbench.current.boards[0].module, bitbench.current.wires.length, bitbench.tests.steps().length, bitbench.state.error]"), [id, 6, 4, null]);
  await other.close();
  await page.evaluate(() => localStorage.removeItem("nandyard-boards"));
  await js("panes.show('creator', false); panes.show('tests', false); bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
}
{
  const other = await browser.newPage();
  await other.goto(new URL("#GDYJ-RZXB", url).href); await other.waitForFunction(READY + " && bitbench.current.wires.length === 9", { timeout: 90000 });
  await other.evaluate("bitbench.tests.runAll()"); await other.waitForFunction("bitbench.tests.results.length === 5");
  check("an entry of the user library opens by its code and passes", await other.evaluate("bitbench.tests.results.every((r) => !r.error && r.checks.every((c) => c.ok))"), true);
  await other.close();
}

// Plug a half adder: by tapping and by dragging
for (const [a, b] of [["H|H.S0.Y", "H|H.XA1.A"], ["H|H.S1.Y", "H|H.XA1.B"], ["H|H.S0.Y", "H|H.AA1.A"], ["H|H.S1.Y", "H|H.AA1.B"], ["H|H.XA1.Y", "H|H.L0.A"]]) { await tap(pin(a)); await tap(pin(b)); }
{ // the last wire is dragged
  const [x1, y1] = await center(pin("H|H.AA1.Y")), [x2, y2] = await center(pin("H|H.L1.A"));
  await page.touchscreen.touchStart(x1, y1);
  for (let i = 1; i <= 8; i++) await page.touchscreen.touchMove(x1 + (x2 - x1) * i / 8, y1 + (y2 - y1) * i / 8);
  await page.touchscreen.touchEnd();
}
await idle();
check("six wires plugged (tapping and dragging)", await js("current.wires.length"), 6);
const leds = () => js("[state.units['H.L0'].display, state.units['H.L1'].display]");
const flip = async (ref) => { await tap(`[data-act="switch"][data-ref="${ref}"]`); await idle(); };
await flip("H.S0"); check("half adder 1+0", await leds(), [1, 0]);
await flip("H.S1"); check("half adder 1+1", await leds(), [0, 1]);

// Arrangement: inputs on the left, logic in the middle, displays on the right
check("inputs left, displays right", await js("(() => { const L = bench.layout('mainboard').pins; return L['S0.Y'].x < L['NA1.A'].x && L['T1.Y'].x < L['NA1.A'].x && L['FF1.D'].x < L['L0.A'].x && L['FF1.D'].x < L['Z.D0'].x; })()"), true);

// Timing diagram: add the wired inputs and outputs with one button each
await click("b-timing"); await js("timing.signals = []; timing.data = []");
await click("timing-inputs"); await click("timing-outputs");
check("timing diagram takes inputs and outputs", await js("timing.signals"), ["H.S0.Y", "H.S1.Y", "H.L0.A", "H.L1.A"]);
await tap(pin("H|H.XA1.Y"));
check("button names the selected pin", await js("document.getElementById('timing-add').textContent"), "+ H.XA1.Y");
await tap(pin("H|H.XA1.Y"));
await js("timing.signals = []; timing.data = []"); await js("timing.show(false)"); await idle();

// Timing diagram: examples come configured; order, hiding and saving
const beforeTiming = await js("JSON.stringify(bench.exportBench())");
await load({ ...COUNTER, editor: { timing: ["BUS.CLK", "H.L0.A", "H.L1.A", "H.L2.A"] } }); await sleep(500);
check("setup brings signals for the timing diagram", await js("timing.signals"), ["BUS.CLK", "H.L0.A", "H.L1.A", "H.L2.A"]);
await click("b-timing");
await js("document.querySelector('.timing-button[data-kind=down][data-index=\"1\"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))");
check("signal moved down", await js("timing.signals"), ["BUS.CLK", "H.L1.A", "H.L0.A", "H.L2.A"]);
await js("document.querySelector('.timing-button[data-kind=hide][data-index=\"2\"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))");
await click("b-step"); await click("b-step"); await sleep(400);
check("hidden signal is not drawn but recorded", await js("[document.querySelectorAll('.timing-name').length, timing.data.length >= 2 && timing.data.at(-1)[2] === state.levels['H.L0.A'], document.querySelectorAll('#timing-hidden button').length]"), [3, true, 1]);
const withTiming = await js("JSON.stringify(bench.exportBench())");
check("export contains the timing diagram", await js(`(() => { const e = ${withTiming}.editor; return [e.timing, e.timingHidden, e.timingOpen]; })()`), [["BUS.CLK", "H.L1.A", "H.L0.A", "H.L2.A"], ["H.L0.A"], true]);
await js("bench.loadFresh(bench.EMPTY_BENCH)"); await sleep(300);
await js(`bench.importBench(${withTiming})`); await sleep(400);
check("import restores the timing diagram", await js("[timing.signals, [...timing.hidden], timing.isOpen()]"), [["BUS.CLK", "H.L1.A", "H.L0.A", "H.L2.A"], ["H.L0.A"], true]);
await js("document.querySelector('#timing-hidden button').click()");
check("tapping shows the signal again", await js("[timing.hidden.size, document.querySelectorAll('.timing-name').length]"), [0, 4]);
await js("timing.moveTo(3, 0)");
check("dragging puts a signal at another place", await js("timing.signals"), ["H.L2.A", "BUS.CLK", "H.L1.A", "H.L0.A"]);
await js("timing.show(false)"); await idle();
await js(`bench.importBench(${beforeTiming})`); await sleep(500);
await js("timing.signals = []; timing.data = []; timing.show(false)");

// Highlight a net
await tap(pin("H|H.S0.Y"));
check("net highlighted", await js("document.querySelectorAll('.pin.same-net').length"), 2);
await tap(pin("H|H.S0.Y"));

// Hold a push button
{ const [x, y] = await center('[data-act="button"][data-ref="H.T1"]');
  await page.touchscreen.touchStart(x, y); await idle();
  check("button pressed", await js("state.levels['H.T1.Y']"), 1);
  await page.touchscreen.touchEnd(); await idle();
  check("button released", await js("state.levels['H.T1.Y']"), 0); }

// Conflict and undo
await tap(pin("H|H.K0.Y")); await tap(pin("H|H.K1.Y")); await idle();
check("conflict reported", await js("state.conflicts"), [["H.K0.Y", "H.K1.Y"]]);
check("conflict pins marked", await js("document.querySelectorAll('.pin.conflict').length"), 2);
await click("b-undo");
check("undo removes the wire", await js("[current.wires.length, state.conflicts.length]"), [6, 0]);
check("switches stay on undo", await leds(), [0, 1]);
await click("b-redo");
check("redo plugs it again", await js("current.wires.length"), 7);
await click("b-undo");

// Module, export, import, link
await js("bench.addBoard('M06')"); await idle();
await tap(pin("M06|BUS.CLK")); await tap(pin("M06|M06.Z1.CLK")); await idle();
const exported = await js("JSON.stringify(bench.exportBench())");
check("export uses the English format, version 2", await js(`(() => { const e = ${exported}; return [e.format, e.version, Array.isArray(e.boards), Array.isArray(e.wires), "platinen" in e]; })()`), ["bitbench", 2, true, true, false]);
const link = await js("bench.createLink()");
await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
check("bench cleared", await js("[current.boards.length, current.wires.length]"), [1, 0]);
await js(`bench.loadFresh(${exported})`); await idle();
check("import restores boards, wires and switches", await js("[current.boards.length, current.wires.length, state.units['H.S1'].Y]"), [2, 7, 1]);
check("import of a broken file is rejected", await js("bench.importBench({boards: [{ref: 'H', module: 'doesnotexist'}]}).then(() => 'loaded', () => 'rejected')"), "rejected");
const restored = READY + " && bitbench.current.boards.length === 2 && bitbench.pending === 0";
await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
await page.goto(link);                                    // address typed into the running page
await page.waitForFunction(restored + " && location.hash === ''", { timeout: 90000 }); await idle();
check("link in the running page restores the bench", await js("[current.wires.length, state.units['H.S1'].Y, location.hash]"), [7, 1, ""]);
await page.goto("about:blank"); await page.goto(link);       // address opened afresh
await page.waitForFunction(restored, { timeout: 90000 });
check("link restores the bench", await js("[current.wires.length, state.units['H.S1'].Y, location.hash]"), [7, 1, ""]);

// Files of earlier versions (German field names, TAKT, hauptplatine) still load
{
  const old = { format: "bitbench", version: 1, platinen: [{ ref: "H", modul: "hauptplatine" }, { ref: "Z", modul: "M06" }],
    kabel: [["BUS.TAKT", "Z.Z1.CLK"], ["Z.Z1.Q0", "H.L0.A"]], schritte: [{ takt: 1, erwarte: { "H.L0": 1 } }],
    editor: { kabelAus: [{ nr: 2, an: ["H", "H"], pins: ["H.S0.Y", "H.L1.A"], farbe: "#e05252" }], quellen: { "H.S0": 1 }, messen: ["BUS.TAKT", "H.L0.A"], messenAus: ["H.L0.A"] } };
  await js(`bench.importBench(${JSON.stringify(old)})`); await idle(); await sleep(300);
  check("old export: boards, wires, disabled wire and inputs", await js("[current.boards.map((b) => b.module), current.wires.length, current.wires.filter((w) => w.disabled).length, state.units['H.S0'].Y]"), [["mainboard", "M06"], 3, 1, 1]);
  check("old export: timing rows and test steps", await js("[timing.signals, [...timing.hidden], tests.steps()]"), [["BUS.CLK", "H.L0.A"], ["H.L0.A"], [{ clock: 1, expect: { "H.L0": 1 } }]]);
  await js("tests.show(true); tests.runAll()"); await idle();
  check("old export: its test steps pass", await js("tests.results.length === 1 && tests.results[0].checks.every((c) => c.ok)"), true);
  await js("tests.show(false); timing.signals = []; timing.data = []; timing.hidden.clear(); timing.show(false)");
  await js(`bench.importBench(${exported})`); await idle();
}

// Code of an example, task, breadboard
const codes = await js("api.codes()");
const [code] = Object.entries(codes).find(([, id]) => id === "43-majority");
check("every example has a code of 8 unmistakable characters", Object.keys(codes).length > 0 && Object.keys(codes).every((c) => /^[2-9A-HJKMNP-Z]{8}$/.test(c)), true);
await page.goto("about:blank"); await page.goto(url + "#" + code.slice(0, 4).toLowerCase() + "-" + code.slice(4));
await page.waitForFunction("window.bitbench && bitbench.ready && bitbench.current.meta.name === '43-majority' && bitbench.pending === 0", { timeout: 90000 });
check("address with a code opens the example", [await js("current.wires.length") > 0, await js("location.hash")], [true, ""]);
check("breadboard pane docks on the right by default", await js("(() => { panes.show('breadboard', true); const r = !!document.querySelector('#dock-right #p-breadboard'); panes.show('breadboard', false); return r; })()"), true);
await js("breadboard.buildPrintPage()");
check("breadboard: plan with parts, jumpers and parts list", await js("(() => { const p = breadboard.plan(); return [p.boards, p.parts.length > 3, p.jumpers.length > 10, p.partsList.length > 3, document.querySelectorAll('#print svg').length, document.querySelectorAll('#print table').length]; })()"), [1, true, true, true, 1, 3]);
check("breadboard: drawing without filters and without raw keys", await js("(() => { const h = document.getElementById('print').innerHTML; return [/<filter|foreignObject/.test(h), /bb\\.[a-z]/.test(document.getElementById('print').textContent)]; })()"), [false, false]);
check("print drawing of the bench: whole and cropped, with wires, without filters", await js("(() => { const a = vector.benchPrint(false), b = vector.benchPrint(true); return [a.includes('<svg'), b.length < a.length, (b.match(/stroke-linecap/g) || []).length === 2 * current.wires.length, /<filter|foreignObject|NaN|undefined/.test(a + b)]; })()"), [true, true, true, false]);
await js("panes.show('breadboard', true)"); await sleep(300);
check("breadboard pane shows drawing and lists", await js("[document.querySelectorAll('#bb-content svg').length, document.querySelectorAll('#bb-content table').length]"), [1, 3]);
check("breadboard pane: labels keep the colour and type size of the drawing", await js("(() => { const t = document.querySelector('#bb-content .bb-label text'), c = getComputedStyle(t); return [c.fill, c.fontSize]; })()"), ["rgb(27, 27, 31)", "5.6px"]);
const jumpersBefore = await js("JSON.stringify(breadboard.plan().jumpers)");
await js("bench.toggleWire(0, false)"); await sleep(300);
check("a disabled wire changes the breadboard build", await js("JSON.stringify(breadboard.plan().jumpers)") !== jumpersBefore, true);
await js("panes.show('breadboard', false)");
await page.goto("about:blank"); await page.goto(url + "#" + code + "/task");
await page.waitForFunction("window.bitbench && bitbench.ready && bitbench.current.meta.task === true && bitbench.pending === 0", { timeout: 90000 });
check("task: same boards, no wires, test steps present", await js("[current.meta.name, current.wires.length, tests.steps().length > 0]"), ["43-majority", 0, true]);
await js("tests.show(false)");
await page.goto("about:blank"); await page.goto(link);
await page.waitForFunction(restored, { timeout: 90000 });

// Clock and timing diagram
await click("b-timing");
await tap(pin("M06|M06.Z1.Q0")); await click("timing-add");
await js("for (let i = 0; i < 6; i++) bench.send({ t: 'clock' })"); await idle();
check("counter shows 3 after 3 clocks", await js("['Q0','Q1','Q2','Q3'].map((q) => state.levels['M06.Z1.' + q]).join('')"), "1100");
check("timing diagram draws two signals", await js("[timing.signals.length, document.querySelectorAll('.timing-trace').length, timing.data.length >= 6]"), [2, 2, true]);
check("recorded diagram as data in the timing format", await js("(() => { const d = timing.exportData(); return [d.format, d.version, d.recorded, d.signals.map((s) => [s.name, s.source, s.role]), d.signals.every((s) => /^[01Z]+$/.test(s.values) && s.values.length === timing.data.length), d.sections[0].to === timing.data.length, d.connections.some((c) => c.from.pin === 'BUS.CLK' && c.to.unit === 'Z1')]; })()"), ["bitbench-timing", 2, true, [["CLK", "BUS.CLK", "clock"], ["Z1 Q0", "M06.Z1.Q0", "internal"]], true, true, true]);
await js("timing.show(false)"); await idle();

// Load and verify every example
const examples = await js("api.examples()");
const total = examples.length;
let passed = 0;
for (let i = 0; i < total; i++) {
  await js(`api.example("${examples[i].id}").then(bench.loadFresh)`); await idle();
  const loose = await js("bench.looseWires() + (state.error ? 1 : 0)");
  await js("tests.show(true); tests.runAll()"); await idle();
  const good = await js("tests.results.length === tests.steps().length && tests.results.every((r) => !r.error && r.checks.every((c) => c.ok))");
  if (good && !loose) passed++; else console.log("        example " + examples[i].id + " fails");
}
check("all examples load and pass their test steps", passed, total);

// Show step by step
await js("api.example('49-stopwatch').then(bench.loadFresh)"); await idle();
await click("tests-next");
check("first step shown: display reads 0", await js("[tests.next, state.units['E.ZR'].display, document.querySelectorAll('#tests-list li.pass').length]"), [1, 0, 1]);
await js("tests.show(false)"); await idle();

// Savepoints: jump to the state after a step, save a state and return to it
{
  await js("api.example('50-dice').then(bench.loadFresh)"); await idle();
  await js("tests.show(true)");
  check("every step of a short example is a checkpoint", await js("[tests.checkpoints().length, document.querySelectorAll('#tests-head .savepoint:not(.add):not(.own)').length]"), [9, 9]);
  await js("document.querySelectorAll('#tests-head .savepoint')[3].click()"); await idle();
  const jumped = await js("JSON.stringify(state.levels)");
  check("a checkpoint runs the steps up to it", await js("[tests.next, tests.results.length, tests.results.every((r) => !r.error && r.checks.every((c) => c.ok)), document.querySelectorAll('#tests-head .savepoint.active').length]"), [4, 4, true, 1]);
  await js("tests.startOver()"); await idle();
  for (let i = 0; i < 4; i++) { await click("tests-next"); }
  check("the jump gives the same state as stepping", await js("JSON.stringify(state.levels)") === jumped, true);
  await click("tests-save");
  check("the present state is saved", await js("[tests.savepoints().length, tests.savepoints()[0].name, tests.savepoints()[0].step, document.querySelectorAll('#tests-head .savepoint.own').length]"), [1, "State 1", 4, 3]);
  await js("for (let i = 0; i < 6; i++) bench.send({ t: 'clock' })"); await idle();
  check("the circuit has moved on", await js("JSON.stringify(state.levels)") !== jumped, true);
  await js("document.querySelector('#tests-head .savepoint.own').click()"); await idle();
  check("the saved state comes back", [await js("JSON.stringify(state.levels)") === jumped, await js("tests.next")], [true, 4]);
  await click("tests-next");
  check("the steps carry on from the saved state", await js("[tests.next, tests.results[4].checks.every((c) => c.ok)]"), [5, true]);
  const saved = await js("JSON.stringify(bench.exportBench())");
  check("export keeps saved states, a link leaves them out", [await js(`(${saved}).savepoints.length`), (await js("bench.createLink()")).length < 3000], [1, true]);
  await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
  await js(`bench.importBench(${saved})`); await idle();
  await js("tests.show(true); tests.restoreState(0)"); await idle();
  check("an imported saved state can be restored", await js("JSON.stringify(state.levels)") === jumped, true);
  await js("document.querySelector('#tests-head .savepoint.middle').click()");
  await js("(() => { const f = document.querySelector('#tests-head .savepoint-name'); f.value = 'Half way'; f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()");
  check("a saved state can be renamed", await js("[tests.savepoints()[0].name, document.querySelector('#tests-head .savepoint.own').textContent]"), ["Half way", "★ Half way"]);
  await js("document.querySelector('#tests-head .savepoint.remove').click()");
  check("a saved state can be deleted", await js("tests.savepoints().length"), 0);
  await load(LONG); await js("tests.show(true)"); await idle();
  check("a setup can name its checkpoints", await js("[tests.steps().length, tests.checkpoints().length, tests.checkpoints().at(-1)]"), [37, 9, 30]);
  await js("current.meta.checkpoints = undefined");
  check("without them a long list is thinned out", await js("[tests.checkpoints().length, tests.checkpoints().at(-1)]"), [12, 36]);
  await js("tests.goTo(36)"); await idle();
  check("jumping to the end of a long list passes all steps", await js("[tests.next, tests.results.every((r) => !r.error && r.checks.every((c) => c.ok))]"), [37, true]);
  // Two questions under way: only the newest run is shown, and none of them belongs to a bench loaded meanwhile.
  await js("tests.goTo(36); tests.goTo(2)"); await idle();
  check("of two jumps the last one counts", await js("[tests.next, tests.results.length, tests.running]"), [3, 3, false]);
  await js("tests.runAll(); void 0"); await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
  check("results that come after another bench was loaded are not shown", await js("[tests.results.length, tests.next, tests.running]"), [0, 0, false]);
  await js("tests.show(false)"); await idle();
}

await js("bench.loadFresh({ boards: [{ ref: 'H', module: 'mainboard' }, { ref: 'M', module: 'M06' }], wires: [['M.Z1.Q0', 'H.L0.A']] })"); await idle();
// The stored bench survives a reload
await page.reload();
await page.waitForFunction(READY + " && bitbench.current.boards.length === 2");
check("bench survives a reload", await js("current.boards.map((b) => b.module)"), ["mainboard", "M06"]);

// Examples in folders
await click("b-examples"); await sleep(300);
check("every example is listed in a folder", await js("[document.querySelectorAll('#d-list-content details.folder').length > 1, document.querySelectorAll('#d-list-content .entry').length]"), [true, total]);
await js("document.getElementById('d-list').close()");

// Languages: switching loads the language file; interface and catalog texts change
await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
await click("b-language");
check("language selection with flags", await js("[document.querySelectorAll('#d-list-content .entry .flag').length >= 4]"), [true]);
await js("[...document.querySelectorAll('#d-list-content .entry')].find((b) => b.textContent === 'Deutsch').click()"); await sleep(600);
check("German", await js("[document.documentElement.lang, document.getElementById('b-examples').textContent, document.querySelector('.board .title').textContent.startsWith('Hauptplatine')]"), ["de", "Beispiele", true]);
await click("b-language");
await js("[...document.querySelectorAll('#d-list-content .entry')].find((b) => b.textContent === 'English').click()"); await sleep(600);
check("English", await js("[document.documentElement.lang, document.getElementById('b-examples').textContent, document.querySelector('.board .title').textContent.startsWith('Main board')]"), ["en", "Examples", true]);
await page.reload();
await page.waitForFunction(READY);
check("selected language stays after a reload", await js("document.documentElement.lang"), "en");

// Panes, wires that can be disabled, wire list
{
  await js("localStorage.removeItem('bitbench-layout')");
  await js("bench.importBench({ boards: [{ ref: 'H', module: 'mainboard' }], wires: [['H.S0.Y', 'H.L0.A'], ['H.S1.Y', 'H.L1.A']] })"); await idle();
  await js("bench.send({ t: 'set', ref: 'H.S0', value: 1 })"); await idle();
  check("wire conducts", await js("state.levels['H.L0.A']"), 1);
  await js("bench.toggleWire(0)"); await idle();
  check("disabled wire does not conduct", await js("[state.levels['H.L0.A'], current.wires.length, current.wires[0].disabled, document.querySelectorAll('.wire.disabled').length]"), [0, 2, true, 1]);
  const withDisabled = await js("JSON.stringify(bench.exportBench())");
  check("export separates disabled wires", await js(`(() => { const e = ${withDisabled}; return [e.wires.length, e.editor.disabledWires.length, e.editor.disabledWires[0].index, e.editor.disabledWires[0].pins]; })()`), [1, 1, 0, ["H.S0.Y", "H.L0.A"]]);
  await js(`bench.importBench(${withDisabled})`); await idle();
  check("import keeps order and state of the wires", await js("current.wires.map((w) => [w.a.pin, !!w.disabled])"), [["H.S0.Y", true], ["H.S1.Y", false]]);
  await click("b-wirelist");
  check("wire list shows all wires", await js("[panes.isOpen('wires'), document.querySelectorAll('#wires-list tr').length, document.querySelectorAll('#wires-list tr.disabled').length, document.getElementById('wires-summary').textContent]"), [true, 2, 1, "2 connections, 1 disabled"]);
  await js("document.querySelector('#wires-list tr.disabled input').click()"); await idle();
  await js("bench.send({ t: 'set', ref: 'H.S0', value: 1 })"); await idle();
  check("enabling in the wire list connects again", await js("[state.levels['H.L0.A'], document.querySelectorAll('#wires-list tr.disabled').length, document.querySelector('#wires-list .wire-level').textContent]"), [1, 0, "1"]);
  await click("b-undo");
  check("undo disables the wire again", await js("[!!current.wires[0].disabled, state.levels['H.L0.A']]"), [true, 0]);
  await js("document.querySelector('#wires-list tr').click()"); await idle();
  check("a row selects its wire", await js("[bench.selectedWireIndex(), document.getElementById('b-wire-disable').textContent, document.querySelectorAll('.wire.selected').length]"), [0, "Enable wire", 1]);
  await click("wires-all-on");
  check("all on", await js("current.wires.some((w) => w.disabled)"), false);
  // Panes: tabs, moving, size
  await click("b-tests");
  check("two tabs in the right dock", await js("[document.querySelectorAll('#dock-right .tab-button').length, panes.isOpen('tests'), panes.isOpen('wires')]"), [2, true, false]);
  await js("document.querySelectorAll('#dock-right .tab-button')[1].click()");
  check("switching tabs", await js("[panes.isOpen('tests'), panes.isOpen('wires')]"), [false, true]);
  await js("document.querySelector('#dock-right .dock-button').click()");
  check("pane moved to the bottom dock", await js("[document.querySelectorAll('#dock-bottom .tab-button').length, panes.isOpen('wires'), panes.isOpen('tests')]"), [1, true, true]);
  const widthBefore = await js("document.getElementById('dock-right').offsetWidth");
  const [gx, gy] = await center("#dock-right .handle");
  await page.mouse.move(gx, gy); await page.mouse.down(); await page.mouse.move(gx - 120, gy, { steps: 4 }); await page.mouse.up();
  check("dragging the divider changes the width", await js("document.getElementById('dock-right').offsetWidth") - widthBefore, 120);
  await page.reload();
  await page.waitForFunction(READY);
  check("layout stays after a reload", await js("[panes.isOpen('wires'), panes.isOpen('tests'), document.getElementById('dock-right').offsetWidth]"), [true, true, widthBefore + 120]);
  await js("panes.show('wires', false); panes.show('tests', false); panes.reset()");
  check("all panes closed", await js("[document.getElementById('dock-right').hidden, document.getElementById('dock-bottom').hidden]"), [true, true]);
}

// Tabs by keyboard, work that is not done twice, lists, reading direction
{
  const focus = "(document.activeElement?.id || document.activeElement?.className)";
  await js("document.getElementById('tab-circuit').focus()"); await page.keyboard.press("Tab"); await page.keyboard.down("Shift"); await page.keyboard.press("Tab"); await page.keyboard.up("Shift");
  await page.keyboard.press("ArrowRight");
  check("an arrow key goes to the next tab of the toolbar and takes the focus along", await js(`[${focus}, document.getElementById('group-run').hidden, document.getElementById('group-circuit').hidden, document.getElementById('tab-run').getAttribute('aria-selected')]`), ["tab-run", false, true, "true"]);
  await page.keyboard.press("End");
  check("End goes to the last one", await js(focus), "tab-file");
  await page.keyboard.press("Home");
  check("only the chosen tab is reached with the Tab key", await js("[...document.querySelectorAll('#tab-list [role=tab]')].map((t) => t.tabIndex)"), [0, -1, -1, -1]);
  await js("panes.show('tests', true); panes.show('wires', true); panes.show('truth', true); window.kept = document.getElementById('tab-wires')");
  await page.keyboard.press("Tab"); await js("document.getElementById('tab-truth').focus()");
  await page.keyboard.press("ArrowRight");
  check("the tabs of a dock work the same way and stay the same elements", await js(`[${focus}, panes.isOpen('tests'), document.getElementById('tab-wires') === kept, document.getElementById('p-tests').getAttribute('aria-labelledby')]`), ["tab-tests", true, true, "tab-tests"]);
  await page.keyboard.press("Delete");
  check("Delete closes a pane; the focus goes to the one that is shown then", await js(`[document.querySelectorAll('#dock-right .tab-button').length, document.activeElement.getAttribute('aria-selected')]`), [2, "true"]);

  // While the divider is dragged, neither tabs nor contents are built again.
  await js("window.changed = []; new MutationObserver((list) => changed.push(...list.map((m) => m.target.className))).observe(document.getElementById('dock-right'), { childList: true, subtree: true }); void 0");
  const [hx, hy] = await center("#dock-right .handle"), wide = await js("document.getElementById('dock-right').offsetWidth");
  await page.mouse.move(hx, hy); await page.mouse.down(); await page.mouse.move(hx - 60, hy, { steps: 6 });
  check("dragging the divider builds nothing again", await js("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r([changed.length, document.getElementById('dock-right').offsetWidth]))))"), [0, wide + 60]);
  await page.mouse.up();
  await js("panes.show('wires', false); panes.show('tests', false); panes.show('truth', false); panes.reset()");

  // An answer of the engine touches only what it changes.
  await js("bench.importBench({ boards: [{ ref: 'H', module: 'mainboard' }, { ref: 'P', module: 'M06' }], wires: [['H.S0.Y', 'H.L0.A'], ['H.S1.Y', 'H.L1.A']] })"); await idle();
  await js("window.touched = []; new MutationObserver((list) => touched.push(...list.map((m) => m.target))).observe(document.getElementById('world'), { attributes: true, childList: true, subtree: true }); void 0");
  await js("bench.send({ t: 'inputs', values: {} })"); await idle();
  check("an answer without news touches nothing in the picture", await js("touched.length"), 0);
  await js("bench.send({ t: 'set', ref: 'H.S0', value: 1 })"); await idle();
  check("a switch changes its wire, its pins and its lamp", await js("[touched.length > 2, touched.length < 12, document.querySelectorAll('.wire.high').length]"), [true, true, 1]);

  // Only news are read out, not the levels that change with every beat.
  check("without news the reader has nothing to say", await js("[document.getElementById('status-news').textContent, document.getElementById('status-text').textContent !== '']"), ["", true]);
  await js("bench.notify('News')");
  check("a notice is read out", await js("document.getElementById('status-news').textContent"), "News");
  await js("bench.notify('')");

  // A list whose entries arrive late does not write into the next one.
  await js("(() => { document.getElementById('b-module').click(); document.getElementById('d-list').close(); document.getElementById('b-language').click(); })()"); await sleep(300);
  check("two lists in a row do not mix", await js("[document.querySelectorAll('#d-list-content .entry').length, document.querySelectorAll('#d-list-content .entry .flag').length, document.querySelectorAll('#d-list-content .level-heading').length]"), [20, 20, 0]);
  await js("[...document.querySelectorAll('#d-list-content .entry')].find((b) => b.textContent.endsWith('العربية')).click()"); await sleep(600);
  await js("api.example('43-majority').then(bench.loadFresh)"); await idle();
  await js("panes.show('truth', true); void 0"); await js("truth.run()"); await idle(); await js("tests.show(true)");
  const order = (selector) => js(`(() => { const r = [...document.querySelectorAll('${selector}')].slice(0, 2).map((e) => e.getBoundingClientRect().left); return r[0] < r[1]; })()`);
  check("in Arabic the page runs from right to left", await js("[document.documentElement.dir, getComputedStyle(document.getElementById('tests-list')).direction]"), ["rtl", "rtl"]);
  await js("panes.show('truth', true); void 0");
  check("but truth tables and formulas from left to right", [await order(".truth-table thead th"), await js("getComputedStyle(document.querySelector('.truth-formulas li')).direction")], [true, "ltr"]);
  check("pins and values in a sentence stay together", await js("/\u2068[^\u2069]*H\\.\\S+ = [01][^\u2069]*\u2069/.test(document.querySelector('#tests-list .small').textContent)"), true);
  await js("panes.show('truth', false); tests.show(false); panes.reset()");
  await click("b-language"); await js("[...document.querySelectorAll('#d-list-content .entry')].find((b) => b.textContent === 'English').click()"); await sleep(600);
}

// Logging: quiet by default, detailed on request, from the interface and from the engine
{
  const debugBefore = consoleLines.filter((l) => l.startsWith("debug ")).length;
  check("no debug output by default", debugBefore, 0);
  check("info output names its logger", consoleLines.some((l) => /^(info|log) \[[a-z.]+\]/.test(l)), true);
  await page.goto("about:blank"); await page.goto(url + "?log=debug");
  await page.waitForFunction(READY, { timeout: 90000 });
  await js("bench.send({ t: 'set', ref: 'H.S0', value: 1 })"); await idle();
  const debug = consoleLines.filter((l) => l.startsWith("debug "));
  check("?log=debug shows debug output of interface and engine", [debug.some((l) => l.includes("[bench]") || l.includes("[engine]")), debug.some((l) => l.includes("[bitbench.session]") || l.includes("[modsim]"))], [true, true]);
  await js("log.setLevel('info')");
}

// Hidden boards: not drawn, but still part of the circuit
{
await js("api.example('05-register-175').then(bench.loadFresh)"); await idle();
const seen = "current.boards.filter((b) => !b.hidden).map((b) => b.ref)", drawn = "document.querySelectorAll('#l-boards > .board').length";
check("example without wires on the mainboard opens without it", await js(`[${seen}, ${drawn}]`), [["F", "E"], 2]);
await js("document.activeElement?.blur()"); await page.keyboard.press("1"); await idle();
check("the keys take the switches of a visible board first", await js("[state.units['E.S0'].Y, state.units['H.S0'].Y]"), [1, 0]);
await js("(async () => { await tests.runAll(); })()"); await idle();
check("its test steps pass", await js("tests.results.every((r) => r && !r.error && r.checks.every((c) => c.ok))"), true);
await js("bench.loadFresh({ boards: [{ ref: 'H', module: 'mainboard' }, { ref: 'Z', module: 'M06' }, { ref: 'F', module: 'M04' }, { ref: 'E', module: 'M05' }], wires: [['BUS.CLK', 'Z.Z1.CLK'], ['BUS.RESET', 'Z.Z1.nCLR']] })"); await idle();
check("circuit that takes only the clock from the bus opens without the mainboard", await js(seen), ["Z", "F", "E"]);
const count = "state.levels['Z.Z1.Q0'] + 2 * state.levels['Z.Z1.Q1']", before = await js(count);
await click("b-step");
check("the clock of the hidden mainboard drives the counter", await js(count), (before + 1) % 4);
await js("bench.loadFresh(JSON.parse(JSON.stringify(bench.exportBench())))"); await idle();
check("hidden boards survive export and import", await js(`[${seen}, current.boards.length]`), [["Z", "F", "E"], 4]);
await click("b-boards"); await js("document.querySelector('[data-board=H]').click()");
check("the list shows the board again, on a free place", await js(`[${seen}.length, ${drawn}, bench.looseWires(), document.getElementById('b-boards').textContent.includes('/')]`), [4, 4, 0, false]);
await js("document.getElementById('d-list').close()");
check("shown boards do not overlap", await js("(() => { const r = current.boards.map((b) => ({ x: b.x, y: b.y, w: bench.layout(b.module).w, h: bench.layout(b.module).h })); return r.some((p) => r.some((q) => p !== q && p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h)); })()"), false);
await js("api.example('50-dice').then(bench.loadFresh)"); await idle();
check("example with wires on the mainboard shows it", await js(seen + ".includes('H')"), true);
await js("bench.showAll()"); await tap('[data-act="hide"][data-ref="H"]'); await idle();
check("hiding by hand: wires end at the visible pin", await js(`[${drawn}, document.querySelectorAll('.wire.stub').length > 0, bench.looseWires()]`), [1, true, 0]);
await js("bench.setInputKey('H.S0', '1')"); await page.keyboard.press("1"); await idle();
check("keys reach the switches of a hidden board", await js("state.units['H.S0'].Y"), 1);
await js("bench.undo()"); await js("bench.undo()"); await idle(); // the key, then the board
check("undo shows the board again", await js(`[${drawn}, document.querySelectorAll('.wire.stub').length]`), [2, 0]);
await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
check("the empty bench shows the mainboard", await js(seen), ["H"]);
}

// Arrangement of the boards: prescribed layout, automatic arrangement, bus cable, netlist
await load(WIDE);
const at = (ref) => `current.boards.find((b) => b.ref === "${ref}")`;
check("boards stand as the layout says", await js(`(() => { const H = ${at("H")}, A = ${at("A")}, B = ${at("B")}, I = ${at("I")}; return [H.x === 0 && H.y === 0, A.x > H.x && A.y === 0, B.x === 0 && B.y > H.y, I.x === 0 && I.y > B.y]; })()`), [true, true, true, true]);
const overlaps = `(() => { const r = current.boards.map((b) => ({ x: b.x, y: b.y, ...bench.layout(b.module) })); let n = 0; for (const p of r) for (const q of r) if (p !== q && p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) n++; return n; })()`;
check("no boards overlap in the prescribed layout", await js(overlaps), 0);
check("straight bus in the middle with one short cable per board", await js("document.querySelectorAll('#l-bus .ribbon').length"), 1 + 9);
check("the bus still shows its value once", await js("document.querySelectorAll('#l-bus .ribbon-label').length"), 1);
check("export and import keep the straight bus", await js("(async () => { await bench.loadFresh(JSON.parse(JSON.stringify(bench.exportBench()))); return document.querySelectorAll('#l-bus .ribbon').length; })()"), 1 + 9);
await js("document.getElementById('b-arrange').click()"); await idle();
check("after the automatic arrangement the bus cable runs from board to board", await js("document.querySelectorAll('#l-bus .ribbon').length"), 8);
check("automatic arrangement: several rows, no overlaps, first board stays top left", await js(`[new Set(current.boards.map((b) => b.y)).size > 1, ${overlaps}, current.boards[0].x, current.boards[0].y]`), [true, 0, 0, 0]);
await js("bench.undo()"); await idle();
check("undo restores the layout", await js(`${at("A")}.y`), 0);
check("stored positions win over the layout", await js(`(async () => { const e = JSON.parse(JSON.stringify(bench.exportBench())); e.editor.positions.B = [1234, 567]; await bench.loadFresh(e); const K = ${at("B")}; return [K.x, K.y]; })()`), [1234, 567]);
check("netlist lists parts and nets", await js("(async () => { panes.show('breadboard', true); await breadboard.draw(); return [document.getElementById('bb-netlist').disabled, document.getElementById('bb-netlist').textContent.length > 3]; })()"), [false, true]);
check("Wokwi project: button, instructions, diagram and chips", await js("(async () => { const { files, missing } = await breadboard.wokwiFiles(), d = JSON.parse(files['diagram.json']), b = document.getElementById('bb-wokwi'); return [b.disabled, b.title.length > 20, files['README.txt'].includes('https://wokwi.com'), d.parts.filter((p) => p.type.startsWith('chip-')).every((p) => files[p.type.slice(5) + '.chip.c']), missing.length > 0 === files['README.txt'].includes(missing[0])]; })()"), [false, true, true, true, true]);
// A board of one's own travels to Wokwi as well: its display is a chip with a screen, and the switch stands as on the bench.
const ownBoard = { boards: [{ ref: "P", module: "own_wokwi123" }], wires: [["P.S0.Y", "P.HX1.D0"]], editor: { inputs: { "P.S0": 1 } }, modules: [{ id: "own_wokwi123", name: "Hex", level: "own", groups: [
  { title: "Switch", at: [0, 0], units: [{ ref: "S0", model: "SWITCH", outputs: ["Y"] }] },
  { title: "Hex", at: [24, 0], units: [{ ref: "HX1", model: "HEX_DISPLAY", inputs: { "D[0:7]": 0 }, params: { order: ["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7"] } }] }] }] };
await js(`bench.loadFresh(${JSON.stringify(ownBoard)})`); await idle();
check("Wokwi project of an own board", await js("(async () => { const { files, missing } = await breadboard.wokwiFiles(), d = JSON.parse(files['diagram.json']); return [missing, Object.keys(files).filter((f) => f.startsWith('hex-')), d.parts.find((p) => p.type === 'wokwi-slide-switch').attrs.value]; })()"), [[], ["hex-1.chip.json", "hex-1.chip.c"], ""]);

// Ribbon: one group of buttons at a time
check("ribbon shows one group", await js("(() => { showTab('run'); return [...document.querySelectorAll('#toolbar .group')].filter((g) => !g.hidden).map((g) => g.dataset.group); })()"), ["run"]);
check("the chosen tab is remembered", await js("localStorage.getItem('bitbench.tab')"), "run");
check("every button of the ribbon has a text or a label", await js("[...document.querySelectorAll('#toolbar button')].filter((b) => !(b.textContent.trim() || b.getAttribute('aria-label') || b.querySelector('svg,img'))).map((b) => b.id)"), []);

// Truth table of the half adder
await load(HALF_ADDER);
await js("document.getElementById('b-truth').click()"); await js("truth.run()"); await idle();
check("truth table of the half adder", await js("(() => { const t = truth.table(); return [t.inputs.length, t.outputs.length, t.memory, t.rows.map((r) => r.reduce((a, b) => a + b, 0))]; })()"), [2, 2, false, [0, 1, 1, 1]]);
check("truth table is shown with formulas", await js("[document.querySelectorAll('.truth-table tbody tr').length, document.querySelectorAll('.truth-formulas li').length, [...document.querySelectorAll('.truth-formulas li')].some((li) => li.textContent.includes('¬')), truth.csv().split('\\n').length]"), [4, 2, true, 6]);
check("switches are back where they were", await js("Object.entries(state.units).filter(([k, u]) => /\\.S\\d/.test(k) && u.Y).length"), 0);
check("Karnaugh maps for two inputs", await js("[document.querySelectorAll('.truth-map').length, document.querySelectorAll('.truth-map td').length]"), [2, 8]);
// Exercise with a target table: set it, share without wires, solve wrongly and rightly
await js("truth.setTarget(true)"); await idle();
check("target table is stored in the setup", await js("[truth.target().rows.length, bench.exportBench().target.inputs.length, !document.getElementById('truth-task').hidden]"), [4, 2, true]);
const taskLink = await js("bench.createLink(true)");
const solution = await js("JSON.stringify(bench.exportBench())");
await js(`(async () => { location.hash = ${JSON.stringify(taskLink)}.split('#')[1]; })()`); await sleep(800); await idle();
check("exercise link opens the bench without wires but with the target", await js("[current.wires.length, !!truth.target(), current.meta.task]"), [0, true, true]);
check("the target is shown as the task", await js("(() => { truth.draw(); return [document.querySelectorAll('.truth-table tbody tr').length, !!document.querySelector('.truth-note')]; })()"), [4, true]);
// A wrong solution: the wires of the solution with the two LEDs exchanged
await js(`(async () => { const e = ${solution}; const swap = (p) => p.replace(/\\.L0\\./, '.Lx.').replace(/\\.L1\\./, '.L0.').replace(/\\.Lx\\./, '.L1.'); e.wires = e.wires.map((w) => w.map(swap)); delete e.editor; await bench.loadFresh(e); })()`); await idle();
await js("truth.run()"); await idle();
check("a wrong solution is recognized and marked", await js("[truth.compare().correctRows < 4, document.querySelectorAll('.truth-table td.wrong').length > 0, document.getElementById('truth-result').className]"), [true, true, "truth-wrong"]);
await js(`bench.loadFresh(${solution})`); await idle();
await js("truth.run()"); await idle();
check("the right solution is confirmed", await js("[truth.compare().correctRows, document.querySelectorAll('.truth-table td.wrong').length, document.getElementById('truth-result').className]"), [4, 0, "truth-right"]);
await load({ boards: [MAIN], wires: [["H.S0.Y", "H.NA1.A"], ["H.S1.Y", "H.NA2.B"], ["H.NA1.Y", "H.NA2.A", "H.L0.A"], ["H.NA2.Y", "H.NA1.B"]] });
await js("truth.run()"); await idle();
check("a circuit with memory is recognized", await js("truth.table() && truth.table().memory"), true);
// From formula to circuit, checked with the truth table
await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
check("formula is built from free gates", await js("formula.build('L0 = S0·¬S1 + ¬S0·S1; L1 = !(S0 & S1)')"), { gates: 6, chips: 0, wires: 12 });
await js("truth.run()"); await idle();
check("the built circuit has the truth table of its formulas", await js("truth.table().rows"), [[0, 1], [1, 1], [1, 1], [0, 0]]);
check("a second formula takes other gates", await js("(() => { formula.build('L2 = S0 & S1'); return current.wires.length; })()"), 15);
check("an unknown name is reported in words", await js("(() => { try { formula.build('L3 = S0 + Q9'); return ''; } catch (e) { return e.message.includes('Q9') && !e.message.includes('formula.'); } })()"), true);
check("building can be undone in one step", await js("bench.undo().then(() => current.wires.length)"), 12);
// Formulas with numbers use the chips on the bench, and the engine calculates with them
await js("bench.loadFresh({ boards: [{ ref: 'H', module: 'mainboard' }, { ref: 'R', module: 'M09' }, { ref: 'Q', module: 'M07' }, { ref: 'N', module: 'M04' }] })"); await idle();
check("a sum and a comparison take chips", await js("formula.build('sum = S[3:0] + S[7:4]; L0 = sum > 9; L[5:1] = sum')").then(({ chips }) => chips), 2);
await idle();
const inputs = async (value) => { await js(`bench.send({ t: "inputs", values: Object.fromEntries([...Array(8).keys()].map((k) => ["H.S" + k, (${value} >> k) & 1])) })`); await idle(); };
const lamps = () => js("[...Array(6).keys()].reduce((n, k) => n + (state.units['H.L' + k].display << k), 0)");
await inputs(0x57); check("7 + 5 is 12 and more than 9", await lamps(), 12 * 2 + 1);
await inputs(0x36); check("6 + 3 is 9 and not more", await lamps(), 9 * 2);
await js("bench.loadFresh({ boards: [{ ref: 'H', module: 'mainboard' }, { ref: 'R', module: 'M09' }, { ref: 'N', module: 'M04' }] })"); await idle();
check("a counter is built of a register and an adder", await js("formula.build('n[3:0] := n + 1; Z = n')"), { gates: 0, chips: 2, wires: 15 });
await idle();
for (let k = 0; k < 5; k++) await click("b-step");
check("the counter follows the clock", await js("state.units['H.Z'].display"), 5);
check("its clock and reset hang on the bus strip", await js("current.wires.filter((w) => w.a.pin.startsWith('BUS.')).map((w) => w.a.board)"), ["N", "N"]);
await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
check("missing parts name the board that has them", await js("(() => { try { formula.build('L[7:0] := S[7:0]'); return ''; } catch (e) { return e.message.includes('M04'); } })()"), true);
await js("formula.build('L0 = S0·¬S1 + ¬S0·S1; L1 = !(S0 & S1)')");
// Fault hunt: a wire stops conducting without showing it
await idle();
const healthy = await js("JSON.stringify(bench.exportBench().wires)");
await js("formula.startHunt()"); await sleep(600); await idle();
check("a fault is hidden: nothing is marked, the file stays the same", await js(`[formula.hunting(), current.wires.filter((w) => w.disabled).length, JSON.stringify(bench.exportBench().wires) === ${JSON.stringify(healthy)}, document.getElementById('b-fault').classList.contains('on')]`), [true, 0, true, true]);
await js("truth.run()"); await idle();
check("the faulty circuit behaves differently", await js("JSON.stringify(truth.table().rows) !== '[[0,1],[1,1],[1,1],[0,0]]'"), true);
check("a healthy wire is not accepted", await js("(() => { const broken = bench.brokenWireNow(); bench.selectWire(current.wires.findIndex((w) => w !== broken)); formula.checkWire(); return formula.hunting(); })()"), true);
check("the broken wire is found and repaired", await js("(() => { bench.selectWire(-1); bench.selectWire(current.wires.indexOf(bench.brokenWireNow())); formula.checkWire(); return formula.hunting(); })()"), false);
await idle(); await js("truth.run()"); await idle();
check("after the repair the circuit works again", await js("truth.table().rows"), [[0, 1], [1, 1], [1, 1], [0, 0]]);
await js("showTab('circuit')");

// Reference IDs: every known point of an example has one, in the address, in the field and at the savepoints
const field = "document.getElementById('id-field').value";
await page.goto("about:blank"); await page.goto(url + "?lang=en#3ZQY-WXQY-UQ9W");
await page.waitForFunction("window.bitbench && bitbench.tests.next === 3", { timeout: 90000 }); await idle();
check("address with a state ID runs up to that state", await js("[tests.next, tests.results.length, location.hash]"), [3, 3, ""]);
check("the ID of the present point is shown", await js(field), "3ZQY-WXQY-UQ9W");
await js("tests.goTo(4)"); await idle();
check("the ID follows the run", await js(field), "3ZQY-WXQY-DGJ2");
await js("bench.send({ t: 'clock' })"); await idle();
check("beyond the known points there is no ID", await js(`[${field}, document.getElementById('id-copy').disabled]`), ["", true]);
const values = "JSON.stringify(Object.entries(state.units).map(([k, u]) => [k, u]))";
await js("(() => { tests.goTo(1); })()"); await idle();
await js("(() => { bench.selectWire(0); bench.toggleWire(); bench.send({ t: 'clock' }); bench.send({ t: 'clock' }); })()"); await idle();
await js("tests.saveState()"); await idle();
const own = await js("(() => { const s = tests.savepoints()[0]; return { id: s.id, step: s.step, actions: s.actions, off: s.off.length }; })()");
check("a saved state records configuration and run", [own.step, own.off, own.actions.length, own.actions[1], own.id.slice(0, 8)], [2, 1, 2, { half: 2 }, "3ZQYWXQY"]);
const before = await js(values), stateLink = await js("bench.createLink(false, tests.savepoints()[0])");
const typeId = async (text) => { await js(`(() => { const f = document.getElementById('id-field'); f.focus(); f.value = ${JSON.stringify(text)}; f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()`); await sleep(900); await idle(); };
await typeId("3zqywxqy");
check("an ID typed into the field loads the example", await js(`[tests.next, current.wires.filter((w) => w.disabled).length, ${field}]`), [0, 0, "3ZQY-WXQY"]);
await typeId(own.id);
check("an own state is found by its ID in this browser", [await js("current.wires.filter((w) => w.disabled).length"), (await js(field)).replaceAll("-", ""), await js(values) === before], [1, own.id, true]);
await js("localStorage.removeItem('bitbench.states')");
await page.goto("about:blank"); await page.goto(stateLink);
await page.waitForFunction("window.bitbench && bitbench.state && bitbench.current.wires.some((w) => w.disabled)", { timeout: 90000 }); await idle();
check("the full link opens the state in any browser", [await js("current.wires.filter((w) => w.disabled).length"), await js(values) === before], [1, true]);
await js("(() => { bench.setDisabledWires([]); })()"); await idle();
await js(`tests.play(${own.step}, ${JSON.stringify(own.actions)})`); await idle(); await sleep(300);
check("repeating the recorded run gives the same state", await js(values) === before, true);
check("files carry date and time", await js("dom.fileName('x', '.json')").then((name) => /^x_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.json$/.test(name)), true);

// Cables: right angles, support points moved with the pointer, and breadboards side by side
await js("bench.importBench({ boards: [{ ref: 'H', module: 'mainboard' }], wires: [['H.S0.Y', 'H.NA1.A'], ['H.NA1.Y', 'H.L0.A']] })"); await idle();
const paths = "[...document.querySelectorAll('#l-wires .wire')].map((w) => w.getAttribute('d'))";
check("cables run along right angles without support points of their own", await js(`[bench.angled, current.wires.some((w) => w.via), ${paths}.every((d) => !d.includes('C'))]`), [true, false, true]);
await js("bench.selectWire(1)");
const pieceAt = "(() => { const b = document.querySelector('#l-wires .piece .handle-dot').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()";
const dragBy = async (from, dx, dy) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(from[0] + dx / 2, from[1] + dy / 2); await page.mouse.move(from[0] + dx, from[1] + dy); await page.mouse.up(); await sleep(60); };
const straight = "(() => { const c = bench.courseOf(1); return c.every((p, k) => !k || p.x === c[k - 1].x || p.y === c[k - 1].y); })()";
await dragBy(await js(pieceAt), 25, 25);
check("a piece moved by hand gives support points at right angles", await js(`[current.wires[1].via.length > 0, ${straight}, document.getElementById('b-wire-reset').disabled]`), [true, true, false]);
const via = await js("JSON.stringify(current.wires[1].via)");
await js("(async () => { const data = JSON.parse(JSON.stringify(bench.exportBench())); await bench.importBench(data); })()"); await idle();
check("support points are part of the exported file", await js("JSON.stringify(current.wires[1].via)"), via);
const moves = await js("(() => { const b = document.querySelector('[data-act=head]').getBoundingClientRect(); return [b.x + 60, b.y + b.height / 2]; })()");
const relative = "(() => { const b = current.boards[0]; return JSON.stringify(current.wires[1].via.map((p) => [p.x - b.x, p.y - b.y])); })()", placed = await js(relative);
await dragBy(moves, 40, 30);
check("support points move along with their board", await js(relative), placed);
await js("(() => { bench.selectWire(1); bench.resetCourse(); })()");
check("a cable can be given back", await js("current.wires[1].via === undefined"), true);
await js("bench.setAngled(false)");
check("cables may hang in curves as well", await js(`${paths}.every((d) => d.includes('C'))`), true);
await js("bench.setAngled(true)");
await js("(async () => { await bench.loadFresh(await api.example('49-stopwatch')); panes.show('breadboard', true); })()"); await idle(); await sleep(900);
const box = "document.querySelector('.bb-picture svg').getAttribute('viewBox').split(' ').map(Number)";
const tall = await js(box);
await js("(() => { const s = document.getElementById('bb-across'); s.value = '2'; s.dispatchEvent(new Event('change')); })()");
const wide = await js(box);
check("breadboards lie side by side", [tall[2] < 800, wide[2] > 1300, wide[3] < tall[3]], [true, true, true]);
const grip = await js("(() => { const g = document.querySelector('.bb-grip'); g.scrollIntoView({ block: 'center', inline: 'center' }); const b = g.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2, b.width / 18]; })()");
await page.mouse.move(grip[0], grip[1]); await page.mouse.down(); await page.mouse.move(grip[0] + 60, grip[1]); await page.mouse.move(grip[0] + 700 * grip[2], grip[1]); await page.mouse.up(); await sleep(400);
check("a breadboard dropped on another one changes places with it", await js("(current.meta.breadboard.order || []).join()"), "1,0");
await js("(() => { const h = [...document.querySelectorAll('.bb-hit')].reduce((p, q) => (p.getTotalLength() > q.getTotalLength() ? p : q)); h.dispatchEvent(new MouseEvent('click', { bubbles: true })); })()"); await sleep(300);
check("a wire on the breadboard shows its handles", await js("document.querySelectorAll('.bb-handle.piece').length > 0"), true);
const bead = await js("(() => { const h = document.querySelector('.bb-handle.piece'); h.scrollIntoView({ block: 'center', inline: 'center' }); const b = h.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()");
await dragBy(bead, 18, 18); await sleep(300);
check("its support points can be moved and are stored", await js("[Object.keys(current.meta.breadboard.via).length, document.getElementById('bb-reset').disabled]"), [1, false]);
await js("bench.undo()"); await idle(); await sleep(300);
check("arranging can be undone", await js("Object.keys(current.meta.breadboard.via || {}).length"), 0);
await js("panes.show('breadboard', false)");

// What is done before the engine is ready is not lost
{
  await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
  await js(`bench.importBench({ boards: [{ ref: "H", module: "mainboard" }], wires: [["H.S0.Y", "H.L0.A"]], steps: [{ set: { "H.S0": 1 }, expect: { "H.L0.A": 1 } }], editor: { inputs: { "H.S5": 1 } } })`); await idle();
  await page.reload();
  await page.waitForFunction("window.nandyard && nandyard.current.wires.length === 1 && document.querySelector('[data-act=\"switch\"]')", { polling: 5 });
  const early = await js(`(() => { const stored = bench.exportBench().editor.inputs; const was = ready; tests.runAll(); return [was, tests.running, stored]; })()`);
  check("before the engine is ready the switch positions are kept and a check can be started", early, [false, true, { "H.S5": 1 }]);
  check("the stored position of a switch shows before the engine is ready", await js("[document.getElementById('status').classList.contains('loading') || ready, document.querySelector('[data-act=switch][data-ref=\"H.S5\"]').classList.contains('on')]"), [true, true]);
  await tap('[data-act="switch"][data-ref="H.S3"]');
  check("a switch shows its new position at once", await js("document.querySelector('[data-act=switch][data-ref=\"H.S3\"]').classList.contains('on')"), true);
  await page.waitForFunction(READY, { timeout: 90000 }); await idle();
  check("early commands run once the engine is ready", await js("[tests.running, tests.results.length, state.units['H.S3'].Y, state.units['H.S5'].Y]"), [false, 1, 1, 1]);
}

// Links are not trusted: a hostile or damaged one must neither freeze the page nor cost the user's bench
{
  const linkTo = (data) => "#j=" + Buffer.from(typeof data === "string" ? data : JSON.stringify(data)).toString("base64url");
  const mainboard = [{ ref: "H", module: "mainboard" }], mine = { boards: mainboard, wires: [["H.S0.Y", "H.L0.A"], ["H.S1.Y", "H.L1.A"]] };
  const open = async (hash) => { await page.goto("about:blank"); await page.goto(url + hash); await page.waitForFunction(READY, { timeout: 90000 }); await idle(); };
  const wires = () => js("current.wires.map((w) => w.a.pin).join()"), ownWires = "H.S0.Y,H.S1.Y";
  await js(`bench.importBench(${JSON.stringify(mine)})`); await idle();
  const deep = { boards: mainboard, wires: [["H.S0.Y", "H.L0.A"]] };
  for (const [name, data] of [
    ["a huge range", { boards: mainboard, wires: [["H.A[0:99999999999]", "H.L0.A"]] }],
    ["a huge range in a test step", { ...deep, steps: [{ set: { "H.S[0:99999999999]": 1 } }] }],
    ["a name from the prototype", { boards: [{ ref: "__proto__", module: "mainboard" }], wires: [] }],
    ["wrong types", { boards: mainboard, wires: 7 }],
    ["broken data", "{"],
  ]) { await open(linkTo(data)); check(`link with ${name} leaves the bench alone`, await wires(), ownWires); }
  await open(linkTo(deep));
  check("link replaces the bench and keeps the own one", [await wires(), await js("bench.keptBench().wires.length")], ["H.S0.Y", 2]);
  await open(linkTo({ boards: mainboard, wires: [["H.S3.Y", "H.L0.A"]] }));
  check("a second link does not push the own bench out", [await wires(), await js("bench.keptBench().wires.length")], ["H.S3.Y", 2]);
  await click("b-recover"); await page.waitForFunction("bitbench.current.wires.length === 2");
  check("the own bench can be brought back", await wires(), ownWires);
  await open("#new");
  check("#new starts with the main board and keeps the own bench", [await wires(), await js("bench.keptBench().wires.length")], ["", 2]);
  await js("bench.recoverBench()"); await idle();
  await page.evaluate(`(() => { const bad = ${JSON.stringify(JSON.stringify({ boards: mainboard, wires: [["H.A[0:99999999999]", "H.L0.A"]] }))}; window.addEventListener("pagehide", () => localStorage.setItem("bitbench-bench", bad)); })()`);
  await open("");
  check("a stored bench that cannot be used does not block the start", await wires(), "");
  await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
}

// Play button in the top bar, keyboard, tooltips, hints, help page
{
  const key = async (...keys) => { for (const k of keys) await page.keyboard.press(k); await idle(); };
  const playing = () => js("[document.getElementById('b-play').getAttribute('aria-pressed'), document.getElementById('b-clock').classList.contains('active')]");
  await js("(async () => { document.activeElement?.blur(); await bench.loadFresh(bench.EMPTY_BENCH); })()"); await idle();
  check("the play button stands left of the code field", await js("(() => { const a = document.getElementById('b-play').getBoundingClientRect(), b = document.getElementById('id-box').getBoundingClientRect(); return a.width > 0 && a.right <= b.left && Math.abs(a.top - b.top) < 20; })()"), true);
  const before = await playing();
  await tap("#b-play"); await idle();
  const on = await playing();
  await key("Space");
  check("play button starts, space stops", [before[0], on[0], (await playing())[0]], ["false", "true", "false"]);
  await key("4");
  check("a digit operates the switch", await js("state.units['H.S3'].Y"), 1);
  await key("4");
  await page.keyboard.down("Shift"); await page.keyboard.down("1"); await idle();
  const pressed = await js("state.units['H.T1'].Y");
  await page.keyboard.up("1"); await page.keyboard.up("Shift"); await idle();
  check("a push button is held for as long as its key", [pressed, await js("state.units['H.T1'].Y")], [1, 0]);
  // Another key: by the small key beside the switch (with the mouse only, see below), and by the list
  await js("bench.ui.keys('H.S3')");
  check("the choice of a key waits for the new one", await js("[document.getElementById('d-keys').open, document.querySelector('.key-choice.active').dataset.id]"), [true, "H.S3"]);
  await page.keyboard.press("s");
  check("a key with a fixed meaning is refused", await js("current.keys['H.S3']"), "4");
  await page.keyboard.press("g"); await page.keyboard.press("Escape"); await idle();
  await key("g");
  check("the new key operates the switch and stands beside it", await js("[document.getElementById('d-keys').open, state.units['H.S3'].Y, document.querySelector('[data-act=\"key\"][data-ref=\"H.S3\"] text').textContent]"), [false, 1, "G"]);
  await key("g", "k");
  await js("document.querySelector('.key-choice[data-id=\"H.S3\"]').click()"); await page.keyboard.press("1"); await idle();
  check("a key in use changes places", await js("[current.keys['H.S3'], current.keys['H.S0']]"), ["1", "g"]);
  await js("document.getElementById('d-keys').close()");
  const carried = await js("(async () => { const link = await bench.createLink(); return [bench.exportBench().editor.keys['H.S3'], link.length < 1500]; })()");
  await js("bench.loadFresh(JSON.parse(JSON.stringify(bench.exportBench())))"); await idle();
  check("the keys survive export and import", [carried, await js("[current.keys['H.S3'], current.keys['H.S0']]")], [["1", true], ["1", "g"]]);
  await js("bench.loadFresh({ boards: [{ ref: 'H', module: 'mainboard' }], wires: [], editor: { keys: { 'H.S0': 'Mod+w', 'H.S1': '<b>' } } })"); await idle();
  check("unusable keys from a file are replaced", await js("[current.keys['H.S0'], current.keys['H.S1']]"), ["1", "2"]);
  await js("bench.resetInputKeys()"); await idle();
  const desk = await browser.newPage();
  await desk.setViewport({ width: 1180, height: 820 });
  await desk.goto(url + "#new"); await desk.waitForFunction(READY, { timeout: 90000 });
  await desk.click('[data-act="key"][data-ref="H.S3"]');
  check("with the mouse a click on the key beside a switch asks for a new one", await desk.evaluate("[document.getElementById('d-keys').open, document.querySelector('.key-choice.active').dataset.id]"), [true, "H.S3"]);
  await desk.close(); await page.bringToFront();
  await js("document.getElementById('id-field').focus()"); await page.keyboard.press("4"); await page.keyboard.press("Space"); await idle();
  check("keys typed into a field do not operate the bench", [await js("state.units['H.S3'].Y"), (await playing())[0]], [0, "false"]);
  await js("(() => { const f = document.getElementById('id-field'); f.value = ''; f.blur(); })()");
  await js("document.getElementById('b-play').focus({ focusVisible: true })"); await sleep(600);
  check("the tooltip names the button and its key", await js("(() => { const t = document.getElementById('tip'); return [!!t && !t.hidden, t?.querySelectorAll('kbd').length > 0]; })()"), [true, true]);
  await js("document.activeElement.blur()");
  await key("?");
  check("the question mark opens the help with the table of keys", await js("[document.getElementById('d-help').open, document.querySelectorAll('#d-help-keys tr').length > 15]"), [true, true]);
  await js("document.getElementById('d-help').close()");

  // An exercise is solved by following nothing but the hints
  await page.goto("about:blank"); await page.goto(url + "#" + code + "/task");
  await page.waitForFunction("window.bitbench && bitbench.ready && bitbench.current.meta.task === true && bitbench.pending === 0", { timeout: 90000 });
  check("an exercise offers hints", await js("!document.getElementById('b-hint').hidden"), true);
  await key("h");
  check("the first hint highlights one pin", await js("[document.querySelectorAll('.pin.hint').length, !document.getElementById('hint-box').hidden, document.getElementById('hint-text').textContent.length > 10]"), [1, true, true]);
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/hint1.png" });
  await key("h");
  check("the second hint shows the whole connection", await js("[document.querySelectorAll('.pin.hint').length, document.querySelectorAll('.hint-line').length]"), [2, 1]);
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/hint2.png" });
  for (let n = 0; n < 40; n++) {
    await key("h");
    const pins = await js("hint.pins()");
    if (pins.length !== 2) { if (!pins.length) break; continue; }
    for (const p of pins) await tap(`[data-key$="|${p}"]`);
    await idle();
  }
  await js("tests.runAll()"); await idle();
  check("following the hints solves the exercise", await js("[current.wires.length > 0, tests.results.length > 0, tests.results.every((r) => !r.error && r.checks.every((c) => c.ok))]"), [true, true, true]);
  const help = await browser.newPage();
  await help.goto(new URL("help.html", url).href);
  await help.waitForFunction("document.querySelectorAll('.keys tr').length > 20");
  check("the help page has its sections, tables of keys and no raw keys", await help.evaluate("[document.querySelectorAll('h2').length > 4, /\\b(help|key|toolbar)\\.[a-z]/.test(document.body.textContent)]"), [true, false]);
  await help.close();
  await js("bench.loadFresh(bench.EMPTY_BENCH)"); await idle();
}

// Importing an unknown module asks on purpose for a file that does not exist
const expected404 = problems.some((m) => m.includes("modules/doesnotexist.json"));
check("no errors in the browser console", problems.filter((m) => !m.includes("doesnotexist") && !(expected404 && m.includes("status of 404"))), []);
await page.screenshot({ path: process.env.SCREENSHOT || "/tmp/e2e.png" });
await browser.close();
console.log(failures ? failures + " checks failed" : "all checks passed");
process.exit(failures ? 1 : 0);
