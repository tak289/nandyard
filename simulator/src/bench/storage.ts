/** The bench in the storage of the browser, and the bench as a setup. */
import { tr } from "../i18n";
import { logger } from "../log";
import { fingerprint, hasWork, inputPositions, setupOf } from "../setup";
import type { Setup } from "../types";
import { importedInputs } from "./inputs";
import { notify } from "./levels";
import { current, onExport, state, unitInfo, view } from "./state";

const log = logger("bench");
const STORE = "bitbench-bench";
/** The last bench of the user's own that something else replaced, and the mark of what was loaded since. */
const KEPT_STORE = "nandyard-kept-bench", LOADED_STORE = "nandyard-loaded";

/** The bench as a setup that can be stored, shared and loaded again (see setup.ts). Other parts add to its editor section. */
export function exportBench(): Setup {
  const setup = setupOf(current, { ...(importedInputs || inputPositions(unitInfo, state)) }, view);
  for (const listener of onExport) listener(setup.editor);
  return setup;
}

/** Nothing is saved before the first load; otherwise the empty bench at start would overwrite the saved one. */
let loaded = false;
/** From now on the bench is saved. */
export function setLoaded(): void { loaded = true; }
let storageFailed = false;
/** Stores the bench in the browser so that it is there again after a reload. */
export function save(): void {
  if (!loaded) return;
  try { localStorage.setItem(STORE, JSON.stringify(exportBench())); storageFailed = false; }
  catch (error) {
    // Said once: after a reload the work would be gone.
    if (!storageFailed) { storageFailed = true; log.warn("bench not stored", error); notify(tr("status.notStored")); }
  }
}
window.addEventListener("pagehide", save);

/** The bench stored by an earlier visit, or null. */
export function savedBench(): Setup | null {
  try { return JSON.parse(localStorage.getItem(STORE) || "null") as Setup | null; } catch { return null; }
}

/** Keeps a bench for recoverBench, whatever is in it. */
export function keepBench(setup: Setup): void {
  try { localStorage.setItem(KEPT_STORE, JSON.stringify(setup)); } catch { /* storage full or blocked */ }
}

/** The bench that recoverBench would bring back, or null. */
export function keptBench(): Setup | null {
  try { return JSON.parse(localStorage.getItem(KEPT_STORE) || "null") as Setup | null; } catch { return null; }
}

/**
 * Keeps a bench that another one has replaced, if it holds work of the user, and marks the new one as loaded.
 * @returns true if it was kept
 */
export function keepIfOwn(before: Setup): boolean {
  let mark: string | null = null;
  try { mark = localStorage.getItem(LOADED_STORE); } catch { /* storage blocked */ }
  const own = fingerprint(before) !== mark && hasWork(before);
  if (own) keepBench(before);
  markLoaded();
  return own;
}

/** Marks the bench as it is now as loaded: until it is changed, it is not work of the user. */
export function markLoaded(): void {
  try { localStorage.setItem(LOADED_STORE, fingerprint(exportBench())); } catch { /* storage full or blocked */ }
}
