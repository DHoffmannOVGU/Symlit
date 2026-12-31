/** Round numbers that cover a range of values, a handful of them. */
export function ticksOf(low: number, high: number, wanted = 4): number[] {
  if (!(high > low)) {
    const about = Math.abs(low) || 1;
    return [low - about / 2, low, low + about / 2];
  }
  const rough = (high - low) / wanted;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= rough)!;
  const ticks: number[] = [];
  for (let index = Math.floor(low / step + 1e-9); index * step < high + step * (1 - 1e-9); index += 1) ticks.push(Number((index * step).toPrecision(12)));
  return ticks;
}

/** The ticks of a value axis. `fromZero`: bars, whose length is the value. */
export function scaleOf(values: number[], fromZero = false): number[] {
  if (values.length === 0) return [0, 1];
  const [low, high] = values.reduce(([least, most], value) => [Math.min(least, value), Math.max(most, value)], [Infinity, -Infinity]);
  if (fromZero) return low === 0 && high === 0 ? [0, 1] : ticksOf(Math.min(0, low), Math.max(0, high));
  // From 0 where that costs no more than half the height; a pressure of 149 to 192 bar is shown for itself.
  const from = low > 0 && low < high / 2 ? 0 : low;
  // A curve that moves by a rounding is a straight line.
  const flat = high - from <= 1e-6 * Math.max(Math.abs(high), Math.abs(low));
  return flat ? ticksOf(high, high) : ticksOf(from, high);
}

export const tickText = (tick: number) =>
  tick.toLocaleString("en", { maximumSignificantDigits: 6, notation: Math.abs(tick) >= 1e6 ? "compact" : "standard" });

export const short = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);
