/** The keyboard shortcuts of the bench. Without actions, so that the help page can list them as well. */
import type { Shortcut } from "./shortcuts";

/** Actions of the keys that have no button. */
export interface BenchActions {
  speed(change: number): void;
  zoom(factor: number): void; pan(x: number, y: number): void; clearSelection(): void;
}
/** How far an arrow key moves the bench, in pixels. */
const PAN = 60;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [PAN, 0], ArrowRight: [-PAN, 0], ArrowUp: [0, PAN], ArrowDown: [0, -PAN] };

export function benchShortcuts(actions?: BenchActions): Shortcut[] {
  return [
    { keys: ["Space"], text: "toolbar.clockHint", button: "b-play" },
    { keys: ["s"], text: "toolbar.stepHint", button: "b-step", repeat: true },
    { keys: ["r"], text: "toolbar.resetHint", button: "b-restart" },
    { keys: [",", "."], text: "key.speed", run: (key) => actions?.speed(key === "." ? 1 : -1) },
    { keys: [], show: ["1", "…", "9"], text: "keys.help" },
    { keys: ["k"], text: "keys.hint", button: "b-keys" },
    { keys: ["n"], text: "test.nextHint", button: "tests-next" },
    { keys: ["c"], text: "test.runAllHint", button: "tests-all" },
    { keys: ["h"], text: "hint.buttonHint", button: "b-hint" },
    { keys: ["Delete", "Backspace"], show: ["Delete"], text: "toolbar.removeWire", button: "b-wire-remove" },
    { keys: ["x"], text: "toolbar.disableWireHint", button: "b-wire-disable" },
    { keys: ["Escape"], text: "key.escape", run: () => actions?.clearSelection() },
    { keys: ["Mod+z"], text: "toolbar.undo", button: "b-undo", repeat: true },
    { keys: ["Mod+y", "Mod+Shift+z"], text: "toolbar.redo", button: "b-redo", repeat: true },
    { keys: ["m"], text: "modules.title", button: "b-module" },
    { keys: ["e"], text: "examples.title", button: "b-examples" },
    { keys: ["l"], text: "toolbar.levelsHint", button: "b-levels" },
    { keys: ["f"], text: "toolbar.showAll", button: "b-showall" },
    { keys: ["+", "-", "="], show: ["+", "-"], text: "key.zoom", repeat: true, run: (key) => actions?.zoom(key === "-" ? 1 / 1.2 : 1.2) },
    { keys: Object.keys(ARROWS), text: "key.pan", repeat: true, run: (key) => actions?.pan(...ARROWS[key]) },
    { keys: ["?", "F1"], text: "toolbar.help", button: "b-help" },
  ];
}
