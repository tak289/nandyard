/**
 * Automatic arrangement of the boards on the bench.
 *
 * Boards are placed in rows that together fill a rectangle of roughly the shape of the window. Boards that
 * share many wires end up close to each other, and the sequence runs in a serpentine (left to right, then
 * right to left in the next row), so that neighbours in the sequence are also neighbours on the bench and the
 * bus cable stays short. Uses no browser API.
 */

/** A board to place: its reference and size. */
export interface Box { ref: string; w: number; h: number }
/** Top left corner of every board. */
export type Positions = Record<string, { x: number; y: number }>;

/** Free space between boards in a row, and between rows (wires hang below the boards). */
const GAP_X = 90, GAP_Y = 130;

/** Key of an unordered pair of boards. */
const pairKey = (a: string, b: string): string => (a < b ? a + "|" + b : b + "|" + a);

/**
 * Counts the wires between every pair of boards.
 * @param wires board references of the two ends of every wire
 */
export function connectionWeights(wires: [string, string][]): Map<string, number> {
  const weights = new Map<string, number>();
  for (const [a, b] of wires) if (a !== b) weights.set(pairKey(a, b), (weights.get(pairKey(a, b)) || 0) + 1);
  return weights;
}

/** Places a sequence of boards in the given number of rows, serpentine, and returns the positions with the size. */
function pack(sequence: Box[], rows: number): { positions: Positions; w: number; h: number } {
  const total = sequence.reduce((sum, box) => sum + box.w + GAP_X, 0), target = total / rows;
  // Cut the sequence into rows of about equal width.
  const lines: Box[][] = [[]];
  let width = 0;
  for (const box of sequence) {
    const line = lines[lines.length - 1];
    if (line.length && lines.length < rows && width + (box.w + GAP_X) / 2 > target) { lines.push([box]); width = box.w + GAP_X; }
    else { line.push(box); width += box.w + GAP_X; }
  }
  const positions: Positions = {};
  let y = 0, w = 0;
  lines.forEach((line, index) => {
    // Every second row runs from right to left, so the sequence continues where the row above ended.
    const ordered = index % 2 ? [...line].reverse() : line;
    let x = 0;
    for (const box of ordered) { positions[box.ref] = { x, y }; x += box.w + GAP_X; }
    w = Math.max(w, x - GAP_X);
    y += Math.max(...line.map((box) => box.h)) + GAP_Y;
  });
  // Rows that run from right to left end at the right edge, below the end of the row above.
  lines.forEach((line, index) => {
    if (!(index % 2)) return;
    const rowWidth = line.reduce((sum, box) => sum + box.w + GAP_X, -GAP_X);
    for (const box of line) positions[box.ref].x += w - rowWidth;
  });
  return { positions, w, h: y - GAP_Y };
}

/** Total length of all wires between board centres, plus the length of the bus cable along the sequence. */
function cost(sequence: Box[], positions: Positions, weights: Map<string, number>): number {
  const centre = (box: Box) => ({ x: positions[box.ref].x + box.w / 2, y: positions[box.ref].y + box.h / 2 });
  let sum = 0;
  for (let i = 0; i < sequence.length; i++) {
    const a = centre(sequence[i]);
    for (let j = i + 1; j < sequence.length; j++) {
      // The bus cable between neighbours counts like two wires.
      const weight = (weights.get(pairKey(sequence[i].ref, sequence[j].ref)) || 0) + (j === i + 1 ? 2 : 0);
      if (!weight) continue;
      const b = centre(sequence[j]);
      sum += weight * (Math.abs(a.x - b.x) + Math.abs(a.y - b.y));
    }
  }
  return sum;
}

/**
 * Finds a good arrangement.
 * @param boxes the boards in their present order; the first one stays first (top left)
 * @param weights number of wires per pair of boards, see connectionWeights
 * @param aspect width divided by height of the space to fill
 * @returns the position of every board and the order in which the bus cable should run
 */
export function arrange(boxes: Box[], weights: Map<string, number>, aspect: number): { positions: Positions; order: string[] } {
  if (!boxes.length) return { positions: {}, order: [] };
  const weight = (a: Box, b: Box) => weights.get(pairKey(a.ref, b.ref)) || 0;

  // Start sequence: always append the board with the most wires to those already placed, the latest counting most.
  const sequence = [boxes[0]], rest = boxes.slice(1);
  while (rest.length) {
    let best = 0, bestScore = -1;
    rest.forEach((candidate, i) => {
      const score = sequence.reduce((sum, placed, k) => sum + weight(placed, candidate) * (1 + k / sequence.length), 0);
      if (score > bestScore) { bestScore = score; best = i; }
    });
    sequence.push(rest.splice(best, 1)[0]);
  }

  let bestResult: { positions: Positions; order: string[] } | null = null, bestScore = Infinity;
  for (let rows = 1; rows <= Math.min(boxes.length, 5); rows++) {
    // Improve the sequence for this number of rows by swapping two boards as long as that shortens the wires.
    const current = [...sequence];
    let packed = pack(current, rows), length = cost(current, packed.positions, weights);
    for (let improved = true, rounds = 0; improved && rounds < 20; rounds++) {
      improved = false;
      for (let i = 1; i < current.length; i++) for (let j = i + 1; j < current.length; j++) {
        [current[i], current[j]] = [current[j], current[i]];
        const trial = pack(current, rows), trialLength = cost(current, trial.positions, weights);
        if (trialLength < length - 1e-6) { packed = trial; length = trialLength; improved = true; }
        else [current[i], current[j]] = [current[j], current[i]];
      }
    }
    // A shape far from that of the window wastes space, so it is penalized.
    const shape = Math.abs(Math.log((packed.w / Math.max(1, packed.h)) / aspect));
    const score = (length + 200 * current.length) * (1 + shape);
    if (score < bestScore) { bestScore = score; bestResult = { positions: packed.positions, order: current.map((box) => box.ref) }; }
  }
  return bestResult as { positions: Positions; order: string[] };
}
