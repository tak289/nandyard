/**
 * What the bench is made of, shared by its parts in this folder: the circuit being edited, the picture's view, the
 * selection, and the last answer of the engine. Only the functions here change these values; everybody reads them.
 */
import type { Bench, Board, EditorData, EngineCommand, EngineMessage, EngineState, Setup, Unit, View, WireEnd } from "../types";

/** The circuit being edited. */
export let current: Bench = { boards: [], wires: [], params: {}, meta: {}, keys: {} };
export function setCurrent(next: Bench): void { current = next; }
export let view: View = { x: 30, y: 80, k: 0.6 };
export function setView(next: View): void { view = next; }
/** The last state reported by the engine. */
export let state: EngineState | null = null;
/** Net number of every pin, as of the last change of the wiring. */
export let nets: Record<string, number> = {};
/** Takes over what the engine has answered; null forgets everything. */
export function setState(next: EngineState | null): void {
  if (next?.nets) nets = next.nets; else if (!next) nets = {};
  state = next;
}
/** Key ("board|pin") of the pin from which a wire is being started, if any. */
export let selectedPin: string | null = null;
/** Index of the selected wire, or -1. */
export let selectedWire = -1;
/** The board whose parts are being arranged, and the index of its selected part, or -1; see creator.ts. */
export let builtBoard: string | null = null, builtPart = -1;
export function setBuilt(ref: string | null, part = -1): void { builtBoard = ref; builtPart = part; }
/** Selects a pin or a wire, or nothing. */
export function select(pin: string | null, wire = -1): void { selectedPin = pin; selectedWire = wire; }
/** Every unit on the bench by its full reference "board.unit". */
export const unitInfo = new Map<string, Unit>();

// Callbacks of the other parts of the program.
/** Called with every command that goes to the running engine, before it is sent. */
export const onSend: ((command: EngineCommand) => void)[] = [];
/** Called with every answer of the engine. */
export const onState: ((message: EngineMessage) => void)[] = [];
/** The wires were redrawn because the list or the selection changed. */
export const onWires: (() => void)[] = [];
/** The selected pin may have changed. */
export const onSelection: (() => void)[] = [];
/** keep: the engine keeps the state of its chips, used when the same bench is loaded again after an edit. */
export interface LoadOptions { keep?: boolean }
/** Another bench was loaded. */
export const onBench: ((setup: Setup, options: LoadOptions) => void)[] = [];
/** Called during export so that other parts can add to the editor section. */
export const onExport: ((editor: EditorData) => void)[] = [];
/** Dialogs, set by dialogs.ts; this avoids a circular import. */
export const ui = {
  info: (_ref: string): void => {},
  params: (_ref: string): void => {},
  keys: (_id: string): void => {},
  /** A part of the board being built was tapped. */
  part: (_index: number): void => {},
};

/** The pin name of a pin key "board|pin". */
export const pinOf = (key: string): string => key.slice(key.indexOf("|") + 1);
/** The boards that are shown. */
export const shown = (): Board[] => current.boards.filter((b) => !b.hidden);
/** The board with the given reference. */
export function board(ref: string): Board | undefined { return current.boards.find((b) => b.ref === ref); }
/** Splits a pin key "board|pin" into a wire end. */
export function wireEnd(key: string): WireEnd { const i = key.indexOf("|"); return { board: key.slice(0, i), pin: key.slice(i + 1) }; }
