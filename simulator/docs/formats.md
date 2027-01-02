# Data formats

All formats are JSON with English field names. `format-names.json` in this folder lists every name together
with the German name used by early development versions; `tools/convert_catalog.py` converts old files.

## Pins and vectors

A pin is written `board.unit.pin`, for example `H.S0.Y`: board reference, unit reference, pin name. Bus lines
are `BUS.CLK`, `BUS.NCLK`, `BUS.RESET`, `BUS.B0` to `BUS.B7` and `BUS.X0` to `BUS.X2`. A range in brackets
stands for several pins: `Z.Z1.Q[0:3]` is Q0, Q1, Q2, Q3, and `BUS.B[0:7]` the eight data lines. A range covers at most 64 pins. Active-low
pins start with `n` (`nCLR`) and are shown with a negation sign.

## Module definition

One file per module in `content/catalog/definitions/`.

| Field | Meaning |
|---|---|
| `id`, `name` | identifier (`mainboard`, `mini`, `M01` ...) and visible name |
| `level` | `basic`, `simple`, `intermediate` or `advanced` |
| `purpose`, `note`, `simulation` | texts shown in the module information |
| `groups` | list of groups, each with `title`, optional `chip` and `note`, and `units` |
| `bus` | fixed connections to the bus: unit pin (or range) to bus line (or range), e.g. `"RA.D[0:7]": "B[0:7]"` |
| `nets` | fixed connections inside the module |
| `wires` | wires that are plugged when the board is put on the bench, without the name of the board; they can be pulled out |
| `strip` | `false`: the board has no bus strip |

A group of a board built with the Creator also has `at`, its place as `[column, row]` in steps of 24 units, and the board
has the `level` `own` and an `id` of the form `own_` and 4 to 16 small letters or digits. Without `at` Nandyard
arranges the groups in columns.

A unit has `ref`, `model` (the simulation model, e.g. `NAND`, `74161`, `RAM`, `SWITCH`, `LED`), `inputs`
(pin to idle level), `outputs`, optional `io` (bidirectional pins), `internal`, `labels` (display names of
pins), `params` (settings such as memory `contents`) and `count` (the unit is repeated and numbered).

## Finished boards

`content/panels/<module>.json` describes how a finished board is drawn: `w` and `h`, framed `blocks`, `units`
with the place of every part (`x`, `y`; `w`, `h` for chips; `dx` or `xs` and `color` for rows of lamps; `text`,
`on`, `off` for switches, `dip` for levers of a DIP switch), `chips` and `texts` without a function, and the
tracks of the data `bus`. The build adds it to the module as `panel`. Units without a place are simulated but
not drawn. Displays take `active_low` (pins whose lamp lights at 0) and `sign` (pin that switches to two's
complement) in `params`.

## Setup

A setup describes a circuit: the examples in `content/catalog/setups/`, and the core of every export file.

| Field | Meaning |
|---|---|
| `name`, `title`, `folder` | identifier, visible title, folder in the list of examples (`A/B` for nesting) |
| `boards` | list of `{ "ref": "H", "module": "mainboard" }` |
| `wires` | list of rows; each row lists pins (or ranges) that are connected to each other |
| `modules` | boards of the user that the setup needs, as module definitions. They are checked when a link or file is read |
| `params` | settings per unit: `{ "S.ROM": { "contents": [...] } }` |
| `clock` | the clock unit used by test steps; default is `H.CLK`, or the first clock on the bench if there is no main board |
| `steps` | test steps, see below |
| `checkpoints` | numbers of the steps (from 1) whose resulting states are offered as savepoints |
| `target` | truth table the circuit is meant to have: `inputs` (switches and buttons), `outputs` (LED pins) and `rows`, the output levels for every input combination counted up, first input as the highest bit |
| `solution` | only in the link of a shared exercise: the wires of the solution, written like `wires`. The hints compare the bench with it |
| `layout` | arrangement of the boards as rows of board references from top to bottom, `null` for an empty place; without it Nandyard arranges the boards itself. With three columns the bus runs straight between the first and the last one |
| `cables` | `hanging` or `angled`: how the cables run when this circuit is opened; without it they run as the reader has chosen |
| `programs` | list of `{ name, text, params, steps }`: alternative memory contents with their own steps |
| `sources` | list of `{ text, url }` |
| `description`, `author`, `listed`, `code` | only in the user library (`content/library/`): what the circuit is about, who made it, `false` to leave it out of the menu, and its fixed code |
| `timing` | optional own rows and sequence for `tools/timing.py`: `{ signals, steps }` |

### Test step

A step performs its actions in a fixed order and then compares.

| Field | Meaning |
|---|---|
| `set` | unit or pin to value: `{ "H.S0": 1 }`; `null` releases a forced pin |
| `press` | a button that is pressed and released |
| `clock` | number of clock pulses; `source` names another clock unit |
| `wait` | time steps for oscillators and monostables |
| `expect` | target to expected value: a display (`"H.Z": 9`), an LED, a pin, a range read as a number, or `"conflict": true` |
| `text` | explanation shown with the step |

## Export file

The format names begin with `bitbench`, the name of the application during development. They stay as they are, so that
files can be read by every version.

An export is a setup with `"format": "bitbench"`, `"version": 2` and two additions:

- `editor`: `positions` (board to x, y), `wires` (`boards`, `color` and optionally `via` of each wire), `disabledWires`
  (`index`, `boards`, `pins`, `color`), `inputs` (switch positions), `keys` (key of each input, see below), `view`, `timing` (recorded pins),
  `timingHidden`, `timingOpen`.
  `via` is the list of support points `[x, y]` in units of the bench; without it Nandyard lays the cable.
  `keys` maps an input to its key: `{ "H.S0": "1", "H.T1": "Shift+1", "H.S1": "" }`. An input is a unit. A key is
  one character, in lower case, or `Shift+` and a letter or digit; an empty text means no key. Inputs that are missing
  get a free key, and so do those whose key has a fixed meaning.
- `breadboard`: arrangement of the breadboards: `across` (number side by side), `order` (board numbers from 0,
  row by row) and `via` (support points of single wires relative to the board of their first hole; the key is
  `<from>><to>` as in the wiring list). Setups of the catalog may carry it as well.
- `savepoints`: list of saved states:

| Field | Meaning |
|---|---|
| `name` | name given by the user |
| `id` | reference ID, twelve characters |
| `data` | snapshot of the engine as JSON text |
| `program` | index of the chosen program, if any |
| `off` | wires that were disabled, as pairs of pins |
| `step` | number of test steps that had been run |
| `actions` | what was done after them; missing if the circuit was rewired on the way |

An action is a test step without `text` and `expect`, or has one of the fields `half` (number of half clock
periods), `restart` (memory elements forget their state) and `off` (from here on exactly these wires are
disabled). Files are named `<setup>_<date>_<time>.json`, so an export never replaces an older one.

A link to a state carries the same data with `atSavepoint: true`: the bench opens at its savepoint.

## Reference IDs

`K7M2-Q9XD` names the starting point of an example, `K7M2-Q9XD-HJKL` a state of it. `content/states.json`
maps every example to the list of its states, one per line:

| Field | Meaning |
|---|---|
| `id` | the last four characters |
| `program` | index of the program; missing for the setup itself |
| `step`, `print` | state after this test step, with a fingerprint of the steps up to it |
| `after`, `actions`, `text` | named state: first run this many test steps, then the actions |

`tools/make_states.py` assigns the IDs, moves them along when steps are inserted before them, and refuses to
drop one. `--add FILE.json` takes over the saved states of an exported bench with the IDs they already have,
`--list [EXAMPLE]` prints all IDs with their texts, `--check` runs as part of `make test`.

The ID of a state that a user saves is computed from its contents: the code of the example, or a hash of a
circuit of one's own, followed by a hash of program, disabled wires and run.

Version 1 files (German field names) are converted when they are read.

## Timing data

Written by `tools/timing.py` and by *File → Timing diagram as data*: `"format": "bitbench-timing"`,
`"version": 2`.

| Field | Meaning |
|---|---|
| `example`, `code`, `title` | identity of the setup |
| `recorded` | `true` if the data was recorded in the browser instead of played from steps |
| `signals` | rows top to bottom: `name`, `source` (pin, unit or range), `role` (`clock`, `input`, `output`, `internal`), optional `kind: "number"`, `values` |
| `sections` | `step`, `from` (inclusive), `to` (exclusive), `passed` (or `null`), optional `text`, `shortened` |
| `connections` | wires as `from` and `to`, each with `pin`, `board`, `unit`, `label`, `group`, `model` |

`values` is a string with one character per time unit (`0`, `1`, `Z` not driven, `X` undefined), or a list
of numbers for `kind: "number"`.

## Catalog API

Static files under `/api/v1/`, built by `tools/build_data.py`:

| Path | Content |
|---|---|
| `index.json` | `api`, `languages`, number of `modules` and `examples` |
| `<lang>/modules.json` | list with `id`, `name`, `level`, `purpose` |
| `<lang>/modules/<id>.json` | one module definition |
| `<lang>/examples.json` | list with `id`, `title`, `folder`, `steps` (count), `code`, `sources` |
| `<lang>/examples/<id>.json` | one setup, with its `code` and `states` |
| `codes.json` | code to example |
| `parts.json` | chip library for the breadboard view |

## Chip library

`content/parts/chips.json` maps a chip type to its package: `pins`, `implements` (the simulation model),
`units` (pin numbers per gate or function), `fixed` (supply and tied pins) and `unverified` for pinouts that
still need a second source.
