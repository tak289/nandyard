#!/usr/bin/env python3
"""Writes content/parts/chips.json: packages and pinouts of the chips for the breadboard view.

The keys are the pin names of the models in modsim.py. The pinouts were compared with the symbol libraries of
KiCad 8 (74xx, 4xxx, Memory_RAM, Memory_EEPROM, Timer, Logic_Programmable); the exceptions are marked
"unverified".

    python3 tools/make_chips.py
"""
import json
import logging
import os
import re

log = logging.getLogger("make_chips")
CHIPS = {}


def vector(name, pins, start=0):
    """Numbers the pins of a vector: vector("Q", [14, 13, 12, 11]) -> {"Q0": 14, "Q1": 13, ...}."""
    return {"%s%d" % (name, start + i): pin for i, pin in enumerate(pins)}


v = vector


def gates(*units):
    """Pin maps of the gates in one package. Every unit is given as its input pins followed by its output pin."""
    return [dict(zip("ABCDEFGH", unit[:-1]), Y=unit[-1]) for unit in units]


def chip(type_name, pins, implements, units, name, vcc=None, gnd=None, fixed=None, **more):
    """Adds a chip to the library.

    Args:
        type_name: Type printed on the package, e.g. "74HC00".
        pins: Number of pins. Supply defaults to the last pin, ground to the last pin of the first row.
        implements: Model of modsim.py, for gates with the number of inputs: "NAND/2".
        units: One pin map per unit in the package: pin name of the model -> pin number.
        name: Short description for the parts list.
        fixed: Pins the model does not know, tied to 0 or 1: pin number -> level.
        more: Further fields, e.g. unverified=True.
    """
    CHIPS[type_name] = {"pins": pins, "vcc": vcc or pins, "gnd": gnd or pins // 2, "implements": implements, "name": name,
                        "units": units, **({"fixed": fixed} if fixed else {}), **more}


QUAD = gates((1, 2, 3), (4, 5, 6), (9, 10, 8), (12, 13, 11))

chip("74HC00", 14, "NAND/2", QUAD, "4 × NAND")
chip("74HC02", 14, "NOR/2", gates((2, 3, 1), (5, 6, 4), (8, 9, 10), (11, 12, 13)), "4 × NOR")
chip("74HC08", 14, "AND/2", QUAD, "4 × AND")
chip("74HC32", 14, "OR/2", QUAD, "4 × OR")
chip("74HC86", 14, "XOR/2", QUAD, "4 × XOR")
chip("74HC7266", 14, "XNOR/2", gates((1, 2, 3), (5, 6, 4), (8, 9, 10), (12, 13, 11)), "4 × XNOR")
chip("74HC04", 14, "NOT/1", gates((1, 2), (3, 4), (5, 6), (9, 8), (11, 10), (13, 12)), "6 × NOT")
chip("74HC10", 14, "NAND/3", gates((1, 2, 13, 12), (3, 4, 5, 6), (9, 10, 11, 8)), "3 × NAND")
chip("74HC11", 14, "AND/3", gates((1, 2, 13, 12), (3, 4, 5, 6), (9, 10, 11, 8)), "3 × AND")
chip("74HC4075", 14, "OR/3", gates((1, 2, 8, 9), (3, 4, 5, 6), (11, 12, 13, 10)), "3 × OR")
chip("74HC20", 14, "NAND/4", gates((1, 2, 4, 5, 6), (9, 10, 12, 13, 8)), "2 × NAND")
chip("74HC21", 14, "AND/4", gates((1, 2, 4, 5, 6), (9, 10, 12, 13, 8)), "2 × AND")
chip("74HC4002", 14, "NOR/4", gates((2, 3, 4, 5, 1), (9, 10, 11, 12, 13)), "2 × NOR")
chip("74HC30", 14, "NAND/8", gates((1, 2, 3, 4, 5, 6, 11, 12, 8)), "NAND")
chip("CD4078", 14, "NOR/8", gates((2, 3, 4, 5, 9, 10, 11, 12, 13)), "NOR")
chip("74HC112", 16, "JKFF", [{"CLK": 1, "K": 2, "J": 3, "nPRE": 4, "Q": 5, "nQ": 6, "nCLR": 15}, {"nQ": 7, "Q": 9, "nPRE": 10, "J": 11, "K": 12, "CLK": 13, "nCLR": 14}], "2 × JK")
chip("74HC74", 14, "DFF", [{"nCLR": 1, "D": 2, "CLK": 3, "nPRE": 4, "Q": 5, "nQ": 6}, {"nQ": 8, "Q": 9, "nPRE": 10, "CLK": 11, "D": 12, "nCLR": 13}], "2 × D")
chip("74HC125", 14, "74125", [{"nOE": 1, "A": 2, "Y": 3}, {"nOE": 4, "A": 5, "Y": 6}, {"nOE": 10, "A": 9, "Y": 8}, {"nOE": 13, "A": 12, "Y": 11}], "4 × tri-state")
chip("CD4066", 14, "ANALOG_SWITCH", [{"A": 1, "B": 2, "C": 13}, {"A": 4, "B": 3, "C": 5}, {"A": 8, "B": 9, "C": 6}, {"A": 11, "B": 10, "C": 12}], "4 × switch")
chip("74HC175", 16, "74175", [{"nCLR": 1, "CLK": 9, **v("D", [4, 5, 12, 13]), **v("Q", [2, 7, 10, 15]), **v("nQ", [3, 6, 11, 14])}], "4 × D")
chip("74HC161", 16, "74161", [{"nCLR": 1, "CLK": 2, **v("D", [3, 4, 5, 6]), "ENP": 7, "nLOAD": 9, "ENT": 10, **v("Q", [14, 13, 12, 11]), "RCO": 15}], "4-bit counter")
chip("74HC191", 16, "74191", [{"nCTEN": 4, "DU": 5, "nLOAD": 11, "MAXMIN": 12, "nRCO": 13, "CLK": 14, **v("D", [15, 1, 10, 9]), **v("Q", [3, 2, 6, 7])}], "4-bit up/down counter")
chip("CD4017", 16, "4017", [{**v("Q", [3, 2, 4, 7, 10, 1, 5, 6, 9, 11]), "CO": 12, "CKEN": 13, "CLK": 14, "RST": 15}], "decade counter")
chip("74HC4040", 16, "744040", [{**v("Q", [9, 7, 6, 5, 3, 2, 4, 13, 12, 14, 15, 1]), "CLK": 10, "RST": 11}], "12-bit counter")
chip("74HC138", 16, "74138", [{**v("A", [1, 2, 3]), "nE1": 4, "nE2": 5, "E3": 6, **v("nY", [15, 14, 13, 12, 11, 10, 9, 7])}], "3-to-8 decoder")
chip("74HC151", 16, "74151", [{**v("D", [4, 3, 2, 1, 15, 14, 13, 12]), "Y": 5, "nY": 6, "nE": 7, **v("S", [11, 10, 9])}], "8-to-1 multiplexer")
chip("74HC153", 16, "74153", [{"1nG": 1, **v("S", [14, 2]), **v("1C", [6, 5, 4, 3]), "1Y": 7, "2Y": 9, **v("2C", [10, 11, 12, 13]), "2nG": 15}], "2 × 4-to-1 multiplexer")
chip("74HC148", 16, "74148", [{**v("nI", [10, 11, 12, 13, 1, 2, 3, 4]), "nEI": 5, **v("nA", [9, 7, 6]), "nGS": 14, "nEO": 15}], "priority encoder")
chip("74HC164", 14, "74164", [{"A": 1, "B": 2, **v("Q", [3, 4, 5, 6, 10, 11, 12, 13]), "CLK": 8, "nCLR": 9}], "shift register")
chip("74HC165", 16, "74165", [{"SHnLD": 1, "CLK": 2, **v("D", [11, 12, 13, 14, 3, 4, 5, 6]), "nQ7": 7, "Q7": 9, "SER": 10, "CLKINH": 15}], "shift register")
chip("74HC194", 16, "74194", [{"nCLR": 1, "SR": 2, **v("D", [3, 4, 5, 6]), "SL": 7, **v("S", [9, 10]), "CLK": 11, **v("Q", [15, 14, 13, 12])}], "universal shift register")
chip("74HC595", 16, "74595", [{**v("Q", [15, 1, 2, 3, 4, 5, 6, 7]), "Q7S": 9, "nSRCLR": 10, "SRCLK": 11, "RCLK": 12, "nOE": 13, "SER": 14}], "shift register")
chip("74HC283", 16, "74283", [{**v("A", [5, 3, 14, 12]), **v("B", [6, 2, 15, 11]), **v("S", [4, 1, 13, 10]), "C0": 7, "C4": 9}], "4-bit adder")
chip("74HC85", 16, "7485", [{**v("A", [10, 12, 13, 15]), **v("B", [9, 11, 14, 1]), "ILT": 2, "IEQ": 3, "IGT": 4, "OGT": 5, "OEQ": 6, "OLT": 7}], "4-bit comparator")
chip("74HC541", 20, "74541", [{"nOE1": 1, **v("A", [2, 3, 4, 5, 6, 7, 8, 9]), **v("Y", [18, 17, 16, 15, 14, 13, 12, 11]), "nOE2": 19}], "8 × tri-state")
chip("74HC377", 20, "74377", [{"nE": 1, **v("D", [3, 4, 7, 8, 13, 14, 17, 18]), **v("Q", [2, 5, 6, 9, 12, 15, 16, 19]), "CLK": 11}], "8-bit register")
chip("74HC173", 16, "74173", [{"nM": 1, "nN": 2, **v("Q", [3, 4, 5, 6]), "CLK": 7, "nG1": 9, "nG2": 10, **v("D", [14, 13, 12, 11]), "CLR": 15}], "4-bit register")
chip("74HC157", 16, "74157", [{"SEL": 1, **v("A", [2, 5, 11, 14]), **v("B", [3, 6, 10, 13]), **v("Y", [4, 7, 9, 12]), "nE": 15}], "4 × 2-to-1 selector")
chip("62256", 28, "RAM", [{**v("A", [10, 9, 8, 7, 6, 5, 4, 3]), **v("D", [11, 12, 13, 15, 16, 17, 18, 19]), "nCS": 20, "nOE": 22, "nWE": 27}], "RAM 32K × 8",
     fixed={"25": 0, "24": 0, "21": 0, "23": 0, "2": 0, "26": 0, "1": 0})
chip("28C16", 24, "ROM", [{**v("A", [8, 7, 6, 5, 4, 3, 2, 1, 23]), **v("D", [9, 10, 11, 13, 14, 15, 16, 17]), "nCE": 18, "nOE": 20}], "EEPROM 2K × 8",
     fixed={"22": 0, "19": 0, "21": 1})
chip("GAL22V10", 24, "LOGIC", [{"CLK": 1, **v("I", [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13], 1), **v("O", [23, 22, 21, 20, 19, 18, 17, 16, 15, 14], 1)}], "GAL")
chip("CD4511", 16, "4511", [{**v("D", [7, 1, 2, 6]), "a": 13, "b": 12, "c": 11, "d": 10, "e": 9, "f": 15, "g": 14}], "BCD to 7-segment", fixed={"3": 1, "4": 1, "5": 0})
chip("NE555", 8, "555", [{"TRIG": 2, "OUT": 3, "RESET": 4, "CV": 5, "THR": 6, "DIS": 7}], "timer", vcc=8, gnd=1)

#: Pin names that are outputs. Everything else is an input.
OUTPUT = r"^(n?Q\d*|Q7S|n?Y\d*|[12]Y|n?RCO|MAXMIN|CO|C4|O(GT|EQ|LT)|O\d+|nA\d|nGS|nEO|OUT|DIS|[a-g])$"


def finish():
    """Derives the output and bidirectional pins of every chip and checks the pin numbers."""
    for type_name, entry in CHIPS.items():
        names = sorted({name for unit in entry["units"] for name in unit})
        entry["outputs"] = [name for name in names if re.match(OUTPUT, name)
                            or (type_name == "74HC283" and re.match(r"^S\d$", name))
                            or (type_name == "CD4066" and name == "B")]
        if type_name in ("62256", "28C16"):
            entry["io"] = [name for name in names if re.match(r"^D\d$", name)]
    for type_name, entry in CHIPS.items():
        # Every pin number may be used once at most, and all must exist on the package.
        numbers = ([pin for unit in entry["units"] for pin in unit.values()] + [int(k) for k in entry.get("fixed", {})]
                   + [entry["vcc"], entry["gnd"]])
        assert len(numbers) == len(set(numbers)), (type_name, sorted(numbers))
        assert all(1 <= pin <= entry["pins"] for pin in numbers), type_name


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    finish()
    target = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "content", "parts", "chips.json")
    with open(target, "w", encoding="utf8") as f:
        f.write("{\n" + ",\n".join(" %s: %s" % (json.dumps(key), json.dumps(entry, ensure_ascii=False))
                                    for key, entry in CHIPS.items()) + "\n}\n")
    log.info("%d chips written to %s", len(CHIPS), os.path.relpath(target))


if __name__ == "__main__":
    main()
