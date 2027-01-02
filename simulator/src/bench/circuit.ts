/** The circuit on its way to the engine, and the answers on their way to the picture. */
import { circuitOf } from "../setup";
import type { EngineState, Setup, Wire } from "../types";
import { unitUpdaters } from "./boards";
import { engine, engineLog } from "./connection";
import { expected, sent, setImportedInputs } from "./inputs";
import { applyState, showStatus } from "./levels";
import { current, onSend, onState, setState, state } from "./state";
import { save } from "./storage";

/** Sends a command to the engine; what is sent before it is ready runs as soon as it is. */
export function send(command: Parameters<typeof engine.send>[0]): void { engine.send(command); }

/** Switch positions of a loaded bench, sent once after its setup. */
let inputsAfterLoad: Record<string, number> | null = null;
/** Makes the inputs of a loaded bench known: they are set as soon as its circuit has been sent. */
export function bringInputs(values: Record<string, number> | null): void { inputsAfterLoad = values; setImportedInputs(values); }

/** Gives an input a value and remembers it until the engine has answered, so that a quick second tap builds on the first. */
export function putValue(ref: string, value: number): void {
  sent.set(ref, value);
  send({ t: "set", ref, value });
  // While the engine is starting nothing else shows the new position.
  if (!engine.ready && !engine.problem) unitUpdaters.get(ref)?.(expected(ref));
}

/** The bench as the engine needs it: boards, enabled wires and parameters. */
export const setup = (): Setup => circuitOf(current);
/** A wire that looks plugged in but does not conduct: the hidden fault of a fault hunt. */
let brokenWire: Wire | null = null;
/**
 * Hides a fault in the given wire, or repairs it with null. Only the engine knows; nothing is drawn or saved.
 * @returns the state of the circuit with it
 */
export function setBrokenWire(wire: Wire | null): Promise<EngineState> { brokenWire = wire; return loadCircuit(); }
/** The wire with the hidden fault, if it is still on the bench. */
export const brokenWireNow = (): Wire | null => (brokenWire && current.wires.includes(brokenWire) ? brokenWire : null);

/**
 * Sends the current wiring to the engine and stores the bench in the browser.
 * @returns the state of the circuit afterwards
 */
export async function loadCircuit(): Promise<EngineState> {
  let answer = engine.ask({ t: "load", setup: circuitOf(current, brokenWireNow()) });
  if (inputsAfterLoad) {
    answer.catch(() => { /* then the inputs fail as well */ });
    answer = engine.ask({ t: "inputs", values: inputsAfterLoad }); inputsAfterLoad = null;
  }
  save();
  return (await answer).state;
}
/** Like loadCircuit, for those who do not need the answer: the picture shows it, and an error as well. */
export function sendSetup(): void { loadCircuit().catch(() => { /* reported in the status line */ }); }

engine.onReady = () => {
  engineLog.info("ready");
  if (!engine.holds("load")) sendSetup();
};
engine.onSend = (command) => { engineLog.debug("send", command.t); for (const listener of onSend) listener(command); };
engine.onAnswer = (message) => {
  if (message.t === "state") {
    setState(message.state);
    if (state?.error) engineLog.warn("setup rejected:", state.error);
    applyState();
  } else if (message.t === "error") {
    engineLog.warn("command failed:", message.text);
    showStatus();
  }
  for (const listener of onState) listener(message);
};
engine.onIdle = () => { sent.clear(); setImportedInputs(null); };
