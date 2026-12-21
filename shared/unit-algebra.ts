/**
 * Units as something to calculate with (#56): a unit text such as "kWh",
 * "kg/hL" or "m/s²" read as a dimension (powers of base quantities) and a
 * scale to the base unit. Formulas then work out the unit of their result
 * (shared/formula-units.ts) and Validate warns where units do not fit.
 *
 * Attributes still store their unit as free text. A word this file does not
 * know ("doses", "vials", "berths") counts as a quantity of its own, so
 * adding doses to vials is caught while doses per vial still divides.
 */

import { numberLiteral } from "./formula";

/** Base quantities and their powers, e.g. { length: 1, time: -1 } for a speed. */
export type Dimension = Record<string, number>;

export interface Unit {
  dimension: Dimension;
  /** How many base units one of this unit is (1 km = 1000 m: 1000). */
  scale: number;
  /** The unit as written, for messages. */
  text: string;
}

type BaseUnit = { dimension: Dimension; scale: number };

const L = "length";
const M = "mass";
const T = "time";
const I = "current";
const TEMP = "temperature";
const DATA = "data";

const base = (dimension: Dimension, scale = 1): BaseUnit => ({ dimension, scale });

/** Units that take SI prefixes (k, M, m, µ, …). */
const PREFIXABLE: Record<string, BaseUnit> = {
  m: base({ [L]: 1 }),
  g: base({ [M]: 1 }, 0.001),
  t: base({ [M]: 1 }, 1000),
  s: base({ [T]: 1 }),
  L: base({ [L]: 3 }, 0.001),
  l: base({ [L]: 3 }, 0.001),
  N: base({ [M]: 1, [L]: 1, [T]: -2 }),
  J: base({ [M]: 1, [L]: 2, [T]: -2 }),
  Wh: base({ [M]: 1, [L]: 2, [T]: -2 }, 3600),
  W: base({ [M]: 1, [L]: 2, [T]: -3 }),
  Pa: base({ [M]: 1, [L]: -1, [T]: -2 }),
  Hz: base({ [T]: -1 }),
  A: base({ [I]: 1 }),
  Ah: base({ [I]: 1, [T]: 1 }, 3600),
  V: base({ [M]: 1, [L]: 2, [T]: -3, [I]: -1 }),
  Ω: base({ [M]: 1, [L]: 2, [T]: -3, [I]: -2 }),
  F: base({ [M]: -1, [L]: -2, [T]: 4, [I]: 2 }),
  B: base({ [DATA]: 1 }, 8),
  bit: base({ [DATA]: 1 }),
  VA: base({ [M]: 1, [L]: 2, [T]: -3 }),
  var: base({ [M]: 1, [L]: 2, [T]: -3 }),
};

const PREFIXES: Record<string, number> = {
  p: 1e-12, n: 1e-9, µ: 1e-6, μ: 1e-6, u: 1e-6, m: 1e-3, c: 1e-2, d: 1e-1, h: 1e2, k: 1e3, M: 1e6, G: 1e9, T: 1e12,
};

const DAY = 86400;
const PI = Math.PI;

/** Units written as they are (checked before prefixes, so "min" is a minute, not a milli-inch). */
const NAMED: Record<string, BaseUnit> = {
  min: base({ [T]: 1 }, 60),
  h: base({ [T]: 1 }, 3600),
  hr: base({ [T]: 1 }, 3600),
  d: base({ [T]: 1 }, DAY),
  day: base({ [T]: 1 }, DAY),
  wk: base({ [T]: 1 }, 7 * DAY),
  week: base({ [T]: 1 }, 7 * DAY),
  month: base({ [T]: 1 }, (365.25 / 12) * DAY),
  a: base({ [T]: 1 }, 365.25 * DAY),
  yr: base({ [T]: 1 }, 365.25 * DAY),
  year: base({ [T]: 1 }, 365.25 * DAY),
  in: base({ [L]: 1 }, 0.0254),
  ft: base({ [L]: 1 }, 0.3048),
  yd: base({ [L]: 1 }, 0.9144),
  mi: base({ [L]: 1 }, 1609.344),
  nmi: base({ [L]: 1 }, 1852),
  ha: base({ [L]: 2 }, 10000),
  gal: base({ [L]: 3 }, 0.003785411784),
  lb: base({ [M]: 1 }, 0.45359237),
  oz: base({ [M]: 1 }, 0.028349523125),
  kn: base({ [L]: 1, [T]: -1 }, 1852 / 3600),
  mph: base({ [L]: 1, [T]: -1 }, 1609.344 / 3600),
  "g₀": base({ [L]: 1, [T]: -2 }, 9.80665),
  rpm: base({ [T]: -1 }, 1 / 60),
  bar: base({ [M]: 1, [L]: -1, [T]: -2 }, 1e5),
  mbar: base({ [M]: 1, [L]: -1, [T]: -2 }, 100),
  psi: base({ [M]: 1, [L]: -1, [T]: -2 }, 6894.757293168),
  K: base({ [TEMP]: 1 }),
  "°C": base({ [TEMP]: 1 }),
  "°F": base({ [TEMP]: 1 }, 5 / 9),
  "°": base({}, PI / 180),
  deg: base({}, PI / 180),
  rad: base({}),
  "%": base({}, 0.01),
  "‰": base({}, 0.001),
  ppm: base({}, 1e-6),
  pcs: base({}),
  pc: base({}),
  piece: base({}),
  x: base({}),
  "×": base({}),
  "€": base({ EUR: 1 }),
  EUR: base({ EUR: 1 }),
  $: base({ USD: 1 }),
  USD: base({ USD: 1 }),
  "£": base({ GBP: 1 }),
  GBP: base({ GBP: 1 }),
  // Levels in decibels are added and subtracted as plain numbers (dBW + dB - dBi).
  dB: base({}),
  dBW: base({}),
  dBm: base({}),
  dBi: base({}),
  dBc: base({}),
  dBA: base({}),
};

const SUPERSCRIPTS: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁻": "-" };

/** One factor of a unit text without its power: a named unit, a prefixed one, or a word of its own. */
function baseOf(symbol: string): BaseUnit {
  if (NAMED[symbol]) return NAMED[symbol];
  if (PREFIXABLE[symbol]) return PREFIXABLE[symbol];
  for (const [prefix, factor] of Object.entries(PREFIXES)) {
    const rest = symbol.slice(prefix.length);
    if (symbol.startsWith(prefix) && PREFIXABLE[rest]) {
      const unit = PREFIXABLE[rest];
      return base(unit.dimension, unit.scale * factor);
    }
  }
  // A plural of a known unit ("days", "hours", "pieces").
  if (symbol.length > 2 && symbol.endsWith("s") && NAMED[symbol.slice(0, -1)]) return NAMED[symbol.slice(0, -1)];
  // A word of its own: doses and dose are the same quantity.
  const word = symbol.toLowerCase().replace(/(?<=..)s$/, "");
  return base({ [`"${word}"`]: 1 });
}

const multiply = (into: Dimension, by: Dimension, power: number) => {
  for (const [quantity, exponent] of Object.entries(by)) {
    const next = (into[quantity] ?? 0) + exponent * power;
    if (Math.abs(next) < 1e-9) delete into[quantity];
    else into[quantity] = next;
  }
};

/**
 * Reads a unit text: factors joined by "·", "*", "." or a space, one "/"
 * (everything after it divides), powers as "²", "^2" or "-1". Undefined for
 * an empty text. "per" works as "/" ("doses per vial").
 */
export function parseUnit(text: string | undefined | null): Unit | undefined {
  const written = (text ?? "").trim();
  if (!written) return undefined;
  const normalized = written
    .replace(/[()[\]]/g, " ")
    .replace(/\s+per\s+/gi, "/")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+/g, (power) => `^${Array.from(power, (char) => SUPERSCRIPTS[char]).join("")}`);
  const [numerator, ...rest] = normalized.split("/");
  const dimension: Dimension = {};
  let scale = 1;
  const add = (part: string, sign: number) => {
    for (const factor of part.split(/[·*\s]+|(?<=[a-zA-Z])\.(?=[a-zA-Z])/).filter(Boolean)) {
      const match = /^(.+?)(?:\^?(-?\d+))?$/.exec(factor)!;
      const symbol = match[1];
      const power = (match[2] ? Number(match[2]) : 1) * sign;
      // A bare number ("1000 m³") scales the unit.
      if (/^\d+(\.\d+)?$/.test(symbol)) {
        scale *= Number(symbol) ** power;
        continue;
      }
      const unit = baseOf(symbol);
      multiply(dimension, unit.dimension, power);
      scale *= unit.scale ** power;
    }
  };
  add(numerator, 1);
  for (const part of rest) add(part, -1);
  return { dimension, scale, text: written };
}

export const dimensionless = (text = ""): Unit => ({ dimension: {}, scale: 1, text });

export function sameDimension(a: Unit, b: Unit): boolean {
  const keys = new Set([...Object.keys(a.dimension), ...Object.keys(b.dimension)]);
  return Array.from(keys).every((key) => Math.abs((a.dimension[key] ?? 0) - (b.dimension[key] ?? 0)) < 1e-9);
}

/** Whether two numbers are the same scale, up to rounding. */
export const sameScale = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));

/** Whether a unit names a quantity of its own ("doses"), which no conversion reaches. */
export const hasOwnWords = (unit: Unit) => Object.keys(unit.dimension).some((quantity) => quantity.startsWith('"'));

export function unitProduct(a: Unit, b: Unit, power = 1): Unit {
  const dimension = { ...a.dimension };
  multiply(dimension, b.dimension, power);
  const right = power === -1 && /[/·]/.test(b.text) ? `(${b.text})` : b.text;
  const text = !a.text ? (power === 1 ? b.text : b.text ? `1/${right}` : "") : !b.text ? a.text : `${a.text}${power === 1 ? "·" : "/"}${right}`;
  return { dimension, scale: a.scale * b.scale ** power, text };
}

export function unitPower(unit: Unit, power: number): Unit {
  const dimension: Dimension = {};
  multiply(dimension, unit.dimension, power);
  return { dimension, scale: unit.scale ** power, text: unit.text ? `${unit.text}^${power}` : "" };
}

/** The factor that turns a value in `from` into one in `to` (MWh to kWh: 1000). */
export const conversionFactor = (from: Unit, to: Unit) => from.scale / to.scale;

/**
 * A factor as a message writes it, in a form a formula reads as it stands,
 * because a unit warning says "multiply by …" and people type it in: 1000,
 * 0.001, 0.000000001, 1/24, 1/3.6. Never with a thousands separator or an
 * exponent (1,000 and 1e-9 do not read), and a factor that has no short
 * decimal but a short reciprocal is written as one divided by it, so that it
 * is exact (1/24, not 0.0417). Others are rounded: 39.3701, 0.278.
 */
export function formatFactor(factor: number): string {
  const short = Number(factor.toPrecision(6));
  if (sameScale(short, factor)) return numberLiteral(short);
  const reciprocal = Number((1 / factor).toPrecision(6));
  if (sameScale(1 / reciprocal, factor)) return `1/${numberLiteral(reciprocal)}`;
  return numberLiteral(Number(factor.toPrecision(factor >= 1 ? 6 : 3)));
}

/** The quantity a dimension measures, when it is a common one, for messages ("an energy"). */
export function describeDimension(unit: Unit): string {
  const known: Array<[string, Dimension]> = [
    ["a length", { [L]: 1 }], ["an area", { [L]: 2 }], ["a volume", { [L]: 3 }], ["a mass", { [M]: 1 }],
    ["a time", { [T]: 1 }], ["a speed", { [L]: 1, [T]: -1 }], ["an energy", { [M]: 1, [L]: 2, [T]: -2 }],
    ["a power", { [M]: 1, [L]: 2, [T]: -3 }], ["a force", { [M]: 1, [L]: 1, [T]: -2 }],
    ["a pressure", { [M]: 1, [L]: -1, [T]: -2 }], ["a frequency", { [T]: -1 }], ["a temperature", { [TEMP]: 1 }],
    ["an amount of data", { [DATA]: 1 }], ["a plain number", {}],
  ];
  const match = known.find(([, dimension]) => sameDimension(unit, { dimension, scale: 1, text: "" }));
  return match ? match[0] : unit.text ? `"${unit.text}"` : "a value";
}
