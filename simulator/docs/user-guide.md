# Nandyard user guide

Nandyard is a workbench for digital logic in the browser. This guide walks through everything the interface
offers. The same explanations, in short, are behind the **?** button in the application, in 20 languages.

## The bench

On the first visit the bench holds two mini boards, already wired: a clock with a counter, and three lamps with a digit. Press **▶**
at the top right and they count from 0 to 7, over and over. The wires are ordinary ones, pull them out and plug them
elsewhere. The address `#start` opens this circuit again. More mini boards are under *Examples*, folder *Mini boards*. *+ Module* brings the main board, which has far more parts, and every other board.

The bench shows the main board and any modules you add, side by side, joined by the bus cable.

- **Move a board** by its header. **Pan** by dragging the background, **zoom** with two fingers or the mouse
  wheel. *Show all* fits everything into the window.
- **+ Module** adds a module. The **i** in a board header explains the module, **✕** removes it.
- **Examples** opens the catalog of ready-made circuits. Every example has a fixed 8-character code; the address `/K7M2-Q9XD` opens it directly,
  `/K7M2-Q9XD/task` opens it as an exercise without its wires, `/K7M2-Q9XD-HJKL` opens it in a certain
  state (see *Reference IDs*).

### The toolbar

The toolbar has four tabs. *Circuit* holds modules, examples, wires and the arrangement, *Run* the clock,
single steps, tests, timing diagram and truth table, *View* the levels, the breadboard view and pictures,
*File* export, import and sharing. The play button, the code field, undo, redo, language and help are always at
the top right.

**▶** to the left of the code field starts the clock and stops it again, whichever tab is open. It does the same as
**▶ Clock** in the tab *Run*.

### Help, tooltips and keyboard

**?** opens the first steps and the list of keys; from there a button leads to the help page `help.html`, which
describes every part of the page in the language chosen. Rest the mouse on a button, a pin, a wire or a part, or
reach a button with the Tab key, and a tooltip says what it is and which key belongs to it. On a touchscreen, hold
a button down.

| Key | Effect |
|---|---|
| Space | start or stop the clock |
| S, R | one pulse, reset |
| `,` and `.` | slower, faster |
| 1 to 9 and others | switches and push buttons, see below |
| K | keys of the inputs |
| N, C | next test step, test all |
| H | hint for the exercise |
| Delete, X | remove or disable the selected wire |
| Esc | drop the selection and the hint |
| Ctrl+Z, Ctrl+Y | undo, redo |
| M, E | add a module, load an example |
| L, F | levels, show all |
| `+`, `-`, arrow keys | zoom and move the bench |
| ? or F1 | help |

The keys work as long as no text field has the focus.

The Tab key enters a row of tabs once, at the chosen one. The left and right arrow keys, *Home* and *End* choose another
tab; in a dock, *Delete* closes the pane.

### Keys of the inputs

Every switch and every push button has a key, shown small beside it and in its tooltip. The key flips a switch and holds
a push button for as long as it is held. It works as well while the board is hidden.

The keys suit the circuit when an example or a bench is opened: the inputs in use get 1 to 9 in their order, the reset
button gets 0. With more than nine inputs a group such as S0 to S7 gets a row of its own: 1 to 8, then Shift+1 to
Shift+8, then Shift with A S D F G H J K; single switches and buttons get a letter. Inputs that are not in use take
what is left.

To change a key, click it with the mouse and press the new one. **Keys** (tab *Run*, or the key K) lists all inputs; ✕ takes a key
away, **Defaults** brings the first choice back. If the new key belongs to another input, the two change places. Keys with
a fixed meaning, such as S for a single pulse, cannot be chosen. The keys are kept with the bench, in the export file and
in links.

### Arranging boards

A board is moved by dragging its header. **Arrange** places all boards automatically: in rows that
suit the window, with boards that share many wires close together. The bus cable follows the boards row by
row. The step can be undone.

## Nandyard Creator: boards of your own

**Creator** in the tab *Circuit* builds boards that hold just what a circuit needs.

1. *New board* puts an empty board on the bench. Give it a name.
2. Tap a part to put it on the board: switch, push button, clock, reset, fixed levels, LED, digit, hex display, buzzer, or
   a chip of the catalog. The search finds chips by name or number.
3. Drag a part to where it should be. It snaps to the grid, and the board grows with it. Tap a part to change its label,
   the number of its units, or to remove it.
4. Wire the board as usual; it works all the while. *Undo* covers every change to the board too.

*Bus strip* gives the board a connection to the bus cable. Without it the board stands alone and is smaller. A board with
a clock or a reset button can put them on the bus for other boards.

*Save board* stores the board and its wires in this browser. *+ Module* lists it under *My boards*, and every copy comes
with its wires. To hand a board on, use *Export* or *Share*: both carry the boards and the circuit.

## Wiring

- Tap two pins one after the other, or drag from pin to pin, to plug in a jumper wire. Inputs are yellow,
  outputs red, bus pins purple. A pin lights up green at level 1.
- Tap a wire to select it. *Remove wire* (or the Delete key) takes it out. *Disable wire* leaves it in place
  but stops it conducting, which is handy for trying a circuit with and without a connection.
- Tap a pin to highlight everything connected to it.
- *Levels* colours all wires by their level.
- **Wire list** shows every connection with its level and a switch to disable it.
- Undo and redo cover every change to the bench.

### Tidy cables

Nandyard lays all cables along right angles: out of the pin, through the free lanes between the parts and
boards, and into the other pin. If boards are moved, the cables are laid again.

Select a cable to change its course yourself. It then shows its support points as white dots and a blue square
in the middle of every piece:

- Drag a square to shift this piece sideways. The pieces beside it follow, so the right angles stay.
- Drag a white dot to move a corner. A tap on it flips the corner to the other side.
- **Reset cable** gives the cable back to Nandyard.

**Right angles** (tab *View*) switches between right-angled cables and cables that hang in curves. With curves,
a square inserts a new support point wherever you drag it, and a tap on a dot removes it. Support points are
kept in the export file and in links, and follow their board when it is moved.

## Operating a circuit

- Tap switches and hold buttons on the boards.
- **▶** in the top bar, the space bar or **▶ Clock** runs the clock at the chosen rate (0.25 Hz to 50 Hz), **Step** gives one pulse, **Reset** clears
  flip-flops, counters and memory while switches keep their position.
- The gear on a part opens its settings, if it has any.
- The status line reports problems: two outputs driving against each other (the pins blink) and circuits
  that oscillate.

## The bus

All boards share one bus cable with the lines CLK, NCLK, RESET, B0 to B7 and X0 to X2. Every
board has pins for them.

- The cable between two boards shows one line per bus line, green at level 1 and dashed while nobody drives
  the line.
- A small arrow below a bus pin marks the board that drives that line.
- CLK, NCLK and RESET come from the main board. B0 to B7 and X0 to X2 are free for signals of your own: plug a
  wire to the bus pin on one board and take the signal off on another.

## Test steps and savepoints

**Test** opens the test steps of a setup: a list of actions (set a switch, press a button, give clock pulses,
wait) with the values expected afterwards.

- *Check all* runs every step on a fresh copy of the circuit and marks each as passed or failed.
- *Next step* runs one step on the bench, so that you can watch its effect.
- *Build steps* records steps: operate the circuit, then press *Add step*. The step holds what you did since the last
  one and the levels of all LEDs and digits as the expected values. Each step can be given an explanation or removed.
- *Edit* opens the steps as JSON.

**Savepoints** put the circuit into a known state with one tap:

- The row of numbered buttons above the list holds the checkpoints of the setup: the states after its
  important steps. A tap starts the circuit over and runs the steps up to that point. The number in front of
  every step in the list does the same for that step.
- From a savepoint you carry on as you like: by hand, with the clock, or with *Next step*.
- **+ Save state** keeps the present state of the circuit, including the contents of registers and counters, as a
  savepoint of your own (marked ★). The pencil renames it, ✕ deletes it. Saved states are kept with the bench
  in the browser and in its export file. They fit the circuit they were taken from: after rewiring, restore
  may no longer give a meaningful state.

## Reference IDs

An ID such as `K7M2-Q9XD-HJKL` names an exact point: the circuit, its configuration including disabled wires,
and the run that led there, for example five clock pulses with a switch turned on
before the third.

- The field at the top right shows the ID whenever the bench is at a known point; the button beside it copies
  it. As soon as you operate the circuit, the field is empty.
- To go to a point, type its ID into the field and press Enter. A pasted address works as well.
- Every savepoint and every test step shows the last four characters of its ID. A tap copies the whole ID.
- A state you save yourself gets an ID too. Your browser remembers the last 40 of them. A tap on the
  characters opens *Share* with the full link, which works in every other browser as well.

## Truth table

**Truth table** (tab *Run*) opens a pane. **Determine** tries every combination of the switches and buttons
that are wired, up to eight of them, and notes the wired LEDs. Below the table stands a shortest formula for
every output, written with `·` for AND, `+` for OR and `¬` for NOT (up to six inputs). **CSV** saves the
table. Afterwards the switches are back where they were. The combinations are tried in several orders; if the
same inputs give different outputs, the circuit remembers something, and the table says that it shows only
one pass. For two to four inputs a Karnaugh map of every output follows.

### Exercises with a target table

A teacher builds the solution, determines its truth table and chooses **Set as target**. **Share exercise**
then creates a link that opens the same bench without wires; the pane shows the target table as the task.
Whoever solves it wires a circuit and chooses **Determine**: Nandyard says whether the circuit has the target
table, or how many rows match, and marks the levels that differ. The same switches and LEDs as in the target
have to be used.

### Hints

While an exercise is open, **Hint** stands in the top bar. The first press marks a pin that the next wire starts
from, the second shows both pins and the connection between them. A wire that does not belong to the solution is
marked first. Gates of the same kind may be exchanged, and so may the inputs of a gate: the hints follow the gates
that you chose. A circuit that passes all test steps in another way than the solution counts as solved.

For its hints the link of a shared exercise carries the solution. It is not shown, but whoever unpacks the link can
read it. Links made before version 1.3.0 have none and offer no help beyond the test.

## From formula to circuit

**From formula** (tab *Circuit*) takes one formula per line, for example `L0 = S0·¬S1 + S2`, and wires it
out of the gates that are still free. Inputs are switches and buttons, outputs are LEDs; with several boards
the full name such as `H.S0` tells them apart. AND is written `·`, `*` or `&`, OR `+` or `|`, exclusive or
`^`, NOT `¬` or `!` in front or `'` behind, and brackets are allowed. If a truth table has been determined,
the dialog starts with its formulas. All wires of one build are undone in one step.

Formulas can also work with numbers. Nandyard then uses the chips of the boards *adding and comparing* (M09),
*decoders and multiplexers* (M07) and *flip-flops* (M04) that are on the bench and still free. Without them it
builds the same from gates as far as they suffice; if they do not, the message names the board to add.

| Formula | Meaning |
|---|---|
| `L[4:0] = S[3:0] + S[7:4]` | adds two numbers of four bits; `S[3:0]` stands for the switches S3 to S0, S3 counts most |
| `L[3:0] = S[3:0] - S[7:4]` | subtracts, in two's complement |
| `L[3:0] = S[1:0] · S[3:2]` | multiplies |
| `Z = S[3:0]` | shows a number on a digit |
| `L0 = S[3:0] > 5` | compares; also `=` `≠` `<` `≤` `≥`, or `==` `!=` `<=` `>=` |
| `L0 = S2 ? S1 : S0` | passes on S1 while S2 is 1, otherwise S0; the choices may be numbers |
| `L0 = MUX(S[1:0], a, b, c, d)` | passes on a for 0, b for 1, and so on |
| `L[3:0] := L[3:0] + 1` | register: takes over the right side with every rising clock edge, here a counter |
| `L0 := ¬L0 @ T1` | register that follows the signal behind `@` instead of the clock |
| `L[1:0] = SUM(S0, S1, S2)` | counts single signals |

`+` and `·` calculate as soon as one side has more than one bit. Between two single signals they stay OR and
AND; `SUM` adds those as well. `&`, `|`, `^` and `¬` always work bit by bit, and a single signal next to a number
acts on all its bits. Numbers are written decimal, as `0x1F` or as `0b101`.

A name that is no LED and no digit holds an intermediate result:

```
sum = S[3:0] + S[7:4]
L0 = sum > 9
Z = L0 ? sum - 10 : sum
```

`sum[4:0] = …` states its width, which a register with such a name needs, and `sum[2]` or `sum[3:1]` takes bits
out of it. A carry that has no place on the left side is dropped; any other result that is too wide is reported.
Registers are cleared with the reset button. They need flip-flops: the mainboard has four, M04 has more.

## Fault hunt

**Fault hunt** (tab *Run*) hides a fault in a circuit that works: one wire stops conducting, although it
looks as before. Find it with the levels, the test steps, the truth table or the wire list, select the wire
and choose **Check wire**. Nandyard says whether it is the broken one and counts the attempts. Without a
selected wire the button offers to show the fault. Finding or showing it repairs the wire.

## Timing diagram

**Timing diagram** records levels over time.

- *+ Inputs* and *+ Outputs* add all wired switches, buttons, the clock and the displays. For any other pin,
  tap it on the board and use *+ Pin*.
- Rows can be moved up and down, dragged to another place, hidden and shown again, and removed.
- Examples come with a sensible selection of signals.
- *View* saves the diagram as a vector graphic for print, *File* saves it as data (JSON) for typesetting it elsewhere.

## Breadboard view

**Breadboard** shows the circuit on the bench as a build of individual chips on breadboards, with a parts
list, the placement and a wiring list. Only what is actually wired is built. The view can be printed (or
saved as PDF through the print dialog) and saved as SVG. Pin assignments that have not been checked against
a second source are named in the view.

With several breadboards, **Side by side** sets how many lie next to each other. Drag a breadboard by the blue
field around its letter onto another one, and the two change places. The jumper wires run along right angles
between the holes. Tap one to select it; its course is changed with the same handles as on the bench.

**Netlist** saves all parts and connections of the build as a netlist in the KiCad format. With it the
circuit can be continued in an electronics program, for example to design a circuit board.

**Wokwi** saves the build as a ZIP file for the simulator Wokwi (wokwi.com), where it can be operated on drawn
breadboards. The file `README.txt` in it lists the steps: start a new project, paste `diagram.json`, upload the chip
files, start. The switches stand as on the bench. The parts have other places than in the breadboard view, because those
of Wokwi have other sizes. Hex displays stand beside the breadboards, as chips with a screen.

## Panes

Test steps, wire list, timing diagram and breadboard view are panes in two docks, beside and below the
bench. Panes in one dock are tabs. A button in the dock header moves a pane to the other dock, another one
maximizes it, and the divider can be dragged. The layout is remembered in the browser.

## Files and sharing

A bench from a link, a file or an example takes the place of the bench that was there. If that one was your own
work, *File: Bring back my last bench* returns it, even after the browser was closed; undo does so at once. A link
that is damaged changes nothing. If the stored bench itself keeps the page from starting, add `#new` to the address:
the page then starts with the main board alone.

- **File → Export** saves the bench as a JSON file with boards, positions, wires, switch positions, part
  settings, test steps, timing diagram and saved states. **Import** loads such a file. Files written by
  earlier versions are still read.
- **Share** makes a link that carries the whole bench in the address. Nothing is uploaded: the part after `#`
  never leaves the browser. Saved states are left out of links to keep them short.
- The bench is also kept in the browser, so a reload brings it back.

### The user library

**File → Submit** offers the bench to everybody. Give it a title and say what it is about; a name is optional and becomes
public. GitHub opens with the finished file, and you send it as a proposal (pull request) with your own account. Bigger
circuits are saved as a file that you upload there. The bench needs test steps, because they show that the circuit works.

Accepted circuits appear under *Examples*, folder *User library*, and open with their code. Without *Show in the menu* an
entry is left out of the list, and only its code opens it. Everybody can read the files on GitHub, listed or not.

## Languages

The interface comes in 20 languages and follows the browser language; the flag button switches it. Catalog
texts (module descriptions, example titles, test steps) are available in German, English, French and
Spanish; other languages show them in English.

## Looking under the hood

Nandyard logs to the browser console. Add `?log=debug` to the address for detailed output, or
`?log=info,engine=debug` for one logger only. In the console, `nandyard.log.setLevel("debug")` changes the
level at once and remembers it.
