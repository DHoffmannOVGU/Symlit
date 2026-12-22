/*
 * The arithmetic behind solving a loop of formulas as a set of equations
 * (RelatedCalculator.solveLoop): a loop with tear values x and one round of
 * the loop F(x) has its value where F(x) = x. Newton's method needs how F
 * answers a nudge of each tear value (the matrix J), a linear solve, and
 * how much comes back per round (the spectral radius of J): below 1, plain
 * repetition of the loop would close in on the same value.
 */

/**
 * Solves A·x = b by elimination with row pivoting; null when A cannot be
 * inverted. `floor` is the size below which a pivot counts as zero (the
 * noise of a matrix that was measured, not given).
 */
export function solveLinear(matrix: number[][], right: number[], floor = 0): number[] | null {
  const n = right.length;
  const a = matrix.map((row, index) => [...row, right[index]]);
  const size = Math.max(1e-300, ...a.map((row) => Math.max(...row.slice(0, n).map(Math.abs))));
  for (let column = 0; column < n; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < n; row += 1) {
      if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
    }
    if (!(Math.abs(a[pivot][column]) > Math.max(floor, 1e-11 * size))) return null;
    [a[column], a[pivot]] = [a[pivot], a[column]];
    for (let row = column + 1; row < n; row += 1) {
      const factor = a[row][column] / a[column][column];
      if (factor === 0) continue;
      for (let k = column; k <= n; k += 1) a[row][k] -= factor * a[column][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row -= 1) {
    let sum = a[row][n];
    for (let k = row + 1; k < n; k += 1) sum -= a[row][k] * x[k];
    x[row] = sum / a[row][row];
  }
  return x.every(Number.isFinite) ? x : null;
}

/**
 * How much of a nudge is left after one round of the loop, in the long run:
 * the spectral radius of J, as the limit of ‖J^k‖^(1/k), by squaring J forty
 * times (k = 2^40) with the size taken out at each step.
 */
export function spectralRadius(matrix: number[][]): number {
  const n = matrix.length;
  const size = (m: number[][]) => Math.sqrt(m.reduce((sum, row) => sum + row.reduce((s, v) => s + v * v, 0), 0));
  let norm = size(matrix);
  if (!(norm > 0) || !Number.isFinite(norm)) return norm > 0 ? Infinity : 0;
  let m = matrix.map((row) => row.map((value) => value / norm));
  let log = Math.log(norm);
  const SQUARINGS = 40;
  for (let step = 0; step < SQUARINGS; step += 1) {
    const next = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i += 1) {
      for (let k = 0; k < n; k += 1) {
        const value = m[i][k];
        if (value === 0) continue;
        for (let j = 0; j < n; j += 1) next[i][j] += value * m[k][j];
      }
    }
    norm = size(next);
    // J^k is exactly 0: nothing comes back after a few rounds.
    if (!(norm > 0)) return 0;
    m = next.map((row) => row.map((value) => value / norm));
    log = 2 * log + Math.log(norm);
  }
  return Math.exp(log / 2 ** SQUARINGS);
}
