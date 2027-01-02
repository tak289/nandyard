/** The module definitions of the boards and their layouts. */
import * as api from "../api";
import { tr } from "../i18n";
import { computeLayout } from "../layout";
import { logger } from "../log";
import { isOwn } from "../own";
import type { Layout, ModuleDef } from "../types";
import { engine } from "./connection";

const log = logger("bench");
// Without a prototype, so that a module called "constructor" in a link is not taken for a loaded one.
const moduleDefs: Record<string, ModuleDef> = Object.create(null) as Record<string, ModuleDef>;
let layouts: Record<string, Layout> = {};

/** Grows whenever a board built by the user changes, for everything that keeps what it computed from a layout. */
export let layoutVersion = 0;
/** What the engine needs of a board: everything but the places of its parts. */
const forEngine = (def: ModuleDef): string => JSON.stringify({ ...def, wires: undefined, groups: def.groups.map((group) => ({ ...group, at: undefined })) });

/** Takes over boards built by users, in place of earlier versions of them. They are not in the catalog. */
export function useOwn(defs: ModuleDef[]): void {
  for (const def of defs) {
    const before = moduleDefs[def.id] as ModuleDef | undefined;
    if (before === def) continue;
    moduleDefs[def.id] = def;
    delete layouts[def.id];
    layoutVersion++;
    if (!before || forEngine(before) !== forEngine(def)) engine.tell({ t: "modules", defs: { [def.id]: def } });
  }
}

/**
 * Fetches the module definitions that are still missing and passes them on to the engine.
 * @param ids module ids that are about to be used
 * @throws if the catalog does not have one of them
 */
export async function loadModules(ids: string[]): Promise<void> {
  const missing = [...new Set(ids)].filter((id) => !moduleDefs[id]);
  if (!missing.length) return;
  const defs = await Promise.all(missing.map((id) => (isOwn(id) ? Promise.reject(new Error(id)) : api.module(id)).catch(() => { throw new Error(tr("import.unknownModule", id)); })));
  const added: Record<string, ModuleDef> = {};
  missing.forEach((id, i) => { moduleDefs[id] = added[id] = defs[i]; });
  log.debug("modules loaded", missing.join(" "));
  engine.tell({ t: "modules", defs: added });
}

/** Fetches the definitions of these modules again, in the present language, and forgets all others. */
export async function refreshModules(ids: string[]): Promise<void> {
  // Boards built by users have their texts in one language only.
  const fresh = ids.filter((id) => !isOwn(id)), defs = await Promise.all(fresh.map((id) => api.module(id)));
  for (const id in moduleDefs) if (!isOwn(id)) delete moduleDefs[id];
  fresh.forEach((id, i) => (moduleDefs[id] = defs[i]));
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
