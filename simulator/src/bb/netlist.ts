/**
 * Export of a breadboard plan as a netlist in the KiCad format, which KiCad and many other electronics
 * programs read. It carries every part and every connection, so the circuit can be continued there as a
 * circuit board. Uses no browser API.
 */
import type { Net, Part, Plan } from "./plan.ts";

/** Quotes a text for an S-expression. */
const quote = (text: string): string => '"' + text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\s+/g, " ") + '"';

/** Value shown beside a part that has no type of its own. */
const KIND_VALUES: Record<string, string> = { led: "LED", switch: "SW_SPDT", button: "SW_Push", buzzer: "Buzzer", transistor: "NPN", display: "7SEG", block: "Module", resistor: "R" };

/** A footprint of the KiCad standard library that suits the part, or "" if the choice is up to the user. */
function footprint(part: Part): string {
  if (part.kind === "dip") {
    // Memories with 24 and more pins use the wide package; logic chips and GALs the narrow one.
    const wide = part.pins.length >= 24 && !/GAL|PAL|22V10/i.test(part.type);
    return `Package_DIP:DIP-${part.pins.length}_W${wide ? "15.24" : "7.62"}mm`;
  }
  if (part.kind === "led") return "LED_THT:LED_D5.0mm";
  if (part.kind === "resistor") return RESISTOR;
  return "";
}
const RESISTOR = "Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal", CAPACITOR = "Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm";

/**
 * Builds the netlist.
 * @param plan the breadboard plan
 * @param title name of the circuit
 * @param tool name and version of the program, for the header
 * @returns the text of a .net file
 */
export function kicadNetlist(plan: Plan, title: string, tool: string): string {
  const components: { ref: string; value: string; footprint: string }[] = [];
  /** Net key -> the pins on it. */
  const nodes = new Map<string, { ref: string; pin: string }[]>();
  const names = new Map<string, string>(), usedNames = new Set<string>(["VCC", "GND"]);
  let privateNets = 0;

  /** The key of a net; a pin without a net gets a net of its own when something is attached to it. */
  const keyOf = (net: Net): string => (net === null ? "p" + ++privateNets : String(net));
  const attach = (key: string, ref: string, pin: string | number): void => {
    if (!nodes.has(key)) nodes.set(key, []);
    (nodes.get(key) as { ref: string; pin: string }[]).push({ ref, pin: String(pin) });
  };
  /** A readable, unique name for a net. */
  const nameOf = (key: string): string => {
    if (key === "VCC" || key === "GND") return key;
    if (names.has(key)) return names.get(key) as string;
    const base = (/^\d+$/.test(key) && plan.netNames.get(Number(key))) || "N" + key;
    let name = base;
    for (let i = 2; usedNames.has(name); i++) name = base + "_" + i;
    usedNames.add(name); names.set(key, name);
    return name;
  };

  // Resistors and capacitors that belong to a part become parts of their own, numbered after the existing ones.
  const taken = new Set(plan.parts.map((part) => part.id));
  const counters: Record<string, number> = {};
  const newRef = (prefix: string): string => {
    let ref: string;
    do ref = prefix + (counters[prefix] = (counters[prefix] || 0) + 1); while (taken.has(ref));
    taken.add(ref);
    return ref;
  };

  for (const part of plan.parts) {
    components.push({ ref: part.id, value: part.type || KIND_VALUES[part.kind] || part.kind, footprint: footprint(part) });
    const keys = part.pins.map((pin) => (pin.net === null ? "" : keyOf(pin.net)));
    // A pin without a net is listed only if a resistor or capacitor hangs on it.
    const keyAt = (number: number): string => keys[number - 1] || (keys[number - 1] = keyOf(null));
    for (const extra of part.extras) { keyAt(extra.from); if (typeof extra.to === "number") keyAt(extra.to); }
    part.pins.forEach((pin, i) => {
      if (!keys[i]) return;
      // KiCad counts the cathode of an LED as pin 1; on the breadboard plan the anode comes first.
      const number = part.kind === "led" ? 3 - pin.number : pin.number;
      if (part.kind !== "display" || pin.net === "GND") return attach(keys[i], part.id, number);
      // Every segment has its own resistor. The plan only mentions them in its notes and its parts list.
      const ref = newRef("R"), segment = keyOf(null);
      components.push({ ref, value: "330 Ω", footprint: RESISTOR });
      attach(keys[i], ref, 1); attach(segment, ref, 2); attach(segment, part.id, number);
    });
    if (part.kind === "dip") {
      const ref = newRef("C");
      components.push({ ref, value: "100 nF", footprint: CAPACITOR });
      attach("VCC", ref, 1); attach("GND", ref, 2);
    }
    for (const extra of part.extras) {
      const ref = newRef(extra.kind === "r" ? "R" : "C");
      components.push({ ref, value: extra.value, footprint: extra.kind === "r" ? RESISTOR : CAPACITOR });
      attach(keyAt(extra.from), ref, 1);
      attach(typeof extra.to === "number" ? keyAt(extra.to) : extra.to, ref, 2);
    }
  }

  const lines = ["(export (version \"E\")", `  (design (source ${quote(title)}) (tool ${quote(tool)}))`, "  (components"];
  for (const c of components) lines.push(`    (comp (ref ${quote(c.ref)}) (value ${quote(c.value)}) (footprint ${quote(c.footprint)}))`);
  lines.push("  )", "  (nets");
  let code = 0;
  for (const [key, list] of nodes) {
    lines.push(`    (net (code "${++code}") (name ${quote(nameOf(key))})`);
    for (const node of list) lines.push(`      (node (ref ${quote(node.ref)}) (pin ${quote(node.pin)}))`);
    lines.push("    )");
  }
  lines.push("  )", ")", "");
  return lines.join("\n");
}
