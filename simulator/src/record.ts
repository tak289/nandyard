/**
 * From what the user has done on the bench to test steps. A step acts in a fixed order: set, press, clock, wait;
 * whatever does not fit into that order begins another step. Uses no browser API.
 */
import type { Action, Step } from "./types.ts";

/** The place of an action in the order of a step. */
const PHASE = { set: 0, press: 1, clock: 2, wait: 3 } as const;

/**
 * Turns recorded actions into test steps without expectations.
 * @param actions what was done, in order (see states.ts)
 * @param isButton tells whether a unit is a push button: one that goes down and up again was pressed
 */
export function stepsOf(actions: Action[], isButton: (ref: string) => boolean): Step[] {
  const steps: Step[] = [];
  let step: Step = {}, phase = 0, halves = 0;
  const next = (): void => { if (Object.keys(step).length) steps.push(step); step = {}; phase = 0; };
  const enter = (kind: keyof typeof PHASE): void => {
    if (PHASE[kind] < phase || (kind === "press" && step.press)) next();
    phase = PHASE[kind];
  };
  // Half periods in a row, also with other actions between them, make whole pulses.
  const pulses = (): void => { if (halves >= 2) { enter("clock"); step.clock = (step.clock || 0) + (halves >> 1); } halves %= 2; };
  const queue = actions.flatMap((action) => [
    ...Object.entries(action.set || {}).map(([ref, value]) => ({ ref, value })), ...(action.press ? [{ ref: action.press, value: 1 }, { ref: action.press, value: 0 }] : []),
    ...(action.clock ? [{ half: action.clock * 2 }] : []), ...(action.half ? [{ half: action.half }] : []), ...(action.wait ? [{ wait: action.wait }] : []),
  ] as { ref?: string; value?: number | null; half?: number; wait?: number }[]);
  for (let i = 0; i < queue.length; i++) {
    const { ref, value, half, wait } = queue[i];
    if (half) { halves += half; pulses(); }
    else if (wait) { enter("wait"); step.wait = (step.wait || 0) + wait; }
    else if (ref !== undefined) {
      const after = queue[i + 1];
      if (value === 1 && isButton(ref) && after?.ref === ref && after.value === 0) { enter("press"); step.press = ref; i++; }
      else { enter("set"); step.set = { ...step.set, [ref]: value ?? null }; }
    }
  }
  // A pulse that has only begun is brought to its end.
  if (halves) { halves = 2; pulses(); }
  next();
  return steps;
}
