# Architecture

Nandyard is a static web application. The server delivers files; everything else happens in the browser.

    browser
      main thread   src/*.ts        interface: bench, panes, dialogs, timing diagram, breadboard view
      web worker    src/worker.ts   Pyodide (Python as WebAssembly)
                      public/py/sim_live.py    session: one bench, commands in, state out
                      modsim.py                the reference simulator of the module catalog
    server
      nginx         static files, catalog API as prebuilt JSON, short addresses of examples

## Why Python in the browser

The module catalog comes with a reference simulator, `modsim.py`, that defines how every module behaves and
is tested against all examples. Running that same file in the browser means the application can never
disagree with the reference. Pyodide makes this possible at the cost of a few megabytes that are loaded once
and cached.

## Start

The page does not wait for these megabytes:

1. Texts, catalog and bench are loaded and drawn. Until then the worker of the engine requests nothing.
2. The first message, usually the module definitions, makes the worker load Pyodide. `fetchAhead()` in `worker.ts`
   requests all its files at once; Pyodide itself would ask for them one after the other.
3. Meanwhile the bench can be operated. `Engine` in `engine.ts` keeps the commands, and switches and buttons show the
   position they will have. With `ready` the commands go to the engine in their order.

`tools/prepare_pyodide.mjs` makes the standard library of Python smaller: it runs the engine with a few examples,
notes the modules in use and writes only those, compiled and without docstrings and line numbers. An error message of
Python therefore names the function but no line. If the engine imports another module of the standard library, run
`make pyodide` again; `tests/pyodide.test.mjs` tells whether one is missing. The folder below `public/pyodide` carries
a checksum of the library in its name, which `vite.config.ts` passes to the worker.

## Main thread

| File | Task |
|---|---|
| `main.ts` | start-up, toolbar, clock timer, the global `nandyard` object for tests and tools |
| `bench.ts` | the bench as the other files see it; its parts are in `bench/`, see below |
| `setup.ts` | from a setup to a bench and back, checks of data from outside, what travels in a link |
| `link.ts`, `history.ts` | a setup as part of an address; undo and redo |
| `engine.ts`, `calls.ts` | connection to the engine: every question gets its own answer |
| `marks.ts` | flags of drawn elements, touched only when they change |
| `layout.ts` | arrangement of a board derived from its module definition |
| `route.ts` | router for right-angled cables: cheapest way (A*) on a grid of lanes, around parts and other cables |
| `lanes.ts`, `bb/courses.ts` | where the lanes lie on the bench and on the breadboards |
| `cables.ts` | changing the course of a cable by hand |
| `panes.ts`, `tabs.ts` | docks and tabs; rows of tabs by keyboard |
| `creator.ts`, `own.ts` | Nandyard Creator: pane and kept boards; checks, parts, grid and places of own boards |
| `library.ts`, `entry.ts` | submitting to the user library: dialog; the entry and the address at GitHub |
| `tests.ts`, `record.ts` | test steps and savepoints; what was done on the bench as test steps |
| `states.ts` | reference IDs: follows the run, finds, opens and saves states |
| `timing.ts` | timing diagram |
| `wires.ts` | wire list |
| `breadboard.ts`, `bb/plan.ts`, `bb/svg.ts`, `bb/netlist.ts` | breadboard view: planner, drawing and netlist export |
| `bb/wokwi.ts`, `bb/wokwi-chips.ts`, `zip.ts` | export for the Wokwi simulator: build, chips as C programs, archive |
| `arrange.ts` | automatic arrangement of the boards |
| `ribbon.ts` | tabs of the toolbar |
| `formula.ts`, `synth.ts`, `blocks.ts` | circuit from formulas: dialog and fault hunt; parser, widths and names; adders, comparators, multiplexers and registers of free chips or gates |
| `truth.ts`, `logic.ts` | truth table pane; shortest formulas (Quine-McCluskey) |
| `print/bench.ts`, `vector.ts` | print drawing and SVG export |
| `dialogs.ts` | lists, module information, settings, help |
| `api.ts` | catalog API with caching |
| `i18n.ts`, `flags.ts` | languages |
| `shortcuts.ts`, `bench-keys.ts` | keyboard: one table of keys drives the page, the tooltips and the help |
| `tips.ts`, `bench-tips.ts` | tooltips; what they say about pins, wires and parts |
| `input-keys.ts`, `keys.ts` | keys of the inputs: first choice for a setup; dialog to change them |
| `hint.ts`, `solution.ts` | hints for exercises; comparison of the wiring with the solution |
| `help.ts` | entry of the help page `help.html` |
| `names.ts` | pin names with ranges, limits for setups from links and files |
| `packing.ts` | packing and unpacking of links with an upper limit, hash for identifiers |
| `legacy.ts` | conversion of files from early development versions with German names |
| `log.ts` | loggers |

The bench is drawn as one SVG with layers for bus cables, boards, wires and pins. A change to the circuit
redraws it; a new state from the engine only toggles classes and updates the few elements that show values,
so that a running clock stays cheap.

The parts of the bench in `bench/`:

| File | Task |
|---|---|
| `state.ts` | the circuit, view, selection and last engine state; the callbacks for the other parts of the program |
| `connection.ts`, `circuit.ts` | the engine of this page; the circuit on its way there and the answers on their way to the picture |
| `modules.ts` | module definitions and their layouts |
| `boards.ts`, `courses.ts`, `wiring.ts` | drawing of boards and units; where cables run; drawing of wires and bus cable |
| `levels.ts`, `draw.ts` | the state in the picture and in the status line; the whole bench |
| `view.ts`, `placing.ts` | pan and zoom; places for the boards |
| `inputs.ts`, `operating.ts`, `pointer.ts` | keys and values of the inputs; switches and buttons; mouse and finger |
| `editing.ts` | changes: boards, wires, hints, keys |
| `loading.ts`, `storage.ts` | setups, files, links and undo; the storage of the browser |

`bb/plan.ts`, `bb/svg.ts`, `bb/netlist.ts`, `bb/wokwi.ts`, `bb/wokwi-chips.ts`, `zip.ts`, `bb/courses.ts`, `route.ts`, `lanes.ts`, `cables.ts`, `layout.ts`, `arrange.ts`, `names.ts`, `packing.ts`, `setup.ts`, `link.ts`, `history.ts`, `engine.ts`, `calls.ts`, `marks.ts`, `logic.ts`, `synth.ts`, `solution.ts`, `bench-keys.ts`, `input-keys.ts`, `own.ts`, `entry.ts`, `record.ts`, `print/bench.ts` and `legacy.ts` use no browser API. The tools in `tools/` run them
with Node to produce drawings without a browser.

## Engine protocol

The main thread sends commands to the worker. Every command carries a sequence number (`seq`) and is answered once, with a
message that repeats the number. Whoever asks with `ask()` gets the answer to this question and to no other; an `error`
rejects it. Only two messages come without a number: `ready`, and `error` if the engine could not start.

| Command | Effect |
|---|---|
| `modules` | module definitions for the engine |
| `load` | build the circuit; the state of parts that still exist is kept |
| `clear` | forget the circuit and its state |
| `set`, `inputs` | operate switches, buttons and bridge pins |
| `clock`, `wait` | half a clock period; one time step |
| `restart` | all chips forget their state |
| `step`, `steps` | run one test step or recorded action, or several in a row |
| `verify` | run all test steps on a fresh copy |
| `snapshot`, `restore` | save and restore the inner state |
| `logLevel` | level of the Python loggers |

Messages: `ready`, `state` (levels per pin, unit displays, conflicts as lists of pins, oscillation, bus activity, optionally
net numbers and step results), `verified`, `snapshot`, `done` (to `modules` and `logLevel`), `error`. The state travels as
the JSON text that Python has written (`json`), so that it is read once, by the page.

The session layer `sim_live.py` only uses the public interface of `modsim.Setup`.

## Build and delivery

`tools/build_data.py` turns `content/catalog` and the translations in `content/i18n` into the catalog API and
copies the engine. Vite compiles the frontend. The container image is built in two stages: Node and Python
build and test everything, then nginx (unprivileged, read-only file system) serves the result with a strict
Content Security Policy. The page loads nothing from other hosts.

## Tests

| Test | Covers |
|---|---|
| `python3 content/catalog/modsim.py` | the simulator against every example |
| `tests/test_sim_live.py` | session layer, savepoints, limits, timing tool |
| `tests/breadboard.test.mjs` | breadboard planner and print drawing for every example |
| `tests/untrusted.test.mjs` | limits for names, sizes and packed data that come from links and files |
| `tests/setup.test.mjs` | every example from setup to bench and back, data from outside, links, undo and redo |
| `tests/own.test.mjs` | own boards: checks, places, parts; recorded steps; the form of every entry in the user library |
| `tests/calls.test.mjs`, `tests/engine.test.mjs` | questions and answers by number; start, order, errors and loss of the engine |
| `tests/page.test.mjs` | tabs by keyboard, flags that are touched only when they change |
| `tools/check_locales.py --strict` | every language file has every key and placeholder |
| `tests/e2e.mjs` | the application in Chrome: wiring by touch, examples, files of old versions, panes, languages, bus display, savepoints, logging |
| `tests/pages.mjs` | the finished site as GitHub Pages serves it: under a path, without headers, short addresses, then all of `e2e.mjs` |
