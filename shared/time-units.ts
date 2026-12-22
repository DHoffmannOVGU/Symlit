/** The units a time span, `time` and a stock's rate are given in, with their length in seconds. */
export const TIME_UNITS = {
  s: { seconds: 1, name: "second" },
  min: { seconds: 60, name: "minute" },
  h: { seconds: 3600, name: "hour" },
  d: { seconds: 86_400, name: "day" },
  wk: { seconds: 604_800, name: "week" },
  a: { seconds: 31_557_600, name: "year" },
} as const;

export type TimeUnit = keyof typeof TIME_UNITS;
export const TIME_UNIT_KEYS = Object.keys(TIME_UNITS) as [TimeUnit, ...TimeUnit[]];

const WORDS: ReadonlyMap<string, TimeUnit> = new Map(
  TIME_UNIT_KEYS.flatMap((unit): Array<[string, TimeUnit]> => [
    [unit, unit],
    [TIME_UNITS[unit].name, unit],
    [`${TIME_UNITS[unit].name}s`, unit],
  ]),
);

/** The time unit a word names: h, hour, hours. */
export const timeUnitOf = (word: string): TimeUnit | undefined => WORDS.get(word.trim().toLowerCase());

export const secondsOf = (unit: TimeUnit) => TIME_UNITS[unit].seconds;

/** An amount of time as it is said: "6 h", with six significant digits. */
export const timeText = (seconds: number, unit: TimeUnit) => `${Number((seconds / secondsOf(unit)).toPrecision(6))} ${unit}`;
