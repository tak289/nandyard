/** What the tooltips say about the parts of the bench. */
import * as bench from "./bench";
import { tr } from "./i18n";
import type { Tip } from "./tips";

const level = (pin: string): string => { const levels = bench.state?.levels; return levels && pin in levels ? " = " + levels[pin] : ""; };

/** The key of an input, as a list for the tooltip. */
const keysOf = (id: string): string[] => [bench.current.keys[id]].filter(Boolean);

/** Describes what lies under the pointer, or returns null. */
export function describePart(target: Element): Tip | null {
  const at = target.closest<SVGElement>("#bench [data-act], #bench [data-tip-unit]");
  if (!at) return null;
  const { act, ref = "", key = "", index, tipUnit } = at.dataset, unit = bench.unitInfo.get(tipUnit || ref);
  if (tipUnit) {
    if (!unit) return null;
    const [board, name] = tipUnit.split("."), module = bench.board(board)?.module;
    const group = module ? bench.layout(module).groups.find((g) => g.units.some((u) => u.ref === name)) : undefined;
    return { at, title: `${tipUnit} · ${unit.model}`, text: unit.note || group?.note || [group?.title, group?.chip].filter(Boolean).join(" · ") };
  }
  switch (act) {
    case "pin": { const pin = bench.pinOf(key); return { at, title: pin + level(pin), text: tr("status.hint") }; }
    case "wire": { const wire = bench.current.wires[Number(index)]; return wire ? { at, title: `${wire.a.pin} – ${wire.b.pin}${level(wire.a.pin)}`, text: tr("tip.wire") } : null; }
    case "switch": return { at, title: ref + level(ref + ".Y"), keys: keysOf(ref), text: tr("tip.switch") };
    case "button": return { at, title: ref, keys: keysOf(ref), text: tr("tip.button") };
    case "turn-": case "turn+": case "dac-": case "dac+": return { at, title: ref, keys: keysOf(ref + act.slice(-1)) };
    case "bridge": { const pin = `${ref}.${at.dataset.pin}`; return { at, title: pin + level(pin), keys: keysOf(pin) }; }
    case "key": return { at, title: ref, keys: keysOf(ref), text: tr("keys.change") };
    case "params": return { at, text: tr("param.title", ref, unit?.model || "") };
    case "hide": return { at, text: tr("tip.hide") };
    case "info": return { at, text: tr("tip.info") };
    case "close": return { at, text: tr("tip.close") };
    case "head": return { at, text: tr("tip.board") };
    default: return null;
  }
}
