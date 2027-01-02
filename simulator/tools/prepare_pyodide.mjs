// Prepares Pyodide for the site: a smaller standard library that starts faster.
//   node tools/prepare_pyodide.mjs <unpacked npm package "pyodide"> <output folder, such as public/pyodide>
//
// The package contains the whole standard library as source text, which the browser would have to fetch, read and
// compile at every start. This tool runs the simulation engine once in Node with the complete library, notes which
// modules it imports, and writes only those, compiled by the same Python. Everything else of Pyodide stays as it is.
//
// The files go into a folder named after the version and the content of the library, for example 314.0.8-1a2b3c4d.
// So browsers may keep them for good, and a new library never meets an old one from the cache.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [source, target] = process.argv.slice(2).map((p) => path.resolve(p));
if (!target) { console.error("usage: prepare_pyodide.mjs <package folder> <output folder>"); process.exit(2); }
const root = path.join(import.meta.dirname, ".."), catalog = path.join(root, "content", "catalog");
const { loadPyodide, version } = await import(pathToFileURL(path.join(source, "pyodide.mjs")).href);
const py = await loadPyodide({ indexURL: source + path.sep, stdout: () => {}, stderr: () => {} });

// The engine with a few examples: building, operating, verifying, savepoints, and an error.
py.FS.mkdirTree("/sim/definitions");
py.FS.mkdirTree("/sim/setups");
for (const folder of ["definitions", "setups"]) for (const file of fs.readdirSync(path.join(catalog, folder))) py.FS.writeFile(`/sim/${folder}/${file}`, fs.readFileSync(path.join(catalog, folder, file)));
py.FS.writeFile("/sim/modsim.py", fs.readFileSync(path.join(catalog, "modsim.py")));
py.FS.writeFile("/sim/sim_live.py", fs.readFileSync(path.join(root, "public", "py", "sim_live.py")));
py.FS.writeFile("/library.zip", fs.readFileSync(path.join(source, "python_stdlib.zip")));
const result = py.runPython(`
import json, os, sys
sys.path.insert(0, "/sim")
import sim_live, logging
logging.disable()
for name in sorted(os.listdir("/sim/setups"))[:8]:
    with open("/sim/setups/" + name, encoding="utf8") as file:
        text = file.read()
    session = sim_live.Session("/sim/definitions")
    session.load(text); session.verify(text); session.clock(); session.restart(); session.restore(session.snapshot())
session.load('{"boards": [{"ref": "A", "module": "unknown"}]}')

used = {name.replace(".", "/") for name in list(sys.modules)}
# what an error message or a text in another encoding may still ask for
used |= {"traceback", "linecache", "encodings/ascii", "encodings/latin_1", "encodings/cp437", "encodings/idna", "stringprep"}

import builtins, importlib.util, io, marshal, zipfile

def lean(code):
    """Replaces the table of line numbers, which takes a third of the size, by entries without a line for 8 words each."""
    words = len(code.co_code) // 2
    table = b"\\xff" * (words // 8) + (bytes([0xF8 | words % 8 - 1]) if words % 8 else b"")
    return code.replace(co_linetable=table, co_consts=tuple(lean(c) if isinstance(c, type(code)) else c for c in code.co_consts))

# these two are part of the interpreter itself
used -= {"importlib/_bootstrap", "importlib/_bootstrap_external"}
kept = io.BytesIO()
with zipfile.ZipFile("/library.zip") as library, zipfile.ZipFile(kept, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as small:
    for name in sorted(library.namelist()):
        stem, extension = os.path.splitext(name)
        module = stem.removesuffix("/__init__")
        if extension != ".py" or not (module in used or module.split("/")[0] in ("pyodide", "_pyodide")):
            continue
        # compiled without a date, so that the same library always gives the same file
        code = lean(compile(library.read(name), "/lib/" + name, "exec", dont_inherit=True, optimize=2))
        data = importlib.util.MAGIC_NUMBER + (1).to_bytes(4, "little") + bytes(8) + marshal.dumps(code)
        small.writestr(zipfile.ZipInfo(stem + ".pyc", (1980, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED, 9)
with open("/small.zip", "wb") as file:
    file.write(kept.getvalue())
len(zipfile.ZipFile(kept).namelist())
`);
const library = py.FS.readFile("/small.zip");
const folder = `${version}-${createHash("sha256").update(library).digest("hex").slice(0, 8)}`;
fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(path.join(target, folder), { recursive: true });
for (const file of ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm"]) fs.copyFileSync(path.join(source, file), path.join(target, folder, file));
fs.writeFileSync(path.join(target, folder, "python_stdlib.zip"), library);
// The list of additional packages stays empty: the site has none of them.
const lock = JSON.parse(fs.readFileSync(path.join(source, "pyodide-lock.json"), "utf8"));
fs.writeFileSync(path.join(target, folder, "pyodide-lock.json"), JSON.stringify({ ...lock, packages: {} }));
console.log(`prepare_pyodide: ${folder}, ${result} modules, library ${Math.round(library.length / 1000)} kB instead of ${Math.round(fs.statSync(path.join(source, "python_stdlib.zip")).size / 1000)} kB`);
process.exit(0);
