/** Draws the whole bench. */
import { drawBoards } from "./boards";
import { completeKeys } from "./inputs";
import { applyState } from "./levels";
import { refreshModules } from "./modules";
import { current, view } from "./state";
import { moveView } from "./view";
import { drawWires } from "./wiring";

/** Draws the whole bench from scratch: boards, wires, view and the current engine state. */
export function draw(): void {
  completeKeys();
  drawBoards();
  showWires();
  moveView(view);
}
/** Draws wires and selection again, with the levels. */
export function showWires(): void { drawWires(); applyState(); }

/** After a change of language: fetches the definitions of the boards on the bench again and redraws them. */
export async function reloadModules(): Promise<void> {
  await refreshModules([...new Set(current.boards.map((b) => b.module))]);
  draw();
}
