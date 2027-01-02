/** Operating the circuit: switches, buttons and other inputs, by pointer or by key. */
import { putValue, send } from "./circuit";
import { removeBoard, selectWire, setHidden, tapPin } from "./editing";
import { inputs, valueNow } from "./inputs";
import { current, state, ui } from "./state";

function flip(ref: string): void { putValue(ref, valueNow(ref, state?.units[ref]?.Y) ? 0 : 1); }

/**
 * Handles a tap on something with a data-act attribute.
 * @param act the action named by the element
 * @param target the element, whose data attributes carry the unit reference and further details
 */
export function tap(act: string, target: SVGElement): void {
  const ref = target.dataset.ref || "";
  if (act === "pin") return tapPin(target.dataset.key || "");
  if (act === "wire") return selectWire(Number(target.dataset.index));
  if (act === "close") return removeBoard(ref);
  if (act === "hide") return setHidden(ref, true);
  if (act === "info") return ui.info(ref);
  if (act === "params") return ui.params(ref);
  if (act === "key") return ui.keys(ref);
  if (act === "part") return ui.part(Number(target.dataset.index));
  operate(act, ref, target.dataset.pin, Number(target.dataset.bit));
}

/** Operates an input of a unit, by pointer or by key; the unit need not be in sight. */
function operate(act: string, ref: string, pin = "", bit = 0): void {
  const unit = state ? state.units[ref] : undefined;
  const now = (level: number | undefined): number => valueNow(ref, level), put = (value: number): void => putValue(ref, value);
  if (act === "switch") return flip(ref);
  // The rotary encoder has four positions; turning back is the same as three steps forward.
  if (act === "turn+" || act === "turn-") return put((now(unit?.Y) + (act === "turn+" ? 1 : 3)) % 4);
  if (act === "dac+" || act === "dac-") return put(Math.max(0, Math.min(255, now(unit?.input) + (act === "dac+" ? 8 : -8))));
  if (act === "bridge") {
    // Cycle through released, 0 and 1.
    const v = unit && unit.d ? unit.d[bit] : null;
    return send({ t: "set", ref: ref + "." + pin, value: v === null || v === undefined ? 0 : v === 0 ? 1 : null });
  }
}

/**
 * Operates the input that has this key.
 * @returns null if no input has it; otherwise the function that lets a push button go, which does nothing for other inputs
 */
export function pressInputKey(key: string, repeated = false): (() => void) | null {
  const id = key && Object.keys(current.keys).find((name) => current.keys[name] === key), input = id ? inputs().find((i) => i.id === id) : undefined;
  if (!input) return null;
  const ref = input.unit;
  if (input.kind === "button") {
    if (repeated) return () => { /* still held */ };
    putValue(ref, 1);
    return () => putValue(ref, 0);
  }
  if (!repeated || input.kind === "step") operate(input.act, ref, input.pin, input.bit);
  return () => { /* nothing to let go */ };
}
