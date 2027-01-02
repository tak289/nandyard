/**
 * Undo and redo over whole states, kept as text. Going to another state takes time, because the bench loads it;
 * several calls in a row therefore run one after the other. Uses no browser API.
 */
const LIMIT = 80;

export class History {
  private past: string[] = [];
  private future: string[] = [];
  private journey: Promise<void> = Promise.resolve();
  private present: () => string;
  private go: (entry: string) => Promise<void>;
  private changed: () => void;

  /**
   * @param present the state as it is now
   * @param go brings back a state
   * @param changed called when undo or redo became possible or impossible
   */
  constructor(present: () => string, go: (entry: string) => Promise<void>, changed: () => void = () => {}) {
    this.present = present; this.go = go; this.changed = changed;
  }

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  /** Remembers a state, by default the present one, before it changes. */
  remember(entry = this.present()): void {
    this.past.push(entry);
    if (this.past.length > LIMIT) this.past.shift();
    this.future.length = 0;
    this.changed();
  }
  undo(): Promise<void> { return this.travel(this.past, this.future); }
  redo(): Promise<void> { return this.travel(this.future, this.past); }

  /** Takes the newest entry of one list, puts the present state on the other, and brings the entry back. */
  private travel(from: string[], to: string[]): Promise<void> {
    const step = this.journey.then(async () => {
      const entry = from.pop();
      if (entry === undefined) return;
      to.push(this.present());
      try { await this.go(entry); } finally { this.changed(); }
    });
    this.journey = step.catch(() => undefined);
    return step;
  }
}
