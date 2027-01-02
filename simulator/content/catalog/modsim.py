#!/usr/bin/env python3
"""modsim: reference simulator for the Nandyard teaching boards and their modules.

    python3 modsim.py                      run the tests of all setups in setups/
    python3 modsim.py -v setups/x.json     show every step
    python3 modsim.py --debug ...          additionally log what the engine does

A setup names the boards involved (definitions/*.json), the jumper wires
plugged between them and a sequence of steps. All boards share one bus cable
(CLK, NCLK, RESET, B0..B7, X0..X2). The file formats are described in
SIMULATION.md.

The simulation is purely logical (0, 1, high impedance) with one unit of
delay per component. Two outputs driving the same net against each other are
reported as a conflict.

Only the Python standard library is used, so the file also runs in Pyodide.
"""
import ast
import copy
import glob
import json
import logging
import os
import re
import sys

log = logging.getLogger("modsim")

HERE = os.path.dirname(os.path.abspath(__file__))

#: Lines of the bus cable, in the order used for documentation.
BUS = ["CLK", "NCLK", "RESET"] + ["B%d" % i for i in range(8)] + ["X0", "X1", "X2"]

#: Most pins one vector name may cover, and most address pins of a memory. Descriptions can come from other people;
#: these limits keep a mistyped or hostile number from stopping the program.
MAX_RANGE = 64
MAX_ADDRESS_BITS = 24

#: Level of each bus line while nothing drives it (pull resistors on the main board).
BUS_IDLE = {"CLK": 0, "NCLK": 1, "RESET": 1, **{name: 0 for name in BUS[3:]}}


# ------------------------------------------------------------ descriptions

def expand(name):
    """Expands the vector shorthand of a pin name.

    Args:
        name: A pin name such as ``"Q[0:3]"``, ``"Q[3:0]"`` or ``"Q0"``.

    Returns:
        The list of single pins: ``["Q0", "Q1", "Q2", "Q3"]``, the same in
        reverse order, or ``[name]`` when there is no range.

    Raises:
        ValueError: The range covers more than ``MAX_RANGE`` pins.
    """
    match = re.fullmatch(r"(.*)\[(\d+):(\d+)\](.*)", name)
    if not match:
        return [name]
    first, last = int(match.group(2)), int(match.group(3))
    if abs(last - first) >= MAX_RANGE:
        raise ValueError("range too wide: %s" % name[:100])
    indices = range(first, last + 1) if first <= last else range(first, last - 1, -1)
    return ["%s%d%s" % (match.group(1), i, match.group(4)) for i in indices]


def address_bits(params):
    """Returns the number of address pins of a memory unit, 8 unless its parameters say otherwise."""
    width = params.get("address_bits", 8)
    if not 0 < width <= MAX_ADDRESS_BITS:
        raise ValueError("address_bits out of range: %s" % width)
    return width


def expand_dict(mapping):
    """Expands the vector shorthand in the keys of a mapping; every expanded key gets the same value."""
    return {pin: value for key, value in (mapping or {}).items() for pin in expand(key)}


def expand_list(names):
    """Expands the vector shorthand in every entry of a list of pin names."""
    return [pin for name in (names or []) for pin in expand(name)]


def expand_bundle(pins):
    """Turns one net or wire bundle into single connections.

    Args:
        pins: Pin names, each either a single pin or a vector. All vectors
            must have the same width; a single pin is connected to every
            member of the vectors.

    Returns:
        A list of pin lists, one per single connection.

    Raises:
        ValueError: If the vectors have different widths.
    """
    columns = [expand(pin) for pin in pins]
    width = max(len(column) for column in columns)
    for column in columns:
        if len(column) not in (1, width):
            raise ValueError("bundle %s mixes different widths" % (pins,))
    return [[column[k] if len(column) > 1 else column[0] for column in columns] for k in range(width)]


def expand_bus_map(mapping):
    """Expands the ``bus`` field of a module definition into single ``pin -> bus line`` pairs."""
    result = {}
    for pins, lines in mapping.items():
        pin_list, line_list = expand(pins), expand(lines)
        for pin, line in zip(pin_list, line_list if len(line_list) > 1 else line_list * len(pin_list)):
            result[pin] = line
    return result


def load_module(path):
    """Reads a module definition and resolves all shorthand notations.

    Args:
        path: Path of a ``definitions/*.json`` file.

    Returns:
        The definition as a dict. Two entries are rewritten: ``units`` becomes
        the flat list of all units (``count`` already multiplied out, pin
        vectors expanded, each unit carrying the title of its ``group``), and
        ``nets`` becomes the list of single connections.
    """
    with open(path, encoding="utf8") as handle:
        return expand_module(json.load(handle))


def expand_module(module):
    """Resolves all shorthand notations of a module definition that has been read, see ``load_module``."""
    units = []
    for group in module["groups"]:
        for entry in group["units"]:
            for k in range(entry.get("count", 1)):
                unit = dict(entry)
                # "count": 4 turns the reference "NA" into NA1 .. NA4
                unit["ref"] = entry["ref"] + (str(k + 1) if "count" in entry else "")
                unit["inputs"] = expand_dict(entry.get("inputs"))
                unit["internal"] = expand_dict(entry.get("internal"))
                unit["outputs"] = expand_list(entry.get("outputs"))
                unit["io"] = expand_list(entry.get("io"))
                unit["group"] = group["title"]
                units.append(unit)
    module["units"] = units
    module["nets"] = [single for net in module.get("nets", []) for single in expand_bundle(net)]
    return module


# ------------------------------------------------------------ component models
# Every model is a function f(inputs, state, params) -> {output pin: 0 | 1 | None}.
# inputs: level at each input pin, state: dict that survives between calls,
# params: parameters from the definition or the setup. None means high impedance.

def rising(state, inputs, pin="CLK"):
    """Detects a rising edge at a clock pin and remembers the level for the next call."""
    previous = state.get("_" + pin, inputs[pin])
    state["_" + pin] = inputs[pin]
    return previous == 0 and inputs[pin] == 1


# Names under which the clock pins keep their last level in the state.
EDGES = {"_CLK", "_RCLK", "_SRCLK", "_nTRIG"}


def falling(state, inputs, pin="CLK"):
    """Detects a falling edge at a clock pin and remembers the level for the next call."""
    previous = state.get("_" + pin, inputs[pin])
    state["_" + pin] = inputs[pin]
    return previous == 1 and inputs[pin] == 0


def number(inputs, name, width, start=0):
    """Reads the pins ``name<start>`` .. as an unsigned number, lowest bit first."""
    return sum(inputs["%s%d" % (name, k + start)] << k for k in range(width))


def bits(name, value, width, start=0, high_z=False):
    """Spreads a number over the output pins ``name<start>`` .., or makes them all high impedance."""
    return {"%s%d" % (name, k + start): (None if high_z else (value >> k) & 1) for k in range(width)}


def gate(function):
    """Builds the model of a gate with any number of inputs.

    Args:
        function: Maps the list of input levels to the level of output Y.

    Returns:
        A model that provides Y and the inverted output nY.
    """
    def model(inputs, state, params):
        y = int(bool(function([inputs[pin] for pin in sorted(inputs)])))
        return {"Y": y, "nY": 1 - y}
    return model


def m_dff(inputs, state, params):
    """D flip-flop with preset and clear (half a 7474), rising edge."""
    q = state.get("q", 0)
    if rising(state, inputs):
        q = inputs["D"]
    if not inputs["nCLR"]:
        q = 0
    if not inputs["nPRE"]:
        q = 1
    state["q"] = q
    # with preset and clear both active the real chip drives both outputs high
    nq = 1 if (not inputs["nCLR"] and not inputs["nPRE"]) else 1 - q
    return {"Q": q, "nQ": nq}


def m_jkff(inputs, state, params):
    """JK flip-flop with preset and clear (half a 74112), switches on the falling edge."""
    q = state.get("q", 0)
    if falling(state, inputs):
        j, k = inputs["J"], inputs["K"]
        q = (1 - q) if (j and k) else 1 if j else 0 if k else q
    if not inputs["nCLR"]:
        q = 0
    if not inputs["nPRE"]:
        q = 1
    state["q"] = q
    # as in the D flip-flop: with preset and clear both active both outputs are high
    nq = 1 if (not inputs["nCLR"] and not inputs["nPRE"]) else 1 - q
    return {"Q": q, "nQ": nq}


def m_74175(inputs, state, params):
    """Four D flip-flops with common clock and clear."""
    q = state.get("q", 0)
    if rising(state, inputs):
        q = number(inputs, "D", 4)
    if not inputs["nCLR"]:
        q = 0
    state["q"] = q
    return {**bits("Q", q, 4), **{"nQ%d" % k: 1 - ((q >> k) & 1) for k in range(4)}}


def m_74161(inputs, state, params):
    """Synchronous 4-bit counter with synchronous load and asynchronous clear."""
    q = state.get("q", 0)
    if rising(state, inputs):
        if not inputs["nLOAD"]:          # load has priority over counting
            q = number(inputs, "D", 4)
        elif inputs["ENP"] and inputs["ENT"]:
            q = (q + 1) & 15
    if not inputs["nCLR"]:
        q = 0
    state["q"] = q
    return {**bits("Q", q, 4), "RCO": int(q == 15 and inputs["ENT"] == 1)}


def m_74191(inputs, state, params):
    """4-bit up/down counter with asynchronous load. DU = 1 counts down."""
    q = state.get("q", 0)
    if rising(state, inputs) and not inputs["nCTEN"]:
        q = (q - 1 if inputs["DU"] else q + 1) & 15
    if not inputs["nLOAD"]:
        q = number(inputs, "D", 4)
    state["q"] = q
    max_min = int(q == (0 if inputs["DU"] else 15))
    ripple = int(not (max_min and not inputs["CLK"] and not inputs["nCTEN"]))
    return {**bits("Q", q, 4), "MAXMIN": max_min, "nRCO": ripple}


def m_4017(inputs, state, params):
    """Decade counter with ten decoded outputs; CO is high for the counts 0 to 4."""
    q = state.get("q", 0)
    if rising(state, inputs) and not inputs["CKEN"]:
        q = (q + 1) % 10
    if inputs["RST"]:
        q = 0
    state["q"] = q
    return {**{"Q%d" % k: int(k == q) for k in range(10)}, "CO": int(q < 5)}


def m_744040(inputs, state, params):
    """12-bit ripple divider, counts on the falling edge."""
    q = state.get("q", 0)
    if falling(state, inputs):
        q = (q + 1) & 4095
    if inputs["RST"]:
        q = 0
    state["q"] = q
    return bits("Q", q, 12)


def m_74138(inputs, state, params):
    """3-to-8 decoder with active-low outputs and three enables."""
    enabled = inputs["E3"] and not inputs["nE1"] and not inputs["nE2"]
    selected = number(inputs, "A", 3)
    return {"nY%d" % k: int(not (enabled and k == selected)) for k in range(8)}


def m_74151(inputs, state, params):
    """8-to-1 multiplexer with true and inverted output."""
    y = 0 if inputs["nE"] else inputs["D%d" % number(inputs, "S", 3)]
    return {"Y": y, "nY": 1 - y}


def m_74153(inputs, state, params):
    """Two 4-to-1 multiplexers with common select lines."""
    selected = number(inputs, "S", 2)
    return {"1Y": 0 if inputs["1nG"] else inputs["1C%d" % selected],
            "2Y": 0 if inputs["2nG"] else inputs["2C%d" % selected]}


def m_74157(inputs, state, params):
    """Four 2-to-1 multiplexers with common select: SEL = 0 passes A, SEL = 1 passes B."""
    return bits("Y", 0 if inputs["nE"] else number(inputs, "B" if inputs["SEL"] else "A", 4), 4)


def m_74148(inputs, state, params):
    """8-to-3 priority encoder, all inputs and outputs active low."""
    idle = {"nA0": 1, "nA1": 1, "nA2": 1, "nGS": 1}
    if inputs["nEI"]:
        return {**idle, "nEO": 1}
    for k in range(7, -1, -1):           # the highest active input wins
        if not inputs["nI%d" % k]:
            return {**{"nA%d" % b: 1 - ((k >> b) & 1) for b in range(3)}, "nGS": 0, "nEO": 1}
    return {**idle, "nEO": 0}


def m_74164(inputs, state, params):
    """8-bit shift register, serial in (A and B), parallel out."""
    q = state.get("q", 0)
    if rising(state, inputs):
        q = ((q << 1) | (inputs["A"] & inputs["B"])) & 255
    if not inputs["nCLR"]:
        q = 0
    state["q"] = q
    return bits("Q", q, 8)


def m_74165(inputs, state, params):
    """8-bit shift register, parallel in (asynchronous load), serial out."""
    q = state.get("q", 0)
    # the clock inhibit input is simply ORed with the clock inside the chip
    if rising(state, {"CLK": inputs["CLK"] | inputs["CLKINH"]}):
        q = ((q << 1) | inputs["SER"]) & 255
    if not inputs["SHnLD"]:
        q = number(inputs, "D", 8)
    state["q"] = q
    return {"Q7": q >> 7, "nQ7": 1 - (q >> 7)}


def m_74194(inputs, state, params):
    """4-bit universal shift register: hold, shift right, shift left, load."""
    q = state.get("q", 0)
    if rising(state, inputs):
        mode = inputs["S0"] | (inputs["S1"] << 1)
        if mode == 1:                    # right: Q0 -> Q1 -> Q2 -> Q3
            q = ((q << 1) | inputs["SR"]) & 15
        elif mode == 2:                  # left: Q3 -> Q2 -> Q1 -> Q0
            q = (q >> 1) | (inputs["SL"] << 3)
        elif mode == 3:
            q = number(inputs, "D", 4)
    if not inputs["nCLR"]:
        q = 0
    state["q"] = q
    return bits("Q", q, 4)


def m_74595(inputs, state, params):
    """8-bit shift register with a separate output register and tri-state outputs."""
    shift, latch = state.get("s", 0), state.get("r", 0)
    if rising(state, inputs, "RCLK"):
        latch = shift                    # takes the content from before this edge
    if rising(state, inputs, "SRCLK"):
        shift = ((shift << 1) | inputs["SER"]) & 255
    if not inputs["nSRCLR"]:
        shift = 0
    state["s"], state["r"] = shift, latch
    return {**bits("Q", latch, 8, high_z=bool(inputs["nOE"])), "Q7S": shift >> 7}


def m_74283(inputs, state, params):
    """4-bit adder with carry in and carry out."""
    total = number(inputs, "A", 4) + number(inputs, "B", 4) + inputs["C0"]
    return {**bits("S", total & 15, 4), "C4": total >> 4}


def m_7485(inputs, state, params):
    """4-bit magnitude comparator with cascade inputs."""
    a, b = number(inputs, "A", 4), number(inputs, "B", 4)
    if a != b:
        return {"OGT": int(a > b), "OEQ": 0, "OLT": int(a < b)}
    if inputs["IEQ"]:
        return {"OGT": 0, "OEQ": 1, "OLT": 0}
    # equal words without "equal" from the lower stage: the cascade inputs decide
    return {"OGT": 1 - inputs["ILT"], "OEQ": 0, "OLT": 1 - inputs["IGT"]}


def m_74245(inputs, state, params):
    """8-bit bus transceiver: DIR = 1 drives A to B, DIR = 0 drives B to A."""
    off = bool(inputs["nOE"])
    return {**bits("B", number(inputs, "A", 8), 8, high_z=off or not inputs["DIR"]),
            **bits("A", number(inputs, "B", 8), 8, high_z=off or bool(inputs["DIR"]))}


def m_74541(inputs, state, params):
    """8-bit tri-state buffer with two active-low enables."""
    return bits("Y", number(inputs, "A", 8), 8, high_z=bool(inputs["nOE1"] or inputs["nOE2"]))


def m_74125(inputs, state, params):
    """Single tri-state buffer (a quarter of a 74125)."""
    return {"Y": None if inputs["nOE"] else inputs["A"]}


def m_74574(inputs, state, params):
    """8-bit register with tri-state outputs; ``start`` is what it holds at power-up."""
    q = state.get("q", params.get("start", 0))
    if rising(state, inputs):
        q = number(inputs, "D", 8)
    state["q"] = q
    return bits("Q", q, 8, high_z=bool(inputs["nOE"]))


def m_74377(inputs, state, params):
    """8-bit register with clock enable."""
    q = state.get("q", 0)
    if rising(state, inputs) and not inputs["nE"]:
        q = number(inputs, "D", 8)
    state["q"] = q
    return bits("Q", q, 8)


def m_74173(inputs, state, params):
    """4-bit register with two load enables, clear and tri-state outputs."""
    q = state.get("q", 0)
    if rising(state, inputs) and not inputs["nG1"] and not inputs["nG2"]:
        q = number(inputs, "D", 4)
    if inputs["CLR"]:
        q = 0
    state["q"] = q
    return bits("Q", q, 4, high_z=bool(inputs["nM"] or inputs["nN"]))


def m_ram(inputs, state, params):
    """Static RAM. Writes as long as nCS and nWE are low; ``contents`` presets the cells."""
    width = address_bits(params)
    memory = state.setdefault("mem", dict(enumerate(params.get("contents", []))))
    address = number(inputs, "A", width)
    if not inputs["nCS"] and not inputs["nWE"]:
        memory[address] = number(inputs, "D", 8)
    reading = not inputs["nCS"] and not inputs["nOE"] and inputs["nWE"]
    return bits("D", memory.get(address, 0), 8, high_z=not reading)


def m_rom(inputs, state, params):
    """EEPROM with the data given in ``contents``; cells beyond it read FF like an erased chip."""
    width = address_bits(params)
    contents = params.get("contents", [])
    address = number(inputs, "A", width)
    value = contents[address] if address < len(contents) else 0xFF
    return bits("D", value, 8, high_z=bool(inputs["nCE"] or inputs["nOE"]))


def m_source(inputs, state, params):
    """Switch, button, clock generator or sensor with comparator: the setup sets state Y."""
    y = int(bool(state.get("Y", params.get("start", 0))))
    return {"Y": y, "nY": 1 - y}


def m_constant(inputs, state, params):
    """Fixed 0 or 1."""
    return {"Y": params["value"]}


def m_bridge(inputs, state, params):
    """Microcontroller bridge: the setup sets the outputs D0..D7, the inputs E0..E7 can be read back."""
    state["read"] = state["display"] = number(inputs, "E", 8)
    return {"D%d" % k: state.get("D%d" % k) for k in range(8)}


def m_rotary_encoder(inputs, state, params):
    """Rotary encoder: the position 0..3 in state Y gives the Gray code at A and B."""
    position = state.get("Y", 0) % 4
    return {"A": int(position in (1, 2)), "B": int(position in (2, 3))}


def m_display(inputs, state, params):
    """LED, digit, hex display, decimal display, buzzer: only shows its inputs as a number.

    Args:
        params: ``order`` lists the pins, lowest bit first. Pins in
            ``active_low`` are shown inverted, like an LED wired to +5V.
            ``sign`` names a pin that switches to two's complement.
    """
    order = params.get("order") or sorted(inputs)
    low = params.get("active_low", ())
    value = sum((inputs[pin] ^ (pin in low)) << k for k, pin in enumerate(order))
    if params.get("sign") and inputs[params["sign"]] and value >> (len(order) - 1):
        value -= 1 << len(order)
    state["display"] = value
    return {}


def m_monostable(inputs, state, params):
    """555 as monostable: a falling edge at nTRIG starts a pulse of ``duration`` time steps."""
    if falling(state, inputs, "nTRIG"):
        state["remaining"] = params.get("duration", 3)
    return {"Q": int(state.get("remaining", 0) > 0)}


def m_oscillator(inputs, state, params):
    """555 as astable with enable; the step ``wait`` lets it toggle."""
    return {"Y": int(bool(state.get("Y", 0)) and inputs.get("EN", 1) == 1)}


def m_nmos(inputs, state, params):
    """n-channel MOSFET as a one-way switch: conducts for G = 1 and passes the level of S on to D."""
    return {"D": inputs["S"] if inputs["G"] and state.get("_s_driven", True) else None}


def m_pmos(inputs, state, params):
    """p-channel MOSFET as a one-way switch: conducts for G = 0."""
    return {"D": inputs["S"] if not inputs["G"] and state.get("_s_driven", True) else None}


def m_analog_switch(inputs, state, params):
    """4066 analog switch, simplified to one direction: A to B."""
    return {"B": inputs["A"] if inputs["C"] and state.get("_a_driven", True) else None}


def m_dac_comparator(inputs, state, params):
    """R-2R converter with comparator: Y = 1 while the measured voltage is higher than the DAC value."""
    state["display"] = number(inputs, "D", 8)
    return {"Y": int(state.get("input", params.get("input", 128)) > state["display"])}


#: Equations that have been read already: text -> syntax tree. A circuit evaluates the same few equations in every round.
_PARSED = {}


def evaluate(expression, values):
    """Evaluates a logic equation.

    Args:
        expression: Equation with ``&``, ``|``, ``^``, ``!`` and parentheses,
            for example ``"(I1 & !I2) | I3"``.
        values: Level of every name used in the equation.

    Returns:
        0 or 1.

    Raises:
        ValueError: If the equation contains anything else. The expression
            is walked as a syntax tree and never executed as Python code.
    """
    def walk(node):
        if isinstance(node, ast.Expression):
            return walk(node.body)
        if isinstance(node, ast.Name):
            return int(values[node.id])
        if isinstance(node, ast.Constant) and node.value in (0, 1):
            return node.value
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Invert):
            return 1 - walk(node.operand)
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.BitAnd, ast.BitOr, ast.BitXor)):
            left, right = walk(node.left), walk(node.right)
            if isinstance(node.op, ast.BitAnd):
                return left & right
            return left | right if isinstance(node.op, ast.BitOr) else left ^ right
        raise ValueError("not allowed in an equation: " + expression)
    tree = _PARSED.get(expression)
    if tree is None:
        # "!" becomes Python's "~", which binds tighter than & | ^ just like a logic NOT
        tree = _PARSED[expression] = ast.parse(expression.replace("!", "~"), mode="eval")
    return walk(tree)


def m_logic(inputs, state, params):
    """Programmable logic (GAL): ``outputs`` are combinational, ``registered`` are clocked by CLK."""
    registers = state.setdefault("reg", {name: 0 for name in params.get("registered", {})})
    values = {**inputs, **registers}
    if params.get("registered") and rising(state, inputs):
        # all registers take their new value from the levels before the edge
        updated = {name: evaluate(equation, values) for name, equation in params["registered"].items()}
        registers.update(updated)
        values.update(updated)
    result = dict(registers)
    for name, equation in params.get("outputs", {}).items():
        result[name] = evaluate(equation, values)
    return result


def m_empty(inputs, state, params):
    """Socket or prototyping area without behaviour."""
    return {}


#: Model name in the definitions -> model function.
MODELS = {
    "AND": gate(all), "NAND": gate(lambda v: not all(v)), "OR": gate(any),
    "NOR": gate(lambda v: not any(v)), "XOR": gate(lambda v: sum(v) % 2),
    "XNOR": gate(lambda v: 1 - sum(v) % 2), "NOT": gate(lambda v: not v[0]),
    "DFF": m_dff, "JKFF": m_jkff, "74175": m_74175, "74161": m_74161, "74191": m_74191,
    "4017": m_4017, "744040": m_744040, "74138": m_74138, "74151": m_74151, "74153": m_74153,
    "74157": m_74157, "74148": m_74148, "74164": m_74164, "74165": m_74165, "74194": m_74194,
    "74595": m_74595, "74283": m_74283, "7485": m_7485, "74245": m_74245, "74541": m_74541,
    "74125": m_74125, "74574": m_74574, "74377": m_74377, "74173": m_74173, "RAM": m_ram, "ROM": m_rom,
    "SWITCH": m_source, "BUTTON": m_source, "CLOCK": m_source, "SENSOR": m_source,
    "CONSTANT": m_constant, "BRIDGE": m_bridge, "ROTARY_ENCODER": m_rotary_encoder,
    "LED": m_display, "DIGIT": m_display, "HEX_DISPLAY": m_display, "DECIMAL_DISPLAY": m_display,
    "BUZZER": m_display, "MONOSTABLE": m_monostable, "OSCILLATOR": m_oscillator, "NMOS": m_nmos,
    "PMOS": m_pmos, "ANALOG_SWITCH": m_analog_switch, "DAC_COMPARATOR": m_dac_comparator,
    "LOGIC": m_logic, "EMPTY": m_empty,
}

#: Models that only pass a level on while their source pin is really driven: model -> (pin, state flag).
PASS_THROUGH = {"NMOS": ("S", "_s_driven"), "PMOS": ("S", "_s_driven"), "ANALOG_SWITCH": ("A", "_a_driven")}


#: Models that take data over on a condition: model -> pins that must all be low for it to load or write.
#: Meant for user interfaces that show who is reading the bus; a ROM never takes data.
LOAD_ENABLES = {"74377": ["nE"], "74173": ["nG1", "nG2"], "74161": ["nLOAD"], "74574": [], "74175": [],
                "74194": [], "RAM": ["nCS", "nWE"]}


# ------------------------------------------------------------ simulator

class Setup:
    """Boards on one bus cable, wired with jumper wires, ready to simulate.

    Attributes:
        description: The setup as read from JSON (with a program merged in).
        units: ``"H.NA1" -> dict`` with ``model``, ``inputs`` (all pins the
            model reads), ``outputs`` (all pins it may drive), ``params``,
            ``state`` (kept between evaluations) and ``out`` (last result).
        conflicts: Texts naming outputs that currently drive against each other.
        oscillating: True if the last ``settle`` did not come to rest.
    """

    def __init__(self, description, definitions=None, program=None):
        """Builds the netlist of a setup and lets it settle once.

        Args:
            description: Setup with ``boards``, ``wires`` and optional
                ``params``, ``steps``, ``clock``. Unknown fields are ignored.
            definitions: Folder with the module definitions; defaults to
                ``definitions/`` next to this file.
            program: Optional entry of ``description["programs"]``. Its
                ``params`` replace memory contents, its ``steps`` replace
                the steps of the setup.

        Raises:
            ValueError: For unknown models, unknown pins, or a wire plugged
                to a pin that has no header.
        """
        if program is not None:
            description = dict(description)
            description["params"] = {**description.get("params", {}), **program.get("params", {})}
            if "steps" in program:
                description["steps"] = program["steps"]
        self.description = description
        definitions = definitions or os.path.join(HERE, "definitions")
        self.units = {}
        self._parent = {}         # union-find over pins: pin -> representative of its net
        self._idle = {}           # pin -> idle level given by its pull resistor
        self._headers = set()     # pins that sit on a pin header and may take a wire
        self._starting = False    # while settling at power-up, when no edge counts
        self._stimulus = {}       # net -> forced level, like a wire to fixed 0 or 1
        self.conflicts = set()
        self.oscillating = False

        for line in BUS:
            self._idle["BUS." + line] = BUS_IDLE[line]
            self._find("BUS." + line)
        # Boards built by users come with the setup itself.
        own = {module["id"]: module for module in description.get("modules", [])}
        for board in description["boards"]:
            name = board["module"]
            self._add_board(board["ref"], expand_module(dict(own[name])) if name in own
                            else load_module(os.path.join(definitions, name + ".json")))
        for wire in description.get("wires", []):
            for pins in expand_bundle(wire):
                for pin in pins:
                    if pin not in self._headers and not pin.startswith("BUS."):
                        raise ValueError("wire at a pin without a header: " + pin)
                for pin in pins[1:]:
                    self._connect(pins[0], pin)
        log.debug("setup built: %d boards, %d units", len(description["boards"]), len(self.units))
        self._index()
        self.power_up()

    def _add_board(self, board_ref, module):
        """Adds the units, fixed traces and bus connections of one board to the netlist."""
        overrides = self.description.get("params", {})
        for unit in module["units"]:
            if unit["model"] not in MODELS:
                raise ValueError("unknown model " + unit["model"])
            ref = board_ref + "." + unit["ref"]
            params = dict(unit.get("params", {}))
            params.update(overrides.get(ref, {}))
            self.units[ref] = {
                "model": unit["model"],
                "inputs": list(unit["inputs"]) + list(unit["internal"]) + unit["io"],
                "outputs": unit["outputs"] + unit["io"],
                "params": params, "state": {}, "out": {},
            }
            for pin, idle in {**unit["inputs"], **unit["internal"]}.items():
                self._find(ref + "." + pin)
                if idle is not None:
                    self._idle[ref + "." + pin] = idle
            for pin in unit["outputs"] + unit["io"]:
                self._find(ref + "." + pin)
            self._headers.update(ref + "." + pin for pin in list(unit["inputs"]) + unit["outputs"])
        for net in module["nets"]:
            for pin in net[1:]:
                self._connect(self._qualify(board_ref, net[0]), self._qualify(board_ref, pin))
        for pin, line in expand_bus_map(module.get("bus", {})).items():
            self._connect(board_ref + "." + pin, "BUS." + line)

    def default_clock(self):
        """Names the clock unit of a step that names none: that of the setup, of the mainboard, or the first there is."""
        named = self.description.get("clock", "H.CLK")
        if named in self.units:
            return named
        return next((ref for ref, unit in self.units.items() if unit["model"] == "CLOCK"), named)

    @staticmethod
    def _qualify(board_ref, pin):
        """Prefixes a pin of a module definition with the board reference; bus lines stay global."""
        return pin if pin.startswith("BUS.") else board_ref + "." + pin

    def _find(self, pin):
        """Returns the representative pin of the net a pin belongs to (creates the pin if new)."""
        self._parent.setdefault(pin, pin)
        while self._parent[pin] != pin:
            self._parent[pin] = self._parent[self._parent[pin]]     # path halving
            pin = self._parent[pin]
        return pin

    def _connect(self, a, b):
        """Joins the nets of two pins. Fixed traces may also reach pins that have no header."""
        for pin in (a, b):
            if pin not in self._parent and pin.rpartition(".")[0] not in self.units:
                raise ValueError("unknown pin: " + pin)
        a, b = self._find(a), self._find(b)
        if a != b:
            if b.startswith("BUS."):     # keep the bus line as the name of the net
                a, b = b, a
            self._parent[b] = a

    def _index(self):
        """Numbers the nets and notes, for every unit, which nets its pins belong to.

        The netlist does not change once a setup is built, so ``settle`` works with these numbers
        instead of looking up every pin by name in every round.
        """
        number = {}
        for pin in self._parent:
            number.setdefault(self._find(pin), len(number))
        self._net_names = list(number)
        #: pin -> number of its net
        self._pin_net = {pin: number[self._find(pin)] for pin in self._parent}
        # nets without a driver take the level of their pull resistors
        pulls = {}
        for pin, level in self._idle.items():
            pulls.setdefault(self._pin_net[pin], set()).add(level)
        self._net_idle = [None] * len(number)
        for net, levels in pulls.items():
            self._net_idle[net] = 1 if levels == {1} else 0
        self._refs = list(self.units)
        #: per unit: (pin, net) of all pins the model reads, and pin -> (net, full name) of all its pins in the netlist
        self._unit_inputs, self._unit_pins = [], []
        self._readers = [[] for _ in number]
        for position, (ref, unit) in enumerate(self.units.items()):
            self._unit_inputs.append([(pin, self._pin_net[ref + "." + pin]) for pin in unit["inputs"]])
            for net in {net for _, net in self._unit_inputs[-1]}:
                self._readers[net].append(position)
            self._unit_pins.append({})
        position_of = {ref: position for position, ref in enumerate(self._refs)}
        for pin, net in self._pin_net.items():
            ref, _, name = pin.rpartition(".")
            if ref in position_of:
                self._unit_pins[position_of[ref]][name] = (net, pin)
        self._net_level = [0] * len(number)
        self._net_driven = [False] * len(number)
        self._net_drivers = [{} for _ in number]
        self._net_conflict = {}

    def _update(self, net):
        """Computes level, conflict and "driven" of one net from its drivers.

        Returns:
            True if the level or the fact that somebody drives the net has changed.
        """
        entries = self._net_drivers[net]
        values = set(entries.values())
        if len(values) > 1:
            text = " vs ".join(sorted(entries))
            self._net_conflict[net] = text
            self.conflicts.add(text)
            level = 0
        else:
            self._net_conflict.pop(net, None)
            level = values.pop() if values else (self._net_idle[net] or 0)
        driven = bool(entries)
        if level == self._net_level[net] and driven == self._net_driven[net]:
            return False
        self._net_level[net], self._net_driven[net] = level, driven
        return True

    def _collect(self):
        """Works out the level of every net from scratch: drivers, stimuli and idle levels.

        Conflicts found are added to ``conflicts``.
        """
        for entries in self._net_drivers:
            entries.clear()
        for position, unit in enumerate(self.units.values()):
            pins = self._unit_pins[position]
            for pin, value in unit["out"].items():
                # a model output only counts if the pin is connected to anything
                if value is not None and pin in pins:
                    net, name = pins[pin]
                    self._net_drivers[net][name] = value
        for net, value in self._stimulus.items():
            self._net_drivers[self._pin_net[net]]["stimulus"] = value
        self._net_conflict.clear()
        for net in range(len(self._net_names)):
            self._update(net)

    def _levels(self):
        """Computes the level of every net from drivers, stimuli and idle levels.

        Returns:
            ``(levels, driven)``: the level per net, and the set of nets that
            have a real driver (as opposed to only a pull resistor).
        """
        self._collect()
        names = self._net_names
        levels = {names[net]: self._net_level[net] for net in range(len(names))
                  if self._net_driven[net] or self._net_idle[net] is not None}
        return levels, {names[net] for net in range(len(names)) if self._net_driven[net]}

    def power_up(self):
        """Settles the circuit without counting levels that exist only while it powers up.

        Right after power-up all nets are still low. A net that only now takes
        its level is no clock pulse, and a low-active preset or clear that is
        about to go high has not been asked for. The first pass therefore only
        finds the levels; then every unit gets back the state it had, and the
        second pass starts from nets that are right. Afterwards states taken
        over from an earlier circuit see the edge that a new wire really brings.
        """
        before = {ref: copy.deepcopy(unit["state"]) for ref, unit in self.units.items()}
        self._starting = True
        try:
            self.settle()
            for ref, state in before.items():
                self.units[ref]["state"] = copy.deepcopy(state)
            self.settle()
        finally:
            self._starting = False
        known = {ref: {name: state[name] for name in EDGES.intersection(state)} for ref, state in before.items()}
        if any(known.values()):
            for ref, levels in known.items():
                self.units[ref]["state"].update(levels)
            self.settle()

    def settle(self, limit=400):
        """Evaluates the circuit until no output changes any more.

        At first all components switch at the same time (one unit of delay
        each). If the circuit does not come to rest that way because two
        equally fast gates keep toggling each other (a flip-flop made of gates
        at power-up), the components switch one after the other. If it still
        oscillates, the oscillation is real and ``oscillating`` is set.

        The first round evaluates every component, because states may have been
        changed from outside (switches, time steps, a restart). After that only
        those components are evaluated again that see a changed net: every model
        gives the same answer when it is asked twice with the same inputs.

        Args:
            limit: Maximum number of rounds, half of them simultaneous.
        """
        self.oscillating = False
        self._collect()
        units = list(self.units.values())
        models = [MODELS[unit["model"]] for unit in units]
        passing = [PASS_THROUGH.get(unit["model"]) for unit in units]
        level, driven, readers = self._net_level, self._net_driven, self._readers
        due = [True] * len(units)
        pending = set()           # nets whose drivers changed in a round of simultaneous switching

        def drive(position, before, after):
            """Replaces the outputs of one unit among the drivers and returns the nets concerned."""
            pins, nets = self._unit_pins[position], set()
            for out, add in ((before, False), (after, True)):
                for pin, value in out.items():
                    if value is not None and pin in pins:
                        net, name = pins[pin]
                        if add:
                            self._net_drivers[net][name] = value
                        else:
                            self._net_drivers[net].pop(name, None)
                        nets.add(net)
            return nets

        def refresh(nets):
            """Updates the given nets and marks the units that read a changed one."""
            for net in nets:
                if self._update(net):
                    for position in readers[net]:
                        due[position] = True

        for round_number in range(limit):
            sequential = round_number >= limit // 2
            self.conflicts = set()
            if pending:
                refresh(pending)
                pending = set()
            self.conflicts.update(self._net_conflict.values())
            changed = False
            for position, unit in enumerate(units):
                if not due[position]:
                    continue
                due[position] = False
                inputs = {pin: level[net] for pin, net in self._unit_inputs[position]}
                if passing[position]:
                    pin, flag = passing[position]
                    unit["state"][flag] = driven[self._unit_pins[position][pin][0]]
                if self._starting:
                    for name in EDGES.intersection(unit["state"]):
                        del unit["state"][name]
                result = models[position](inputs, unit["state"], unit["params"])
                if result != unit["out"]:
                    nets = drive(position, unit["out"], result)
                    unit["out"], changed = result, True
                    if sequential:       # the next component already sees this change
                        refresh(nets)
                    else:
                        pending |= nets
            if not changed:
                if self.conflicts and log.isEnabledFor(logging.DEBUG):
                    log.debug("settled after %d rounds with conflicts: %s", round_number + 1, sorted(self.conflicts))
                return
        self.oscillating = True
        log.warning("circuit does not settle within %d rounds", limit)

    def net_of(self, pin):
        """Returns the name of the net a pin belongs to.

        The name is one of the pins of the net; bus lines keep their
        ``BUS.x`` name. Two pins are connected exactly if their names match.
        """
        if pin not in self._parent:
            raise ValueError("unknown pin: " + pin)
        return self._find(pin)

    def pins(self):
        """Returns all pins known to the netlist, bus lines included."""
        return list(self._parent)

    def net_levels(self):
        """Returns ``{net name: level}`` for every net, as after the last ``settle``."""
        return self._levels()[0]

    def pin_levels(self):
        """Returns ``{pin: level}`` for every pin; cheaper than calling ``level`` per pin."""
        self._collect()
        level = self._net_level
        return {pin: level[net] for pin, net in self._pin_net.items()}

    def drivers(self):
        """Returns ``{net name: [(pin, level), ...]}`` for all nets that are actively driven.

        Outputs in high impedance are left out. A forced pin (see ``set``)
        appears with the pin name ``"stimulus"``.
        """
        result = {}
        for ref, unit in self.units.items():
            for pin, value in unit["out"].items():
                if value is not None and ref + "." + pin in self._parent:
                    result.setdefault(self._find(ref + "." + pin), []).append((ref + "." + pin, value))
        for net, value in self._stimulus.items():
            result.setdefault(net, []).append(("stimulus", value))
        return result

    def stimuli(self):
        """Returns the forced levels as ``{net name: level}``."""
        return dict(self._stimulus)

    def clear_stimuli(self):
        """Releases every pin that was forced to a level with ``set``. Call ``settle`` afterwards."""
        self._stimulus.clear()

    def snapshot(self):
        """Saves the inner state: state and last outputs of every unit plus the forced levels.

        Returns:
            An opaque object for ``restore``. It only fits a setup with the
            same boards and wires.
        """
        return {"units": {ref: (copy.deepcopy(unit["state"]), dict(unit["out"])) for ref, unit in self.units.items()},
                "stimulus": dict(self._stimulus)}

    def restore(self, snapshot):
        """Puts the setup back into a state saved with ``snapshot`` and lets it settle.

        Raises:
            Exception: The snapshot cannot be read. The setup is then unchanged.
        """
        # read everything first: a snapshot that is damaged halfway must not leave a mixture behind
        units = {ref: (copy.deepcopy(state), dict(out)) for ref, (state, out) in snapshot["units"].items()
                 if ref in self.units}
        stimulus = dict(snapshot["stimulus"])
        for net in stimulus:
            if net not in self._pin_net:
                raise ValueError("unknown pin: %s" % net)
        for ref, (state, out) in units.items():
            self.units[ref]["state"], self.units[ref]["out"] = state, out
        self._stimulus = stimulus
        self.settle()

    def level(self, pin):
        """Returns the current level (0 or 1) of the net a pin belongs to."""
        if pin not in self._parent:
            raise ValueError("unknown pin: " + pin)
        self._collect()
        return self._net_level[self._pin_net[pin]]

    def read(self, target):
        """Reads a display, a level or a number.

        Args:
            target: ``"H.L0"`` (unit: its display value or source state),
                ``"Z.Z1.Q0"`` (pin: level) or ``"BUS.B[0:7]"`` (vector: number,
                first pin is the lowest bit).
        """
        if target in self.units:
            state = self.units[target]["state"]
            return state.get("display", state.get("Y", 0))
        pins = expand(target)
        if len(pins) == 1:
            return self.level(target)
        return sum(self.level(pin) << k for k, pin in enumerate(pins))

    def set(self, target, value):
        """Changes a source or forces a pin to a level.

        Args:
            target: A unit (switch, button, clock, sensor, rotary encoder,
                or the measured value of a DAC comparator), a pin, or a
                pin vector that takes a number.
            value: 0 or 1, a number for vectors, or None to release a forced pin.
        """
        if target in self.units:
            unit = self.units[target]
            unit["state"]["input" if unit["model"] == "DAC_COMPARATOR" else "Y"] = value
            return
        pins = expand(target)
        for k, pin in enumerate(pins):
            bit = value if len(pins) == 1 or value is None else (value >> k) & 1
            ref, _, name = pin.rpartition(".")
            if ref in self.units and self.units[ref]["model"] == "BRIDGE" and name.startswith("D"):
                self.units[ref]["state"][name] = bit       # outputs of the microcontroller
                continue
            if pin not in self._parent:
                raise ValueError("unknown pin: " + pin)
            if bit is None:
                self._stimulus.pop(self._find(pin), None)
            else:
                self._stimulus[self._find(pin)] = bit

    def clock(self, source, count=1):
        """Gives ``count`` full clock periods at the clock source ``source`` (high, settle, low, settle)."""
        for _ in range(count):
            self.set(source, 1)
            self.settle()
            self.set(source, 0)
            self.settle()

    def wait(self, count=1):
        """Lets time pass: oscillators toggle and monostables run down, ``count`` time steps."""
        for _ in range(count):
            for unit in self.units.values():
                if unit["model"] == "OSCILLATOR":
                    unit["state"]["Y"] = 1 - unit["state"].get("Y", 0)
                if unit["model"] == "MONOSTABLE" and unit["state"].get("remaining", 0) > 0:
                    unit["state"]["remaining"] -= 1
            self.settle()

    def run(self, show=False):
        """Executes the steps of the setup and checks their expectations.

        Args:
            show: Print every checked value and step text, not only failures.

        Returns:
            A list of failures ``(step number, target, actual, expected)``;
            empty if everything matched. Unexpected conflicts and
            oscillation count as failures.
        """
        failures = []
        default_source = self.default_clock()
        for index, step in enumerate(self.description.get("steps", []), 1):
            # actions, always in this order when a step combines several
            if "set" in step:
                for target, value in step["set"].items():
                    self.set(target, value)
                self.settle()
            if "press" in step:
                self.set(step["press"], 1)
                self.settle()
                self.set(step["press"], 0)
                self.settle()
            if "clock" in step:
                self.clock(step.get("source", default_source), step["clock"])
            if "wait" in step:
                self.wait(step["wait"])
            # expectations
            for target, expected in step.get("expect", {}).items():
                actual = bool(self.conflicts) if target == "conflict" else self.read(target)
                ok = actual == expected
                if show or not ok:
                    print("   step %d: %s = %s%s" % (index, target, actual, "" if ok else "   EXPECTED %s" % expected))
                if not ok:
                    failures.append((index, target, actual, expected))
            if self.oscillating:
                failures.append((index, "oscillating", True, False))
            if self.conflicts and "conflict" not in step.get("expect", {}):
                failures.append((index, "conflict: " + "; ".join(sorted(self.conflicts)), True, False))
            if show and step.get("text"):
                print("   step %d: %s" % (index, step["text"]))
        return failures


def main(argv=None):
    """Command line: runs the given setups (default: all in setups/) including their programs.

    Returns:
        The process exit code: 0 if every setup passed, 1 otherwise.
    """
    argv = sys.argv[1:] if argv is None else argv
    show = "-v" in argv
    logging.basicConfig(level=logging.DEBUG if "--debug" in argv else logging.INFO,
                        format="%(levelname)s %(name)s: %(message)s")
    patterns = [arg for arg in argv if arg not in ("-v", "--debug")]
    files = [name for pattern in patterns for name in sorted(glob.glob(pattern))]
    files = files or sorted(glob.glob(os.path.join(HERE, "setups", "*.json")))
    failed = 0
    for path in files:
        with open(path, encoding="utf8") as handle:
            description = json.load(handle)
        # the setup itself first, then once per program with its own memory contents
        for program in [None] + description.get("programs", []):
            failures = Setup(description, program=program).run(show)
            name = os.path.basename(path) + (' · program "%s"' % program["name"] if program else "")
            steps = (program or description).get("steps", description.get("steps", []))
            print("%-7s %s  (%d steps)" % ("FAILED" if failures else "ok", name, len(steps)))
            for index, target, actual, expected in failures:
                print("        step %d: %s is %s, expected %s" % (index, target, actual, expected))
            failed += bool(failures)
    log.info("%d of %d setups failed", failed, len(files)) if failed else log.debug("all setups passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
