/**
 * Chips for the Wokwi simulator. Wokwi knows no chips of the 74HC series, but runs custom chips: a
 * description with the pin names and a small C program. Both are generated here from the parts library
 * (pinout) and from one piece of C per model (behaviour). The behaviour follows the models of the engine
 * in content/catalog/modsim.py. Uses no browser API.
 */
import type { ChipDef, Part } from "./plan.ts";

/** Distance of two pins of a custom chip in the pixels of Wokwi, and the border around all pins of a side. */
export const PITCH = 9.6, BORDER = 7.7;

/** A slider that appears when the chip is clicked. */
interface Control { id: string; label: string; type: "range"; min: number; max: number; step: number }
/**
 * Behaviour of a model: `clocked` runs at every change of an input, `drive` sets the outputs a moment later, and
 * `slow` runs every `every` microseconds. `digits` is the number of places of a display on the chip.
 */
interface Behaviour { clocked?: string; drive: string; slow?: string; every?: number; digits?: number; controls?: Control[] }

/*
 * Words of the C pieces: IN(pin) is the level of a pin, NUM(pin, n) a number of n bits from that pin on,
 * OUT(pin, level) and BITS(pin, number, n, off) set outputs (off: high impedance), RISE(pin) and FALL(pin)
 * are true at an edge, u->q is the stored value, SHOW(number, base) writes on the display, SET(i) is the value of
 * slider i, PASS(from, to, on) connects two pins in one direction.
 */
const BEHAVIOUR: Record<string, Behaviour> = {
  DFF: {
    clocked: "if (RISE(CLK)) u->q = IN(D);\n  if (!IN(nCLR)) u->q = 0;\n  if (!IN(nPRE)) u->q = 1;",
    drive: "OUT(Q, u->q);\n  OUT(nQ, (!IN(nCLR) && !IN(nPRE)) ? 1 : !u->q);",
  },
  JKFF: {
    clocked: "if (FALL(CLK)) u->q = IN(J) ? (IN(K) ? !u->q : 1) : (IN(K) ? 0 : u->q);\n  if (!IN(nCLR)) u->q = 0;\n  if (!IN(nPRE)) u->q = 1;",
    drive: "OUT(Q, u->q);\n  OUT(nQ, (!IN(nCLR) && !IN(nPRE)) ? 1 : !u->q);",
  },
  "74175": {
    clocked: "if (RISE(CLK)) u->q = NUM(D0, 4);\n  if (!IN(nCLR)) u->q = 0;",
    drive: "BITS(Q0, u->q, 4, 0);\n  BITS(nQ0, ~u->q, 4, 0);",
  },
  "74161": {
    clocked: "if (RISE(CLK)) {\n    if (!IN(nLOAD)) u->q = NUM(D0, 4);\n    else if (IN(ENP) && IN(ENT)) u->q = (u->q + 1) & 15;\n  }\n  if (!IN(nCLR)) u->q = 0;",
    drive: "BITS(Q0, u->q, 4, 0);\n  OUT(RCO, u->q == 15 && IN(ENT));",
  },
  "74191": {
    clocked: "if (RISE(CLK) && !IN(nCTEN)) u->q = (IN(DU) ? u->q - 1 : u->q + 1) & 15;\n  if (!IN(nLOAD)) u->q = NUM(D0, 4);",
    drive: "bool end = u->q == (IN(DU) ? 0 : 15);\n  BITS(Q0, u->q, 4, 0);\n  OUT(MAXMIN, end);\n  OUT(nRCO, !(end && !IN(CLK) && !IN(nCTEN)));",
  },
  "4017": {
    clocked: "if (RISE(CLK) && !IN(CKEN)) u->q = (u->q + 1) % 10;\n  if (IN(RST)) u->q = 0;",
    drive: "BITS(Q0, 1u << u->q, 10, 0);\n  OUT(CO, u->q < 5);",
  },
  "744040": { clocked: "if (FALL(CLK)) u->q = (u->q + 1) & 4095;\n  if (IN(RST)) u->q = 0;", drive: "BITS(Q0, u->q, 12, 0);" },
  "74138": { drive: "BITS(nY0, (IN(E3) && !IN(nE1) && !IN(nE2)) ? ~(1u << NUM(A0, 3)) : 255, 8, 0);" },
  "74151": { drive: "uint32_t y = !IN(nE) && ((NUM(D0, 8) >> NUM(S0, 3)) & 1);\n  OUT(Y, y);\n  OUT(nY, !y);" },
  "74153": { drive: "uint32_t s = NUM(S0, 2);\n  OUT(1Y, !IN(1nG) && ((NUM(1C0, 4) >> s) & 1));\n  OUT(2Y, !IN(2nG) && ((NUM(2C0, 4) >> s) & 1));" },
  "74157": { drive: "BITS(Y0, IN(nE) ? 0 : IN(SEL) ? NUM(B0, 4) : NUM(A0, 4), 4, 0);" },
  "74148": {
    drive: "uint32_t low = ~NUM(nI0, 8) & 255, code = 7;\n  bool on = !IN(nEI);\n  while (code && !((low >> code) & 1)) code--;\n"
      + "  BITS(nA0, (on && low) ? ~code : 7, 3, 0);\n  OUT(nGS, !(on && low));\n  OUT(nEO, !(on && !low));",
  },
  "74164": { clocked: "if (RISE(CLK)) u->q = ((u->q << 1) | (IN(A) && IN(B))) & 255;\n  if (!IN(nCLR)) u->q = 0;", drive: "BITS(Q0, u->q, 8, 0);" },
  "74165": {
    // The clock inhibit input is ORed with the clock inside the chip: an edge counts only if the other input is low.
    clocked: "bool clk = RISE(CLK), inhibit = RISE(CLKINH);\n  if ((clk && !IN(CLKINH)) || (inhibit && !IN(CLK))) u->q = ((u->q << 1) | IN(SER)) & 255;\n  if (!IN(SHnLD)) u->q = NUM(D0, 8);",
    drive: "OUT(Q7, u->q >> 7);\n  OUT(nQ7, !(u->q >> 7));",
  },
  "74194": {
    clocked: "if (RISE(CLK)) {\n    uint32_t mode = NUM(S0, 2);\n    if (mode == 1) u->q = ((u->q << 1) | IN(SR)) & 15;\n    else if (mode == 2) u->q = (u->q >> 1) | (IN(SL) << 3);\n"
      + "    else if (mode == 3) u->q = NUM(D0, 4);\n  }\n  if (!IN(nCLR)) u->q = 0;",
    drive: "BITS(Q0, u->q, 4, 0);",
  },
  "74595": {
    // Bits 0 to 7 of q are the shift register, bits 8 to 15 the output register.
    clocked: "bool store = RISE(RCLK), shift = RISE(SRCLK);\n  if (store) u->q = (u->q & 255) | ((u->q & 255) << 8);\n  if (shift) u->q = (u->q & 0xff00) | (((u->q << 1) | IN(SER)) & 255);\n  if (!IN(nSRCLR)) u->q &= 0xff00;",
    drive: "BITS(Q0, u->q >> 8, 8, IN(nOE));\n  OUT(Q7S, (u->q >> 7) & 1);",
  },
  "74283": { drive: "uint32_t sum = NUM(A0, 4) + NUM(B0, 4) + IN(C0);\n  BITS(S0, sum, 4, 0);\n  OUT(C4, sum >> 4);" },
  "7485": {
    drive: "uint32_t a = NUM(A0, 4), b = NUM(B0, 4);\n  bool same = a == b, through = same && !IN(IEQ);\n"
      + "  OUT(OGT, through ? !IN(ILT) : a > b);\n  OUT(OEQ, same && IN(IEQ));\n  OUT(OLT, through ? !IN(IGT) : a < b);",
  },
  "74541": { drive: "BITS(Y0, NUM(A0, 8), 8, IN(nOE1) || IN(nOE2));" },
  "74125": { drive: "BITS(Y, IN(A), 1, IN(nOE));" },
  "74377": { clocked: "if (RISE(CLK) && !IN(nE)) u->q = NUM(D0, 8);", drive: "BITS(Q0, u->q, 8, 0);" },
  "74173": { clocked: "if (RISE(CLK) && !IN(nG1) && !IN(nG2)) u->q = NUM(D0, 4);\n  if (IN(CLR)) u->q = 0;", drive: "BITS(Q0, u->q, 4, IN(nM) || IN(nN));" },
  "4511": {
    drive: "static const uint8_t segments[16] = {0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f};\n  BITS(a, segments[NUM(D0, 4)], 7, 0);",
  },
  // A switch that conducts in one direction. Whether its source is driven at all shows only by asking again and again.
  NMOS: { drive: "PASS(S, D, IN(G));", slow: "drive(u);", every: 100 },
  PMOS: { drive: "PASS(S, D, !IN(G));", slow: "drive(u);", every: 100 },
  ANALOG_SWITCH: { drive: "PASS(A, B, IN(C));", slow: "drive(u);", every: 100 },
  // The measured voltage is set by a slider; the display shows the value of the converter.
  DAC_COMPARATOR: {
    drive: "OUT(Y, SET(0) > NUM(D0, 8));", slow: "drive(u);\n  SHOW(NUM(D0, 8), 10);", every: 20000, digits: 3,
    controls: [{ id: "input", label: "U", type: "range", min: 0, max: 255, step: 1 }],
  },
  // The outputs of the microcontroller are set by hand: 0, 1, or 2 for released. The display shows what it reads.
  BRIDGE: {
    drive: "for (int i = 0; i < 8; i++) put(u, P_D0 + i, SET(i) > 1 ? 2 : SET(i));", slow: "drive(u);\n  SHOW(NUM(E0, 8), 10);", every: 20000, digits: 3,
    controls: Array.from({ length: 8 }, (_, i) => ({ id: "d" + i, label: `D${i} (2 = Z)`, type: "range", min: 0, max: 2, step: 1 })),
  },
  // 555 as clock generator: the timer toggles q, a low level at RESET holds the output low. As one-shot a falling
  // edge at TRIG starts a pulse. The resistors and the capacitor have no effect in Wokwi.
  "555 astable": { drive: "OUT(OUT, u->q && IN(RESET));" },
  "555 monostable": { clocked: "if (FALL(TRIG) && !u->q) {\n    u->q = 1;\n    timer_start(u->slow, 1100000, false);\n  }\n  if (!IN(RESET)) u->q = 0;", drive: "OUT(OUT, u->q);" },
};
const GATE: Record<string, [string, string]> = { AND: ["&&", ""], NAND: ["&&", "!"], OR: ["||", ""], NOR: ["||", "!"], XOR: ["^", ""], XNOR: ["^", "!"], NOT: ["", "!"] };

/** Order of pin names: a row such as D0, D1, ... stays together and counts by value, so that Q2 comes before Q10. */
function natural(a: string, b: string): number {
  const [, x, i] = /^(.*?)(\d*)$/.exec(a) as RegExpExecArray, [, y, k] = /^(.*?)(\d*)$/.exec(b) as RegExpExecArray;
  return x < y ? -1 : x > y ? 1 : Number(i) - Number(k);
}
/** The pin of a model whose level is passed on. It is asked again and again and not watched, because asking changes it. */
const PASSING: Record<string, string> = { NMOS: "S", PMOS: "S", ANALOG_SWITCH: "A" };
/** Draws a number with seven-segment digits, the last place at the right. */
const SCREEN = `
// Segments a to g of a digit: left, top, right and bottom edge in its field of 24 by 40 pixels.
static const uint8_t bars[7][4] = {{6, 3, 18, 6}, {17, 5, 20, 19}, {17, 21, 20, 35}, {6, 34, 18, 37}, {4, 21, 7, 35}, {4, 5, 7, 19}, {6, 18, 18, 21}};
static const uint8_t digits[16] = {0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71};
static void show(unit_t *u, int32_t value, int base) {
  if (value == u->showing) return;
  u->showing = value;
  static uint32_t pixels[DIGITS * 24 * 40];  // red, green, blue, opacity
  uint32_t rest = value < 0 ? -value : value;
  for (int i = DIGITS - 1; i >= 0; i--) {
    // Hexadecimal numbers show all places, decimal ones no zeros in front.
    bool used = rest || i == DIGITS - 1 || base == 16;
    uint8_t lit = used ? digits[rest % base] : value < 0 ? 0x40 : 0;
    if (!used) value = 0;
    rest /= base;
    for (int y = 0; y < 40; y++) for (int x = 0; x < 24; x++) pixels[y * DIGITS * 24 + i * 24 + x] = 0xff18120cu;
    for (int s = 0; s < 7; s++) if ((lit >> s) & 1) for (int y = bars[s][1]; y < bars[s][3]; y++)
      for (int x = bars[s][0]; x < bars[s][2]; x++) pixels[y * DIGITS * 24 + i * 24 + x] = 0xff3a3affu;
  }
  buffer_write(u->screen, 0, pixels, sizeof(pixels));
}
`;
/** A logic equation of a GAL as C; names become pins or registers. Anything else than an equation is refused. */
function equation(text: string, inputs: string[], registers: string[]): string {
  if (!/^[\w\s&|^!()]*$/.test(text)) throw new Error("not a logic equation: " + text.slice(0, 80));
  return text.replace(/[A-Za-z_]\w*/g, (name) => {
    if (registers.includes(name)) return `((u->q >> ${registers.indexOf(name)}) & 1)`;
    if (inputs.includes(name)) return `IN(${name})`;
    throw new Error("unknown name in a logic equation: " + name.slice(0, 40));
  });
}
/** Contents of a memory as a C array; cells that the setup does not name have the value `rest`. */
function cells(contents: unknown, bits: number, rest: number): string {
  const list = Array.isArray(contents) ? contents : [];
  // C fills up with zeros by itself.
  return Array.from({ length: rest ? 1 << bits : Math.max(1, Math.min(list.length, 1 << bits)) }, (_, i) => (i < list.length ? Number(list[i]) & 255 : rest)).join(",");
}

/** What a chip for Wokwi consists of: `json` describes the pins, `c` is the program. */
export interface WokwiChip { json: string; c: string }
/** The names of all pins of a package in Wokwi, pin 1 first. */
export function pinNames(chip: ChipDef): string[] {
  const names = Array.from({ length: chip.pins }, (_, i) => "P" + (i + 1));
  if (chip.vcc) names[chip.vcc - 1] = "VCC";
  if (chip.gnd) names[chip.gnd - 1] = "GND";
  chip.units.forEach((unit, k) => { for (const name in unit) names[unit[name] - 1] = (chip.units.length > 1 ? k + 1 : "") + name; });
  return names;
}
/** True if the behaviour of a chip is known, so that it can be exported. */
export const hasChip = (chip: ChipDef): boolean => /^(N?AND|N?OR|XN?OR|NOT)\/\d$/.test(chip.implements) || ["RAM", "ROM", "LOGIC", "555"].includes(chip.implements) || chip.implements in BEHAVIOUR;

/** Pixels of a digit on a display, and the room that a chip with one needs below its pins. */
const DIGIT = { width: 24, height: 40 };
/** A part that is no chip of the library, as a chip for Wokwi: `pin` gives the name of a pin of the plan there. */
export interface Assembly { title: string; chip: ChipDef; params: Record<string, unknown>; pin: (name: string) => string; height: number; controls: string[] }
/**
 * Finds the chip for an assembly or a transistor.
 * @returns null if Wokwi cannot show the part
 */
export function assembly(part: Part): Assembly | null {
  const model = part.model || "", params = part.params || {};
  const make = (title: string, inputs: string[], outputs: string[], pin = (name: string): string => name, supply = true): Assembly => {
    const all = [...inputs, ...outputs], first = supply ? 2 : 1, pins = all.length + (supply ? 2 : 0);
    const chip: ChipDef = { pins, vcc: supply ? 1 : 0, gnd: supply ? pins : 0, implements: model, name: title, units: [Object.fromEntries(all.map((name, i) => [name, first + i]))], outputs };
    const { digits, controls } = behaviourOf(model, chip, { ...params, lines: inputs.length });
    return { title, chip, params: { lines: inputs.length, ...params }, pin: (name) => (name === "+5V" ? "VCC" : name === "GND" ? name : pin(name)), height: pins * PITCH + BORDER + (digits ? DIGIT.height : 0), controls: (controls || []).map((c) => c.id) };
  };
  const row = (name: string, n: number): string[] => Array.from({ length: n }, (_, i) => name + i);
  if (model === "NMOS" || model === "PMOS") return make(part.type, ["S", "G"], ["D"], undefined, false);
  if (model === "DAC_COMPARATOR") return make("DAC", row("D", 8), ["Y"]);
  if (model === "BRIDGE") return make("MCU", [...row("E", 8), ...part.pins.map((p) => p.name).filter((name) => /^(B\d|CLK)$/.test(name))], row("D", 8));
  if (model === "HEX_DISPLAY" || model === "DECIMAL_DISPLAY") {
    // The pins are called by their weight, whatever their names on the board.
    const order = Array.isArray(params.order) ? params.order.map(String) : [], sign = typeof params.sign === "string" ? params.sign : "";
    const name = (pin: string): string => (pin === sign ? "SIGN" : "D" + order.indexOf(pin));
    if (!order.length || order.length > 16 || part.pins.slice(1, -1).some((p) => name(p.name) === "D-1")) return null;
    return make(model === "HEX_DISPLAY" ? "Hex" : "Dec", [...row("D", order.length), ...(sign ? ["SIGN"] : [])], [], name);
  }
  return null;
}

/** The behaviour of a model that depends on its parameters only by a number. */
function behaviourOf(model: string, chip: ChipDef, params: Record<string, unknown>): Behaviour {
  if (model !== "HEX_DISPLAY" && model !== "DECIMAL_DISPLAY") return BEHAVIOUR[model];
  const sign = "SIGN" in chip.units[0], n = Object.keys(chip.units[0]).length - (sign ? 1 : 0);
  // Lines that are on at a low level, as an LED that is wired to +.
  const order = Array.isArray(params.order) ? params.order : [], low = Array.isArray(params.active_low) ? params.active_low : [];
  const mask = order.slice(0, n).reduce((sum: number, pin, i) => sum + (low.includes(pin) ? 2 ** i : 0), 0);
  const value = mask ? `(NUM(D0, ${n}) ^ ${mask}u)` : `NUM(D0, ${n})`;
  return model === "HEX_DISPLAY" ? { drive: "", slow: `SHOW(${value}, 16);`, every: 20000, digits: Math.ceil(n / 4) }
    : { drive: "", slow: `int32_t value = (int32_t)${value};\n  ${sign ? `if (IN(SIGN) && value >> ${n - 1}) value -= 1 << ${n};\n  ` : ""}SHOW(value, 10);`, every: 20000, digits: String(2 ** n - 1).length + (sign ? 1 : 0) };
}

/**
 * Makes the chip for Wokwi.
 * @param title name printed on the chip
 * @param chip its entry in the parts library
 * @param params contents of a memory (`contents`), equations of a GAL (`outputs`, `registered`), or for a 555 `mono`
 * @param beside the chip stands beside the breadboards, with all its pins on one side
 */
export function wokwiChip(title: string, chip: ChipDef, params: Record<string, unknown> = {}, beside = false): WokwiChip {
  const onSide = pinNames(chip);
  const model = chip.implements, pins = Object.keys(chip.units[0]).sort(natural), io = chip.io || [];
  const inputs = pins.filter((p) => !chip.outputs.includes(p) && !io.includes(p)), astable = model === "555" && !params.mono;
  let behaviour: Behaviour, data = "", setup = "";
  const gate = /^([A-Z]+)\/\d$/.exec(model);
  if (gate) {
    const [operator, not] = GATE[gate[1]];
    behaviour = { drive: `OUT(Y, ${not}(${inputs.map((p) => `IN(${p})`).join(` ${operator} `)}));` };
  } else if (model === "ROM" || model === "RAM") {
    const bits = pins.filter((p) => /^A\d+$/.test(p)).length, ram = model === "RAM";
    if (ram) {
      // All chips of a type share their variables in Wokwi, so every chip gets a memory of its own.
      data = `static const uint8_t contents[${1 << bits}] = {${cells(params.contents, bits, 0)}};\n#define memory u->cells\n`;
      setup = "\n    u->cells = malloc(sizeof(contents));\n    memcpy(u->cells, contents, sizeof(contents));";
    } else data = `static const uint8_t memory[${1 << bits}] = {${cells(params.contents, bits, 255)}};\n`;
    behaviour = ram
      // The data pins are read only once the chip no longer drives them itself.
      ? { clocked: `if (!IN(nCS) && !IN(nWE) && u->shown[P_D0] == 2) memory[NUM(A0, ${bits})] = NUM(D0, 8);`,
        drive: `BITS(D0, memory[NUM(A0, ${bits})], 8, IN(nCS) || IN(nOE) || !IN(nWE));\n  if (!IN(nCS) && !IN(nWE)) memory[NUM(A0, ${bits})] = NUM(D0, 8);` }
      : { drive: `BITS(D0, memory[NUM(A0, ${bits})], 8, IN(nCE) || IN(nOE));` };
  } else if (model === "LOGIC") {
    const registered = (params.registered || {}) as Record<string, string>, outputs = (params.outputs || {}) as Record<string, string>, names = Object.keys(registered);
    const on = (list: Record<string, string>): string[] => Object.keys(list).filter((p) => chip.outputs.includes(p));
    behaviour = {
      clocked: names.length ? `if (RISE(CLK)) {\n    uint32_t next = 0;\n${names.map((p, i) => `    next |= (uint32_t)((${equation(registered[p], inputs, names)}) & 1) << ${i};`).join("\n")}\n    u->q = next;\n  }` : undefined,
      drive: [...on(registered).map((p) => `OUT(${p}, (u->q >> ${names.indexOf(p)}) & 1);`), ...on(outputs).map((p) => `OUT(${p}, (${equation(outputs[p], inputs, names)}) & 1);`)].join("\n  "),
    };
  } else behaviour = behaviourOf(model === "555" ? (astable ? "555 astable" : "555 monostable") : model, chip, params);
  const digits = behaviour.digits || 0, own = behaviour.controls || [];
  if (own.length) setup += own.map((c, i) => `\n    u->value[${i}] = attr_init("${c.id}", ${c.max === 255 ? 128 : c.max});`).join("");
  if (digits) setup += "\n    u->screen = framebuffer_init(&u->width, &u->height);\n    u->showing = INT32_MIN;";
  if (behaviour.slow) setup += `\n    timer_start(u->slow, ${behaviour.every}, true);`;
  if (astable) setup = "\n    u->frequency = attr_init_float(\"frequency\", 2);\n    timer_start(u->slow, 250000, false);";
  const names = chip.units.map((_, k) => `{${pins.map((p) => `"${(chip.units.length > 1 ? k + 1 : "") + p}"`).join(", ")}}`);
  const kind = (p: string): string => (io.includes(p) ? "2" : chip.outputs.includes(p) ? "1" : "0");

  const c = `// ${title}: ${chip.name}. Written by Nandyard for the Wokwi simulator (https://wokwi.com).
#include "wokwi-api.h"
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

enum { ${pins.map((p) => "P_" + p).join(", ")}, PINS };
#define UNITS ${chip.units.length}
#define DELAY_NS 30  // from an input to the outputs, so that all chips on a clock see the levels from before the edge
static const char *const names[UNITS][PINS] = {${names.join(", ")}};
static const uint8_t kinds[PINS] = {${pins.map(kind).join(", ")}};  // 0 input, 1 output, 2 both

typedef struct {
  pin_t pin[PINS];
  uint8_t shown[PINS];  // what an output shows: 0, 1, or 2 for high impedance
  uint32_t last;        // levels of the clock inputs at the last look
  uint32_t q;           // stored value
  bool pending;
  timer_t timer, slow;
  uint32_t frequency;
  uint8_t *cells;       // contents of a memory
  uint32_t value[${Math.max(1, own.length)}];    // sliders
${digits ? "  buffer_t screen;\n  uint32_t width, height;\n  int32_t showing;      // number on the display\n" : ""}} unit_t;
${data}
#define IN(p) pin_read(u->pin[P_##p])
#define NUM(p, n) number(u, P_##p, n)
#define OUT(p, level) put(u, P_##p, (level) ? 1 : 0)
#define BITS(p, value, n, off) spread(u, P_##p, value, n, off)
#define RISE(p) (edge(u, P_##p) == 1)
#define FALL(p) (edge(u, P_##p) == -1)
#define SET(i) attr_read(u->value[i])
#define PASS(from, to, on) pass_on(u, P_##from, P_##to, on)
#define SHOW(value, base) show(u, (int32_t)(value), base)

static inline uint32_t number(unit_t *u, int first, int n) {
  uint32_t value = 0;
  for (int i = 0; i < n; i++) value |= (uint32_t)(pin_read(u->pin[first + i]) ? 1 : 0) << i;
  return value;
}
static inline void put(unit_t *u, int p, uint8_t level) {
  if (u->shown[p] == level) return;
  if (level == 2) pin_mode(u->pin[p], INPUT);
  else {
    if (u->shown[p] == 2) pin_mode(u->pin[p], OUTPUT);
    pin_write(u->pin[p], level ? HIGH : LOW);
  }
  u->shown[p] = level;
}
static inline void spread(unit_t *u, int first, uint32_t value, int n, bool off) {
  for (int i = 0; i < n; i++) put(u, first + i, off ? 2 : (value >> i) & 1);
}
// 1 at a rising edge, -1 at a falling one. Levels that settle while the circuit is switched on are no edges.
static inline int edge(unit_t *u, int p) {
  int now = pin_read(u->pin[p]) ? 1 : 0, before = (u->last >> p) & 1;
  u->last = (u->last & ~(1u << p)) | ((uint32_t)now << p);
  return get_sim_nanos() < 1000000 ? 0 : now - before;
}
// Passes a level on if something drives it: a line that nobody drives follows a pull-up.
static inline void pass_on(unit_t *u, int from, int to, bool on) {
  uint32_t level = pin_read(u->pin[from]);
  if (on && !level) {
    pin_mode(u->pin[from], INPUT_PULLUP);
    if (pin_read(u->pin[from])) on = false;
    pin_mode(u->pin[from], INPUT);
  }
  put(u, to, on ? (level ? 1 : 0) : 2);
}
${digits ? SCREEN.replaceAll("DIGITS", String(digits)) : ""}
static void drive(void *user_data) {
  unit_t *u = (unit_t *)user_data;
  u->pending = false;
  ${behaviour.drive}
}
static void soon(unit_t *u) {
  if (u->pending) return;
  u->pending = true;
  timer_start_ns(u->timer, DELAY_NS, false);
}
static void changed(void *user_data, pin_t pin, uint32_t value) {
  unit_t *u = (unit_t *)user_data;
  ${behaviour.clocked || "(void)u;"}
  soon(u);
}
// The slow timer. For a 555 it ends a pulse, or swings at the frequency that the slider sets.
static void swing(void *user_data) {
  unit_t *u = (unit_t *)user_data;
  ${astable ? "u->q = !u->q;\n  float f = attr_read_float(u->frequency);\n  timer_start(u->slow, (uint32_t)(500000 / (f < 0.1f ? 0.1f : f)), false);" : behaviour.slow || "u->q = 0;"}
  ${behaviour.slow ? "" : "soon(u);"}
}

void chip_init(void) {
  for (int k = 0; k < UNITS; k++) {
    unit_t *u = calloc(1, sizeof(unit_t));
    const timer_config_t quick = {.callback = drive, .user_data = u}, slow = {.callback = swing, .user_data = u};
    u->timer = timer_init(&quick);
    u->slow = timer_init(&slow);
    const pin_watch_config_t watch = {.edge = BOTH, .pin_change = changed, .user_data = u};
    for (int p = 0; p < PINS; p++) {
      u->pin[p] = pin_init(names[k][p], kinds[p] == 1 ? OUTPUT : INPUT);
      u->shown[p] = kinds[p] == 1 ? 3 : 2;
      if (kinds[p] != 1${model in PASSING ? ` && p != P_${PASSING[model]}` : ""}) pin_watch(u->pin[p], &watch);
    }${setup}
    changed(u, u->pin[0], 0);
  }
}
`;
  const controls = astable ? [{ id: "frequency", label: "Hz", type: "range", min: 0.5, max: 50, step: 0.5 }] : own;
  // The pins of a part beside the breadboards are all on the left: the names on the right stay empty.
  const places = beside ? [...onSide, ...onSide.map(() => "")] : onSide;
  const display = digits ? { display: { width: digits * DIGIT.width, height: DIGIT.height } } : {};
  return { json: JSON.stringify({ name: title, author: "Nandyard", pins: places, ...display, controls }, null, 2) + "\n", c };
}
