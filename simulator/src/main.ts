/** Nandyard: start of the application and the buttons of the toolbar. */
import "./style.css";
import type { Setup } from "./types";
import * as api from "./api";
import * as bench from "./bench";
import * as dom from "./dom";
import { $, errorText } from "./dom";
import { flag } from "./flags";
import { readLink } from "./link";
import { formatNumber, initLanguage, language, onLanguageChange, tr } from "./i18n";
import * as log from "./log";
import { tests } from "./tests";
import { timing } from "./timing";
import * as panes from "./panes";
import "./wires";
import * as states from "./states";
import { truth } from "./truth";
import * as formula from "./formula";
import { showTab } from "./ribbon";
import * as vector from "./vector";
import { breadboard } from "./breadboard";
import { VERSION, openCode } from "./dialogs";
import * as creator from "./creator";
import "./library";
import { hint } from "./hint";
import "./keys";
import { benchShortcuts } from "./bench-keys";
import { installShortcuts } from "./shortcuts";
import { installTips } from "./tips";
import { describePart } from "./bench-tips";

const mainLog = log.logger("main");

// ---------------------------------------------------------------- clock and time

let clockRunning = false;
let clockTimer: number | undefined;
/** Starts or stops the timer of the free-running clock according to the button and the chosen speed. */
function updateClock(): void {
  clearInterval(clockTimer);
  $("b-clock").classList.toggle("on", clockRunning);
  $("b-clock").textContent = tr(clockRunning ? "clock.pause" : "clock.run");
  $("b-play").classList.toggle("on", clockRunning);
  $("b-play").setAttribute("aria-pressed", String(clockRunning));
  // One command is half a period, so a speed of f hertz needs a command every 500/f milliseconds.
  // A beat is skipped while the engine is busy, so that commands never pile up.
  if (clockRunning) clockTimer = window.setInterval(() => { if (!bench.engineBusy()) bench.send({ t: "clock" }); }, 500 / Number($<HTMLSelectElement>("s-speed").value));
}
function setClock(running: boolean): void { clockRunning = running; $("b-play").classList.remove("invite"); updateClock(); }
$("b-clock").onclick = $("b-play").onclick = () => setClock(!clockRunning);
$("s-speed").onchange = updateClock;
$("b-step").onclick = () => { bench.send({ t: "clock" }); bench.send({ t: "clock" }); };
$("b-restart").onclick = () => bench.send({ t: "restart" });
// Oscillators and monostables (555) keep running in real time.
window.setInterval(() => {
  if (bench.engineBusy() || !bench.state) return;
  for (const unit of bench.unitInfo.values()) if (unit.model === "OSCILLATOR" || unit.model === "MONOSTABLE") return bench.send({ t: "wait" });
}, 400);

// ---------------------------------------------------------------- toolbar

$("b-wire-remove").onclick = () => bench.removeWire();
$("b-wire-disable").onclick = () => bench.toggleWire();
$("b-wire-reset").onclick = bench.resetCourse;
$("b-angled").onclick = () => bench.setAngled(!bench.angled);
$("b-showall").onclick = bench.showAll;
/** Says on the button how many boards are shown, if not all of them are. */
function updateBoardsButton(): void {
  const all = bench.current.boards.length, seen = bench.current.boards.filter((b) => !b.hidden).length;
  $("b-boards").textContent = tr("toolbar.boards") + (seen < all ? ` ${seen}/${all}` : "");
  $("b-boards").classList.toggle("on", seen < all);
}
bench.onWires.push(updateBoardsButton);
$("b-arrange").onclick = bench.autoArrange;
$("b-undo").onclick = () => { void bench.undo(); };
$("b-redo").onclick = () => { void bench.redo(); };
$("b-levels").onclick = () => { const on = document.body.classList.toggle("levels"); $("b-levels").classList.toggle("on", on); };

// ---------------------------------------------------------------- keyboard and tooltips

/** Push buttons held by keyboard: key -> function that lets the button go. */
const held = new Map<string, () => void>();
const release = (code: string): void => { held.get(code)?.(); held.delete(code); };
window.addEventListener("keyup", (e) => release(e.code));
window.addEventListener("blur", () => { for (const code of [...held.keys()]) release(code); });

const shortcuts = benchShortcuts({
  speed(change) {
    const select = $<HTMLSelectElement>("s-speed");
    select.selectedIndex = Math.max(0, Math.min(select.options.length - 1, select.selectedIndex + change));
    updateClock();
    bench.notify(select.options[select.selectedIndex].text);
  },
  zoom: bench.zoom, pan: bench.pan,
  clearSelection() { bench.clearSelection(); hint.clear(); },
});
installShortcuts(shortcuts, (key, event) => {
  const letGo = bench.pressInputKey(key, event.repeat);
  if (letGo && !event.repeat) { release(event.code); held.set(event.code, letGo); }
  return !!letGo;
});
installTips(shortcuts, describePart);

// ---------------------------------------------------------------- language

/** Fetches the texts of a loaded example in the new language: title, step texts, programs and sources. */
async function updateExampleTexts(): Promise<void> {
  const id = bench.current.meta.name;
  if (!id || !(await api.examples()).some((e) => e.id === id)) return;
  const fresh = await api.example(id), meta = bench.current.meta;
  meta.title = fresh.title; meta.folder = fresh.folder; meta.sources = fresh.sources;
  if (fresh.programs && meta.programs && fresh.programs.length === meta.programs.length) meta.programs = fresh.programs;
  // Step texts are only replaced while the steps are still those of the example.
  const steps = fresh.steps || [];
  if (tests.program < 0 && meta.steps && meta.steps.length === steps.length) meta.steps.forEach((step, i) => { if (steps[i].text) step.text = steps[i].text; });
}

let started = false;
onLanguageChange(() => {
  for (const option of $<HTMLSelectElement>("s-speed").options) option.textContent = formatNumber(Number(option.value)) + " Hz";
  $("b-language").replaceChildren(flag(language()));
  updateClock();
  updateBoardsButton();
  if (!started) return;
  bench.reloadModules().then(updateExampleTexts).catch(() => { /* the texts stay in the old language */ }).finally(() => {
    bench.showStatus();
    tests.show(tests.isOpen());
    timing.draw(); timing.updateButton();
    bench.save();
  });
});

// ---------------------------------------------------------------- start

/** Draws attention to the play button, until it is pressed. */
const invite = (): void => $("b-play").classList.add("invite");
/**
 * Opens the example of the first visit in place of another bench, with its clock at rest. Work of the user is kept.
 * @param before the bench that it replaces
 */
async function openStart(before: Setup): Promise<void> {
  setClock(false);
  try { if (await bench.replaceBench(await bench.firstBench(), before)) bench.notify(tr("file.kept", tr("file.recover"))); invite(); }
  catch (e) { mainLog.warn("start example unusable", e); bench.notify(tr("import.failed", errorText(e))); await bench.importBench(before); }
}

/**
 * Starts the application: language, catalog, then the bench. The bench comes from the address if it carries
 * one, otherwise from the last visit, otherwise it is the example that only waits for the clock. "#start" always opens that one.
 * A link that cannot be used changes nothing. The address "#new" starts without the bench of the last visit, in case that one does not load.
 */
async function start(): Promise<void> {
  let openAddress = async (): Promise<void> => {};
  mainLog.info("Nandyard", VERSION);
  // The catalog is requested together with the texts; an error shows below, where its index is needed.
  api.init().catch(() => { /* asked again below */ });
  await initLanguage();
  bench.showStatus();
  try {
    await api.init();
    let linked = null;
    const hash = location.hash;
    try { linked = await readLink(location.hash); }
    catch (e) { mainLog.warn("share link unreadable", e); bench.notify(tr("share.unreadable")); }
    // Remove the data from the address, so that a reload does not load the shared bench over later changes.
    if (hash) history.replaceState(null, "", location.pathname + location.search);
    const stored = bench.savedBench(), usable = stored && (stored.boards || "platinen" in stored) ? stored : null;
    if (linked) {
      try { if (await bench.replaceBench(linked, usable ?? bench.EMPTY_BENCH)) bench.notify(tr("file.kept", tr("file.recover"))); }
      catch (e) { mainLog.warn("shared bench unusable", e); bench.notify(tr("import.failed", errorText(e))); linked = null; }
    }
    if (hash === "#start" && usable) await openStart(usable);
    else if (!linked) {
      const fresh = hash === "#new", first = !usable && !fresh;
      try {
        await bench.importBench(first ? await bench.firstBench() : usable && !fresh ? usable : bench.EMPTY_BENCH);
        if (first) { bench.markLoaded(); invite(); }
      }
      catch (e) { mainLog.warn("stored bench unusable, starting empty", e); if (usable) bench.keepBench(usable); await bench.importBench(bench.EMPTY_BENCH); }
      if (usable && fresh) bench.keepBench(usable);
    }
    const setup = linked;
    // Going to a state needs the running engine, which starts below.
    openAddress = async () => { if (setup?.atSavepoint) states.openLinked(setup); else if (hash !== "#new" && hash !== "#start") await openCode(hash); };
  } catch (e) { mainLog.error("catalog not available", e); bench.notify(tr("status.catalogFailed", errorText(e))); }
  bench.start();
  started = true;
  await openAddress();
}
void start();

// An address with a code or a shared bench that is entered while the page is running.
window.addEventListener("hashchange", () => {
  if (!started || location.hash.length < 2) return;
  const hash = location.hash;
  void (async () => {
    try {
      const setup = await readLink(location.hash);
      history.replaceState(null, "", location.pathname + location.search);
      if (setup) {
        try { if (await bench.replaceBench(setup, bench.exportBench())) bench.notify(tr("file.kept", tr("file.recover"))); }
        catch (e) { mainLog.warn("shared bench unusable", e); bench.notify(tr("import.failed", errorText(e))); return; }
        if (setup.atSavepoint) states.openLinked(setup);
      } else if (hash === "#new") await bench.loadFresh(bench.EMPTY_BENCH);
      else if (hash === "#start") await openStart(bench.exportBench());
      else await openCode(hash);
    } catch (e) { mainLog.warn("share link unreadable", e); bench.notify(tr("share.unreadable")); }
  })();
});

// Access for the browser tests and for trying things out in the console, for example nandyard.log.setLevel("debug").
// The former name of the application stays available, scripts may use it.
declare global { interface Window { nandyard: unknown; bitbench: unknown } }
window.nandyard = window.bitbench = {
  bench, tests, timing, api, panes, breadboard, vector, log, setClock, hint, truth, showTab, formula, states, dom, creator,
  get current() { return bench.current; }, get state() { return bench.state; }, get ready() { return bench.isReady(); },
  get pending() { return bench.pendingCommands(); },
};
