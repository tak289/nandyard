/**
 * Flags of drawn elements that are shown as classes. With every answer of the engine all pins and wires are looked at,
 * but only those whose flags have changed are touched. Uses no browser API besides the class list.
 */
export class Marks {
  private names: string[];
  private known = new WeakMap<object, number>();

  /** @param names the classes, in the order in which set() takes the flags; a new element has none of them */
  constructor(...names: string[]) { this.names = names; }

  /**
   * Sets all flags of an element.
   * @returns true if one of them has changed
   */
  set(element: Pick<Element, "classList">, ...flags: boolean[]): boolean {
    let now = 0;
    for (let i = 0; i < flags.length; i++) if (flags[i]) now |= 1 << i;
    const before = this.known.get(element) ?? 0;
    if (now === before) return false;
    this.known.set(element, now);
    this.names.forEach((name, i) => { if ((now ^ before) & (1 << i)) element.classList.toggle(name, !!(now & (1 << i))); });
    return true;
  }
}

/** Hands a value on only if it differs from the last one for the same receiver. */
export class Changes<Receiver extends object> {
  private known = new WeakMap<Receiver, string>();
  /** True if the value is new for this receiver. Values are compared by their contents. */
  differs(receiver: Receiver, value: unknown): boolean {
    const text = JSON.stringify(value) ?? "";
    if (this.known.get(receiver) === text) return false;
    this.known.set(receiver, text);
    return true;
  }
}
