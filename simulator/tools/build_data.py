#!/usr/bin/env python3
"""Builds the files that the server delivers from the module catalog.

    python3 tools/build_data.py content/catalog public [--check] [--debug]

Writes public/py/modsim.py (the simulation engine) and the catalog API under public/api/v1/:

    index.json                     languages with catalog texts, number of modules and examples
    <language>/modules.json        list of modules
    <language>/modules/<id>.json   one module
    <language>/examples.json       list of examples with folder and sources
    <language>/examples/<id>.json  one example
    codes.json                     fixed code of every example: code -> example

The circuits contributed by users, content/library/*.json, join the examples in a folder of their own. They carry
their code themselves, and their texts stay as they were written.
    parts.json                     chip library: packages and pinouts

The visible texts of the catalog are German. content/i18n/<language>.json maps German text to its
translation (as gettext does). Where a translation is missing the German text stays; --check lists such
texts and ends with an error if there are any.

A catalog in the German format of early development versions (folders defs/ and aufbauten/) is converted on reading.
"""
import glob
import json
import logging
import os
import re
import shutil
import sys

import make_states

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from convert_catalog import convert_definition, convert_setup  # noqa: E402

log = logging.getLogger("build_data")

#: Fields whose values are visible text and get translated.
TEXT_FIELDS = ("name", "title", "purpose", "text", "note", "simulation")
#: Fields that hold data only and are copied as they are.
DATA_FIELDS = ("params", "editor", "expect", "set", "inputs", "internal", "wires", "boards", "timing", "checkpoints", "savepoints", "layout", "target")
LEVELS = {"basic": 0, "simple": 1, "intermediate": 2, "advanced": 3}
#: Folder of an example that names none, by the highest level among its modules. Catalog text, hence German.
DEFAULT_FOLDERS = ["Grundlagen", "Einfache Module", "Mittlere Module", "Komplexe Module"]
MAINBOARD, MINIBOARD = "mainboard", "mini"
SOURCE_LANGUAGE = "de"
LIBRARY = os.path.join(HERE, "..", "content", "library")
#: Folder of the user library in the list of examples. Catalog text, hence German.
LIBRARY_FOLDER = "Nutzer-Bibliothek"


def read_json(path):
    """Reads a JSON file."""
    with open(path, encoding="utf8") as f:
        return json.load(f)


def write_json(path, data):
    """Writes compact JSON and creates the folder if needed."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))


def needs_translation(text):
    """Tells whether a text contains words. Pure pin names such as PC0 and formulas need no translation."""
    if re.fullmatch(r"(PC|ADR|ST|IR|BEF|D|Q|A|B)\d*|\d × (NAND|NOR|XOR|XNOR|OR|AND|NOT)|SUB|GAL 22V10|¬?[A-ZΣ]{1,3}\d*", text):
        return False
    return bool(re.search(r"[A-Za-zÄÖÜäöüß]{2}", text))


class Translator:
    """Translates the text fields of catalog data into one language."""

    def __init__(self, language):
        """Loads content/i18n/<language>.json; for the source language nothing is translated."""
        path = os.path.join(HERE, "..", "content", "i18n", language + ".json")
        self.is_source = language == SOURCE_LANGUAGE
        self.words = read_json(path) if os.path.exists(path) else {}
        #: Texts for which no translation was found.
        self.missing = []

    def text(self, text):
        """Returns the translation of a text, or the text itself if there is none."""
        if self.is_source:
            return text
        if text in self.words:
            return self.words[text]
        if needs_translation(text) and text not in self.missing:
            self.missing.append(text)
        return text

    def panel(self, panel):
        """Translates the print of a finished board: titles, texts, and the positions of its switches."""
        units = {ref: {key: self.text(value) if key in ("text", "on", "off") else value for key, value in unit.items()}
                 for ref, unit in panel["units"].items()}
        return {**panel, "units": units, "blocks": [{**block, "title": self.text(block["title"])} for block in panel["blocks"]],
                "texts": [{**text, "text": self.text(text["text"])} for text in panel.get("texts", [])]}

    def folder(self, path):
        """Translates every part of a folder path such as "Klassiker/Schaltnetze"."""
        return "/".join(self.text(part.strip()) for part in path.split("/") if part.strip())

    def translate(self, data, field=None):
        """Returns a copy of the data with translated text fields.

        Args:
            data: Any part of a definition or setup.
            field: Name of the field that holds the data, which decides whether a string is text.
        """
        if isinstance(data, dict):
            result = {}
            for key, value in data.items():
                if key in DATA_FIELDS:
                    result[key] = value
                elif key == "labels" and isinstance(value, dict):
                    result[key] = {pin: self.text(label) if isinstance(label, str) else label for pin, label in value.items()}
                elif key == "panel":
                    result[key] = self.panel(value)
                elif key == "folder" and isinstance(value, str):
                    result[key] = self.folder(value)
                else:
                    result[key] = self.translate(value, key)
            return result
        if isinstance(data, list):
            return [self.translate(item, field) for item in data]
        if isinstance(data, str) and field in TEXT_FIELDS:
            return self.text(data)
        return data


def read_catalog(source):
    """Reads the catalog and returns ``(modules, examples)``.

    Modules are returned as ``id -> definition``. Every example gets a name
    (from its file name if it carries none) and a folder.
    """
    def folder(new, old):
        return os.path.join(source, new) if os.path.isdir(os.path.join(source, new)) else os.path.join(source, old)

    modules = {}
    for path in sorted(glob.glob(os.path.join(folder("definitions", "defs"), "*.json"))):
        definition = convert_definition(read_json(path))
        # The picture of the printed circuit board belongs to the board files; Nandyard draws the board itself.
        definition.pop("picture", None)
        panel = os.path.join(HERE, "..", "content", "panels", definition["id"] + ".json")
        if os.path.exists(panel):
            definition["panel"] = read_json(panel)
        modules[definition["id"]] = definition
    paths = sorted(glob.glob(os.path.join(folder("setups", "aufbauten"), "**", "*.json"), recursive=True), key=os.path.basename)
    examples = [convert_setup(read_json(path)) for path in paths]
    for example, path in zip(examples, paths):
        example.setdefault("name", os.path.splitext(os.path.basename(path))[0])
        if not example.get("folder"):
            level = max((LEVELS.get(modules.get(board["module"], {}).get("level"), 0) for board in example["boards"]), default=0)
            example["folder"] = DEFAULT_FOLDERS[level]
    return modules, examples


def read_library(codes):
    """Reads the user library.

    Args:
        codes: Codes of the catalog examples, ``name -> code``.

    Returns:
        ``(entries, problems)``: the setups sorted by title, and what is wrong with the files.
    """
    entries, problems, taken = [], [], {code: name for name, code in codes.items()}
    for path in sorted(glob.glob(os.path.join(LIBRARY, "*.json"))):
        name = os.path.splitext(os.path.basename(path))[0]
        entry = read_json(path)
        code = str(entry.get("code"))
        if entry.get("name") != name or name in codes:
            problems.append("%s: the name inside differs from the file name or belongs to an example" % name)
        if not re.fullmatch("[%s]{8}" % make_states.ALPHABET, code) or code in taken:
            problems.append("%s: the code %s is invalid or taken" % (name, code))
        taken[code] = name
        for field in ("title", "boards", "wires", "steps"):
            if not entry.get(field):
                problems.append("%s: %s missing" % (name, field))
        entries.append(entry)
    return sorted(entries, key=lambda entry: str(entry.get("title", "")).lower()), problems


def main():
    args = [arg for arg in sys.argv[1:] if not arg.startswith("--")]
    check = "--check" in sys.argv
    logging.basicConfig(level=logging.DEBUG if "--debug" in sys.argv else logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    if len(args) != 2:
        sys.stderr.write(__doc__)
        return 2
    source, target = args
    modules, examples = read_catalog(source)

    # Codes are assigned once by tools/make_codes.py and must exist for every example.
    codes = read_json(os.path.join(HERE, "..", "content", "codes.json"))
    without = [example["name"] for example in examples if example["name"] not in codes]
    if without or len(set(codes.values())) != len(codes):
        log.error("codes are missing or duplicated (run tools/make_codes.py): %s", ", ".join(without))
        return 1
    # The IDs of the states are assigned once as well, by tools/make_states.py.
    states = read_json(os.path.join(HERE, "..", "content", "states.json"))
    found = make_states.problems(states, {example["name"]: example for example in examples})
    if found:
        log.error("states do not fit the examples (run tools/make_states.py): %s", "; ".join(found[:10]))
        return 1
    for example in examples:
        example["code"] = codes[example["name"]]
    library, found = read_library(codes)
    if found:
        log.error("user library: %s", "; ".join(found[:10]))
        return 1
    # Modules are listed by level, the mainboard and the mini board first within their level.
    order = sorted(modules, key=lambda module_id: (LEVELS.get(modules[module_id].get("level"), 9), module_id not in (MAINBOARD, MINIBOARD), module_id))

    i18n = os.path.join(HERE, "..", "content", "i18n")
    languages = [SOURCE_LANGUAGE] + sorted(os.path.splitext(name)[0] for name in os.listdir(i18n) if name.endswith(".json"))
    api = os.path.join(target, "api", "v1")
    shutil.rmtree(api, ignore_errors=True)
    missing = {}
    for language in languages:
        translator = Translator(language)
        base = os.path.join(api, language)
        entries = []
        for module_id in order:
            module = translator.translate(modules[module_id])
            write_json(os.path.join(base, "modules", module_id + ".json"), module)
            entries.append({key: module[key] for key in ("id", "name", "level", "purpose") if key in module})
        write_json(os.path.join(base, "modules.json"), entries)
        entries = []
        for example in examples:
            # The name of an example is its identifier, not text.
            translated = {**translator.translate({key: value for key, value in example.items() if key != "name"}), "name": example["name"]}
            translated["states"] = [{key: translator.translate(value) if key == "text" else value for key, value in state.items() if key != "print"}
                                    for state in states[example["name"]]]
            write_json(os.path.join(base, "examples", example["name"] + ".json"), translated)
            entry = {"id": example["name"], "title": translated.get("title") or example["name"], "folder": translated.get("folder", ""),
                     "steps": len(example.get("steps", [])), "code": example["code"]}
            if translated.get("sources"):
                entry["sources"] = translated["sources"]
            entries.append(entry)
        for own in library:
            entry = {**own, "folder": translator.folder(LIBRARY_FOLDER), "states": []}
            write_json(os.path.join(base, "examples", entry["name"] + ".json"), entry)
            entries.append({"id": entry["name"], "title": entry["title"], "folder": entry["folder"], "steps": len(entry["steps"]), "code": entry["code"],
                            **{key: entry[key] for key in ("author", "listed", "sources") if key in entry}})
        write_json(os.path.join(base, "examples.json"), entries)
        missing[language] = translator.missing
        log.debug("%s: %d modules, %d examples written", language, len(order), len(examples))

    write_json(os.path.join(api, "index.json"), {"api": 1, "languages": languages, "modules": len(modules), "examples": len(examples)})
    write_json(os.path.join(api, "codes.json"), {example["code"]: example["name"] for example in examples + library})
    chips = os.path.join(HERE, "..", "content", "parts", "chips.json")
    if os.path.exists(chips):
        write_json(os.path.join(api, "parts.json"), read_json(chips))
    os.makedirs(os.path.join(target, "py"), exist_ok=True)
    shutil.copy(os.path.join(source, "modsim.py"), os.path.join(target, "py", "modsim.py"))
    log.info("%d modules, %d examples, %d library entries, catalog languages: %s", len(modules), len(examples), len(library), ", ".join(languages))

    untranslated = 0
    for language, texts in missing.items():
        if texts:
            untranslated += len(texts)
            log.warning("%s: %d texts without translation", language, len(texts))
            if check:
                for text in texts:
                    log.warning("   %s", json.dumps(text, ensure_ascii=False))
    return 1 if check and untranslated else 0


if __name__ == "__main__":
    sys.exit(main())
