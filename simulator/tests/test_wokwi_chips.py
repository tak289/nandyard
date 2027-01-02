#!/usr/bin/env python3
"""Compares the chips of the Wokwi export with the models of the engine.

Every chip is compiled with the stand-in for the interface of Wokwi (tests/wokwi-api.h). Then single inputs
change at random, and after every change all outputs must be those of the model in modsim.py. Needs node and
a C compiler (cc); without a compiler the test is skipped.
"""
import json
import pathlib
import random
import shutil
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "content" / "catalog"))
import modsim  # noqa: E402

STEPS = 1500
#: Segments of the digits 0 to F and the minus sign, and a pixel in the middle of every segment.
SHAPES = {0x3f: "0", 0x06: "1", 0x5b: "2", 0x4f: "3", 0x66: "4", 0x6d: "5", 0x7d: "6", 0x07: "7", 0x7f: "8", 0x6f: "9",
          0x77: "A", 0x7c: "B", 0x39: "C", 0x5e: "D", 0x79: "E", 0x71: "F", 0x40: "-", 0: " "}
PIXELS = [(12, 4), (18, 12), (18, 28), (12, 35), (5, 28), (5, 12), (12, 19)]


def read_display(picture, width):
    """The text on a display, read from its pixels."""
    return "".join(SHAPES[sum((picture[y * width + left + x] == "#") << k for k, (x, y) in enumerate(PIXELS))] for left in range(0, width, 24))


def check_beside(name, given, program, width):
    """Compares a part that stands beside the breadboards with its model."""
    rng, pins, model = random.Random(7), given["pins"], given["model"]
    outputs = {"NMOS": ["D"], "PMOS": ["D"], "DAC_COMPARATOR": ["Y"], "BRIDGE": ["D%d" % k for k in range(8)]}.get(model, [])
    levels, state, commands, expected = {pin: 0 for pin in pins if pin not in outputs}, {}, ["W 2000"], []
    for _ in range(STEPS):
        pin = rng.choice(list(levels))
        levels[pin] = rng.randint(0, 2 if model in ("NMOS", "PMOS") and pin == "S" else 1)
        commands.append("S %s %d" % (pins[pin], levels[pin]))
        if model in ("NMOS", "PMOS"):
            state["_s_driven"] = levels["S"] != 2
        if model == "DAC_COMPARATOR":
            state["input"] = rng.choice([0, 128, 255, sum(levels["D%d" % k] << k for k in range(8)), rng.randint(0, 255)])
            commands.append("A input %d" % state["input"])
        if model == "BRIDGE":
            k, level = rng.randrange(8), rng.randint(0, 2)
            state["D%d" % k] = None if level == 2 else level
            commands.append("A d%d %d" % (k, level))
        commands.append("W 20100")
        wanted = dict(modsim.MODELS[model](levels, state, given["params"]))
        expected.append((len(commands) - 1, wanted, state.get("display")))
    lines = subprocess.run([str(program)], input="\n".join(commands), capture_output=True, text=True, check=True, timeout=60).stdout.splitlines()
    compared = 0
    for line, wanted, number in expected:
        *shown, picture = lines[line].split(" ")
        shown = dict(item.split("=") for item in shown if item)
        for pin, level in wanted.items():
            want = "Z" if level is None else str(level)
            if shown[pins[pin]] != want:
                raise AssertionError("%s: %s is %s, the model says %s after %s" % (name, pin, shown[pins[pin]], want, commands[line - 2:line]))
            compared += 1
        if width:
            places = width // 24
            want = ("%X" % number).zfill(places) if model == "HEX_DISPLAY" else str(number).rjust(places)
            if model in ("DECIMAL_DISPLAY",) and number < 0:
                want = ("-%d" % -number).rjust(places)
            if read_display(picture, width) != want:
                raise AssertionError("%s shows %r instead of %r" % (name, read_display(picture, width), want))
            compared += 1
    return compared


def check(kind, chip, params, program, seed):
    """Runs one chip and its model side by side and returns the number of compared levels."""
    rng = random.Random(seed)
    model = modsim.MODELS[chip["implements"].split("/")[0]]
    io, outputs = chip.get("io") or [], chip["outputs"]
    units = []
    for k, unit in enumerate(chip["units"]):
        prefix = str(k + 1) if len(chip["units"]) > 1 else ""
        units.append((prefix, {p: 0 for p in unit if p not in outputs}, {}))
    # The levels settle first; afterwards edges count.
    commands, expected = [], []
    for prefix, levels, state in units:
        for pin in levels:
            levels[pin] = rng.randint(0, 1)
            if chip["implements"] == "RAM":
                model(levels, state, params)        # a memory writes at once, without an edge
            commands.append("S %s%s %d" % (prefix, pin, levels[pin]))
    # Whether a switch for both directions passes a level on is asked every 100 µs.
    wait = ["W 200"] if chip["implements"] == "ANALOG_SWITCH" else []
    commands.append("W 2000")
    for prefix, levels, state in units:
        model(levels, state, params)
    settle = len(commands)
    for _ in range(STEPS):
        prefix, levels, state = rng.choice(units)
        pin = rng.choice(list(levels))
        levels[pin] ^= 1
        commands.append("S %s%s %d" % (prefix, pin, levels[pin]))
        commands.extend(wait)
        expected.append((prefix, dict(model(levels, state, params))))
    result = subprocess.run([str(program)], input="\n".join(commands), capture_output=True, text=True, check=True, timeout=30)
    lines = result.stdout.splitlines()
    compared = 0
    for step, (prefix, levels) in enumerate(expected):
        shown = dict(item.split("=") for item in lines[settle + (step + 1) * (1 + len(wait)) - 1].split())
        for pin, level in levels.items():
            if prefix + pin not in shown:
                continue            # an inverted output that the chip does not have
            want = "Z" if level is None else str(int(level))
            if shown[prefix + pin] != want:
                raise AssertionError("%s step %d (%s): %s%s is %s, the model says %s" % (kind, step, commands[settle + step * (1 + len(wait))], prefix, pin, shown[prefix + pin], want))
            compared += 1
    return compared


def main():
    compiler = shutil.which("cc") or shutil.which("gcc") or shutil.which("clang")
    if not compiler:
        print("wokwi chips: skipped, no C compiler")
        return 0
    chips = json.loads((ROOT / "content" / "parts" / "chips.json").read_text(encoding="utf8"))
    with tempfile.TemporaryDirectory() as name:
        folder = pathlib.Path(name)
        subprocess.run(["node", "--experimental-strip-types", "--no-warnings", str(ROOT / "tools" / "wokwi-project.mjs"), "--chips", name], check=True)
        params = json.loads((folder / "params.json").read_text(encoding="utf8"))
        beside = json.loads((folder / "beside.json").read_text(encoding="utf8"))
        jobs, widths = [], {}
        for source in sorted(folder.glob("*.chip.c")):
            program = source.with_suffix(".run")
            display = json.loads(source.with_suffix(".json").read_text(encoding="utf8")).get("display")
            widths[source.name[:-7]] = display["width"] if display else 0
            size = ["-DSCREEN_WIDTH=%d" % display["width"], "-DSCREEN_HEIGHT=%d" % display["height"]] if display else []
            jobs.append((source.name[:-7], program, subprocess.Popen([compiler, "-std=gnu11", "-Wall", "-Werror", "-Wno-unused-function", "-Wno-parentheses", *size, "-I", str(ROOT / "tests"), "-o", str(program), str(source)])))
        compared = tested = 0
        for kind, program, job in jobs:
            if job.wait():
                raise AssertionError("%s does not compile" % kind)
            if kind in beside:
                compared += check_beside(kind, beside[kind], program, widths[kind])
                tested += 1
                continue
            if chips[kind]["implements"] in ("4511", "555"):
                continue            # no model in the engine: a display and a clock there
            given = dict(params.get(chips[kind]["implements"], {}))
            given["address_bits"] = sum(1 for p in chips[kind]["units"][0] if p[0] == "A" and p[1:].isdigit())
            for seed in range(3):
                compared += check(kind, chips[kind], given, program, seed)
            tested += 1
    print("wokwi chips: %d compiled, %d compared with the engine, %d levels equal" % (len(jobs), tested, compared))
    return 0


if __name__ == "__main__":
    sys.exit(main())
