#!/usr/bin/env python3
"""Checks the language files in public/locales: every key used in the source must exist in English and German,
every other language may only contain known keys, and placeholders like {0} must match the English text.
Missing keys in other languages are reported; the app falls back to English for them.

    python3 tools/check_locales.py [--strict]     --strict: missing keys in any language are an error
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
LOCALES = ROOT / "public" / "locales"


def used_keys(known):
    """Keys the source uses: tr("key") calls, data-i18n attributes, and any string literal that is a known key
    (covers keys chosen at run time, e.g. tr(a ? "x.one" : "x.two"))."""
    keys = set()
    for f in sorted((ROOT / "src").rglob("*.ts")):
        text = f.read_text(encoding="utf8")
        keys.update(re.findall(r'\btr\("([a-zA-Z0-9_]+\.[a-zA-Z0-9_.]+)"[,)]', text))
        keys.update(k for k in re.findall(r'"([a-zA-Z0-9_]+\.[a-zA-Z0-9_.]+)"', text) if k in known)
    for page in ("index.html", "help.html"):
        html = (ROOT / page).read_text(encoding="utf8")
        keys.update(re.findall(r'data-i18n(?:-html|-title|-aria-label)?="([^"]+)"', html))
    keys.update("level." + s for s in ("basic", "simple", "intermediate", "advanced"))
    keys.update("bus." + role for role in ("drive", "listen", "idle"))
    keys.add("bb.noPart")          # used as "bb.noPart:<model>"
    return keys


def main():
    strict = "--strict" in sys.argv
    en = json.loads((LOCALES / "en.json").read_text(encoding="utf8"))
    used = used_keys(en.keys())
    errors = 0
    for f in sorted(LOCALES.glob("*.json")):
        d = json.loads(f.read_text(encoding="utf8"))
        missing = sorted(used - d.keys())
        unknown = sorted(d.keys() - used)
        bad = sorted(k for k in d if k in en and sorted(re.findall(r"\{\d\}", d[k])) != sorted(re.findall(r"\{\d\}", en[k])))
        must = f.stem in ("en", "de") or strict
        print("%s: %d keys, %d missing, %d unknown, %d with wrong placeholders" % (f.stem, len(d), len(missing), len(unknown), len(bad)))
        for k in missing[:20] if must else []:
            print("   missing:", k)
        for k in unknown:
            print("   unknown:", k)
        for k in bad:
            print("   placeholders:", k)
        errors += len(unknown) + len(bad) + (len(missing) if must else 0)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
