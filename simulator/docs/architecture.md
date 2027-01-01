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
3. Meanwhile the bench can be operated. `send()` in `bench.ts` keeps the commands, and switches and buttons show the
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
| `bench.ts` | the bench: data, drawing, pointer handling, wires, undo, import and export, link, engine messages |
| `layout.ts` | arrangement of a board derived from its module definition |
| `route.ts` | router for right-angled cables: cheapest way (A*) on a grid of lanes, around parts and other cables |
| `lanes.ts`, `bb/courses.ts` | where the lanes lie on the bench and on the breadboards |
| `cables.ts` | changing the course of a cable by hand |
| `panes.ts` | docks and tabs |
| `tests.ts` | test steps and savepoints |
| `states.ts` | reference IDs: follows the run, finds, opens and saves states |
| `timing.ts` | timing diagram |
| `wires.ts` | wire list |
| `breadboard.ts`, `bb/plan.ts`, `bb/svg.ts`, `bb/netlist.ts` | breadboard view: planner, drawing and netlist export |
| `bb/wokwi.ts`, `bb/wokwi-chips.ts`, `zip.ts` | export for the Wokwi simulator: build, chips as C programs, archive |
| `arrange.ts` | automatic arrangement of the boards |
| `ribbon.ts` | tabs of the toolbar |
| `formula.ts`, `synth.ts` | circuit from formulas (parser and choice of gates) and the fault hunt |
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

`bb/plan.ts`, `bb/svg.ts`, `bb/netlist.ts`, `bb/wokwi.ts`, `bb/wokwi-chips.ts`, `zip.ts`, `bb/courses.ts`, `route.ts`, `lanes.ts`, `cables.ts`, `layout.ts`, `arrange.ts`, `names.ts`, `packing.ts`, `logic.ts`, `synth.ts`, `solution.ts`, `bench-keys.ts`, `input-keys.ts`, `print/bench.ts` and `legacy.ts` use no browser API. The tools in `tools/` run them
with Node to produce drawings without a browser.

## Engine protocol

The main thread sends commands to the worker and receives messages. A command that waits for its answer
carries a sequence number (`seq`), which the answer repeats. `modules` and `logLevel` have no answer.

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

Messages: `ready`, `state` (levels per pin, unit displays, conflicts, oscillation, bus activity, optionally
net numbers and step results), `verified`, `snapshot`, `error`.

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
| `tools/check_locales.py --strict` | every language file has every key and placeholder |
| `tests/e2e.mjs` | the application in Chrome: wiring by touch, examples, files of old versions, panes, languages, bus display, savepoints, logging |
| `tests/pages.mjs` | the finished site as GitHub Pages serves it: under a path, without headers, short addresses, then all of `e2e.mjs` |
