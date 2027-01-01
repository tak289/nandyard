/**
 * Reading setups written by Nandyard during early development. Those files, share links and the bench stored in the
 * browser used German field names. upgradeSetup turns them into the current format, so the rest of the program
 * only ever sees English names. The same table as in docs/format-names.json applies.
 */
import { logger } from "./log.ts";
import type { EditorData, Params, Program, Setup, Step } from "./types.ts";

const log = logger("legacy");

/** Renamed parameter keys of units. */
const PARAMS: Record<string, string> = { inhalt: "contents", wert: "value", adressbits: "address_bits", dauer: "duration", reihenfolge: "order", aus: "outputs", reg: "registered" };
/** Renamed segments of pin references: the clock unit and the clock lines of the bus. */
const SEGMENTS: Record<string, string> = { TAKT: "CLK", NTAKT: "NCLK" };
/** Renamed module ids. */
const MODULES: Record<string, string> = { hauptplatine: "mainboard" };

type Old = Record<string, unknown>;

/** The new name from a table of renamed names, or the name itself. Names such as "constructor" are no entries. */
const renamed = (table: Record<string, string>, name: string): string => (Object.hasOwn(table, name) ? table[name] : name);
/** True for what may carry fields. Files and links come from anywhere, so an entry can be null or a number. */
const isObject = (value: unknown): value is Old => typeof value === "object" && value !== null;

/** Renames the segments of a pin or unit reference: "BUS.TAKT" becomes "BUS.CLK", "H.TAKT.Y" becomes "H.CLK.Y". */
function pin(name: unknown): string {
  if (typeof name !== "string") return name as string;
  return name.split(".").map((segment) => {
    const m = /^([A-Za-z0-9_]+)(.*)$/.exec(segment);
    return m ? renamed(SEGMENTS, m[1]) + m[2] : segment;
  }).join(".");
}

/** Applies a function to every key of an object. */
function mapKeys<T>(object: unknown, rename: (key: string) => string): Record<string, T> {
  const result: Record<string, T> = {};
  for (const [key, value] of Object.entries((object || {}) as Record<string, T>)) result[rename(key)] = value;
  return result;
}

function params(old: unknown): Params {
  const result: Params = {};
  for (const [ref, values] of Object.entries((old || {}) as Params)) result[pin(ref)] = mapKeys(values, (key) => renamed(PARAMS, key));
  return result;
}

function step(old: Old): Step {
  // what is no step stays as it is, and the check of the setup refuses it
  if (!isObject(old)) return old as Step;
  const s: Step = {};
  if (old.setze) s.set = mapKeys(old.setze, pin);
  if (old.druecke !== undefined) s.press = pin(old.druecke);
  if (old.takt !== undefined) s.clock = old.takt as number;
  if (old.warte !== undefined) s.wait = old.warte as number;
  if (old.erwarte) s.expect = mapKeys(old.erwarte, (key) => (key === "konflikt" ? "conflict" : pin(key)));
  if (old.text !== undefined) s.text = old.text as string;
  if (old.quelle !== undefined) s.source = pin(old.quelle);
  return s;
}

function editor(old: Old): EditorData {
  type OldWire = { an: [string, string]; farbe: string; nr: number; pins: [string, string] };
  const e: EditorData = {};
  if (!isObject(old)) return e;
  if (old.pos) e.positions = old.pos as EditorData["positions"];
  if (Array.isArray(old.kabel)) e.wires = (old.kabel as OldWire[]).filter(isObject).map((w) => ({ boards: w.an, color: w.farbe }));
  if (Array.isArray(old.kabelAus)) e.disabledWires = (old.kabelAus as OldWire[]).filter(isObject).map((w) => ({ index: w.nr, boards: w.an, pins: [pin(w.pins?.[0]), pin(w.pins?.[1])], color: w.farbe }));
  if (old.quellen) e.inputs = mapKeys(old.quellen, pin);
  if (old.ansicht) e.view = old.ansicht as EditorData["view"];
  if (Array.isArray(old.messen)) e.timing = (old.messen as string[]).map(pin);
  if (Array.isArray(old.messenAus)) e.timingHidden = (old.messenAus as string[]).map(pin);
  if (old.messenOffen !== undefined) e.timingOpen = !!old.messenOffen;
  return e;
}

/**
 * Returns a setup in the current format.
 * @param data a setup in the current or in the old German format; anything else is returned unchanged
 */
export function upgradeSetup(data: Setup): Setup {
  const old = data as unknown as Old;
  if (!old || typeof old !== "object" || !Array.isArray(old.platinen)) return data;
  log.info("upgrading a setup in the format of an earlier version");
  const s: Setup = {
    boards: (old.platinen as { ref: string; modul: string }[]).map((b) => (isObject(b) ? { ref: b.ref, module: typeof b.modul === "string" ? renamed(MODULES, b.modul) : b.modul } : b)),
  };
  if (old.format) { s.format = "bitbench"; s.version = 2; }
  for (const [from, to] of [["name", "name"], ["titel", "title"], ["ordner", "folder"], ["code", "code"], ["aufgabe", "task"]] as const) {
    if (old[from] !== undefined) (s as unknown as Old)[to] = old[from];
  }
  if (old.quelle) s.sources = old.quelle as Setup["sources"];
  if (Array.isArray(old.kabel)) s.wires = (old.kabel as string[][]).map((row) => (Array.isArray(row) ? row.map(pin) : row));
  if (old.param) s.params = params(old.param);
  if (Array.isArray(old.schritte)) s.steps = (old.schritte as Old[]).map(step);
  if (old.takt !== undefined) s.clock = pin(old.takt);
  if (Array.isArray(old.programme)) {
    s.programs = (old.programme as Old[]).map((p): Program => (!isObject(p) ? p as Program : {
      name: p.name as string, text: p.text as string | undefined, params: params(p.param),
      ...(Array.isArray(p.schritte) ? { steps: (p.schritte as Old[]).map(step) } : {}),
    }));
  }
  if (old.editor) s.editor = editor(old.editor as Old);
  return s;
}
