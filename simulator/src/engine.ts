/**
 * The connection to the simulation engine in its worker. Every command is answered once, and the answer finds its
 * question by number (calls.ts); whoever asks gets exactly the answer to that question. What is asked before the
 * engine is ready waits here and runs as soon as it is. Uses no browser API: the worker comes from outside and is
 * created with the first command.
 */
import { Calls, type Port } from "./calls.ts";
import type { EngineCommand, EngineMessage } from "./types.ts";

type Kind<T> = Extract<EngineMessage, { t: T }>;
/** Commands that set the engine up. They reach the worker at once, which keeps them until the engine runs, and nobody waits for them. */
type Notice = Extract<EngineCommand, { t: "modules" | "logLevel" }>;
/** Commands that do something with the circuit. */
export type Action = Exclude<EngineCommand, Notice>;
/** What the engine answers to a command. */
export type AnswerTo<C extends Action> = C extends { t: "snapshot" } ? Kind<"snapshot"> : C extends { t: "verify" } ? Kind<"verified"> : Kind<"state">;
type Answer = Kind<"state" | "snapshot" | "verified">;
/** Why the engine reports a problem: one command failed, or there is no engine any more. */
export interface Problem { text: string; lost: boolean }
interface Waiting { resolve: (answer: Answer) => void; reject: (error: Error) => void }

/** Commands whose answer is more than the state: they are not dropped when a fresh start follows. */
const WANTED = ["step", "steps", "verify", "snapshot", "restore"];
/** So many open commands count as busy. */
const BUSY = 3;

export class Engine {
  /** True once the engine has started. */
  ready = false;
  /** The last problem, until the next state arrives. */
  problem: Problem | null = null;
  /** Called when the engine has started, before the commands that waited for it. */
  onReady: () => void = () => {};
  /** Called with every command when it goes to the running engine. */
  onSend: (command: Action) => void = () => {};
  /** Called with every answer, before whoever asked gets it, and with every command that failed. */
  onAnswer: (message: Answer | Kind<"error">) => void = () => {};
  /** Called when no command is open any more. */
  onIdle: () => void = () => {};

  private create: () => Port;
  private calls: Calls<EngineCommand> | null = null;
  private early: { command: Action; waiting: Waiting[] }[] = [];
  private open = 0;
  private idle: (() => void)[] = [];

  constructor(create: () => Port) { this.create = create; }

  /** Number of commands that have not been answered yet. */
  get pending(): number { return this.open; }
  /** True while several commands are open; periodic commands such as the clock then skip a beat. */
  get busy(): boolean { return this.open >= BUSY; }
  /** True if a command of this kind waits for the engine to start. */
  holds(kind: Action["t"]): boolean { return this.early.some(({ command }) => command.t === kind); }

  /** The worker, which the first command starts. */
  private port(): Calls<EngineCommand> {
    return (this.calls ??= new Calls<EngineCommand>(this.create(), (message) => {
      const m = message as EngineMessage;
      if (m.t === "ready") this.start();
      // An error without a number means that the engine could not start: then no answer will ever come.
      else if (m.t === "error") { this.calls?.fail(m.text); this.lose(m.text); }
    }, (text) => this.lose(text)));
  }

  /** Tells the engine something that it needs; possible from the start. */
  tell(notice: Notice): void { this.port().ask(notice).catch((error: Error) => { if (!this.problem?.lost) this.fail(error); }); }

  /**
   * Sends a command and waits for its answer.
   * @returns the answer; rejected if the command fails or there is no engine any more
   */
  ask<C extends Action>(command: C): Promise<AnswerTo<C>> {
    return new Promise<Answer>((resolve, reject) => {
      if (this.problem?.lost) { reject(new Error(this.problem.text)); return; }
      const waiting: Waiting[] = [{ resolve, reject }];
      if (this.ready) { this.open++; this.pass(command, waiting); return; }
      // A fresh start makes the setups before it pointless, as long as nobody waits for what comes after them.
      if (command.t === "clear" && this.early.every((e) => !WANTED.includes(e.command.t))) {
        for (const entry of this.early) waiting.push(...entry.waiting);
        this.open -= this.early.length; this.early = [];
      }
      this.early.push({ command, waiting }); this.open++;
      this.port();
    }) as Promise<AnswerTo<C>>;
  }

  /** Resolves when no command is open any more; rejects if the engine is gone. */
  async settled(): Promise<void> {
    while (this.open && !this.problem?.lost) await new Promise<void>((resolve) => { this.idle.push(resolve); });
    if (this.problem?.lost) throw new Error(this.problem.text);
  }

  /** Sends a command whose answer only onAnswer hears of. */
  send(command: Action): void { this.ask(command).catch(() => { /* onAnswer has reported it */ }); }

  private pass(command: Action, waiting: Waiting[]): void {
    this.onSend(command);
    this.port().ask<Answer>(command).then((answer) => {
      this.open--;
      this.problem = null;
      try { this.onAnswer(answer); } finally { for (const one of waiting) one.resolve(answer); }
    }, (error: Error) => {
      this.open--;
      this.fail(error);
      for (const one of waiting) one.reject(error);
    }).finally(() => { if (!this.open) { this.onIdle(); for (const resolve of this.idle.splice(0)) resolve(); } });
  }

  private start(): void {
    this.ready = true;
    const early = this.early;
    this.early = []; this.open -= early.length;
    this.onReady();
    for (const { command, waiting } of early) { this.open++; this.pass(command, waiting); }
  }

  /** A command failed; the circuit goes on. */
  private fail(error: Error): void {
    if (!this.problem?.lost) this.problem = { text: error.message, lost: false };
    this.onAnswer({ t: "error", text: error.message });
  }

  /** There is no engine any more: everything that waits hears of it. */
  private lose(text: string): void {
    this.problem = { text, lost: true }; this.ready = false;
    const early = this.early;
    this.early = []; this.open -= early.length;
    for (const { waiting } of early) for (const one of waiting) one.reject(new Error(text));
    this.onAnswer({ t: "error", text });
    for (const resolve of this.idle.splice(0)) resolve();
  }
}
