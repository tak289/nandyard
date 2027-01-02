/** Loading another bench: from a setup, a file or a link, and with undo and redo. */
import { $, errorText, fileName } from "../dom";
import { History } from "../history";
import { tr } from "../i18n";
import { writeLink } from "../link";
import { logger } from "../log";
import { SetupError, benchOf, linkSetup, readSetup, viewOf } from "../setup";
import type { Bench, Savepoint, Setup } from "../types";
import { bringInputs, send, sendSetup } from "./circuit";
import { followBench } from "./courses";
import { draw } from "./draw";
import { notify } from "./levels";
import { layout, loadModules, useOwn } from "./modules";
import { placeAutomatically, placeByLayout } from "./placing";
import { current, onBench, select, setCurrent, setState, shown, type LoadOptions } from "./state";
import { exportBench, keepIfOwn, keptBench, setLoaded } from "./storage";
import { moveView, showAll } from "./view";

const log = logger("bench");

/**
 * Loads a setup onto the bench.
 * @param data a setup in the current format or in the German format of early development versions
 * @param options keep: used by undo and redo; the engine keeps its state and the view stays
 * @throws with a translated message if the setup cannot be used; the bench is then unchanged
 */
export async function importBench(data: Setup, options: LoadOptions = {}): Promise<void> {
  let d: Setup, next: Bench;
  try {
    const read = readSetup(data);
    d = read.setup;
    if (read.dropped.length) log.warn("left out, not in the right form:", read.dropped.join(", "));
    useOwn(d.modules || []);
    await loadModules(d.boards.map((b) => String(b.module)));
    next = benchOf(d, layout);
  } catch (error) { useOwn(current.meta.modules || []); throw error instanceof SetupError ? new Error(tr(error.key, ...error.values)) : error; }

  // Everything was readable: make it the current bench.
  const previous = current;
  // Undo and redo leave the cables as the reader has laid them meanwhile.
  if (options.keep && next.meta.cables && previous.meta.cables) next.meta.cables = previous.meta.cables;
  setCurrent(next);
  followBench();
  // A setup without stored positions, such as an example, is placed as its layout says, otherwise automatically.
  if (!d.editor?.positions && !placeByLayout(d.layout) && shown().length > 2) placeAutomatically();
  select(null);
  if (!options.keep) { bringInputs(d.editor?.inputs || null); setState(null); }
  // Only a bench that can be drawn is stored. Otherwise a broken one would come back with every visit.
  try { draw(); }
  catch (error) { setCurrent(previous); followBench(); useOwn(previous.meta.modules || []); draw(); throw error; }
  setLoaded();
  const view = viewOf(d);
  if (options.keep) { /* the view stays */ }
  else if (view) moveView(view);
  else showAll();
  if (!options.keep) send({ t: "clear" });
  sendSetup();
  log.info("bench loaded:", next.meta.name || "(unnamed)", next.boards.length, "boards,", next.wires.length, "wires");
  for (const listener of onBench) listener(d, options);
}

/** Every change of the bench can be undone: the whole bench is remembered before it. */
const history = new History(() => JSON.stringify(exportBench()), (entry) => importBench(JSON.parse(entry) as Setup, { keep: true }), updateHistoryButtons);
/** Remembers the bench as it is now; call it before every change. */
export const remember = (): void => history.remember();
export const undo = (): Promise<void> => history.undo();
export const redo = (): Promise<void> => history.redo();
/** Undo and redo can only be chosen while there is something to go to. */
export function updateHistoryButtons(): void {
  $<HTMLButtonElement>("b-undo").disabled = !history.canUndo;
  $<HTMLButtonElement>("b-redo").disabled = !history.canRedo;
}

/** Like importBench, but the previous bench can be brought back with undo. */
export async function loadFresh(data: Setup): Promise<void> {
  await replaceBench(data, exportBench());
}

/**
 * Loads a setup in place of another bench, which undo brings back. If that one holds work of the user, it is
 * kept beyond a reload as well: a link must not cost anybody their circuit.
 * @returns true if the former bench was kept
 */
export async function replaceBench(data: Setup, before: Setup): Promise<boolean> {
  const text = JSON.stringify(before);
  await importBench(data);
  history.remember(text);
  return keepIfOwn(before);
}

/** Brings back the last bench of the user's own that a link, an example or a file replaced. */
export async function recoverBench(): Promise<void> {
  const kept = keptBench();
  if (!kept) return;
  try { await loadFresh(kept); notify(tr("file.recovered")); }
  catch (error) { log.warn("kept bench unusable", error); notify(tr("import.failed", errorText(error))); }
}

/** Offers the bench as a JSON file for download. */
export function exportFile(): void {
  const data = exportBench();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
  a.download = fileName(data.name, ".json");
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Loads a bench from a JSON file chosen by the user and reports success or failure in the status line. */
export async function importFile(file: File): Promise<void> {
  try { await loadFresh(JSON.parse(await file.text()) as Setup); notify(tr("import.loaded", file.name)); }
  catch (error) { log.warn("import failed", error); notify(tr("import.failed", errorText(error))); }
}

/** Builds an address that contains the whole bench, as an exercise or at a saved state if wanted (see link.ts). */
export async function createLink(asTask = false, at?: Savepoint): Promise<string> {
  return location.href.split("#")[0] + await writeLink(linkSetup(exportBench(), asTask, at));
}
