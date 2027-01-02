# Nandyard

Nandyard is a digital logic workbench that runs in the browser. Put a main board and plug-in modules on a
virtual bench, connect them with jumper wires and the shared bus cable, and watch the circuit work: gates,
flip-flops, counters, shift registers, adders. Then build the same circuit on real breadboards from the plan
that Nandyard draws for it.

The simulation runs entirely in the browser. The server only delivers static files, so one small container
serves any number of users, and nothing a user builds ever leaves their device.

Nandyard is free software for learning and teaching. Schools, universities and clubs may use, copy, change and
host it without asking; see [Licence](#licence).

## Features

- Mini boards, small circuits that are wired already: a counter to 7 on two boards (it greets the first visit), counter to 3,
  two-way switch, full adder, memory for one bit, running light and counter to 9
- Nandyard Creator: boards of your own out of switches, clock, LEDs, digits, bus and chips, placed on a grid, with their
  wires in exports and links
- A user library for circuits that others have built, with test steps recorded on the bench
- The main board with switches, buttons, clock, gates, flip-flops and displays, and nine modules: NAND and NOR,
  basic gates, gates with many inputs, flip-flops, switches and displays, counters, decoders and multiplexers,
  shift registers, adding and comparing
- Thirteen examples to start with, each with test steps that verify the circuit: seven with mini boards, equality checker,
  NAND with eight inputs, 4-bit register, majority circuit, counter from 00 to 99, electronic dice
- Breadboard view: the same circuit as a build of individual chips on breadboards, with parts list and
  wiring list, as PDF through the print dialog, as SVG, as a netlist in the KiCad format, and as a project
  for the Wokwi simulator
- Truth table of any circuit of switches and LEDs, with a shortest formula and a Karnaugh map for every
  output and CSV export; a truth table can be set as the target of an exercise and shared as a link
- Circuits wired automatically from formulas, out of gates, adders, comparators, multiplexers and registers, and a fault hunt with a hidden broken wire
- Boards can be hidden and keep working; examples that do not use the mainboard open without showing it
- Boards can be dragged freely and arranged automatically
- Wires that can be disabled without removing them, and a wire list of all connections
- Panes for timing diagram, test steps, wire list and breadboard view: resizable tabs beside and below the
  bench
- A fixed 8-character code for every example, for short addresses, and an exercise mode that
  opens an example without its wires and gives hints for the next step
- Play button in the top bar, keyboard operation, tooltips and a help page; every switch and push button has a key, which
  can be changed
- Bench and timing diagram as vector graphics, also in a light version for print
- Timing diagram for any inputs, outputs and pins, with reordering and hidden signals, as vector graphic
  and as data
- Clock from 0.25 Hz to 50 Hz, single step, reset
- Undo and redo, export and import as a JSON file, sharing a whole bench as a link
- Savepoints: every example offers the states after its important steps at one tap, and any state of the
  circuit can be saved and restored
- Bus display: the cable between the boards shows the level of every bus line
- Bus conflicts and oscillating circuits are detected and shown
- 20 interface languages, selected from the browser language and switchable by flag
- Works with mouse and touch, on desktop and tablet

## Documentation

- [User guide](docs/user-guide.md): the bench, wiring, the bus, test steps and savepoints, timing diagram,
  breadboard view, files and sharing
- [Data formats](docs/formats.md): module definitions, setups, test steps, export files, timing data, the
  catalog API
- [Architecture](docs/architecture.md): how the parts work together, the engine protocol, build and tests

## Quick start

Podman or Docker is all you need. The image builds everything it needs itself.

    make build
    make run

Then open `http://127.0.0.1:8080/`. `make run HOST=0.0.0.0` makes it reachable for the whole network. With Docker Compose or `podman compose`:

    podman compose up -d --build

`deploy/nandyard.container` is a Quadlet unit for running the container under systemd.

The container runs nginx as an unprivileged user with a read-only file system and listens on port 8080.
`/healthz` answers `ok` for health checks.

## GitHub Pages and other static hosts

Nandyard needs no server of its own. `make pyodide build-web` puts the whole application into `dist/`, about
15 MB, and any host for static files can serve it under any path.

`.github/workflows/pages.yml` in the folder above publishes it under `/app/` of the website. On GitHub Pages only the
`404.html` at the root of a site counts. That of the website takes care of the short addresses of examples;
`public/404.html` does the same where the application is a site of its own.

GitHub Pages sends no headers of its own choosing. The page therefore carries its Content Security Policy itself;
only the protection against being embedded in foreign pages (`frame-ancestors`) needs a server such as the
container.

### Build settings

| Variable | Meaning |
|---|---|
| `VITE_SOURCE_URL` | address of the source code, linked in the help. If you host a changed version, the licence obliges you to offer its source code: set this |
| `VITE_LEGAL_URL` | legal notice and privacy policy of whoever hosts the instance, linked in the help |

They work for `make build-web` and `make build`. The GitHub workflow sets both.

## How it works

| Part | Technology |
|---|---|
| Frontend | TypeScript, SVG, built with Vite, no UI framework |
| Simulation | the reference simulator `modsim.py` running on Pyodide in a Web Worker |
| Catalog | static JSON API under `/api/v1/`, generated at build time |
| Delivery | nginx (unprivileged) in a container, strict Content Security Policy |

### Catalog API

Modules and examples are not part of the application bundle. The frontend loads them on demand.

    /api/v1/index.json                      languages with catalog texts, number of modules and examples
    /api/v1/<lang>/modules.json             list of modules
    /api/v1/<lang>/modules/<id>.json        one module
    /api/v1/<lang>/examples.json            list of examples with folder, number of steps and sources
    /api/v1/<lang>/examples/<id>.json       one example

### Languages

Interface texts live in `public/locales/<code>.json`, one file per language with the same keys everywhere,
and are loaded when a language is selected. English is the fallback. Placeholders are written `{0}`, `{1}`.

Available: German, English, French, Spanish, Italian, Portuguese, Dutch, Polish, Swedish, Danish, Norwegian,
Finnish, Czech, Hungarian, Romanian, Greek, Ukrainian, Turkish, Arabic and Chinese.

Catalog texts (module descriptions, example titles and test steps) are written in German in
`content/catalog` and translated in `content/i18n/<lang>.json`, keyed by the source text. They are available
in German, English, French and Spanish. Other interface languages show the catalog in English.

To add an interface language, copy `public/locales/en.json`, translate the values, add the language to
`LANGUAGES` in `src/i18n.ts` and a flag to `src/flags.ts`. `make locales` checks every file for missing keys
and placeholders.

## Development

Requirements: Node.js 22 or newer and Python 3.

    npm ci
    make pyodide     # once, and after an update: fetch and prepare Pyodide
    make dev         # development server on http://localhost:8090/

| Command | Purpose |
|---|---|
| `make data` | build the catalog API and the engine from `content/catalog` |
| `make test` | engine tests, session tests, locale check, type check, ESLint (`make lint`) |
| `make build-web` | type check and production build into `dist/` |
| `make e2e` | browser test against a running instance (needs Chrome) |
| `make pages-test` | browser test of `dist/` as GitHub Pages serves it (needs Chrome) |

### Layout

    src/              frontend (TypeScript)
    public/locales/   interface texts, one file per language
    public/py/        session layer between the worker and the simulator
    content/catalog/  module definitions, examples and the reference simulator
    content/library/  circuits contributed by users
    content/i18n/     translations of the catalog texts
    src/bb/           breadboard planner and drawing, usable without a browser
    src/print/        print drawing of the bench, usable without a browser
    content/parts/    chip library: packages and pin assignments
    content/codes.json  fixed code of every example
    content/states.json fixed IDs of their states
    content/timing.json own rows and sequence of the timing diagram for examples that need them
    tools/            build_data.py (catalog API), check_locales.py, make_codes.py, make_states.py, make_chips.py,
                      export-svg.mjs, bench-svg.mjs, breadboard-svg.mjs, wokwi-project.mjs, timing.py,
                      convert_catalog.py
    docs/             user guide, data formats, architecture; format-names.json lists all field names
    tests/            test_engine.py (engine), test_sim_live.py (engine session), breadboard.test.mjs (planner),
                      wokwi.test.mjs and test_wokwi_chips.py (export for Wokwi),
                      untrusted.test.mjs (limits for links), legacy.test.mjs (files of early versions),
                      hint.test.mjs (hints for exercises), own.test.mjs (own boards, library), e2e.mjs (browser),
                      pages.mjs (browser, as on GitHub Pages)
    deploy/           Quadlet unit

## Example codes

Every example has a fixed code of eight characters, drawn from an alphabet without the easily confused
characters 0, O, 1, I and L, and written in two groups of four: `K7M2-Q9XD`. A code never changes once
assigned. `tools/make_codes.py` assigns codes to new examples and keeps them in `content/codes.json`.

| Address | Opens |
|---|---|
| `/K7M2-Q9XD` or `/#K7M2-Q9XD` | the example |
| `/K7M2-Q9XD-HJKL` or `/#K7M2-Q9XD-HJKL` | the example in a certain state |
| `/K7M2-Q9XD/task` or `/#K7M2-Q9XD/task` | the example as an exercise, without its wires |

Four more characters name a state: the point after a test step, or a run with switches, clock pulses and
disabled wires. `tools/make_states.py` keeps these IDs in `content/states.json`; see `docs/formats.md`.

Codes are read without regard to case, with or without hyphens. The catalog API lists them in
`codes.json`.

## Breadboard view

The breadboard view translates the boards that are actually wired into individual chips: gates are packed
into 74HC packages, switches, buttons, LEDs and the clock get their discrete parts and resistors, unused
gate inputs are tied to ground. Disabled wires are left out. The pin assignments come from
`content/parts/chips.json`; entries marked `unverified` have not yet been checked against a second source
and are named in the view. The PDF is produced by the print dialog of the browser, so it works in every
language and script.

**Netlist** saves the same build as a netlist in the KiCad format (`.net`): every chip and discrete part with
a footprint of the KiCad standard library where one clearly fits, and every net with its pins. Supply nets
are called `VCC` and `GND`. KiCad reads the file in the board editor (File, Import, Netlist); other
electronics programs read the format as well.

**Wokwi** saves the build as a project for the simulator [Wokwi](https://wokwi.com), as a ZIP file with the
breadboards (`diagram.json`), a description and a C program for every type of chip, and a `README.txt` that tells
how to open it. Wokwi has no 74HC chips of its own, so each comes as a custom chip and is drawn there as a small
green board. A hex display of an own board is a chip with a screen and stands beside the breadboards. A part that Wokwi
cannot show is left out and named. The clock generator runs at a speed that is set on its chip; its resistors and capacitors have no effect.
`tools/wokwi-project.mjs` makes the same files on the command line. `tests/test_wokwi_chips.py` compiles the C
programs and compares them with the engine; it needs a C compiler and skips itself without one.

## Vector graphics

The tab *View* offers the bench and the timing diagram as standalone SVG files, as on screen or for print. The
print drawing of the bench is drawn for paper: inputs are open circles, outputs filled circles, bus pins
diamonds, and wires differ in dash pattern as well as colour. The files carry no filters and no embedded HTML, and text stays text.

    # bench, timing diagram and breadboard of several setups, with a headless browser
    node tools/export-svg.mjs --url http://127.0.0.1:8080/ --out figures/ --light --used --step 3 K7M2-Q9XD setup.json

    # print drawing of the bench without a browser, deterministic; --used keeps only the groups that carry a wire,
    # --used=units only the units
    node --experimental-strip-types tools/bench-svg.mjs --used --state '{"H.L0":1}' setup.json bench.svg

    # the same with right-angled wires in tracks of their own, for circuits with many wires to one place
    # --labels names bus lines such as clock and reset at the pin instead of drawing them
    node --experimental-strip-types tools/bench-svg.mjs --used=units --wires=ortho --labels=CLK,RESET setup.json bench.svg

    # timing data and the list of connections as JSON, format "bitbench-timing" (described in the tool)
    python3 tools/timing.py setup.json -o setup.timing.json

    # breadboard drawing only, without a browser, deterministic
    node --experimental-strip-types tools/breadboard-svg.mjs setup.json breadboard.svg

## File format

An exported bench is a JSON file with the boards, their positions, the wires, switch positions, component
settings such as ROM contents, the test steps and the timing diagram. Files can be imported again in any
Nandyard instance. A shared link carries the same data compressed in the URL fragment, which is never sent
to the server.

A setup may name its `checkpoints`: the numbers of the test steps whose resulting states are offered as
savepoints. Without the field, the steps that carry an explanation are offered. States saved by the user are
stored as `savepoints` (name, engine snapshot, number of steps run) and only fit the same boards and wires.

All field names are English: a setup has `boards`, `wires`, `params`, `steps`; a step has `set`, `press`,
`clock`, `wait`, `expect`. `docs/format-names.json` lists every name. Files, links and stored benches written
by early development versions used German names; they are converted when they are read (`src/legacy.ts` in the
browser, `tools/convert_catalog.py` for files and whole catalogs).

## Source code and logging

Source code, comments and data formats are English. Every function carries a documentation comment (JSDoc
in TypeScript, docstrings in Python).

The interface logs to the browser console through named loggers (`bench`, `engine`, `api`, `tests`, ...),
the engine through the Python loggers `bitbench.session` and `modsim`, which also end up in the browser
console. The default level is `info`. A disabled level costs nothing: its function is empty.

| How | Effect |
|---|---|
| `?log=debug` in the address | everything at debug level for this visit |
| `?log=info,engine=debug` | a level per logger |
| `nandyard.log.setLevel("debug")` in the console | change the level at once and remember it in this browser |

The tools take `--debug`.

## Contributing

See [CONTRIBUTING.md](../CONTRIBUTING.md). Please report vulnerabilities as described in [SECURITY.md](../SECURITY.md).

## Licence

Copyright (C) 2026 the Nandyard authors

| Part | Licence | In short |
|---|---|---|
| Program | [AGPL-3.0-or-later](../LICENSE) | use, change and host it freely; whoever passes on or hosts a changed version offers its source code under the same licence |
| Modules, examples, translations of them and documentation (`content/` without `modsim.py`, `docs/`) | [CC BY-SA 4.0](../LICENSES/CC-BY-SA-4.0.txt) | use them in lessons and worksheets; name Nandyard and share changes alike |

Circuits you build yourself, and the files you export, are yours. `REUSE.toml` in the folder above states the licence of every file in
machine-readable form. The finished application contains Pyodide (MPL-2.0) and Python (PSF-2.0); see
[public/licences.txt](public/licences.txt).
