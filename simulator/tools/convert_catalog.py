#!/usr/bin/env python3
"""Converts module definitions and setups from the German field names to the English ones.

The names are taken from docs/format-names.json. The conversion is purely mechanical and is safe to run
twice: data that is already English passes through unchanged.

    python3 tools/convert_catalog.py <source dir> <target dir>     converts defs/*.json and aufbauten/*.json
                                                                   into definitions/ and setups/
    python3 tools/convert_catalog.py --file <in.json> <out.json>   converts a single definition or setup

Visible texts (titles, notes, step texts) are not touched.
"""
import json
import logging
import os
import re
import sys

log = logging.getLogger("convert_catalog")
HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, "..", "docs", "format-names.json"), encoding="utf-8") as _f:
    NAMES = json.load(_f)


def convert_pin(pin):
    """Renames the segments of a pin or unit reference, e.g. "BUS.TAKT" -> "BUS.CLK", "H.TAKT.Y" -> "H.CLK.Y".

    A vector suffix such as "[0:3]" stays attached to its segment.
    """
    if not isinstance(pin, str):
        return pin
    parts = []
    for segment in pin.split("."):
        match = re.match(r"^([A-Za-z0-9_]+)(.*)$", segment)
        if match and match.group(1) in NAMES["pin_segments"]:
            segment = NAMES["pin_segments"][match.group(1)] + match.group(2)
        parts.append(segment)
    return ".".join(parts)


def convert_params(params):
    """Renames the keys of a parameter object of one unit; values are kept as they are."""
    return {NAMES["params"].get(key, key): value for key, value in params.items()}


def convert_step(step):
    """Converts one test step: the action names, and the pins it sets, presses or expects."""
    out = {}
    for key, value in step.items():
        new = NAMES["step"].get(key, key)
        if key in ("setze", "set"):
            value = {convert_pin(pin): level for pin, level in value.items()}
        elif key in ("erwarte", "expect"):
            value = {NAMES["expectation"].get(pin, convert_pin(pin)): level for pin, level in value.items()}
        elif key in ("druecke", "press", "quelle", "source"):
            value = convert_pin(value)
        out[new] = value
    return out


def convert_definition(definition):
    """Converts a module definition: field names, model names, level, and the pins in nets and bus map."""
    names = NAMES["definition"]
    out = {}
    for key, value in definition.items():
        new = names.get(key, key)
        if key in ("gruppen", "groups"):
            value = [convert_group(group) for group in value]
        elif key in ("netze", "nets"):
            value = [[convert_pin(pin) for pin in net] for net in value]
        elif key == "bus":
            value = {convert_pin(pin): convert_pin(line) for pin, line in value.items()}
        elif key in ("stufe", "level"):
            value = NAMES["levels"].get(value, value)
        elif key == "id":
            value = NAMES["module_ids"].get(value, value)
        out[new] = value
    return out


def convert_group(group):
    """Converts one group of a module definition together with its units."""
    names = NAMES["definition"]
    out = {}
    for key, value in group.items():
        if key in ("einheiten", "units"):
            value = [convert_unit(unit) for unit in value]
        out[names.get(key, key)] = value
    return out


def convert_unit(unit):
    """Converts one unit: field names, model name, reference and parameters. Pin names are kept."""
    names = NAMES["definition"]
    out = {}
    for key, value in unit.items():
        if key in ("modell", "model"):
            value = NAMES["models"].get(value, value)
        elif key == "ref":
            value = convert_pin(value)
        elif key in ("param", "params"):
            value = convert_params(value)
        elif key in ("ein", "inputs", "intern", "internal", "namen", "labels"):
            value = {convert_pin(pin): v for pin, v in value.items()}
        elif key in ("aus", "outputs", "io"):
            value = [convert_pin(pin) for pin in value]
        out[names.get(key, key)] = value
    return out


def convert_setup(setup):
    """Converts a setup (example or exported bench): boards, wires, parameters, steps, programs, timing."""
    names = NAMES["setup"]
    out = {}
    for key, value in setup.items():
        new = names.get(key, key)
        if key in ("platinen", "boards"):
            value = [{names.get(k, k): (NAMES["module_ids"].get(v, v) if k in ("modul", "module") else v) for k, v in board.items()} for board in value]
        elif key in ("kabel", "wires"):
            value = [[convert_pin(pin) for pin in wire] for wire in value]
        elif key in ("param", "params"):
            value = {convert_pin(ref): convert_params(p) for ref, p in value.items()}
        elif key in ("schritte", "steps"):
            value = [convert_step(step) for step in value]
        elif key in ("programme", "programs"):
            value = [convert_setup(program) for program in value]
        elif key in ("takt", "clock"):
            value = convert_pin(value)
        elif key in ("zeitdiagramm", "timing"):
            value = convert_timing_plan(value)
        out[new] = value
    return out


def convert_timing_plan(plan):
    """Converts the entry that gives a setup its own timing diagram rows and sequence."""
    timing = NAMES["timing"]
    out = {}
    if plan.get("signale") or plan.get("signals"):
        out["signals"] = []
        for signal in plan.get("signale") or plan.get("signals"):
            row = {"name": signal["name"], "source": convert_pin(signal.get("quelle", signal.get("source")))}
            role = signal.get("rolle", signal.get("role"))
            row["role"] = timing["roles"].get(role, role)
            kind = signal.get("art", signal.get("kind"))
            if kind:
                row["kind"] = timing["kinds"].get(kind, kind)
            out["signals"].append(row)
    if plan.get("schritte") or plan.get("steps"):
        out["steps"] = [convert_step(step) for step in plan.get("schritte") or plan.get("steps")]
    return out


def convert_any(data):
    """Converts a definition or a setup, told apart by their top-level fields."""
    if "gruppen" in data or "groups" in data:
        return convert_definition(data)
    return convert_setup(data)


def _read(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _write(path, data):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write("\n")


def main(argv):
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    if len(argv) == 4 and argv[1] == "--file":
        _write(argv[3], convert_any(_read(argv[2])))
        return 0
    if len(argv) != 3:
        sys.stderr.write(__doc__)
        return 2
    source, target = argv[1], argv[2]
    count = 0
    for old, new in (("defs", "definitions"), ("aufbauten", "setups")):
        folder = os.path.join(source, old) if os.path.isdir(os.path.join(source, old)) else os.path.join(source, new)
        for name in sorted(os.listdir(folder)):
            if not name.endswith(".json"):
                continue
            data = convert_any(_read(os.path.join(folder, name)))
            name = NAMES["module_ids"].get(name[:-5], name[:-5]) + ".json"
            _write(os.path.join(target, new, name), data)
            log.debug("converted %s/%s", new, name)
            count += 1
    log.info("%d files converted into %s", count, target)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
