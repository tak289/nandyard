# Nandyard

Nandyard is a workbench for digital logic in the browser: put boards and modules on a bench, connect them with jumper
wires and watch the circuit work. The main board and nine basic modules, a breadboard view with export as PDF, SVG and KiCad netlist, truth table,
timing diagram, test steps and twelve examples, in 20 languages.

Website: <https://nandyard.dev>

| Folder | Content |
|---|---|
| [`simulator/`](simulator/README.md) | the application: features, build, hosting, file formats |
| [`website/`](website/) | the website, built with [Eleventy](https://www.11ty.dev/) |

Every push to `main` tests and publishes both on GitHub Pages: the website at the root, the application under `/app/`.

## Try it on your own computer

You need Podman or Docker.

    cd simulator
    make build
    make run

Then open <http://127.0.0.1:8080/>. Everything else is in the [README of the application](simulator/README.md) and in the
[user guide](simulator/docs/user-guide.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Please report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Licence

The program is under [AGPL-3.0-or-later](LICENSE), modules, examples and documentation are under
[CC BY-SA 4.0](LICENSES/CC-BY-SA-4.0.txt). `REUSE.toml` states the licence of every file.
