// The prepared library of Python is complete: the engine runs every example in Node with the files that the browser gets.
//   node tests/pyodide.test.mjs        (after make pyodide)
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.join(import.meta.dirname, ".."), catalog = path.join(root, "content", "catalog"), prepared = path.join(root, "public", "pyodide");
const folders = fs.readdirSync(prepared);
if (folders.length !== 1) throw new Error(`one folder expected in public/pyodide, found: ${folders.join(", ")}`);
const folder = path.join(prepared, folders[0]) + path.sep;
const { loadPyodide } = await import(pathToFileURL(folder + "pyodide.mjs").href);
const begin = performance.now();
const py = await loadPyodide({ indexURL: folder, stdout: () => {}, stderr: () => {} });
console.log(`loaded in ${Math.round(performance.now() - begin)} ms`);
py.FS.mkdirTree("/sim/definitions");
py.FS.mkdirTree("/sim/setups");
for (const name of ["definitions", "setups"]) for (const file of fs.readdirSync(path.join(catalog, name))) py.FS.writeFile(`/sim/${name}/${file}`, fs.readFileSync(path.join(catalog, name, file)));
py.FS.writeFile("/sim/modsim.py", fs.readFileSync(path.join(catalog, "modsim.py")));
py.FS.writeFile("/sim/sim_live.py", fs.readFileSync(path.join(root, "public", "py", "sim_live.py")));
const problems = py.runPython(`
import json, os, sys
sys.path.insert(0, "/sim")
import sim_live
session, problems, count = sim_live.Session("/sim/definitions"), [], 0
for name in sorted(os.listdir("/sim/setups")):
    with open("/sim/setups/" + name, encoding="utf8") as file:
        text = file.read()
    count += 1
    try:
        session.clear()
        results = [session.load(text), session.clock(), session.restore(session.snapshot()), session.restart(), session.verify(text)]
        problems += [f"{name}: {json.loads(r)['error']}" for r in results if json.loads(r).get("error")]
        problems += [f"{name}: step {i + 1}" for i, step in enumerate(json.loads(results[-1])["steps"]) if step["error"] or not all(check["ok"] for check in step["checks"])]
    except Exception as error:
        problems.append(f"{name}: {error!r}")
# a faulty input gives a readable message as well
try:
    session.load("{")
except ValueError as error:
    if "line 1" not in str(error): problems.append(f"message: {error}")
else:
    problems.append("faulty input accepted")
json.dumps([count, problems])
`);
const [count, list] = JSON.parse(problems);
// and the error that reaches the page carries the text of the Python side
try { py.runPython("import json\njson.loads('{')"); list.push("no error"); } catch (error) { if (!String(error).includes("JSONDecodeError")) list.push(String(error)); }
for (const problem of list) console.error("FAIL", problem);
console.log(`${count} examples in ${Math.round(performance.now() - begin)} ms, ${list.length} problems`);
process.exit(list.length ? 1 : 0);
