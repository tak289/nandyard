# Changelog

## 1.13.0

- New start example: a clock and a counter on one mini board, three lamps and a digit on another. The play button makes it
  count from 0 to 7. It greets the first visit, and the picture on the website opens it
- The address `#start` opens this example at any time; work on the bench is kept and can be brought back
- An example can ask for hanging cables (`cables` in its setup); the start example does. The button for right-angled
  cables still changes them
- Opening an example fits its boards beside the pane with the test steps instead of leaving them partly behind it

## 1.12.0

- Wokwi export: boards made in the Creator are exported with their hex displays, which stand beside the breadboards as
  chips with a screen
- A hex display that is wired to a fixed 1 shows it in Wokwi
- Fixed: two memories with the same contents shared their cells in Wokwi, so that writing to one changed the other

## 1.11.1

- Fixed: at power-up a flip-flop could be set or cleared by a preset or clear line that had not reached its level yet
- The register 74574 can have a value at power-up (`start` in its `params`)

## 1.11.0

- **Nandyard Creator**: build boards of your own out of switches, push buttons, clock, LEDs, digits and the chips of the
  catalog. Parts are dragged into place and snap to a grid, so that a board holds only what the circuit needs. The bus
  strip can be left out, clock and reset can feed the bus
- The board lies on the bench while it is built, so it is wired, tried out and undone as usual. *Save board* stores it with
  its wires in the browser, and *+ Module* offers it again
- Export, import and links carry own boards together with the circuit
- *Build steps* in the test pane turns what you do on the bench into test steps with their expected values
- User library: *File*, *Submit* turns a bench into an entry and opens GitHub with it as a proposal. Entries appear under
  *Examples*, or open only with their code if their author prefers that. The first one is a traffic light
- Without the main board, test steps and the play button use the first clock on the bench
- Fixed: clock edges were counted while the circuit took its first levels, so a counter out of flip-flops could start
  with a wrong number, or jump when a wire was plugged in
- Fixed: long headings of chips ran into the number of the chip, for example on the board M04

## 1.10.0

- New mini board: a clock, two flip-flops, two LEDs and a digit, wired already. The first visit opens with it, and the
  play button is enough to make it count from 0 to 3. Its wires are ordinary ones and can be moved
- Five more mini boards: two-way light switch, full adder, memory for one bit, running light and counter to 9. All six
  are examples as well, with test steps and a code
- A module can bring wires along (`wires` in its definition); they are plugged when the board is added
- The first steps in the help no longer presuppose the main board
- Website: new title picture, the register of the example 2QEQ-UEA3

## 1.9.0

- *From formula* works with numbers: adding, subtracting, multiplying, comparing, selecting and registers, for example
  `L[4:0] = S[3:0] + S[7:4]`, `L0 = S[3:0] > 5`, `Z = S7 ? S[3:0] : 5` or `L[3:0] := L[3:0] + 1`
- It uses the free adders, comparators, multiplexers and flip-flops on the bench and builds the rest from gates. If the
  parts do not suffice, the message names the board to add
- Digits can be outputs, and a name that is no output holds an intermediate result
- Fixed: negated gates of the board M02, which have no inverted output, were wired to a pin that does not exist

## 1.8.0

Bench and engine

- Every question to the engine has a number and its answer carries the same one. Tests, saved states, formulas and the
  truth table wait for exactly their answer; late results of a test that was left are no longer shown, and of two jumps
  in quick succession the last one counts
- An engine that cannot start is reported, and what was waiting for it ends instead of waiting for ever
- Conflicts on a wire arrive as lists of pins instead of texts that have to be taken apart
- Less work per step: an answer of the engine is read once, and only what differs changes in the picture. Dragging a
  divider only changes sizes
- Tabs by keyboard: the Tab key enters a row once, the arrow keys, *Home* and *End* choose, *Delete* closes a pane, and
  the focus stays where it is
- Screen readers hear the messages of the status bar; selection lists and form fields are dark as well
- Arabic: formulas and pin tables run from left to right
- Lists that fill at the same time no longer mix their entries
- For developers: `bench.ts` is divided into parts with one task each; import, export, links and undo are functions
  without the page, with tests of their own; the engine is started by the first command. Files, links and stored
  benches are read as before
- `make lint` checks the source code with ESLint, above all for forgotten promises; it is part of `make test`

## 1.7.0

- Every switch and push button has a key, shown beside it and in its tooltip
- Every example opens with fitting keys: the inputs in use have 1 to 9, groups of eight a row of their own, reset has 0.
  This replaces the fixed keys 0 to 7 and Shift+1 to 4
- Click a key to change it, or use “Keys” in the tab “Run” (key K) for the list of all inputs
- The keys are kept with the bench, in the export file and in links

## 1.6.0

- “–” in the header of a board hides it, “Boards” in the toolbar lists all boards and brings them back. A hidden board stays
  in the circuit: clock, bus, test steps, keys, export and share links work with it as before
- Examples and exercises in which no wire touches the mainboard open without showing it
- A wire to a hidden board is drawn as a short end at its visible pin
- The keys 0 to 7 and Shift+1 to 4 take the switches and buttons of a visible board first

## 1.5.0

- The first visit loads 4.6 instead of 6.4 megabytes. With 10 Mbit/s the engine is ready after 4.7 instead of 7.3 seconds,
  on later visits after half a second instead of one and a half
- The bench comes first: the engine is requested once the bench is drawn, then all its files at the same time
- Switches and buttons show their position at once while the engine is still loading, and a line in the status bar
  shows that it is on its way. Whatever is done meanwhile takes effect as soon as it is ready
- `make pyodide` prepares Pyodide with `tools/prepare_pyodide.mjs`: the standard library holds only what the engine
  uses, already compiled. The folder is named after its content, so browsers keep the files for good.
  `tests/pyodide.test.mjs` runs every example with it. After an update, run `make pyodide` once more
- The container holds compressed copies of all larger files, so nginx does not compress them for every visitor

## 1.3.0

- Play button in the top bar, left of the code field: starts and stops the clock from every tab
- Keyboard: space starts and stops, S makes a step, the digits operate the switches, and there are keys for reset,
  speed, tests, wires, undo, zoom and the lists
- Help page `help.html` in all languages; the help dialog shows the first steps and the keys
- Tooltips for buttons, pins, wires and parts, with the key that belongs to them, by mouse, keyboard and touch
- Exercises: **Hint** marks a pin for the next wire, then the whole connection, and a wire that does not belong to
  the solution
- The link of a shared exercise carries the solution for the hints

## 1.2.0

- Breadboard view: **Wokwi** saves the build as a project for the Wokwi simulator, with breadboards, wires and a
  custom chip for every type of chip, and with the switches as they stand on the bench
- `tools/wokwi-project.mjs` makes the same project on the command line

## 1.1.0

- The engine is faster: after a change it asks only the components again that see a changed net, and an equation
  of a programmable chip is read once instead of at every evaluation. Large circuits gain most. Every example
  behaves as before, step by step
- A save point that cannot be read leaves the circuit as it is instead of half restored
- Files of early versions: names such as `constructor` are no longer mistaken for renamed names, and an entry that
  is no board, step or wire no longer stops the reading
- *From formula* reports names such as `constructor` and `toString` as unknown instead of wiring them
- A decimal display shows the lowest places of a number that is too long for it
- Two changes of the language in quick succession end with the language chosen last
- A target table with damaged rows is ignored
- Tests: the engine has tests of its own (`tests/test_engine.py`), and `make test-python` and `make test-node`
  hold the one list of the tests without a browser
- `.editorconfig` for the editors; `package.json` names the Node version that the tests need

## 1.0.1

- Links and files with damaged parts open with the circuit they hold; parts in a wrong form are left out

## 1.0.0

First public version.

- Bench with the main board and nine modules, jumper wires, bus cable, clock, single step, undo and redo
- Breadboard view with parts list and wiring list, as PDF, as SVG and as a netlist in the KiCad format
- Truth table with shortest formula and Karnaugh map, circuits from formulas, fault hunt, timing diagram
- Test steps, savepoints and reference IDs; exercises with a target table
- Export and import as a file, sharing as a link
- Six examples, 20 interface languages
