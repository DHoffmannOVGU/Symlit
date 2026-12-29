import { convertedValue, hasOwnWords, parseUnit } from "@shared/unit-algebra";
import { findUnit } from "@shared/units";

/**
 * Reads a number as a person types or pastes it, in the notation of their
 * country (#483): 3.2 and 3,2, 1200.50, 1.200,50, 1,200.50 and 1 200. What is
 * stored is always written with a point. A text that can mean two numbers is
 * asked about, never guessed.
 */
export type NumberReading = { text: string; problem?: undefined } | { text?: undefined; problem: string };

const PLAIN = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
export const NOT_A_NUMBER = "Not a number: enter the number alone.";

/** A number as Symlit stores it and calculates with it; an empty value is fine too. */
export const isStoredNumber = (value: unknown): boolean => {
  const text = value == null ? "" : String(value).trim();
  return text === "" || Number.isFinite(Number(text));
};

export function readNumber(typed: string): NumberReading {
  const text = typed.trim().replace(/^\u2212/, "-");
  if (text === "" || PLAIN.test(text)) return { text };

  const [, sign, whole, exponent] = /^([+-]?)(.*?)(e[+-]?\d+)?$/i.exec(text) ?? [];
  if (!whole) return { problem: NOT_A_NUMBER };
  const result = (digits: string): NumberReading => {
    const plain = `${sign}${digits}${exponent ?? ""}`;
    return PLAIN.test(plain) ? { text: plain } : { problem: NOT_A_NUMBER };
  };

  // 1 200,50 and 1'200.50: the last mark is the decimal one, the thousands are in threes.
  const spaced = /^(\d{1,3}(?:[\s'’]\d{3})+)(?:[.,](\d*))?$/.exec(whole);
  if (spaced) return result(spaced[1].replace(/\D/g, "") + (spaced[2] ? `.${spaced[2]}` : ""));
  // 1.200,50 and 1,200.50, and 1.200.300 and 1,200,300.
  const both = /^(\d{1,3}(?:\.\d{3})+),(\d*)$/.exec(whole) ?? /^(\d{1,3}(?:,\d{3})+)\.(\d*)$/.exec(whole);
  if (both) return result(both[1].replace(/\D/g, "") + (both[2] ? `.${both[2]}` : ""));
  if (/^\d{1,3}(\.\d{3}){2,}$/.test(whole) || /^\d{1,3}(,\d{3}){2,}$/.test(whole)) return result(whole.replace(/\D/g, ""));
  // 1,200 is 1200 to some and 1.2 to others; 0,200 and 1234,567 can only be decimal.
  if (/^[1-9]\d{0,2},\d{3}$/.test(whole)) {
    const thousands = `${sign}${whole.replace(",", "")}`;
    return { problem: `Can mean two numbers: write ${thousands} or ${Number(`${sign}${whole.replace(",", ".")}`)}.` };
  }
  if (/^\d*,\d*$/.test(whole) && /\d/.test(whole)) return result(whole.replace(",", "."));
  return { problem: NOT_A_NUMBER };
}

/**
 * A number typed with its unit, as it stands on a plate or in a logbook
 * (#570): "1000 kg", "3,2 m³". Null for a plain number, and when the number
 * or the unit cannot be read.
 */
export function readQuantity(typed: string): { value: string; unit: string } | null {
  const [, number, unit] = /^([+\-\u2212]?[\d.,\s'’]*\d[.,]?(?:e[+-]?\d+)?)\s*([^\d\s.,'’].*)$/i.exec(typed.trim()) ?? [];
  if (!number || readNumber(typed).text !== undefined) return null;
  const value = readNumber(number).text;
  const symbol = findUnit(unit)?.unit.symbol ?? unit.trim();
  const parsed = parseUnit(symbol);
  return value && (findUnit(symbol) || (parsed && !hasOwnWords(parsed))) ? { value, unit: symbol } : null;
}

/** The number in the unit it is wanted in, short enough to read; null when the units do not convert. */
export function convertedQuantity({ value, unit }: { value: string; unit: string }, to: string): string | null {
  const [from, target] = [parseUnit(unit), parseUnit(to)];
  const converted = from && target ? convertedValue(Number(value), from, target) : null;
  return converted === null ? null : String(Number(converted.toPrecision(8)));
}

/** What a pasted text holds when it is several cells of a spreadsheet, or null for a single one. */
export function pastedCells(text: string): string[] | null {
  const cells = text.replace(/\s+$/, "").split(/\r\n|[\t\n\r]/).map((cell) => cell.trim());
  return cells.length > 1 ? cells : null;
}
