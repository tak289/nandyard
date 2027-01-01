#!/usr/bin/env python3
"""Timing data of a setup, for typesetting a timing diagram outside Nandyard.

Plays a sequence of steps on the reference simulator and records the level of the interesting signals
after every action. No browser is needed, and the output is deterministic.

    python3 tools/timing.py <setup.json> [--signals H.S0.Y,H.L0] [--test-steps] [-o name.timing.json] [--debug]

Output: JSON in the format "bitbench-timing", version 2:

    example, code, title    identity of the setup
    signals                 rows of the diagram, top to bottom:
                              name    label of the row
                              source  unit, pin or vector in the setup: "H.L0", "Z.Z1.Q0", "BUS.B[0:7]"
                              role    "clock", "input", "output" or "internal"
                              kind    absent for a single level, "number" for a number (display, bus)
                              values  one character per time unit: 0, 1, Z (not driven), X (undefined);
                                      with kind "number" a list of numbers
    sections                the steps: step (number), from (inclusive), to (exclusive), passed
                            (whether the expectations of the step hold; null once a clock run was
                            shortened), optional text, shortened
    connections             the wires as pairs "from" and "to", each with pin, board, unit, label
                            (display name of the pin), group title and model

Time runs in units of equal width, one settled state each: "set" takes 1 unit, "press" 2 (pressed,
released), every clock 2 (high, low), every "wait" 1.

Which rows and which steps: a setup may carry an entry "timing" with "signals" (name, source, role,
optional kind) and "steps". The same entry can be kept outside the setup in content/timing.json under the
name of the setup. Without "steps" the test steps are played, with long clock runs shortened to
--max-clocks per step (default 12; --test-steps plays them in full). Without "signals" the rows are chosen
automatically: the bus clock if it is wired, then the wired switches, buttons and other inputs, then the
wired displays, then whatever the steps set or expect. A vector of more than four pins becomes one number.

Setups in the German format of early development versions are converted on reading.
"""
import argparse
import json
import logging
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
CATALOG = os.path.join(HERE, "..", "content", "catalog")
DEFINITIONS = os.path.join(CATALOG, "definitions")
sys.path.insert(0, CATALOG)
sys.path.insert(0, HERE)
import modsim  # noqa: E402
from convert_catalog import convert_setup  # noqa: E402

log = logging.getLogger("timing")

INPUT_MODELS = ("SWITCH", "BUTTON", "CLOCK", "SENSOR", "ROTARY_ENCODER")
OUTPUT_MODELS = ("LED", "DIGIT", "HEX_DISPLAY", "DECIMAL_DISPLAY", "BUZZER")
NUMERIC_DISPLAYS = ("DIGIT", "HEX_DISPLAY", "DECIMAL_DISPLAY")
DEFAULT_CLOCK = "H.CLK"


def read_json(path):
    """Reads a JSON file."""
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def load_definitions():
    """Returns all module definitions of the catalog as ``id -> definition``."""
    definitions = {}
    for name in sorted(os.listdir(DEFINITIONS)):
        definition = read_json(os.path.join(DEFINITIONS, name))
        definitions[definition["id"]] = definition
    return definitions


def wire_pairs(setup):
    """Returns the wires as pairs of single pins; rows with several pins and vectors like Q[0:3] are resolved."""
    pairs = []
    for row in setup.get("wires", []):
        expanded = [modsim.expand(pin) for pin in row]
        width = max(len(names) for names in expanded)
        for i in range(width):
            pins = [names[i] if len(names) > 1 else names[0] for names in expanded]
            pairs.extend((pins[j - 1], pins[j]) for j in range(1, len(pins)))
    return pairs


class CatalogView:
    """Looks up unit, model, pin label and group of a pin from the module definitions."""

    def __init__(self, setup, definitions):
        """Collects every unit on the boards of the setup.

        Args:
            setup: The setup, of which only ``boards`` is used.
            definitions: Module definitions as returned by ``load_definitions``.
        """
        #: "H.S0" -> (model, group title, pin labels, inputs, outputs)
        self.units = {}
        for board in setup["boards"]:
            for group in definitions[board["module"]]["groups"]:
                for unit in group["units"]:
                    for k in range(unit.get("count", 1)):
                        ref = board["ref"] + "." + unit["ref"] + (str(k + 1) if "count" in unit else "")
                        labels = {}
                        for key, value in (unit.get("labels") or {}).items():
                            for pin in modsim.expand(key):
                                labels[pin] = value
                        inputs = [pin for key in (unit.get("inputs") or {}) for pin in modsim.expand(key)]
                        outputs = [pin for key in (unit.get("outputs") or []) for pin in modsim.expand(key)]
                        self.units[ref] = (unit["model"], group["title"], labels, inputs, outputs)

    def describe(self, pin):
        """Returns the parts of a pin for the connection list: pin, board, unit, label, group and model."""
        if pin.startswith("BUS."):
            return {"pin": pin, "board": "", "unit": "BUS", "label": pin[4:], "group": "Bus"}
        ref, _, name = pin.rpartition(".")
        model, group, labels, _, _ = self.units.get(ref, ("", "", {}, [], []))
        board, _, unit = ref.partition(".")
        return {"pin": pin, "board": board, "unit": unit, "label": labels.get(name, name), "group": group, "model": model}

    def row_name(self, pin):
        """Returns a short label for a diagram row that shows this pin."""
        parts = self.describe(pin)
        if parts["unit"] == "BUS":
            return parts["label"]
        model = parts.get("model", "")
        # A switch or an LED has one pin of interest: the unit name says it all.
        if model in INPUT_MODELS or (model in OUTPUT_MODELS and len(self.units[pin.rpartition(".")[0]][3]) == 1):
            return parts["unit"]
        return parts["unit"] + " " + parts["label"]


def choose_signals(setup, view, steps):
    """Chooses the rows of the diagram for a setup that names none.

    The order is: the bus clock, the wired inputs, the wired displays, then
    everything else that the steps set or expect.

    Returns:
        A list of rows, each with ``name``, ``source``, ``role`` and optionally ``kind``.
    """
    wired = set(pin for pair in wire_pairs(setup) for pin in pair)
    rows = []          # (source, name, role, kind)

    def add(source, name, role, kind=None):
        if all(row[0] != source for row in rows):
            rows.append((source, name, role, kind))

    if "BUS.CLK" in wired or "BUS.NCLK" in wired:
        add("BUS.CLK", "CLK", "clock")

    # Wired inputs and displays, one candidate per unit: (ref, role, kind, single pin or None).
    candidates = []
    for ref, (model, _, _, inputs, outputs) in view.units.items():
        if model in INPUT_MODELS and any(ref + "." + pin in wired for pin in outputs):
            single = outputs[0] if model == "SWITCH" and len(outputs) == 1 else None
            candidates.append((ref, "clock" if model == "CLOCK" else "input", None, single))
    for ref, (model, _, _, inputs, outputs) in view.units.items():
        if model in OUTPUT_MODELS and any(ref + "." + pin in wired for pin in inputs):
            is_number = model in NUMERIC_DISPLAYS or len(inputs) > 1
            single = inputs[0] if model == "LED" and len(inputs) == 1 else None
            candidates.append((ref, "output", "number" if is_number else None, single))

    # A bank of five or more switches or LEDs in a row (S0 to S7) reads better as one number,
    # but only if the setup itself treats the bank as a vector in one of its wire rows.
    i = 0
    while i < len(candidates):
        ref, role, kind, pin = candidates[i]
        numbered = re.match(r"^(.*?)(\d+)$", ref)
        j = i
        if numbered and pin:
            while (j + 1 < len(candidates) and candidates[j + 1][3] == pin
                   and candidates[j + 1][0] == numbered.group(1) + str(int(numbered.group(2)) + j + 1 - i)):
                j += 1
        if j - i >= 4 and any(numbered.group(1) + "[" in p for row in setup.get("wires", []) for p in row):
            first, last = int(numbered.group(2)), int(numbered.group(2)) + j - i
            short = numbered.group(1).partition(".")[2]
            add("%s[%d:%d].%s" % (numbered.group(1), first, last, pin), "%s%d–%s%d" % (short, first, short, last), role, "number")
        else:
            for k in range(i, j + 1):
                add(candidates[k][0], candidates[k][0].partition(".")[2], candidates[k][1], candidates[k][2])
        i = j + 1

    # What the steps set or expect. A wide vector is one number, a narrow one single levels.
    for step in steps:
        for target in list(step.get("set", {})) + list(step.get("expect", {})):
            if target == "conflict":
                continue
            pins = modsim.expand(target)
            in_bank = any(len(modsim.expand(row[0])) > 1
                          and any(p.rpartition(".")[0] == target or p == target for p in modsim.expand(row[0])) for row in rows)
            if in_bank:
                continue
            if target in view.units:
                model = view.units[target][0]
                role = "input" if model in INPUT_MODELS else "output" if model in OUTPUT_MODELS else "internal"
                single_level = model in INPUT_MODELS or (model in ("LED", "BUZZER") and len(view.units[target][3]) <= 1)
                add(target, target.partition(".")[2], role, None if single_level else "number")
            elif len(pins) > 4:
                name = "Bus" if target.startswith("BUS.B[") else re.sub(r"\[\d+:\d+\]", "", target).replace("BUS.", "")
                add(target, name, "internal", "number")
            else:
                for pin in pins:
                    ref = pin.rpartition(".")[0]
                    if pin.startswith("BUS."):
                        add(pin, pin[4:], "internal")
                    elif ref in view.units:
                        model, _, _, inputs, _ = view.units[ref]
                        if model in OUTPUT_MODELS and len(inputs) == 1:
                            add(ref, ref.partition(".")[2], "output")      # the LED itself, not its pin
                        else:
                            add(pin, view.row_name(pin), "internal")
    return [{"name": name, "source": source, "role": role, **({"kind": kind} if kind else {})}
            for source, name, role, kind in rows]


def finish_row(row, values):
    """Adds the recorded values to a row.

    Returns:
        The row with ``values`` as a string of levels, or as a list of numbers
        if the row is declared as a number or turned out to hold values above 1.
    """
    row = dict(row) if row.get("kind") == "number" else {key: value for key, value in row.items() if key != "kind"}
    if row.get("kind") == "number" or any(isinstance(value, int) and value > 1 for value in values):
        row["kind"] = "number"
        row["values"] = [value if isinstance(value, int) else 0 for value in values]
    else:
        row["values"] = "".join("Z" if value is None else "X" if value == "X" else str(value) for value in values)
    return row


def shorten(steps, limit):
    """Limits long clock runs, which say little in a diagram.

    Args:
        steps: The test steps.
        limit: Most clock pulses per step; 0 for no limit.

    Returns:
        The steps, where a shortened one has lost its expectations and is marked ``shortened``.
    """
    result = []
    for step in steps:
        if limit and step.get("clock", 0) > limit:
            step = {key: value for key, value in step.items() if key != "expect"}
            step["clock"] = limit
            step["shortened"] = True
        result.append(step)
    return result


def record(setup, definitions=None, signals=None, limit=12, plan=None):
    """Plays the steps of a setup and returns its timing data.

    Args:
        setup: The setup in the current format.
        definitions: Module definitions; read from the catalog if left out.
        signals: Sources to record instead of the configured or automatic rows.
        limit: Longest clock run per test step, 0 for no limit.
        plan: A ``timing`` entry kept outside the setup; the one inside the setup wins.

    Returns:
        The timing data as described at the top of this file.
    """
    view = CatalogView(setup, definitions or load_definitions())
    engine = modsim.Setup({key: setup[key] for key in ("boards", "wires", "params", "clock") if key in setup}, DEFINITIONS)
    clock = setup.get("clock", DEFAULT_CLOCK)
    plan = setup.get("timing") or plan or {}
    steps = plan.get("steps") or shorten(setup.get("steps", []), limit)
    if signals:
        rows = [{"name": source.partition(".")[2] if source in view.units
                 else view.row_name(source) if len(modsim.expand(source)) == 1 else source,
                 "source": source, "role": "internal", **({"kind": "number"} if len(modsim.expand(source)) > 1 else {})}
                for source in signals]
    else:
        rows = plan.get("signals") or choose_signals(setup, view, steps)
    values = [[] for _ in rows]
    log.debug("%s: %d rows, %d steps", setup.get("name", ""), len(rows), len(steps))

    def sample():
        """Lets the circuit settle and appends the present value of every row."""
        engine.settle()
        for row, column in zip(rows, values):
            source = row["source"]
            try:
                # Units and numbers are read as a value, single pins as a level (which may be undriven).
                value = engine.read(source) if row.get("kind") == "number" or source in engine.units else engine.level(source)
            except Exception:
                value = None
            column.append(None if value is None else int(value) if isinstance(value, (int, bool)) else "X")

    sections = []
    time = 0
    shortened = False
    for number, step in enumerate(steps, 1):
        start = time
        if "set" in step:
            for target, value in step["set"].items():
                engine.set(target, value)
            sample()
            time += 1
        if "press" in step:
            engine.set(step["press"], 1)
            sample()
            engine.set(step["press"], 0)
            sample()
            time += 2
        for _ in range(step.get("clock", 0)):
            engine.set(step.get("source", clock), 1)
            sample()
            engine.set(step.get("source", clock), 0)
            sample()
            time += 2
        for _ in range(step.get("wait", 0)):
            engine.wait(1)
            sample()
            time += 1
        engine.settle()
        passed = all((bool(engine.conflicts) if target == "conflict" else engine.read(target)) == expected
                     for target, expected in step.get("expect", {}).items())
        shortened = shortened or bool(step.get("shortened"))
        # After a shortened clock run the expectations of the later test steps no longer apply.
        section = {"step": number, "from": start, "to": time, "passed": None if shortened else passed}
        if step.get("text"):
            section["text"] = step["text"]
        if step.get("shortened"):
            section["shortened"] = True
        if passed is False and not shortened:
            log.warning("%s: step %d does not meet its expectations", setup.get("name", ""), number)
        sections.append(section)
    return {
        "format": "bitbench-timing", "version": 2,
        "example": setup.get("name", ""), "code": setup.get("code", ""), "title": setup.get("title", ""),
        "signals": [finish_row(row, column) for row, column in zip(rows, values)],
        "sections": sections,
        "connections": [{"from": view.describe(a), "to": view.describe(b)} for a, b in wire_pairs(setup)],
    }


def external_plans():
    """Returns the timing entries kept in content/timing.json as ``setup name -> entry``."""
    path = os.path.join(HERE, "..", "content", "timing.json")
    return read_json(path) if os.path.exists(path) else {}


def main():
    parser = argparse.ArgumentParser(description="Timing data of a Nandyard setup as JSON")
    parser.add_argument("setup")
    parser.add_argument("--signals", help="comma-separated units, pins or vectors instead of the configured or automatic rows")
    parser.add_argument("--max-clocks", type=int, default=12, help="longest clock run per test step, 0 for no limit (default 12)")
    parser.add_argument("--test-steps", action="store_true", help="play the test steps in full, ignoring any own sequence")
    parser.add_argument("-o", "--out", help="output file, default: standard output")
    parser.add_argument("--debug", action="store_true", help="log details to standard error")
    args = parser.parse_args()
    logging.basicConfig(level=logging.DEBUG if args.debug else logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    setup = convert_setup(read_json(args.setup))
    setup.setdefault("name", os.path.splitext(os.path.basename(args.setup))[0])
    codes = os.path.join(HERE, "..", "content", "codes.json")
    if "code" not in setup and os.path.exists(codes):
        setup["code"] = read_json(codes).get(setup["name"], "")
    plan = external_plans().get(setup["name"])
    if args.test_steps:
        # Keep the configured rows, but play the test steps instead of the own sequence.
        own_rows = (setup.pop("timing", None) or plan or {}).get("signals")
        plan = {"signals": own_rows} if own_rows else None
    result = record(setup, None, args.signals.split(",") if args.signals else None, 0 if args.test_steps else args.max_clocks, plan)
    text = json.dumps(result, ensure_ascii=False, indent=1) + "\n"
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write(text)
    else:
        sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
