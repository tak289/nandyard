"""sim_live: a session for the browser editor on top of the simulation engine modsim.py.

Keeps a setup running while wires are plugged, switches are flipped and clock
pulses are given. When the wiring changes, a new setup is built and the inner
state of the chips (flip-flops, counters, switches) is carried over.

All methods take and return JSON text, which keeps the boundary to the browser
simple.

Logging uses the standard ``logging`` module under the names ``bitbench.session``
and ``modsim``. In the browser the records go to the console of the engine
worker with their level; elsewhere they go to standard error.
"""
import json
import logging

import modsim

log = logging.getLogger("bitbench.session")

#: Models that the user operates and that therefore keep their position on a restart.
SOURCES = ("SWITCH", "BUTTON", "CLOCK", "SENSOR", "ROTARY_ENCODER", "OSCILLATOR")
#: The fields of a setup that the engine needs.
SETUP_FIELDS = ("boards", "wires", "params", "clock")
#: Unit that provides the clock when a setup names none.
DEFAULT_CLOCK = "H.CLK"

_LEVELS = {"debug": logging.DEBUG, "info": logging.INFO, "warn": logging.WARNING, "error": logging.ERROR,
           "off": logging.CRITICAL + 1}


class ConsoleHandler(logging.Handler):
    """Writes log records to the JavaScript console with the matching level."""

    def __init__(self, console):
        """Args:
            console: The JavaScript ``console`` object as provided by Pyodide.
        """
        super().__init__()
        self.console = console

    def emit(self, record):
        """Passes one record on to console.debug, .info, .warn or .error."""
        text = "[%s] %s" % (record.name, record.getMessage())
        if record.levelno >= logging.ERROR:
            self.console.error(text)
        elif record.levelno >= logging.WARNING:
            self.console.warn(text)
        elif record.levelno >= logging.INFO:
            self.console.info(text)
        else:
            self.console.debug(text)


def setup_logging():
    """Installs one handler for the session and the engine. Safe to call more than once."""
    root = logging.getLogger()
    if any(getattr(handler, "_bitbench", False) for handler in root.handlers):
        return
    try:
        import js  # only exists inside Pyodide
        handler = ConsoleHandler(js.console)
    except ImportError:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(levelname)s %(name)s: %(message)s"))
    handler._bitbench = True
    root.addHandler(handler)
    root.setLevel(logging.INFO)


def _encode(value):
    """Turns a snapshot of the engine into plain JSON data.

    JSON knows neither tuples nor dictionaries with numbers as keys (memory
    contents), so both are wrapped: ``{"__tuple": [...]}`` and ``{"__map": [[key, value], ...]}``.
    """
    if isinstance(value, tuple):
        return {"__tuple": [_encode(item) for item in value]}
    if isinstance(value, list):
        return [_encode(item) for item in value]
    if isinstance(value, dict):
        if all(isinstance(key, str) for key in value):
            return {key: _encode(item) for key, item in value.items()}
        return {"__map": [[key, _encode(item)] for key, item in value.items()]}
    return value


def _decode(value):
    """Reverses ``_encode``."""
    if isinstance(value, list):
        return [_decode(item) for item in value]
    if isinstance(value, dict):
        if set(value) == {"__tuple"}:
            return tuple(_decode(item) for item in value["__tuple"])
        if set(value) == {"__map"}:
            return {key: _decode(item) for key, item in value["__map"]}
        return {key: _decode(item) for key, item in value.items()}
    return value


#: Most clock periods, waits or half periods of a single test step. A step cannot be interrupted once it runs.
MAX_COUNT = 100000


def _count(value):
    """Returns a repeat count of a step, or raises ``ValueError`` if it is out of bounds."""
    count = int(value)
    if not 0 <= count <= MAX_COUNT:
        raise ValueError("count out of range: %s" % value)
    return count


def run_step(setup, step, clock):
    """Runs one test step on a setup.

    The actions happen in a fixed order: set, press, clock, wait. Then the
    expectations are compared.

    Args:
        setup: The ``modsim.Setup`` to operate.
        step: The step, with any of ``set``, ``press``, ``clock``, ``wait``, ``expect``, ``source``.
        clock: The clock unit to use when the step names no ``source``.

    Returns:
        The list of checks, each ``{"target", "actual", "expected", "ok"}``.
        Oscillation and unexpected conflicts are added as failed checks whose
        target is the message itself.
    """
    if "set" in step:
        for target, value in step["set"].items():
            setup.set(target, value)
        setup.settle()
    if "press" in step:
        setup.set(step["press"], 1)
        setup.settle()
        setup.set(step["press"], 0)
        setup.settle()
    if "clock" in step:
        setup.clock(step.get("source", clock), _count(step["clock"]))
    if "wait" in step:
        setup.wait(_count(step["wait"]))
    expect = step.get("expect", {})
    checks = []
    for target, expected in expect.items():
        actual = bool(setup.conflicts) if target == "conflict" else setup.read(target)
        checks.append({"target": target, "actual": actual, "expected": expected, "ok": actual == expected})
    if setup.oscillating:
        checks.append({"target": "the circuit oscillates", "actual": True, "expected": False, "ok": False})
    if setup.conflicts and "conflict" not in expect:
        checks.append({"target": "conflict: " + "; ".join(sorted(setup.conflicts)), "actual": True, "expected": False,
                       "ok": False})
    return checks


#: Data lines of the bus, as opposed to clock and reset.
DATA_LINES = frozenset(line for line in modsim.BUS if line[0] in "BX")
#: Components whose bus pins are listed as bidirectional but never take data.
READ_ONLY = frozenset(("ROM",))


class Session:
    """One bench in the browser: the running setup and the last error."""

    def __init__(self, definitions):
        """Args:
            definitions: Folder that holds the module definitions as ``<id>.json``.
        """
        setup_logging()
        self.definitions = definitions
        self.setup = None
        self.error = None
        self.clock_source = DEFAULT_CLOCK
        #: Bus membership of the pins, kept per setup: (setup, [(unit, pin, line)]).
        self._bus_cache = (None, [])

    def set_log_level(self, level):
        """Sets the level of the session and engine loggers: debug, info, warn, error or off."""
        logging.getLogger().setLevel(_LEVELS.get(level, logging.INFO))

    # ------------------------------------------------------------ setup

    def load(self, text):
        """Builds a new setup from ``{"boards": [...], "wires": [...], "params": {...}}``.

        The state of units that exist in the old and the new setup with the
        same model and the same parameters is carried over, so that rewiring does
        not reset counters, but new memory contents take effect.
        If the description cannot be built, the old setup keeps running and
        the error is reported in the state.

        Returns:
            The state as JSON, including the net numbers of all pins.
        """
        description = {key: value for key, value in json.loads(text).items() if key in SETUP_FIELDS}
        old = self.setup
        try:
            new = modsim.Setup(description, self.definitions)
        except Exception as error:
            log.warning("setup rejected: %s", error)
            self.error = str(error)
            return self.state(with_nets=True)
        self.error = None
        self.clock_source = description.get("clock", DEFAULT_CLOCK)
        if old is not None:
            for ref, unit in new.units.items():
                before = old.units.get(ref)
                if before and before["model"] == unit["model"] and before["params"] == unit["params"]:
                    unit["state"] = before["state"]
            new.settle()
        self.setup = new
        log.debug("setup loaded: %d boards, %d wires", len(description.get("boards", [])),
                  len(description.get("wires", [])))
        return self.state(with_nets=True)

    def clear(self):
        """Clears the bench: the next setup starts without any history."""
        self.setup = None
        self.error = None
        return self.state()

    # ------------------------------------------------------------ operating

    def set(self, target, value):
        """Sets a switch, button or sensor (target is a unit) or an output of the microcontroller bridge (a pin)."""
        setup = self.setup
        if setup is not None:
            unit_ref = target.rpartition(".")[0]
            is_bridge_pin = unit_ref in setup.units and setup.units[unit_ref]["model"] == "BRIDGE"
            if target in setup.units or is_bridge_pin:
                setup.set(target, value)
                setup.settle()
        return self.state()

    def inputs(self, text):
        """Sets the positions of several switches at once, as after an import."""
        if self.setup is not None:
            for ref, value in json.loads(text).items():
                if ref in self.setup.units:
                    self.setup.set(ref, value)
            self.setup.settle()
        return self.state()

    def clock(self):
        """Half a clock period: every clock generator toggles."""
        if self.setup is not None:
            for unit in self.setup.units.values():
                if unit["model"] == "CLOCK":
                    unit["state"]["Y"] = 1 - int(bool(unit["state"].get("Y", 0)))
            self.setup.settle()
        return self.state()

    def wait(self):
        """Lets one time step pass for oscillators and monostables."""
        if self.setup is not None:
            self.setup.wait(1)
        return self.state()

    def restart(self):
        """All chips forget their state; switches and other inputs keep their position."""
        setup = self.setup
        if setup is not None:
            for unit in setup.units.values():
                if unit["model"] in SOURCES or unit["model"] == "DAC_COMPARATOR":
                    unit["state"] = {key: value for key, value in unit["state"].items() if key in ("Y", "input")}
                else:
                    unit["state"] = {}
                unit["out"] = {}
            setup.clear_stimuli()
            setup.settle()
            log.info("restart")
        return self.state()

    # ------------------------------------------------------------ test steps

    def _act(self, step):
        """Runs a test step or a recorded action on the running setup.

        Recorded actions know two more fields than test steps: ``half`` toggles all clock
        generators this many times, ``restart`` makes all chips forget their state.
        """
        for _ in range(_count(step.get("half", 0))):
            self.clock()
        if step.get("restart"):
            self.restart()
        return run_step(self.setup, step, self.clock_source)

    def step(self, text):
        """Runs one test step on the running setup, so that its effect can be watched."""
        if self.setup is None:
            return json.dumps({"checks": [], "error": "no setup"})
        try:
            result = {"checks": self._act(json.loads(text)), "error": None}
        except Exception as error:
            log.warning("step failed: %s", error)
            result = {"checks": [], "error": str(error)}
        return json.dumps(result)

    def steps(self, text):
        """Runs several test steps in a row on the running setup, to reach a later state in one go.

        Returns:
            JSON ``{"steps": [...]}`` with one ``{"checks", "error"}`` per step. A step that
            raises an error ends the run.
        """
        results = []
        if self.setup is not None:
            for step in json.loads(text):
                try:
                    results.append({"checks": self._act(step), "error": None})
                except Exception as error:
                    log.warning("step %d failed: %s", len(results) + 1, error)
                    results.append({"checks": [], "error": str(error)})
                    break
            log.info("ran %d steps", len(results))
        return json.dumps({"steps": results})

    def snapshot(self):
        """Returns the inner state of the running setup as text, for a savepoint.

        The text is JSON and only fits a setup with the same boards and wires.
        """
        return json.dumps(_encode(self.setup.snapshot())) if self.setup is not None else ""

    def restore(self, text):
        """Puts the running setup back into a state saved with ``snapshot``."""
        if self.setup is not None and text:
            try:
                self.setup.restore(_decode(json.loads(text)))
                log.info("savepoint restored")
            except Exception as error:
                log.warning("savepoint does not fit: %s", error)
                self.error = "savepoint does not fit this setup"
                state = self.state()
                self.error = None
                return state
        return self.state()

    def verify(self, text):
        """Runs all test steps on a fresh setup. The running setup is not touched.

        Returns:
            JSON ``{"error", "steps"}`` with one ``{"checks", "error"}`` per step.
        """
        description = json.loads(text)
        try:
            setup = modsim.Setup({key: value for key, value in description.items() if key in SETUP_FIELDS},
                                 self.definitions)
        except Exception as error:
            log.warning("verification impossible: %s", error)
            return json.dumps({"error": str(error), "steps": []})
        clock = description.get("clock", DEFAULT_CLOCK)
        steps = []
        for step in description.get("steps", []):
            try:
                steps.append({"checks": run_step(setup, step, clock), "error": None})
            except Exception as error:
                steps.append({"checks": [], "error": str(error)})
        failed = sum(1 for result in steps if result["error"] or not all(check["ok"] for check in result["checks"]))
        log.info("verified %d steps, %d failed", len(steps), failed)
        return json.dumps({"error": None, "steps": steps})

    # ------------------------------------------------------------ state

    def _bus_members(self):
        """Returns every unit pin that is connected to a bus line, as ``(unit, pin, line)``.

        The list only changes with the wiring, so it is kept until another setup is loaded.
        """
        setup = self.setup
        if self._bus_cache[0] is not setup:
            known = set(setup.pins())
            members = []
            for ref, unit in setup.units.items():
                for pin in dict.fromkeys(list(unit["inputs"]) + list(unit["outputs"]) + list(unit["out"])):
                    name = ref + "." + pin
                    # The net of a bus line is named after the line.
                    if name in known and setup.net_of(name).startswith("BUS."):
                        members.append((ref, pin, setup.net_of(name)[4:]))
            self._bus_cache = (setup, members)
        return self._bus_cache[1]

    def _bus_activity(self, levels):
        """Tells what every unit on the bus is doing right now.

        Args:
            levels: Level per pin, as computed for the state.

        Returns:
            ``{"units": {unit: "drive" | "listen" | "idle"}, "lines": {line: [driving units]}}``.
            The role of a unit refers to the data lines only, since nearly every unit hangs on
            clock and reset. A unit listens if it has an input on a data line and, where the
            component has a load enable, that enable is active.
        """
        setup = self.setup
        roles, lines = {}, {}
        for ref, pin, line in self._bus_members():
            unit = setup.units[ref]
            drives = unit["out"].get(pin) is not None
            if drives:
                drivers = lines.setdefault(line, [])
                if ref not in drivers:
                    drivers.append(ref)
            if line not in DATA_LINES:
                continue
            if drives:
                roles[ref] = "drive"
            elif roles.get(ref) != "drive":
                # Load enables are active low; one that is not connected counts as active.
                enabled = all(levels.get(ref + "." + enable, 0) == 0
                              for enable in modsim.LOAD_ENABLES.get(unit["model"], ()))
                listens = pin in unit["inputs"] and enabled and unit["model"] not in READ_ONLY
                if listens or ref not in roles:
                    roles[ref] = "listen" if listens else "idle"
        return {"units": roles, "lines": lines}

    def state(self, with_nets=False):
        """Returns the state of the circuit as JSON.

        Args:
            with_nets: Also number the nets, so that the editor can highlight
                everything connected to a pin. Only needed after the wiring changed.

        Returns:
            JSON with ``error``, ``levels`` (per pin), ``units`` (what displays,
            switches and so on show), ``conflicts`` (one list of pins per net on
            which outputs drive against each other), ``oscillating``, ``bus``
            (who drives and who listens, see ``_bus_activity``) and optionally
            ``nets`` (net number per pin).
        """
        setup = self.setup
        if setup is None:
            return json.dumps({"error": self.error, "levels": {}, "units": {}, "conflicts": [], "oscillating": False,
                               "bus": {"units": {}, "lines": {}}, "nets": {}})
        levels = setup.pin_levels()
        nets = {}
        if with_nets:
            numbers = {}
            for pin in levels:
                nets[pin] = numbers.setdefault(setup.net_of(pin), len(numbers))
        units = {}
        for ref, unit in setup.units.items():
            state, model, shown = unit["state"], unit["model"], {}
            if "display" in state:
                shown["display"] = state["display"]
            if model in SOURCES:
                shown["Y"] = int(state.get("Y", unit["params"].get("start", 0)) or 0)
            elif model == "DAC_COMPARATOR":
                shown["input"] = state.get("input", unit["params"].get("input", 128))
            elif model == "MONOSTABLE":
                shown["remaining"] = state.get("remaining", 0)
            elif model == "BRIDGE":
                shown["d"] = [state.get("D%d" % bit) for bit in range(8)]
                shown["read"] = state.get("read", 0)
            if shown:
                units[ref] = shown
        result = {"error": self.error, "levels": levels, "units": units,
                  "conflicts": [text.split(" vs ") for text in sorted(setup.conflicts)], "oscillating": setup.oscillating,
                  "bus": self._bus_activity(levels)}
        if with_nets:
            result["nets"] = nets
        return json.dumps(result)
