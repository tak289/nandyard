/**
 * The bench as the other parts of the program see it. Its own parts live in the folder bench/: the shared state
 * (state.ts), drawing (boards.ts, courses.ts, wiring.ts, levels.ts, view.ts), the circuit on its way to the engine
 * (circuit.ts), operation (pointer.ts, operating.ts, inputs.ts), changes (editing.ts) and loading and storing
 * (loading.ts, storage.ts).
 */
import { engine, sendLogLevel } from "./bench/connection";
import { updateHistoryButtons } from "./bench/loading";
import { loadModules, moduleDef } from "./bench/modules";
import { MAINBOARD, MINIBOARD, baseRef, suppliedWires } from "./setup";
import type { Setup } from "./types";
import "./bench/pointer";

export { board, current, onBench, onExport, onSelection, onSend, onState, onWires, pinOf, selectedPin, state, ui, unitInfo, view, type LoadOptions } from "./bench/state";
export { layout, loadModules, moduleDef } from "./bench/modules";
export { draw, reloadModules } from "./bench/draw";
export { angled, courseOf, looseWires } from "./bench/courses";
export { applyState, notify, showStatus } from "./bench/levels";
export { pan, showAll, zoom } from "./bench/view";
export { brokenWireNow, loadCircuit, send, sendSetup, setBrokenWire, setup } from "./bench/circuit";
export { inputs } from "./bench/inputs";
export { pressInputKey } from "./bench/operating";
export {
  addBoard, addOwn, addWires, autoArrange, clearSelection, removeWire, resetCourse, resetInputKeys, selectWire, selectedWireIndex,
  rebuildOwn, setAllWires, setAngled, setDisabledWires, setHidden, setInputKey, showHint, toggleWire,
} from "./bench/editing";
export { createLink, exportFile, importBench, importFile, loadFresh, recoverBench, redo, remember, replaceBench, undo } from "./bench/loading";
export { exportBench, keepBench, keptBench, markLoaded, save, savedBench } from "./bench/storage";

export const EMPTY_BENCH: Setup = { boards: [{ ref: "H", module: MAINBOARD }] };
/** What a first visit finds: the mini board, whose circuit only waits for the clock. */
export async function firstBench(): Promise<Setup> {
  await loadModules([MINIBOARD]);
  const ref = baseRef(MINIBOARD);
  return { boards: [{ ref, module: MINIBOARD }], wires: suppliedWires(moduleDef(MINIBOARD), ref) };
}
/** True once the engine has started. */
export const isReady = (): boolean => engine.ready;
/** True while several commands are unanswered; periodic commands such as the clock then skip a beat. */
export const engineBusy = (): boolean => engine.busy;
/** Number of commands that have not been answered yet. */
export const pendingCommands = (): number => engine.pending;
/** Sends a command to the engine and waits for its answer. */
export const ask: typeof engine.ask = (command) => engine.ask(command);

/** At start: brings the undo and redo buttons into their initial state and starts the engine. */
export function start(): void { updateHistoryButtons(); sendLogLevel(); }
