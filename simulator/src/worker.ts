/// <reference lib="webworker" />
/**
 * The simulation engine in the background: Pyodide (Python as WebAssembly) running modsim.py behind the
 * session of sim_live.py. Messages: EngineCommand in, EngineMessage out (see types.ts).
 * Log records of the Python side are written to the console of this worker with their level.
 */
import type { EngineCommand, EngineMessage } from "./types";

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
let py: Pyodide | null = null;
let session: Session | null = null;
/** Commands that arrived before the engine was ready. */
const queue: Command[] = [];
const reply = (message: EngineMessage) => postMessage(message);

/** Loads Pyodide and the two Python files, creates the session and works off the queued commands. */
async function start(): Promise<void> {
  const { loadPyodide } = (await import(/* @vite-ignore */ base + "pyodide/pyodide.mjs")) as { loadPyodide(o: { indexURL: string }): Promise<Pyodide> };
  py = await loadPyodide({ indexURL: base + "pyodide/" });
  const [modsim, live] = await Promise.all(["py/modsim.py", "py/sim_live.py"].map((f) => fetch(base + f).then((r) => r.text())));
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
  // Module definitions are files for the engine. Their folder exists once the session does.
  if (m.t === "modules") { for (const id in m.defs) py.FS.writeFile(`/sim/definitions/${id}.json`, JSON.stringify(m.defs[id])); return; }
  try {
    let state: string;
    let step, steps;
    if (m.t === "logLevel") return session.set_log_level(m.level);
    else if (m.t === "load") state = session.load(JSON.stringify(m.setup));
    else if (m.t === "clear") state = session.clear();
    else if (m.t === "set") state = session.set(m.ref, m.value);
    else if (m.t === "inputs") state = session.inputs(JSON.stringify(m.values));
    else if (m.t === "clock") state = session.clock();
    else if (m.t === "wait") state = session.wait();
    else if (m.t === "restart") state = session.restart();
    else if (m.t === "step") { step = JSON.parse(session.step(JSON.stringify(m.step))); state = session.state(); }
    else if (m.t === "steps") { steps = JSON.parse(session.steps(JSON.stringify(m.steps))).steps; state = session.state(); }
    else if (m.t === "snapshot") return reply({ t: "snapshot", seq: m.seq, data: session.snapshot() });
    else if (m.t === "restore") state = session.restore(m.data);
    else if (m.t === "verify") return reply({ t: "verified", seq: m.seq, result: JSON.parse(session.verify(JSON.stringify(m.setup))) });
    else return;
    reply({ t: "state", state: JSON.parse(state), seq: m.seq, kind: m.t, step, steps });
  } catch (error) {
    reply({ t: "error", text: String(error), seq: m.seq });
  }
}

onmessage = (event: MessageEvent<Command>) => run(event.data);
start().catch((error) => reply({ t: "error", text: String(error) }));
