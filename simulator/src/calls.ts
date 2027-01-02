/**
 * Questions to a worker. Every command carries a number (`seq`), and the worker answers it once with a message that
 * repeats the number. An answer of the kind "error" rejects the question. Messages without a number answer nothing:
 * they go to `other`. Uses no browser API besides the port it is given.
 */

/** The side of a worker that the page sees; tests pass an object of their own. */
export interface Port {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}
/** What every message of a worker has in common. */
interface Message { t: string; seq?: number; text?: string }

export class Calls<Command extends { t: string }> {
  private waiting = new Map<number, { resolve(message: unknown): void; reject(error: Error): void }>();
  private last = 0;
  private port: Port;

  /**
   * @param other takes the messages that answer no question
   * @param broken hears of an error outside of a command, such as a script that does not load
   */
  constructor(port: Port, other: (message: unknown) => void = () => {}, broken: (text: string) => void = () => {}) {
    this.port = port;
    port.onmessage = (event) => {
      const message = event.data as Message, entry = message.seq === undefined ? undefined : this.waiting.get(message.seq);
      if (message.seq === undefined) { other(message); return; }
      // an answer to a question that was given up
      if (!entry) return;
      this.waiting.delete(message.seq);
      if (message.t === "error") entry.reject(new Error(message.text || "error")); else entry.resolve(message);
    };
    port.onerror = (event) => { const text = event.message || ""; this.fail(text); broken(text); };
  }

  /** Sends a command and waits for its answer. */
  ask<Answer>(command: Command): Promise<Answer> {
    const seq = ++this.last;
    return new Promise<Answer>((resolve, reject) => {
      this.waiting.set(seq, { resolve: resolve as (message: unknown) => void, reject });
      // what cannot be sent is not waited for
      try { this.port.postMessage({ ...command, seq }); } catch (error) { this.waiting.delete(seq); throw error; }
    });
  }

  /** Number of questions without an answer. */
  get open(): number { return this.waiting.size; }

  /** Rejects everything that waits, for example because the worker is gone. */
  fail(text: string): void {
    const entries = [...this.waiting.values()];
    this.waiting.clear();
    for (const entry of entries) entry.reject(new Error(text));
  }
}
