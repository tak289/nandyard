/** An entry of the user library: what it contains, its name and code, and the address that proposes it. Uses no browser API. */
import type { Setup } from "./types.ts";

export const REPOSITORY = "https://github.com/tak289/nandyard";
/** The characters of codes, without the ones that are easily confused. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
/** Longest address that GitHub and all browsers take. */
const MAX_ADDRESS = 7500;

/** A random code of eight characters that is not among the given ones. */
export function newCode(taken: string[]): string {
  for (;;) {
    const code = Array.from(crypto.getRandomValues(new Uint32Array(8)), (n) => ALPHABET[n % ALPHABET.length]).join("");
    if (!taken.includes(code)) return code;
  }
}

/** File name of an entry without its ending: plain letters of the title and the code, so that no two are the same. */
export function entryName(setup: Setup): string {
  const words = (setup.title || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  return (words || "circuit") + "-" + (setup.code || "").toLowerCase();
}

export interface EntryTexts { title: string; description: string; author: string; listed: boolean; code: string }
/** The bench as an entry: circuit, own boards, arrangement, test steps and saved states, but nothing of the present view. */
export function entryOf(bench: Setup, texts: EntryTexts): Setup {
  const { boards, modules, wires, params, steps, checkpoints, savepoints, sources, programs, layout, target, editor } = bench;
  const made: Setup = {
    title: texts.title.trim(), ...(texts.description.trim() ? { description: texts.description.trim() } : {}), ...(texts.author.trim() ? { author: texts.author.trim() } : {}),
    code: texts.code, ...(texts.listed ? {} : { listed: false }), boards, ...(modules ? { modules } : {}), wires,
    ...(params && Object.keys(params).length ? { params } : {}), ...(sources ? { sources } : {}), ...(programs ? { programs } : {}), ...(layout ? { layout } : {}), ...(target ? { target } : {}),
    steps, ...(checkpoints ? { checkpoints } : {}), // The ID of a state begins with the code of its circuit.
    ...(savepoints?.length ? { savepoints: savepoints.map((saved) => (saved.id ? { ...saved, id: texts.code + saved.id.slice(8) } : saved)) } : {}),
    ...(editor ? { editor: { positions: editor.positions, wires: editor.wires, hidden: editor.hidden } } : {}),
  };
  return { name: entryName(made), ...made };
}

/** The page of GitHub that proposes the entry as a new file, or null if it is too large for an address. */
export function uploadAddress(entry: Setup): string | null {
  const address = `${REPOSITORY}/new/main/simulator/content/library?filename=${encodeURIComponent(entry.name + ".json")}&value=${encodeURIComponent(JSON.stringify(entry) + "\n")}`;
  return address.length <= MAX_ADDRESS ? address : null;
}
