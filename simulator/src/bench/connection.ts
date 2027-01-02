/** The engine of the bench: its worker starts with the first command. */
import { Engine } from "../engine";
import { levelOf, logger, onLevelChange } from "../log";

export const engineLog = logger("engine");
export const engine = new Engine(() => new Worker(new URL("../worker.ts", import.meta.url), { type: "module" }));
/** Tells the engine how much it should log. This also starts it, even if the catalog and thus all modules are missing. */
export function sendLogLevel(): void { engine.tell({ t: "logLevel", level: levelOf("engine") }); }
onLevelChange(sendLogLevel);
