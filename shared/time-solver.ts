import { solveLinear, spectralRadius } from "./loop-solver";

/*
 * Stocks over time (RelatedCalculator): amounts y whose rates of change
 * f(t, y) follow from the model's formulas. `followOverTime` follows them over
 * a span, `settle` finds where they stop changing.
 *
 * A recycle loop mixes in a minute and collects its inerts over days: such a
 * stiff set of stocks forces an explicit method to steps of the fastest one
 * for the whole span. The method here is the linearly implicit Euler step,
 * (I − hJ)·Δ = h·f with a measured J, extrapolated from 1, 2, 3 … substeps
 * (Deuflhard's scheme, SEULEX in Hairer & Wanner, Solving ODEs II): it stays
 * stable at any step size, and the difference between two extrapolations
 * tells the error, which sets the step.
 *
 * Rates may jump, where a formula compares the time (`if(time < 6, …)`).
 * `nextBreak` names those moments, and steps end on them.
 */

/** The state at one moment. Where rates jump, a moment has two points: just before it and from it on. */
export interface TimePoint {
  time: number;
  /** The moment just before a jump, seen from the left. */
  before: boolean;
  values: number[];
  rates: number[];
}

export interface TimeProblem {
  start: number[];
  span: number;
  /** The grid results are wanted on; also the longest step, so that nothing shorter than it is stepped over unseen. */
  step: number;
  /** How large each amount typically is, for its accuracy. */
  typical: number[];
  /** The rates of change per unit of time. Throws when a formula gives none. */
  rates(time: number, values: number[], before: boolean): number[];
  /** The first moment after `time` at which rates jump, as far as known from the rates calculated so far. */
  nextBreak(time: number): number | null;
}

/** The rates could not be calculated, or the solver got stuck, at a moment of the span. */
export class TimeSolverError extends Error {
  constructor(
    readonly time: number,
    message: string,
    readonly reason?: unknown,
  ) {
    super(message);
  }
}

const TOLERANCE = 1e-6;
const SUBSTEPS = [1, 2, 3, 4, 5, 6];
const MAX_STEPS = 20_000;
/** Jumps at a level on the way to one stop: more, and a flow switches on and off without end. */
const MAX_CROSSED = 30;
const SWITCHING =
  "a flow switches on and off without end, because switching it moves the amount back across the limit that switched it. Let it close over a short stretch instead of at once: [flow] * max(0, min(1, ([limit] - [level]) / 0.001))";

/** How the rates answer a nudge of each amount: column j is ∂f/∂y_j. Measured. */
function answers(rates: (values: number[]) => number[], values: number[], at: number[], typical: number[]): number[][] {
  const n = values.length;
  const matrix = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let column = 0; column < n; column += 1) {
    const nudge = 1e-7 * Math.max(Math.abs(values[column]), typical[column]);
    const moved = [...values];
    moved[column] += nudge;
    const actual = moved[column] - values[column];
    const answer = rates(moved);
    for (let row = 0; row < n; row += 1) matrix[row][column] = (answer[row] - at[row]) / actual;
  }
  return matrix;
}

/** (I − hJ), with rows and columns scaled so that amounts of any size are solved alike. */
function implicitStep(matrix: number[][], h: number, right: number[], typical: number[]): number[] | null {
  const scaled = matrix.map((row, i) => row.map((value, j) => (i === j ? 1 : 0) - (h * value * typical[j]) / typical[i]));
  // Row equilibration: a fast stock's row is large next to a slow one's.
  const rhs = right.map((value, i) => value / typical[i]);
  scaled.forEach((row, i) => {
    const size = Math.max(...row.map(Math.abs));
    if (!(size > 0)) return;
    for (let j = 0; j < row.length; j += 1) row[j] /= size;
    rhs[i] /= size;
  });
  const solved = solveLinear(scaled, rhs, 1e-300);
  return solved ? solved.map((value, i) => value * typical[i]) : null;
}

export function followOverTime(problem: TimeProblem): TimePoint[] {
  const { span, rates, nextBreak } = problem;
  const n = problem.start.length;
  const typical = problem.typical.map((value) => (value > 0 && Number.isFinite(value) ? value : 1));
  const smallest = 1e-11 * span;
  const rateAt = (time: number, values: number[], before: boolean) => {
    const result = rates(time, values, before);
    if (!result.every(Number.isFinite)) throw new Error("A rate of change is not a finite number.");
    return result;
  };
  let time = 0;
  let values = [...problem.start];
  let f: number[];
  try {
    f = rateAt(0, values, false);
  } catch (error) {
    throw new TimeSolverError(0, (error as Error).message, error);
  }
  const points: TimePoint[] = [{ time: 0, before: false, values, rates: f }];
  let h = problem.step / 10;
  let grid = 1;
  let steps = 0;
  /** Jumps at a level gone across since the last stop, and when the first was. */
  let crossed = 0;
  let crossedFrom = 0;
  let trouble: unknown = null;
  while (time < span - smallest) {
    steps += 1;
    if (steps > MAX_STEPS || crossed > MAX_CROSSED) {
      throw new TimeSolverError(crossed > 0 ? crossedFrom : time, SWITCHING);
    }
    while (Math.min(span, grid * problem.step) <= time + smallest) grid += 1;
    const wanted = Math.min(span, grid * problem.step);
    const jump = nextBreak(time + smallest);
    let end = wanted;
    let atJump = false;
    if (jump !== null && jump <= wanted + smallest) {
      end = jump;
      atJump = true;
    }
    // The whole way to the next stop, or two halves rather than a sliver at the end.
    let size = Math.min(h, end - time);
    let reaches = size >= end - time - smallest;
    if (!reaches && size > (end - time) / 2) size = (end - time) / 2;
    if (reaches) size = end - time;

    let accepted: number[] | null = null;
    let error = Infinity;
    let order = 1;
    /** The step with this matrix in its implicit part: extrapolated until two estimates agree. */
    const attempt = (matrix: number[][] | null) => {
      accepted = null;
      error = Infinity;
      /** Aitken–Neville: `last[k]` is the estimate from the substep counts j−k … j. */
      let last: number[][] = [];
      for (let j = 0; j < SUBSTEPS.length; j += 1) {
        const count = SUBSTEPS[j];
        const sub = size / count;
        let y = values;
        for (let index = 1; index <= count; index += 1) {
          const ends = index === count;
          const slope = rateAt(ends ? time + size : time + index * sub, y, ends);
          const change = slope.map((value) => value * sub);
          const move = matrix ? implicitStep(matrix, sub, change, typical) : change;
          if (!move) throw new Error("The step could not be solved.");
          y = y.map((value, i) => value + move[i]);
        }
        const row = [y];
        for (let k = 1; k <= j; k += 1) {
          const ratio = count / SUBSTEPS[j - k];
          row.push(row[k - 1].map((value, i) => value + (value - last[k - 1][i]) / (ratio - 1)));
        }
        last = row;
        if (j < 2) continue;
        const best = row[j];
        const before = row[j - 1];
        error = Math.max(
          ...best.map((value, i) => Math.abs(value - before[i]) / (TOLERANCE * Math.max(Math.abs(value), Math.abs(values[i]), typical[i]))),
        );
        order = j + 1;
        if (error <= 1) {
          accepted = best;
          return;
        }
        if (!Number.isFinite(error)) return;
      }
    };
    /**
     * An amount that stood still although its rate at both ends says it moves:
     * the nudge that measured the matrix crossed a jump of the rates (a flow
     * that changes at a level), which then looks like a force holding it there.
     */
    const stuck = (to: number[]) => {
      const end = rateAt(time + size, to, true);
      return to.some((value, i) => {
        const least = size * Math.min(Math.abs(f[i]), Math.abs(end[i]));
        return f[i] * end[i] > 0 && least > 1e-5 * typical[i] && Math.abs(value - values[i]) < 0.2 * least;
      });
    };
    /**
     * A jump of the rates inside the step that no substep began behind (a pump
     * that stops when the tank is full, just before the step's end): the
     * estimates agree, but the rate in the middle and at the end does not
     * bring the amounts where the step says. Amounts that answer faster than
     * the step are left out: their rate is a small difference of large ones.
     */
    const skipped = (to: number[], matrix: number[][]) => {
      const end = rateAt(time + size, to, true);
      const middle = rateAt(time + size / 2, between({ time: 0, values, rates: f }, { time: size, values: to, rates: end }, size / 2), false);
      return to.some((value, i) => {
        const speed = matrix[i].reduce((sum, entry, j) => sum + Math.abs((entry * typical[j]) / typical[i]), 0);
        if (speed * size > 1) return false;
        const moved = (size / 6) * (f[i] + 4 * middle[i] + end[i]);
        const most = size * Math.max(Math.abs(f[i]), Math.abs(middle[i]), Math.abs(end[i]));
        return Math.abs(value - values[i] - moved) > Math.max(0.003 * most, 1e-8 * typical[i]);
      });
    };
    try {
      const matrix = answers((moved) => rateAt(time, moved, false), values, f, typical);
      attempt(matrix);
      if (accepted && stuck(accepted)) attempt(null);
      if (accepted && skipped(accepted, matrix)) {
        accepted = null;
        error = Infinity;
      }
    } catch (failure) {
      trouble = failure;
      accepted = null;
      error = Infinity;
    }
    // A jump met on the way (known only now): step up to it instead.
    const found = nextBreak(time + smallest);
    if (found !== null && found < time + size - smallest) {
      h = found - time;
      continue;
    }
    if (!accepted) {
      if (size <= 10 * smallest) {
        if (trouble) throw new TimeSolverError(time, (trouble as Error).message, trouble);
        // Rates that jump where an amount crosses a limit: the jump lies inside this sliver, go across it.
        accepted = values.map((value, i) => value + size * f[i]);
        if (crossed === 0) crossedFrom = time;
        crossed += 1;
      } else {
        h = size * (Number.isFinite(error) ? Math.max(0.1, Math.min(0.5, 0.8 * error ** (-1 / order))) : 0.2);
        continue;
      }
    }
    trouble = null;
    time = reaches ? end : time + size;
    if (reaches) crossed = 0;
    values = accepted;
    const jumps = reaches && atJump;
    try {
      f = rateAt(time, values, jumps || time >= span - smallest);
      points.push({ time, before: jumps && time < span - smallest, values, rates: f });
      if (jumps && time < span - smallest) {
        f = rateAt(time, values, false);
        points.push({ time, before: false, values, rates: f });
      }
    } catch (failure) {
      throw new TimeSolverError(time, (failure as Error).message, failure);
    }
    for (let i = 0; i < n; i += 1) typical[i] = Math.max(typical[i], 1e-3 * Math.abs(values[i]));
    const grow = error > 0 ? 0.8 * error ** (-1 / order) : 5;
    const next = size * Math.max(0.2, Math.min(5, grow));
    // A step cut short by a stop says nothing against the size the solver had reached.
    h = reaches ? Math.max(next, Math.min(h, problem.step)) : next;
  }
  return points;
}

/** The amounts at a moment between two points, by the cubic through both with their rates. */
export function between(a: Pick<TimePoint, "time" | "values" | "rates">, b: Pick<TimePoint, "time" | "values" | "rates">, time: number): number[] {
  const h = b.time - a.time;
  if (!(h > 0)) return b.values;
  const s = (time - a.time) / h;
  const [h00, h10, h01, h11] = [(1 + 2 * s) * (1 - s) ** 2, s * (1 - s) ** 2, s * s * (3 - 2 * s), s * s * (s - 1)];
  return a.values.map((value, i) => h00 * value + h10 * h * a.rates[i] + h01 * b.values[i] + h11 * h * b.rates[i]);
}

export type Settled = { values: number[] } | { problem: string; index?: number; rate?: number };

/**
 * Where the amounts stop changing: the state the rates lead to from `start`.
 * Follows them in implicit steps that grow as the rates shrink, which ends in
 * Newton's method on f(y) = 0, so it closes in on the state the model would
 * really settle at, and not on one it would leave again.
 */
export function settle(rates: (values: number[]) => number[], start: number[], given: number[]): Settled {
  const settled = settleFrom(rates, start, given, false);
  // A long step can land on a state that the amounts would really move away from (an empty culture that
  // would grow). Following the way there in short steps finds where they do go.
  return "values" in settled || settled.problem !== UNSTABLE ? settled : settleFrom(rates, start, given, true);
}

const UNSTABLE = "there is a state where nothing changes, but any disturbance grows, so the model never settles there";
/** The most an amount may move in a careful step, as a part of itself. */
const CAREFUL_MOVE = 0.2;

function settleFrom(rates: (values: number[]) => number[], start: number[], given: number[], careful: boolean): Settled {
  const typical = given.map((value) => (value > 0 && Number.isFinite(value) ? value : 1));
  let values = [...start];
  let f = rates(values);
  const speed = (at: number[]) => Math.max(...at.map((value, i) => Math.abs(value) / typical[i]));
  if (values.length === 0 || speed(f) === 0) return { values };
  let h = 0.1 / speed(f);
  for (let step = 0; step < (careful ? 4000 : 400); step += 1) {
    const matrix = answers(rates, values, f, typical);
    const move = implicitStep(matrix, h, f.map((value) => value * h), typical);
    let next: number[] | null = null;
    let fnext: number[] | null = null;
    if (careful && move?.some((value, i) => Math.abs(value) > CAREFUL_MOVE * Math.max(Math.abs(values[i]), 1e-9 * typical[i]))) {
      h /= 2;
      if (h * speed(f) > 1e-9) continue;
    }
    if (move && move.every(Number.isFinite)) {
      next = values.map((value, i) => value + move[i]);
      try {
        fnext = rates(next);
        if (!fnext.every(Number.isFinite)) fnext = null;
      } catch {
        // Too far: an amount below 0 under a root, for example. A smaller step then.
      }
    }
    if (!move || !next || !fnext) {
      h /= 10;
      if (h * speed(f) < 1e-12) return { problem: "the rates cannot be calculated on the way to where they are 0" };
      continue;
    }
    const size = next.map((value, i) => Math.max(Math.abs(value), typical[i]));
    const moved = Math.max(...move.map((value, i) => Math.abs(value) / size[i]));
    const slower = speed(f) / Math.max(speed(fnext), 1e-300);
    values = next;
    f = fnext;
    for (let i = 0; i < typical.length; i += 1) typical[i] = Math.max(typical[i], 1e-3 * Math.abs(values[i]));
    // Arrived: a step far longer than any time the stocks answer in no longer moves them.
    const slowness = Math.max(...matrix.map((row, i) => row.reduce((sum, value, j) => sum + Math.abs((value * typical[j]) / typical[i]), 0)));
    if (moved <= 1e-11 && (slowness === 0 || h * slowness > 1e6)) {
      if (slowness > 0) {
        const s = 10 * slowness;
        const n = values.length;
        // Growth factors of the scaled matrix over a short time 1/s: above 1, a disturbance grows.
        const inverse = Array.from({ length: n }, (_, column) =>
          implicitStep(matrix, 1 / s, typical.map((value, i) => (i === column ? value : 0)), typical)!.map((value, i) => value / typical[i]),
        );
        const growth = spectralRadius(inverse[0].map((_, row) => inverse.map((column) => column[row])));
        if (growth > 1 + 1e-6 / 10) return { problem: UNSTABLE };
      }
      return { values };
    }
    h *= Math.max(0.5, Math.min(100, slower * 2));
    if (!Number.isFinite(h) || h > 1e200) h = 1e200;
    if (values.some((value, i) => Math.abs(value) > 1e15 * Math.max(given[i] || 1, 1e-300))) break;
  }
  const worst = f.reduce((most, value, i) => (Math.abs(value) / typical[i] > Math.abs(f[most]) / typical[most] ? i : most), 0);
  return { problem: "never", index: worst, rate: f[worst] };
}
