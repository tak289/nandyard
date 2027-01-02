/** The module definitions of the boards and their layouts. */
import * as api from "../api";
import { tr } from "../i18n";
import { computeLayout } from "../layout";
import { logger } from "../log";
import type { Layout, ModuleDef } from "../types";
import { engine } from "./connection";

const log = logger("bench");
// Without a prototype, so that a module called "constructor" in a link is not taken for a loaded one.
const moduleDefs: Record<string, ModuleDef> = Object.create(null) as Record<string, ModuleDef>;
let layouts: Record<string, Layout> = {};

/**
 * Fetches the module definitions that are still missing and passes them on to the engine.
 * @param ids module ids that are about to be used
 * @throws if the catalog does not have one of them
 */
export async function loadModules(ids: string[]): Promise<void> {
  const missing = [...new Set(ids)].filter((id) => !moduleDefs[id]);
  if (!missing.length) return;
  const defs = await Promise.all(missing.map((id) => api.module(id).catch(() => { throw new Error(tr("import.unknownModule", id)); })));
  const added: Record<string, ModuleDef> = {};
  missing.forEach((id, i) => { moduleDefs[id] = added[id] = defs[i]; });
  log.debug("modules loaded", missing.join(" "));
  engine.tell({ t: "modules", defs: added });
}

/** Fetches the definitions of these modules again, in the present language, and forgets all others. */
export async function refreshModules(ids: string[]): Promise<void> {
  const defs = await Promise.all(ids.map((id) => api.module(id)));
  for (const id in moduleDefs) delete moduleDefs[id];
  ids.forEach((id, i) => (moduleDefs[id] = defs[i]));
  layouts = {};
}

/**
 * The layout of a module, computed on first use.
 * @throws if the definition of the module has not been loaded
 */
export function layout(module: string): Layout {
  if (!layouts[module]) {
    const def = moduleDefs[module];
    if (!def) throw new Error(tr("import.unknownModule", module));
    layouts[module] = computeLayout(def);
  }
  return layouts[module];
}
/** The definition of a loaded module. */
export function moduleDef(module: string): ModuleDef { return layout(module).def; }
