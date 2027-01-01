/**
 * Access to the catalog on the server. Modules and examples are fetched one by one and only when needed:
 *
 *   api/v1/index.json                     languages in which catalog texts exist
 *   api/v1/<language>/modules.json        list of modules (short entries)
 *   api/v1/<language>/modules/<id>.json   one module
 *   api/v1/<language>/examples.json       list of examples with folder and sources
 *   api/v1/<language>/examples/<id>.json  one example
 *   api/v1/parts.json                     chip library of the breadboard view
 *   api/v1/codes.json                     fixed codes of the examples
 */
import type { ExampleInfo, ModuleDef, ModuleInfo, Setup } from "./types";

import { language } from "./i18n";
import { logger } from "./log";

const log = logger("api");
const BASE = `${import.meta.env.BASE_URL}api/v1/`;
let contentLanguages: string[] = ["de", "en"];
const cache = new Map<string, Promise<unknown>>();

/**
 * Fetches a JSON file of the catalog. Every path is requested once; later calls share the same promise.
 * A failed request is forgotten so that the next call tries again.
 */
function get<T>(path: string): Promise<T> {
  let request = cache.get(path) as Promise<T> | undefined;
  if (!request) {
    log.debug("fetch", path);
    request = fetch(BASE + path).then((response) => {
      if (!response.ok) throw new Error(`${path}: ${response.status}`);
      return response.json() as Promise<T>;
    });
    request.catch((error: unknown) => { log.warn("request failed", path, error); cache.delete(path); });
    cache.set(path, request);
  }
  return request;
}

/** Language of the catalog texts: the chosen one if the catalog has it, otherwise English. */
function contentLanguage(): string { return contentLanguages.includes(language()) ? language() : "en"; }

/** Loads the index of the catalog. Must have finished before the other functions are used. */
export async function init(): Promise<void> {
  const index = await get<{ languages: string[] }>("index.json");
  contentLanguages = index.languages;
  log.info("catalog languages", contentLanguages.join(" "));
}
/** List of all modules in the current language. */
export const modules = (): Promise<ModuleInfo[]> => get(`${contentLanguage()}/modules.json`);
/** One module definition. */
export const module = (id: string): Promise<ModuleDef> => get(`${contentLanguage()}/modules/${encodeURIComponent(id)}.json`);
/** List of all examples in the current language. */
export const examples = (): Promise<ExampleInfo[]> => get(`${contentLanguage()}/examples.json`);
/** One example setup. */
export const example = (id: string): Promise<Setup> => get(`${contentLanguage()}/examples/${encodeURIComponent(id)}.json`);
/** Chip library for the breadboard view. */
export const parts = <T>(): Promise<T> => get<T>("parts.json");
/** Fixed codes of the examples: code -> example id. */
export const codes = (): Promise<Record<string, string>> => get("codes.json");
