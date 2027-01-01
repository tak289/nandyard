/**
 * Boolean algebra for the truth table: finds a shortest sum of products for a function that is given by its
 * truth table (method of Quine and McCluskey). Uses no browser API.
 */

/** A product term: the variables where mask has a 0 bit must have the level given in value. */
export interface Implicant { value: number; mask: number }

/** Number of 1 bits. */
const bits = (n: number): number => { let count = 0; for (; n; n &= n - 1) count++; return count; };

/**
 * Finds a small set of product terms that is 1 for exactly the given rows.
 * @param variables number of variables, at most 16
 * @param minterms numbers of the rows with result 1; the first variable is the highest bit
 * @returns the terms; an empty list means "always 0", a term with a full mask "always 1"
 */
export function minimize(variables: number, minterms: number[]): Implicant[] {
  const full = (1 << variables) - 1, key = (i: Implicant) => i.value + "/" + i.mask;
  let level = new Map<string, Implicant>();
  for (const m of new Set(minterms)) level.set(m + "/0", { value: m, mask: 0 });
  const primes: Implicant[] = [];
  // Combine terms that differ in exactly one variable until nothing combines any more.
  while (level.size) {
    const next = new Map<string, Implicant>(), used = new Set<string>(), list = [...level.values()];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j], difference = a.value ^ b.value;
      if (a.mask !== b.mask || bits(difference) !== 1) continue;
      const merged = { value: a.value & ~difference, mask: a.mask | difference };
      next.set(key(merged), merged); used.add(key(a)); used.add(key(b));
    }
    for (const term of list) if (!used.has(key(term))) primes.push(term);
    level = next;
  }
  // Choose terms that cover every row: first those that are the only cover of a row, then the widest ones.
  const covers = (term: Implicant, m: number) => (m & ~term.mask & full) === term.value;
  let open = [...new Set(minterms)];
  const chosen: Implicant[] = [];
  const take = (term: Implicant) => { chosen.push(term); open = open.filter((m) => !covers(term, m)); };
  for (const m of [...open]) {
    if (!open.includes(m)) continue;
    const candidates = primes.filter((term) => covers(term, m));
    if (candidates.length === 1) take(candidates[0]);
  }
  const rest = smallestCover(primes, open, covers);
  if (rest) { for (const term of rest) take(term); }
  while (open.length) {
    let best = primes[0], bestCount = -1;
    for (const term of primes) {
      const count = open.filter((m) => covers(term, m)).length;
      if (count > bestCount || (count === bestCount && bits(term.mask) > bits(best.mask))) { best = term; bestCount = count; }
    }
    take(best);
  }
  return chosen.sort((a, b) => b.value - a.value || a.mask - b.mask);
}

/**
 * Smallest set of terms that covers all rows, and among those the one with the fewest letters.
 * @returns null if the search takes too long; that happens only with many variables
 */
function smallestCover(primes: Implicant[], rows: number[], covers: (term: Implicant, m: number) => boolean): Implicant[] | null {
  const sets = primes.map((term) => ({ term, rows: new Set(rows.filter((m) => covers(term, m))) })).filter((s) => s.rows.size);
  // A term costs more than any number of letters; a set bit of the mask is a letter less.
  const cost = (term: Implicant): number => 1000 - bits(term.mask);
  let best: Implicant[] | null = null, bestCost = Infinity, steps = 0;
  const widest = sets.reduce((n, s) => Math.max(n, s.rows.size), 1);
  const search = (open: number[], chosen: Implicant[], spent: number): void => {
    if (!open.length) { if (spent < bestCost) { best = chosen; bestCost = spent; } return; }
    if (++steps > 50_000 || spent + Math.ceil(open.length / widest) * 980 >= bestCost) return;
    // Branch on the row with the fewest terms.
    let choices = sets;
    for (const m of open) { const list = sets.filter((s) => s.rows.has(m)); if (list.length < choices.length || choices === sets) choices = list; }
    const gain = (s: (typeof sets)[number]): number => open.filter((m) => s.rows.has(m)).length * 1000 + bits(s.term.mask);
    for (const s of [...choices].sort((a, b) => gain(b) - gain(a))) search(open.filter((m) => !s.rows.has(m)), [...chosen, s.term], spent + cost(s.term));
  };
  search(rows, [], 0);
  return steps > 50_000 ? null : best;
}

/**
 * Layout of a Karnaugh map: the first half of the variables selects the row, the rest the column, both in
 * Gray code, so that neighbouring cells differ in one variable.
 * @returns the bit patterns of rows and columns in the order they are drawn; the row number of the truth
 *          table for a cell is (row << columnBits) | column
 */
export function karnaugh(variables: number): { rows: number[]; columns: number[]; rowBits: number; columnBits: number } {
  const rowBits = Math.floor(variables / 2), columnBits = variables - rowBits;
  const gray = (bitCount: number) => Array.from({ length: 1 << bitCount }, (_, i) => i ^ (i >> 1));
  return { rows: gray(rowBits), columns: gray(columnBits), rowBits, columnBits };
}

/**
 * Writes terms as a formula, for example "A·¬B + C".
 * @param names names of the variables, the first one belongs to the highest bit
 */
export function formula(terms: Implicant[], names: string[]): string {
  if (!terms.length) return "0";
  const n = names.length;
  const products = terms.map((term) => names
    .map((name, i) => ((term.mask >> (n - 1 - i)) & 1 ? "" : ((term.value >> (n - 1 - i)) & 1 ? name : "¬" + name)))
    .filter(Boolean).join("·"));
  return products.some((p) => p === "") ? "1" : products.join(" + ");
}
