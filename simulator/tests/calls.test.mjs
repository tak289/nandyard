// Tests of the questions to a worker: every answer finds its question, errors reject it, nothing waits for ever.
//   node --experimental-strip-types --no-warnings tests/calls.test.mjs
import { Calls } from "../src/calls.ts";

let failures = 0;
const ok = (name, good, detail = "") => { console.log((good ? "ok      " : "FAILED  ") + name + (good ? "" : "   " + JSON.stringify(detail))); if (!good) failures++; };
const outcome = (promise) => promise.then((value) => ({ value }), (error) => ({ error: error.message }));

const sent = [], others = [], broken = [];
const port = { postMessage: (message) => { if (message.bad) throw new Error("cannot be sent"); sent.push(message); }, onmessage: null, onerror: null };
const calls = new Calls(port, (message) => others.push(message), (text) => broken.push(text));
const answer = (message) => port.onmessage({ data: message });

const first = outcome(calls.ask({ t: "a" })), second = outcome(calls.ask({ t: "b", x: 1 }));
ok("every command carries its own number", sent.length === 2 && sent[0].seq !== sent[1].seq && sent[1].x === 1, sent);
answer({ t: "done", seq: sent[1].seq, n: 2 });
answer({ t: "done", seq: sent[0].seq, n: 1 });
ok("answers in another order find their questions", (await first).value.n === 1 && (await second).value.n === 2);

const failing = outcome(calls.ask({ t: "c" }));
answer({ t: "error", seq: sent[2].seq, text: "no such thing" });
ok("an error rejects the question it belongs to", (await failing).error === "no such thing");

answer({ t: "progress", n: 7 });
ok("a message without a number goes to the other side", others.length === 1 && others[0].n === 7 && calls.open === 0, others);
answer({ t: "done", seq: 999 });
ok("an answer nobody waits for is dropped", others.length === 1);

ok("a command that cannot be sent is rejected and not waited for", (await outcome(calls.ask({ t: "d", bad: true }))).error === "cannot be sent" && calls.open === 0);

const lost = [outcome(calls.ask({ t: "e" })), outcome(calls.ask({ t: "f" }))];
port.onerror({ message: "script error" });
ok("a broken worker rejects everything that waits and is reported", (await Promise.all(lost)).every((o) => o.error === "script error") && calls.open === 0 && broken.join() === "script error");
port.onerror({});
ok("a worker that could not be loaded gives no reason: the page finds the words", broken.at(-1) === "");

console.log(failures ? failures + " failed" : "all passed");
process.exit(failures ? 1 : 0);
