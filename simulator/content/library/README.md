# User library

Circuits that users have contributed. Every file is one entry; it appears under *Examples*, folder *User library*, and
opens with its code.

To contribute, build the circuit in Nandyard, add test steps under *Test*, *Build steps*, and choose *File*, *Submit*.
Nandyard writes the file and opens GitHub with it as a proposal. An entry needs:

- a `title`, and a `name` that equals the file name; Nandyard makes both
- a `code` of eight characters that nobody else has
- at least one test step; all steps have to pass
- boards built with the Creator in `modules`

`"listed": false` keeps an entry out of the menu; only its code opens it. `author` is shown beside the title and may be left
out. `make test` checks all of this, and the same check runs for every pull request.

Entries are published under CC BY-SA 4.0. Circuits, names and explanations have to be your own work.
