#!/usr/bin/env python3
"""Assigns every state of the examples a fixed ID and keeps it in content/states.json.

The code of an example, K7M2-Q9XD, names its starting point. Four more characters, K7M2-Q9XD-HJKL, name a
state: the state after a test step (also of a program), or a named state with its own run of actions.
An ID never changes once it is in the file, so printed IDs stay valid.

    python3 tools/make_states.py                    assign IDs to all test steps that have none
    python3 tools/make_states.py --add FILE.json    take over the saved states of an exported bench as named
                                                    states of its example, with the IDs they already have
    python3 tools/make_states.py --check            fail if a state has no ID or an ID no longer fits
    python3 tools/make_states.py --list [NAME]      print all IDs, for work sheets

Each entry of a test step carries a fingerprint ("print") of the steps up to it. If steps are inserted or
removed later, the ID moves along with its state; if the state itself is gone, the tool stops and says so.
"""
import glob
import hashlib
import json
import logging
import os
import sys

log = logging.getLogger("make_states")
HERE = os.path.dirname(os.path.abspath(__file__))
CONTENT = os.path.join(HERE, "..", "content")
STATES_FILE = os.path.join(CONTENT, "states.json")
ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
LENGTH = 4


def read_examples():
    """Returns all setups of the catalog as ``name -> setup``, sorted by name."""
    examples = {}
    for path in glob.glob(os.path.join(CONTENT, "catalog", "setups", "**", "*.json"), recursive=True):
        with open(path, encoding="utf-8") as f:
            setup = json.load(f)
        examples[setup.get("name") or os.path.splitext(os.path.basename(path))[0]] = setup
    return dict(sorted(examples.items()))


def runs(setup):
    """Yields ``(program, steps)``: the steps of the setup (program None) and those of each program."""
    yield None, setup.get("steps", [])
    for index, program in enumerate(setup.get("programs", [])):
        yield index, program.get("steps") or setup.get("steps", [])


def fingerprint(steps):
    """Short hash of what the steps do; explanations and expectations do not count."""
    acting = [{key: value for key, value in step.items() if key not in ("text", "expect")} for step in steps]
    return hashlib.sha256(json.dumps(acting, sort_keys=True).encode()).hexdigest()[:10]


def step_states(setup):
    """Returns ``(program, step) -> fingerprint`` for every state that can be reached with test steps."""
    states = {}
    for program, steps in runs(setup):
        # The start of the setup itself is named by the code alone; a program has a start of its own.
        for step in range(0 if program is not None else 1, len(steps) + 1):
            states[program, step] = fingerprint(steps[:step])
    return states


def new_id(taken, *parts):
    """Computes an ID from the given parts that is not taken yet."""
    salt = 0
    while True:
        number = int(hashlib.sha256(json.dumps([*parts, salt]).encode()).hexdigest(), 16)
        text = ""
        for _ in range(LENGTH):
            number, index = divmod(number, len(ALPHABET))
            text += ALPHABET[index]
        if text not in taken:
            return text
        salt += 1


def problems(states, examples):
    """Returns everything that is wrong as a list of texts; empty when all is in order."""
    found = []
    for name, setup in examples.items():
        entries = states.get(name)
        if entries is None:
            found.append("no states: " + name)
            continue
        wanted = step_states(setup)
        ids = [entry["id"] for entry in entries]
        if len(set(ids)) != len(ids) or any(len(i) != LENGTH or set(i) - set(ALPHABET) for i in ids):
            found.append("invalid or duplicate ID: " + name)
        present = {(entry.get("program"), entry["step"]): entry.get("print") for entry in entries if "step" in entry}
        for key, mark in wanted.items():
            if present.get(key) != mark:
                found.append("%s, program %s, step %d: no fitting ID" % (name, key[0], key[1]))
        found += ["%s, program %s, step %d: state no longer exists" % (name, *key) for key in present if key not in wanted]
        for entry in entries:
            if "step" not in entry and entry.get("after", 0) > len(dict(runs(setup)).get(entry.get("program"), [])):
                found.append("%s, %s: more steps than the example has" % (name, entry["id"]))
    return found


def assign(states, examples):
    """Completes the file: moves IDs along with their states and assigns new ones.

    Returns:
        The number of new IDs, and the IDs whose state no longer exists.
    """
    added, lost = 0, []
    for name, setup in examples.items():
        old, wanted = states.get(name, []), step_states(setup)
        by_place = {(entry.get("program"), entry["step"]): entry for entry in old if "step" in entry}
        # First the entries that still fit, then those whose steps have moved within the same program.
        kept = {key: by_place[key] for key, mark in wanted.items() if key in by_place and by_place[key].get("print") == mark}
        for place, entry in by_place.items():
            if any(entry is other for other in kept.values()):
                continue
            target = next((key for key, mark in wanted.items() if key not in kept and key[0] == place[0] and mark == entry.get("print")), None)
            if target is None:
                lost.append("%s-%s (step %d)" % (name, entry["id"], entry["step"]))
            else:
                kept[target] = {**entry, "step": target[1]}
        taken = {entry["id"] for entry in old}
        for (program, step), mark in wanted.items():
            if (program, step) in kept:
                continue
            entry = {"id": new_id(taken, name, program, step, mark), "step": step, "print": mark}
            if program is not None:
                entry["program"] = program
            kept[program, step] = entry
            taken.add(entry["id"])
            added += 1
        states[name] = [kept[key] for key in wanted] + [entry for entry in old if "step" not in entry]
    return added, lost


def add_saved(states, examples, path):
    """Takes over the saved states of an exported bench as named states. Returns their number."""
    with open(path, encoding="utf-8") as f:
        bench = json.load(f)
    name = bench.get("name")
    if name not in examples:
        raise ValueError("%s is not based on an example of the catalog" % path)
    count = 0
    for saved in bench.get("savepoints", []):
        if saved.get("actions") is None or not saved.get("id"):
            log.warning("%s cannot be repeated from its records and is left out", saved.get("name"))
            continue
        entry = {"id": saved["id"][-LENGTH:], "text": saved["name"], "after": saved.get("step", 0), "actions": saved["actions"]}
        if saved.get("program") is not None:
            entry["program"] = saved["program"]
        if any(entry["id"] == other["id"] for other in states[name]):
            log.info("%s is there already", saved["id"])
            continue
        states[name].append(entry)
        count += 1
    return count


def write(states):
    """Writes the file with one state per line, which keeps changes readable."""
    blocks = []
    for name, entries in sorted(states.items()):
        lines = ",\n".join("    " + json.dumps(entry, ensure_ascii=False) for entry in entries)
        blocks.append("  %s: [\n%s\n  ]" % (json.dumps(name), lines) if entries else "  %s: []" % json.dumps(name))
    with open(STATES_FILE, "w", encoding="utf-8") as f:
        f.write("{\n" + ",\n".join(blocks) + "\n}\n")


def print_list(states, examples, only):
    """Prints ID, place and text of every state, tab separated."""
    with open(os.path.join(CONTENT, "codes.json"), encoding="utf-8") as f:
        codes = json.load(f)
    for name, setup in examples.items():
        if only and name != only:
            continue
        code = codes[name][:4] + "-" + codes[name][4:]
        print("%s\t%s\tstart\t%s" % (code, name, setup.get("title", "")))
        steps = dict(runs(setup))
        for entry in states[name]:
            program, step = entry.get("program"), entry.get("step")
            place = ("program %d, " % (program + 1) if program is not None else "") + ("step %d" % step if step is not None else "named")
            text = entry.get("text") or (steps[program][step - 1].get("text", "") if step else "")
            print("%s-%s\t%s\t%s\t%s" % (code, entry["id"], name, place, text))


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    examples, states = read_examples(), {}
    if os.path.exists(STATES_FILE):
        with open(STATES_FILE, encoding="utf-8") as f:
            states = json.load(f)
    arguments = sys.argv[1:]
    if "--check" in arguments:
        found = problems(states, examples)
        for problem in found:
            log.error(problem)
        return 1 if found else 0
    if "--list" in arguments:
        rest = arguments[arguments.index("--list") + 1:]
        print_list(states, examples, rest[0] if rest else None)
        return 0
    added, lost = assign(states, examples)
    if lost:
        log.error("these IDs would lose their state; restore the steps or remove the entries by hand: %s", ", ".join(lost))
        return 1
    if "--add" in arguments:
        added += add_saved(states, examples, arguments[arguments.index("--add") + 1])
    write(states)
    log.info("%d new IDs, %d in all", added, sum(len(entries) for entries in states.values()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
