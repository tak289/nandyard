/**
 * Hints for exercises: each press of the button reveals a little more about the next step. First a wire that does not
 * belong there, then the pin at which something is missing, then the pin it has to be connected with.
 */
import * as api from "./api";
import * as bench from "./bench";
import { $, errorText } from "./dom";
import { onLanguageChange, tr } from "./i18n";
import { logger } from "./log";
import { compareWiring, partsOf, tracesOf, type Pair } from "./solution";
import { tests } from "./tests";

const log = logger("hint");

/** One hint: its text and what it highlights. */
interface Hint { text: () => string; pins?: string[]; wire?: number }
let hints: Hint[] = [], level = -1;
/** The wiring the hints were made for. */
let wiring = "";
/** The wiring that the test steps were last run with: their results say nothing about a later one. */
let tested = "";

const wiringNow = (): string => JSON.stringify([bench.current.boards.map((b) => b.ref), bench.current.wires.map((w) => [w.a.pin, w.b.pin, !!w.disabled])]);

/** The wires of the sample solution: those the exercise carries, otherwise those of the example it was made from. */
async function solution(): Promise<string[][] | null> {
  const { solution: own, name } = bench.current.meta;
  if (own?.length) return own;
  if (!name || !(await api.examples()).some((example) => example.id === name)) return null;
  return (await api.example(name)).wires || null;
}

/** Works out the hints for the present wiring, from the vaguest to the clearest. */
async function findHints(): Promise<Hint[]> {
  const rows = await solution();
  if (!rows) return [{ text: () => tr("hint.none") }];
  const done: Hint = { text: () => tr("hint.complete", tr("test.runAll")) };
  // A circuit that passes its test is right, however it was built.
  const steps = tests.steps();
  if (steps.length && tested === wiringNow() && steps.every((_, i) => { const r = tests.results[i]; return !!r && !r.error && r.checks.every((c) => c.ok); })) return [{ text: () => tr("task.solved", steps.length) }];
  const { wires, boards, params, meta } = bench.current, enabled = wires.map((w, index) => ({ w, index })).filter(({ w }) => !w.disabled), fixed = tracesOf(boards, bench.layout);
  const { wrong, missing } = compareWiring(rows, enabled.map(({ w }): Pair => [w.a.pin, w.b.pin]), partsOf({ ...meta, boards, params }, bench.layout, fixed), fixed);
  const list: Hint[] = [];
  if (wrong.length) {
    const { w, index } = enabled[wrong[0]];
    list.push({ text: () => tr("hint.wrong", w.a.pin, w.b.pin), wire: index, pins: [w.a.pin, w.b.pin] });
  }
  if (missing.length) {
    const [a, b] = missing[0], off = wires.findIndex((w) => w.disabled && ((w.a.pin === a && w.b.pin === b) || (w.a.pin === b && w.b.pin === a)));
    const absent = [a, b].map((pin) => pin.split(".")[0]).find((ref) => ref !== "BUS" && !bench.board(ref));
    if (absent) list.push({ text: () => tr("hint.board", absent) });
    else if (off >= 0) list.push({ text: () => tr("hint.disabled", a, b), wire: off, pins: [a, b] });
    else list.push({ text: () => tr("hint.from", a), pins: [a] }, { text: () => tr("hint.connect", a, b), pins: [a, b] });
  }
  return list.length ? list : [done];
}

function draw(): void {
  const hint = hints[level];
  $("hint-box").hidden = !hint;
  $("hint-text").textContent = hint ? hint.text() : "";
  bench.showHint(hint?.pins || [], hint?.wire ?? -1);
}

export const hint = {
  /** Shows the next hint; after the clearest one it starts over. */
  async next(): Promise<void> {
    if (!bench.current.meta.task) return;
    try {
      const now = wiringNow();
      if (now !== wiring || !hints.length || level < 0) {
        const found = await findHints();
        // The wiring may have changed while the solution was being fetched.
        if (now !== wiringNow()) return;
        hints = found; wiring = now; level = -1;
      }
      level = (level + 1) % hints.length;
      log.info("hint", level + 1, "of", hints.length);
      draw();
    } catch (error) { log.warn("no hint", error); bench.notify(tr("status.error", errorText(error))); }
  },
  /** Takes the hint away. */
  clear(): void { hints = []; level = -1; draw(); },
  /** The pins highlighted now, for tests. */
  pins(): string[] { return hints[level]?.pins || []; },
};

bench.onState.push((message) => { if (message.t === "verified" || (message.t === "state" && message.kind.startsWith("step"))) tested = wiringNow(); });
$("b-hint").onclick = () => { void hint.next(); };
$("hint-close").onclick = () => hint.clear();
// A step taken makes the hint pointless. Selecting a wire or a pin does not.
bench.onWires.push(() => { if (level >= 0 && wiringNow() !== wiring) hint.clear(); });
bench.onBench.push(() => { $("b-hint").hidden = !bench.current.meta.task; hint.clear(); });
onLanguageChange(() => { if (level >= 0) draw(); });
