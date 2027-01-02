#!/usr/bin/env python3
"""Tests of the simulation engine (content/catalog/modsim.py) beyond its own run over the examples.

    python3 tests/test_engine.py [-v]
"""
import copy
import glob
import json
import logging
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
CATALOG = os.path.join(HERE, "..", "content", "catalog")
sys.path.insert(0, CATALOG)
import modsim  # noqa: E402

#: Steps per example that the comparison runs at most.
STEPS = 10


class Reference(modsim.Setup):
    """The engine with the plain way of settling: every component is asked in every round."""

    def settle(self, limit=400):
        self.oscillating = False
        for round_number in range(limit):
            sequential = round_number >= limit // 2
            self.conflicts = set()
            levels, driven = self._levels()
            changed = False
            for ref, unit in self.units.items():
                inputs = {pin: levels.get(self.net_of(ref + "." + pin), 0) for pin in unit["inputs"]}
                if unit["model"] in modsim.PASS_THROUGH:
                    pin, flag = modsim.PASS_THROUGH[unit["model"]]
                    unit["state"][flag] = self.net_of(ref + "." + pin) in driven
                if self._starting:
                    for name in modsim.EDGES.intersection(unit["state"]):
                        del unit["state"][name]
                result = modsim.MODELS[unit["model"]](inputs, unit["state"], unit["params"])
                if result != unit["out"]:
                    unit["out"], changed = result, True
                    if sequential:
                        levels, driven = self._levels()
            if not changed:
                return
        self.oscillating = True


def picture(setup):
    """Everything of a setup that can be seen from outside."""
    return (setup.pin_levels(), sorted(setup.conflicts), setup.oscillating, setup.net_levels(),
            {ref: (unit["state"], unit["out"]) for ref, unit in setup.units.items()})


def examples():
    for path in sorted(glob.glob(os.path.join(CATALOG, "setups", "*.json"))):
        with open(path, encoding="utf8") as handle:
            yield os.path.basename(path), json.load(handle)


class LibraryTest(unittest.TestCase):
    """The circuits contributed by users do what their test steps say."""

    def test_steps_pass(self):
        for path in sorted(glob.glob(os.path.join(CATALOG, "..", "library", "*.json"))):
            with open(path, encoding="utf8") as handle:
                entry = json.load(handle)
            with self.subTest(os.path.basename(path)):
                self.assertTrue(entry["steps"])
                self.assertTrue(any(step.get("expect") for step in entry["steps"]))
                self.assertEqual(modsim.Setup(entry).run(), [])

    def test_clock_of_a_board_without_mainboard(self):
        board = {"id": "own_test", "groups": [{"title": "", "units": [{"ref": "CLK", "model": "CLOCK", "outputs": ["Y"]}]}]}
        self.assertEqual(modsim.Setup({"modules": [board], "boards": [{"ref": "P", "module": "own_test"}]}).default_clock(), "P.CLK")


class SettleTest(unittest.TestCase):
    def setUp(self):
        logging.disable(logging.CRITICAL)      # circuits that oscillate on purpose warn

    def tearDown(self):
        logging.disable(logging.NOTSET)

    def test_asking_only_changed_components_gives_the_same(self):
        compared = 0
        for name, description in examples():
            first = {**description, "steps": description.get("steps", [])[:STEPS]}
            fast, plain = modsim.Setup(first), Reference(first)
            self.assertEqual(picture(fast), picture(plain), name + " at the start")
            for number, step in enumerate(first["steps"], 1):
                for setup in (fast, plain):
                    setup.description = {**first, "steps": [step]}
                    setup.run()
                self.assertEqual(picture(fast), picture(plain), "%s after step %d" % (name, number))
                compared += 1
        self.assertGreater(compared, 30)

    def test_a_changed_state_is_seen(self):
        """A state changed from outside, as the session does for a restart, takes effect at the next settling."""
        with open(os.path.join(CATALOG, "setups", "02-basic-gates.json"), encoding="utf8") as handle:
            setup = modsim.Setup({**json.load(handle), "steps": []})
        before = setup.level("H.S1.Y")
        setup.units["H.S1"]["state"]["Y"] = 1 - before
        setup.settle()
        self.assertEqual(setup.level("H.S1.Y"), 1 - before)


class RestoreTest(unittest.TestCase):
    def setUp(self):
        with open(os.path.join(CATALOG, "setups", "02-basic-gates.json"), encoding="utf8") as handle:
            self.setup = modsim.Setup({**json.load(handle), "steps": []})

    def test_round_trip(self):
        saved, before = self.setup.snapshot(), copy.deepcopy(picture(self.setup))
        self.setup.set("H.S1", 1 - self.setup.level("H.S1.Y"))
        self.setup.settle()
        self.assertNotEqual(picture(self.setup), before)
        self.setup.restore(saved)
        self.assertEqual(picture(self.setup), before)

    def test_damaged_snapshot_changes_nothing(self):
        self.setup.set("H.S1", 1)
        self.setup.settle()
        good, before = self.setup.snapshot(), copy.deepcopy(picture(self.setup))
        last = list(good["units"])[-1]
        for damaged in ({"units": {**good["units"], last: None}, "stimulus": good["stimulus"]},
                        {"units": good["units"], "stimulus": {"no.such.pin": 1}},
                        {"units": good["units"]}, {}, None):
            with self.assertRaises(Exception):
                self.setup.restore(damaged)
            self.assertEqual(picture(self.setup), before)
        self.setup.restore(good)
        self.assertEqual(picture(self.setup), before)


class EquationTest(unittest.TestCase):
    def test_parsed_once(self):
        text = "(A & !B) | C"
        for levels, expected in (({"A": 1, "B": 0, "C": 0}, 1), ({"A": 1, "B": 1, "C": 0}, 0), ({"A": 0, "B": 1, "C": 1}, 1)):
            self.assertEqual(int(bool(modsim.evaluate(text, levels))), expected)
        self.assertIn(text, modsim._PARSED)
        tree = modsim._PARSED[text]
        modsim.evaluate(text, {"A": 0, "B": 0, "C": 0})
        self.assertIs(modsim._PARSED[text], tree)


if __name__ == "__main__":
    unittest.main()
