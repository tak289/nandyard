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
    commands.append("W 2000")
    for prefix, levels, state in units:
        model(levels, state, params)
    settle = len(commands)
    for _ in range(STEPS):
        prefix, levels, state = rng.choice(units)
        pin = rng.choice(list(levels))
        levels[pin] ^= 1
        commands.append("S %s%s %d" % (prefix, pin, levels[pin]))
        expected.append((prefix, dict(model(levels, state, params))))
    result = subprocess.run([str(program)], input="\n".join(commands), capture_output=True, text=True, check=True, timeout=30)
    lines = result.stdout.splitlines()
    compared = 0
    for step, (prefix, levels) in enumerate(expected):
        shown = dict(item.split("=") for item in lines[settle + step].split())
        for pin, level in levels.items():
            if prefix + pin not in shown:
                continue            # an inverted output that the chip does not have
            want = "Z" if level is None else str(int(level))
            if shown[prefix + pin] != want:
                raise AssertionError("%s step %d (%s): %s%s is %s, the model says %s" % (kind, step, commands[settle + step], prefix, pin, shown[prefix + pin], want))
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
        jobs = []
        for source in sorted(folder.glob("*.chip.c")):
            program = source.with_suffix(".run")
            jobs.append((source.name[:-7], program, subprocess.Popen([compiler, "-std=gnu11", "-Wall", "-Werror", "-Wno-unused-function", "-Wno-parentheses", "-I", str(ROOT / "tests"), "-o", str(program), str(source)])))
        compared = tested = 0
        for kind, program, job in jobs:
            if job.wait():
                raise AssertionError("%s does not compile" % kind)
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
