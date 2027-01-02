#!/usr/bin/env python3
"""Tests of the browser session (public/py/sim_live.py) on top of the simulation engine, and of tools/timing.py.

    python3 tests/test_sim_live.py        (first: make data)
"""
import json
import os
import sys
import tempfile
import unittest
import warnings

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "public", "py"))
sys.path.insert(0, os.path.join(HERE, "..", "tools"))
import sim_live  # noqa: E402

API = os.path.join(HERE, "..", "public", "api", "v1", "de")


def read_api(*parts):
    """Reads a file of the built catalog API."""
    with open(os.path.join(API, *parts), encoding="utf8") as f:
        return json.load(f)


MODULES = {entry["id"]: read_api("modules", entry["id"] + ".json") for entry in read_api("modules.json")}
EXAMPLES = [read_api("examples", entry["id"] + ".json") for entry in read_api("examples.json")]
HALF_ADDER = {
    "boards": [{"ref": "H", "module": "mainboard"}],
    "wires": [["H.S0.Y", "H.XA1.A"], ["H.S1.Y", "H.XA1.B"], ["H.S0.Y", "H.AA1.A"], ["H.S1.Y", "H.AA1.B"],
              ["H.XA1.Y", "H.L0.A"], ["H.AA1.Y", "H.L1.A"]],
}


class SessionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        for name, module in MODULES.items():
            with open(os.path.join(cls.tmp.name, name + ".json"), "w", encoding="utf8") as f:
                json.dump(module, f)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def setUp(self):
        warnings.simplefilter("ignore", ResourceWarning)
        self.session = sim_live.Session(self.tmp.name)
        self.session.set_log_level("error")      # expected failures should not clutter the test output

    def load(self, setup):
        return json.loads(self.session.load(json.dumps(setup)))

    def test_empty_bench(self):
        state = json.loads(self.session.state())
        self.assertEqual(state["levels"], {})
        state = self.load({"boards": []})
        self.assertIsNone(state["error"])
        self.assertIn("BUS.CLK", state["levels"])

    def test_half_adder(self):
        state = self.load(HALF_ADDER)
        self.assertIsNone(state["error"])
        for a, b in ((0, 0), (1, 0), (0, 1), (1, 1)):
            self.session.set("H.S0", a)
            state = json.loads(self.session.set("H.S1", b))
            self.assertEqual(state["units"]["H.L0"]["display"], a ^ b)
            self.assertEqual(state["units"]["H.L1"]["display"], a & b)

    def test_nets(self):
        nets = self.load(HALF_ADDER)["nets"]
        self.assertEqual(nets["H.S0.Y"], nets["H.XA1.A"])
        self.assertEqual(nets["H.S0.Y"], nets["H.AA1.A"])
        self.assertNotEqual(nets["H.S0.Y"], nets["H.S1.Y"])
        self.assertNotIn("nets", json.loads(self.session.clock()))

    def test_no_clock_edge_at_power_up_or_while_rewiring(self):
        flipflop = {"model": "DFF", "inputs": {"D": 0, "CLK": 0, "nPRE": 1, "nCLR": 1}, "outputs": ["Q", "nQ"]}
        board = {"id": "own_ripple", "name": "Ripple", "level": "own", "groups": [
            {"title": "Clock", "units": [{"ref": "CLK", "model": "CLOCK", "outputs": ["Y"]}]},
            {"title": "D", "units": [dict(flipflop, ref="FF1"), dict(flipflop, ref="FF2")]}]}
        with open(os.path.join(self.tmp.name, "own_ripple.json"), "w", encoding="utf8") as file:
            json.dump(board, file)
        setup = {"boards": [{"ref": "P", "module": "own_ripple"}], "wires": [
            ["P.CLK.Y", "P.FF1.CLK"], ["P.FF1.nQ", "P.FF1.D"], ["P.FF1.nQ", "P.FF2.CLK"], ["P.FF2.nQ", "P.FF2.D"]]}

        def count(_state):
            units = self.session.setup.units
            return units["P.FF1"]["out"]["Q"] + 2 * units["P.FF2"]["out"]["Q"]

        self.assertIsNone(self.load(setup)["error"])
        self.assertEqual(count(None), 0)
        for expected in (1, 2, 3, 0, 1):
            json.loads(self.session.clock())
            state = json.loads(self.session.clock())
            self.assertEqual(count(state), expected)
            self.assertEqual(count(self.load(setup)), expected)
        self.assertEqual(count(json.loads(self.session.restart())), 0)

    def test_no_preset_while_powering_up(self):
        board = {"id": "own_preset", "name": "Preset", "level": "own", "groups": [
            {"title": "1", "units": [{"ref": "K", "model": "BUTTON", "outputs": ["Y", "nY"]}]},
            {"title": "2", "units": [{"ref": "N", "model": "NOT", "inputs": {"A": 0}, "outputs": ["Y"]},
                                     {"ref": "FF", "model": "DFF", "inputs": {"D": 0, "CLK": 0, "nPRE": 1, "nCLR": 1}, "outputs": ["Q", "nQ"]}]}]}
        setup = {"modules": [board], "boards": [{"ref": "P", "module": "own_preset"}],
                 "wires": [["P.K.Y", "P.N.A"], ["P.N.Y", "P.FF.nPRE"]]}

        def q():
            return self.session.setup.units["P.FF"]["out"]["Q"]

        self.assertIsNone(self.load(setup)["error"])
        self.assertEqual(q(), 0)
        self.session.set("P.K", 1)
        self.assertEqual(q(), 1)
        self.session.set("P.K", 0)
        self.load(setup)
        self.assertEqual(q(), 1)          # a state that was there stays
        self.session.restart()
        self.assertEqual(q(), 0)

    def test_state_survives_rewiring(self):
        setup = {"boards": [{"ref": "H", "module": "mainboard"}, {"ref": "Z", "module": "M06"}],
                 "wires": [["BUS.CLK", "Z.Z1.CLK"]]}
        self.load(setup)
        for _ in range(6):
            self.session.clock()
        setup["wires"].append(["Z.Z1.Q0", "H.L0.A"])
        state = self.load(setup)
        value = sum(state["levels"]["Z.Z1.Q%d" % k] << k for k in range(4))
        self.assertEqual(value, 3)
        state = json.loads(self.session.restart())
        self.assertEqual(state["levels"]["Z.Z1.Q0"], 0)

    def test_error_keeps_previous_setup(self):
        self.load(HALF_ADDER)
        state = self.load({"boards": [{"ref": "H", "module": "mainboard"}], "wires": [["H.S0.Y", "H.MISSING.A"]]})
        self.assertIn("MISSING", state["error"])
        self.assertIn("H.XA1.A", state["levels"])
        self.assertIsNone(self.load(HALF_ADDER)["error"])

    def test_conflict(self):
        state = self.load({"boards": [{"ref": "H", "module": "mainboard"}], "wires": [["H.K0.Y", "H.K1.Y"]]})
        self.assertEqual(state["conflicts"], [["H.K0.Y", "H.K1.Y"]])
        # two nets at once, one of them with three outputs
        state = self.load({"boards": [{"ref": "H", "module": "mainboard"}],
                           "wires": [["H.K0.Y", "H.K1.Y"], ["H.NT1.Y", "H.NT2.Y"], ["H.NT2.Y", "H.K0.Y"]]})
        self.assertEqual(state["conflicts"], [["H.K0.Y", "H.K1.Y", "H.NT1.Y", "H.NT2.Y"]])

    def test_set_ignores_foreign_targets(self):
        self.load(HALF_ADDER)
        state = json.loads(self.session.set("H.XA1.A", 1))      # inputs cannot be driven by hand
        self.assertEqual(state["levels"]["H.XA1.A"], 0)

    def test_all_examples_pass(self):
        for example in EXAMPLES:
            result = json.loads(self.session.verify(json.dumps(example)))
            self.assertIsNone(result["error"], example["name"])
            self.assertEqual(len(result["steps"]), len(example["steps"]), example["name"])
            for number, step in enumerate(result["steps"], 1):
                self.assertIsNone(step["error"], "%s step %d" % (example["name"], number))
                for check in step["checks"]:
                    self.assertTrue(check["ok"], "%s step %d: %s" % (example["name"], number, check))

    def test_examples_step_by_step(self):
        """Running the steps on the live setup gives the same result as the verification."""
        for example in EXAMPLES:
            self.session.clear()
            self.assertIsNone(self.load(example)["error"], example["name"])
            for number, step in enumerate(example["steps"], 1):
                result = json.loads(self.session.step(json.dumps(step)))
                self.assertIsNone(result["error"], "%s step %d" % (example["name"], number))
                self.assertTrue(all(check["ok"] for check in result["checks"]), "%s step %d: %s" % (example["name"], number, result))

    def test_verification_reports_deviation(self):
        setup = dict(HALF_ADDER, steps=[{"set": {"H.S0": 1}, "expect": {"H.L0": 0}}, {"set": {"H.NONE": 1}}])
        result = json.loads(self.session.verify(json.dumps(setup)))
        self.assertFalse(result["steps"][0]["checks"][0]["ok"])
        self.assertEqual(result["steps"][0]["checks"][0]["actual"], 1)
        self.assertIn("NONE", result["steps"][1]["error"])

    def test_savepoint(self):
        """A snapshot brings the counters back to exactly the state they were taken in."""
        example = [e for e in EXAMPLES if e["name"] == "49-stopwatch"][0]
        self.load(example)
        for _ in range(9):
            self.session.clock()
        saved = self.session.snapshot()
        json.loads(saved)                                    # plain JSON, fit for an export file
        before = self.session.state()
        for _ in range(40):
            self.session.clock()
        self.assertNotEqual(self.session.state(), before)
        self.assertEqual(self.session.restore(saved), before)
        later = [self.session.clock() for _ in range(20)]
        self.session.restore(saved)
        self.assertEqual([self.session.clock() for _ in range(20)], later)
        self.load(HALF_ADDER)
        self.assertIsNone(json.loads(self.session.restore(saved))["error"])     # foreign units are ignored

    def test_steps_in_one_go(self):
        example = [e for e in EXAMPLES if e["name"] == "50-dice"][0]
        self.load(example)
        result = json.loads(self.session.steps(json.dumps(example["steps"][:4])))
        self.assertEqual(len(result["steps"]), 4)
        self.assertTrue(all(c["ok"] for s in result["steps"] for c in s["checks"]))
        after = self.session.state()
        self.session.clear(); self.load(example)
        for step in example["steps"][:4]:
            self.session.step(json.dumps(step))
        self.assertEqual(self.session.state(), after)

    def test_log_level(self):
        import logging
        self.session.set_log_level("debug")
        self.assertEqual(logging.getLogger().level, logging.DEBUG)
        self.session.set_log_level("warn")
        self.assertEqual(logging.getLogger().level, logging.WARNING)


class LimitTest(unittest.TestCase):
    """Descriptions come from links as well; numbers in them must not stop the program."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        with open(os.path.join(folder.name, "mainboard.json"), "w", encoding="utf8") as f:
            json.dump(MODULES["mainboard"], f)
        self.session = sim_live.Session(folder.name)

    def test_wide_range(self):
        state = json.loads(self.session.load(json.dumps({**HALF_ADDER, "wires": [["H.S[0:99999999999].Y", "H.L0.A"]]})))
        self.assertIn("range too wide", state["error"])

    def test_counts(self):
        self.session.load(json.dumps(HALF_ADDER))
        for step in ({"clock": 10 ** 12}, {"wait": 10 ** 12}, {"half": 10 ** 12}, {"clock": -1}):
            self.assertIn("count out of range", json.loads(self.session.step(json.dumps(step)))["error"])

    def test_address_bits(self):
        for bits in (0, 25, 10 ** 12):
            with self.assertRaises(ValueError):
                sim_live.modsim.address_bits({"address_bits": bits})
        self.assertEqual(sim_live.modsim.address_bits({}), 8)


class TimingTest(unittest.TestCase):
    """tools/timing.py: timing data from the test steps."""

    @classmethod
    def setUpClass(cls):
        import timing
        cls.timing = timing
        cls.folder = os.path.join(HERE, "..", "content", "catalog", "setups")

    def read(self, name):
        with open(os.path.join(self.folder, name + ".json"), encoding="utf8") as f:
            return json.load(f)

    def test_dice(self):
        data = self.timing.record(self.read("50-dice"))
        self.assertEqual((data["format"], data["version"], data["example"]), ("bitbench-timing", 2, "50-dice"))
        self.assertEqual([(s["name"], s["source"], s["role"]) for s in data["signals"]][0], ("CLK", "BUS.CLK", "clock"))
        row = [s for s in data["signals"] if s["source"] == "H.Z"][0]
        self.assertEqual(row["kind"], "number")
        self.assertEqual(row["values"][1:17:2], [1, 2, 3, 4, 5, 6, 1, 2])        # 1 follows 6
        self.assertEqual(data["sections"][0], {"step": 1, "from": 0, "to": 3, "passed": True})
        self.assertEqual(data["sections"][1], {"step": 2, "from": 3, "to": 5, "passed": True})
        self.assertIn({"pin": "BUS.CLK", "board": "", "unit": "BUS", "label": "CLK", "group": "Bus"},
                      [connection["from"] for connection in data["connections"]])

    def test_old_format_is_converted(self):
        from convert_catalog import convert_setup
        old = {"name": "x", "platinen": [{"ref": "H", "modul": "hauptplatine"}], "kabel": [["BUS.TAKT", "H.L0.A"]],
               "schritte": [{"takt": 2, "erwarte": {"H.L0": 0}}]}
        data = self.timing.record(convert_setup(old))
        self.assertEqual(data["signals"][0]["source"], "BUS.CLK")
        self.assertEqual(data["sections"][0]["to"], 4)

    def test_own_sequence(self):
        plan = {"signals": [{"name": "Z", "source": "H.Z", "kind": "number"}], "steps": [{"set": {"H.T1": 1}, "clock": 7}]}
        data = self.timing.record(self.read("50-dice"), plan=plan)
        self.assertEqual([s["name"] for s in data["signals"]], ["Z"])
        self.assertEqual(data["signals"][0]["values"][-4:], [6, 6, 1, 1])
        self.assertEqual(len(data["sections"]), 1)

    def test_all_examples(self):
        plans = self.timing.external_plans()
        names = sorted(file[:-5] for file in os.listdir(self.folder))
        self.assertTrue(set(plans) <= set(names))
        for name in names:
            for limit, plan in ((0, None), (12, plans.get(name))):
                data = self.timing.record(self.read(name), limit=limit, plan=plan)
                length = data["sections"][-1]["to"]
                self.assertTrue(data["signals"], name)
                for signal in data["signals"]:
                    self.assertEqual(len(signal["values"]), length, name + " " + signal["source"])
                    if signal.get("kind") != "number":
                        self.assertRegex(signal["values"], "^[01ZX]*$", name)
                self.assertTrue(all(0 <= s["from"] <= s["to"] <= length for s in data["sections"]), name)
                if not limit:      # the test steps in full length must pass
                    self.assertTrue(all(s["passed"] for s in data["sections"]), name)
            self.assertEqual(json.dumps(data), json.dumps(self.timing.record(self.read(name), limit=12, plan=plans.get(name))), name)


if __name__ == "__main__":
    unittest.main()
