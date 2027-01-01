# Changelog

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
