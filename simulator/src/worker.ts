/// <reference lib="webworker" />
/**
 * The simulation engine in the background: Pyodide (Python as WebAssembly) running modsim.py behind the
 * session of sim_live.py. Messages: EngineCommand in, EngineReply out (see types.ts).
 * Log records of the Python side are written to the console of this worker with their level.
 */
import type { EngineCommand, EngineReply, StepResult } from "./types";

/** The Python session; every method takes and returns JSON text. */
interface Session {
  load(setup: string): string; clear(): string; set(ref: string, value: number | null): string; inputs(values: string): string;
  clock(): string; wait(): string; restart(): string; step(step: string): string; steps(steps: string): string; verify(setup: string): string; state(): string;
  snapshot(): string; restore(data: string): string;
  set_log_level(level: string): void;
}
interface Pyodide {
  FS: { mkdirTree(path: string): void; writeFile(path: string, content: string): void };
  runPython(code: string): unknown;
  globals: { get(name: string): unknown };
}
type Command = EngineCommand & { seq?: number };

// The worker file lies one level below the page (src/ during development, assets/ after the build).
const base = new URL("../", self.location.href).href;
/** Folder with Pyodide. Its name contains a checksum (see tools/prepare_pyodide.mjs), vite.config.ts fills it in. */
declare const __PYODIDE__: string;
const pyodide = base + __PYODIDE__;
let py: Pyodide | null = null;
let session: Session | null = null;
/** Commands that arrived before the engine was ready. */
const queue: Command[] = [];
const reply = (message: EngineReply) => postMessage(message);

/**
 * Requests the large files of Pyodide at once. Pyodide itself asks for them one after the other, each only when the
 * one before has run, and then gets the answers that are already on their way.
 */
function fetchAhead(): void {
  const original = self.fetch.bind(self);
  const ahead = new Map(["pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"].map((file) => {
    const answer = original(pyodide + file);
    answer.catch(() => { /* whoever takes the answer reports the error */ });
    return [pyodide + file, answer];
  }));
  self.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input), answer = ahead.get(url);
    ahead.delete(url);
    return answer ?? original(input, init);
  };
  import(/* @vite-ignore */ pyodide + "pyodide.asm.mjs").catch(() => { /* Pyodide imports it again and reports the error */ });
}

/** Loads Pyodide and the two Python files, creates the session and works off the queued commands. */
async function start(): Promise<void> {
  fetchAhead();
  const sources = Promise.all(["py/modsim.py", "py/sim_live.py"].map((f) => fetch(base + f).then((r) => r.text())));
  sources.catch(() => { /* reported below */ });
  const { loadPyodide } = (await import(/* @vite-ignore */ pyodide + "pyodide.mjs")) as { loadPyodide: (o: { indexURL: string }) => Promise<Pyodide> };
  py = await loadPyodide({ indexURL: pyodide });
  const [modsim, live] = await sources;
  py.FS.mkdirTree("/sim/definitions");
  py.FS.writeFile("/sim/modsim.py", modsim);
  py.FS.writeFile("/sim/sim_live.py", live);
  py.runPython("import sys; sys.path.insert(0, '/sim'); import sim_live; session = sim_live.Session('/sim/definitions')");
  session = py.globals.get("session") as Session;
  reply({ t: "ready" });
  for (const command of queue.splice(0)) run(command);
}

/** Runs one command and answers with the new state, a verification result or an error. */
function run(m: Command): void {
  if (!py || !session) { queue.push(m); return; }
  try {
    let state: string;
    let step: StepResult | undefined, steps: StepResult[] | undefined;
    // Module definitions are files for the engine. Their folder exists once the session does.
    if (m.t === "modules") { for (const id in m.defs) py.FS.writeFile(`/sim/definitions/${id}.json`, JSON.stringify(m.defs[id])); return reply({ t: "done", seq: m.seq }); }
    else if (m.t === "logLevel") { session.set_log_level(m.level); return reply({ t: "done", seq: m.seq }); }
    else if (m.t === "load") state = session.load(JSON.stringify(m.setup));
    else if (m.t === "clear") state = session.clear();
    else if (m.t === "set") state = session.set(m.ref, m.value);
    else if (m.t === "inputs") state = session.inputs(JSON.stringify(m.values));
    else if (m.t === "clock") state = session.clock();
    else if (m.t === "wait") state = session.wait();
    else if (m.t === "restart") state = session.restart();
    else if (m.t === "step") { step = JSON.parse(session.step(JSON.stringify(m.step))) as StepResult; state = session.state(); }
    else if (m.t === "steps") { ({ steps } = JSON.parse(session.steps(JSON.stringify(m.steps))) as { steps: StepResult[] }); state = session.state(); }
    else if (m.t === "snapshot") return reply({ t: "snapshot", seq: m.seq, data: session.snapshot() });
    else if (m.t === "restore") state = session.restore(m.data);
    else if (m.t === "verify") return reply({ t: "verified", seq: m.seq, result: JSON.parse(session.verify(JSON.stringify(m.setup))) as { error?: string; steps: StepResult[] } });
    else return;
    reply({ t: "state", json: state, seq: m.seq, kind: m.t, step, steps });
  } catch (error) {
    reply({ t: "error", text: String(error), seq: m.seq });
  }
}

let started = false;
// The megabytes of the engine are requested with the first message, so that the page shows the bench before them.
onmessage = (event: MessageEvent<Command>) => {
  if (!started) { started = true; start().catch((error) => reply({ t: "error", text: String(error) })); }
  run(event.data);
};
