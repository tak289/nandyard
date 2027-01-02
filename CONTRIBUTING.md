# Contributing

Bug reports, examples, translations and code are welcome. For larger changes, please open an issue first, so
that nobody works in vain.

## Setting up

The application is in `simulator/`, the website in `website/`. You need Node.js 22 or newer and Python 3.

    cd simulator
    npm ci
    make pyodide
    make dev

The application then runs at `http://localhost:8090/`. `simulator/docs/architecture.md` explains how the parts work together.

## Before a pull request

In `simulator/`:

    make test
    make build-web
    make pages-test     # browser test of the finished site, needs Chrome

The same checks run on GitHub for every pull request.

- Source code, comments and documentation are English. Every function has a documentation comment.
- Texts of the interface go into `simulator/public/locales`, in all languages. If you do not speak one, use the English
  text and say so in the pull request.
- Note visible changes in `simulator/CHANGELOG.md`.

## Examples and modules

Examples are in `simulator/content/catalog/setups`, modules in `simulator/content/catalog/definitions`; `simulator/docs/formats.md` describes
the format. Every example has test steps, which `make test` runs. `tools/make_codes.py` gives a new example its
fixed code. Never change an existing code: people pass codes on.

Texts in the catalog are written in German and translated in `simulator/content/i18n`. If you write English only, say so,
and somebody will add the German text.

Draw circuits and write explanations yourself. Naming a book or video as a source is right; copying its text,
drawings or exercises is not.

## User library

Circuits of users are in `simulator/content/library`, one file each. The easiest way to add one is *File*, *Submit* in
Nandyard: it writes the file with a code of its own and opens GitHub with it. `simulator/content/library/README.md` lists what an
entry needs. Texts may be in any language, and boards built with the Creator travel in the same file.

## Licence of contributions

By contributing you agree that your contribution is published under the licences of this project: program code
under AGPL-3.0-or-later, teaching material in `simulator/content/` and `simulator/docs/` under CC BY-SA 4.0.
`modsim.py` is a program and under AGPL-3.0-or-later as well. You keep your copyright.
