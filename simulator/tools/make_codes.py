#!/usr/bin/env python3
"""Assigns every example a fixed 8-character code and keeps it in content/codes.json.

A code is drawn once at random and never changes afterwards, so printed codes stay valid.
The alphabet leaves out the characters that are easily confused: 0, O, 1, I and L.

    python3 tools/make_codes.py            assign codes to examples that have none
    python3 tools/make_codes.py --check    fail if an example has no code or codes are invalid
"""
import glob
import json
import logging
import os
import secrets
import sys

log = logging.getLogger("make_codes")
HERE = os.path.dirname(os.path.abspath(__file__))
CODES_FILE = os.path.join(HERE, "..", "content", "codes.json")
ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
LENGTH = 8


def example_names():
    """Returns the names of all setups in the catalog, sorted."""
    names = []
    for path in glob.glob(os.path.join(HERE, "..", "content", "catalog", "setups", "**", "*.json"), recursive=True):
        with open(path, encoding="utf-8") as f:
            names.append(json.load(f).get("name") or os.path.splitext(os.path.basename(path))[0])
    return sorted(names)


def read_codes():
    """Returns the stored codes as ``name -> code``; empty if the file does not exist yet."""
    if not os.path.exists(CODES_FILE):
        return {}
    with open(CODES_FILE, encoding="utf-8") as f:
        return json.load(f)


def problems(codes, names):
    """Returns the problems as a list of texts; empty when everything is in order."""
    found = []
    for name in names:
        if name not in codes:
            found.append("no code: " + name)
    for name, code in codes.items():
        if len(code) != LENGTH or any(c not in ALPHABET for c in code):
            found.append("invalid code %s (%s)" % (code, name))
    if len(set(codes.values())) != len(codes):
        found.append("duplicate codes")
    return found


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    codes, names = read_codes(), example_names()
    if "--check" in sys.argv:
        found = problems(codes, names)
        for problem in found:
            log.error(problem)
        if not found:
            log.info("%d codes, all valid and unique", len(codes))
        return 1 if found else 0
    # Draw a code for every name that has none; existing codes are never touched.
    taken, added = set(codes.values()), 0
    for name in names:
        if name in codes:
            continue
        while True:
            code = "".join(secrets.choice(ALPHABET) for _ in range(LENGTH))
            if code not in taken:
                break
        codes[name] = code
        taken.add(code)
        added += 1
    with open(CODES_FILE, "w", encoding="utf-8") as f:
        json.dump(codes, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")
    log.info("%d codes, %d new", len(codes), added)
    return 0


if __name__ == "__main__":
    sys.exit(main())
