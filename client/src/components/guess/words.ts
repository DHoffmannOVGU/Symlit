import { timesOff, type Argument, type Clue, type Question, type Turned, type Way } from "@shared/guess-first";

/** A number as finely as somebody would say it: three figures, and whole from a hundred on. */
export function amount(value: number): string {
  const digits = Math.max(0, 2 - Math.floor(Math.log10(Math.abs(value) || 1)));
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: Math.min(8, digits) }).format(value);
}
export const withUnit = (value: number, unit?: string) => `${amount(value)}${unit ? ` ${unit}` : ""}`;

/** "81 % more", "3 times as much", "a tenth": how one number stands to another. */
export function comparedWith(value: number, base: number): string {
  const ratio = value / base;
  if (!Number.isFinite(ratio) || ratio <= 0) return "";
  if (ratio >= 2) return `${amount(ratio)} times as much`;
  if (ratio <= 0.5) return `${amount(1 / ratio)} times less`;
  const percent = Math.abs(ratio - 1) * 100;
  return `${percent < 1 ? "less than 1" : Math.round(percent)} % ${ratio > 1 ? "more" : "less"}`;
}

export type Closeness = "same" | "close" | "apart" | "far";
/** How near a guess came: a twentieth, a quarter, twice. */
export function closeness(guess: number, value: number): Closeness {
  const off = timesOff(guess, value);
  return off <= 1.05 ? "same" : off <= 1.25 ? "close" : off <= 2 ? "apart" : "far";
}
export const CLOSENESS: Record<Closeness, string> = {
  same: "You and the model agree.",
  close: "You and the model are close.",
  apart: "You and the model see this differently.",
  far: "You and the model are far apart here.",
};

/** What an entered number would have to be. */
export function needsText(way: Way): string {
  if (way.each) return `each ${comparedWith(way.needs, 1)}`;
  // As finely as the difference asks for: 1,361 → 5,900 and 9.80665 → 9.829.
  const digits = 1 - Math.floor(Math.log10(Math.abs(way.needs - way.value) || 1));
  const scale = 10 ** digits;
  const plain = (value: number) => new Intl.NumberFormat("en-US", { maximumSignificantDigits: 8 }).format(value);
  return `${plain(way.value)} → ${plain(Math.round(way.needs * scale) / scale)}${way.unit ? ` ${way.unit}` : ""}`;
}

export const clueText = (clue: Clue) => `${clue.name} of ${clue.of}: ${withUnit(clue.value, clue.unit)}`;

export const turnedText = ({ rule, elements }: Turned) => `“${rule}” (${elements.length > 2 ? `${elements.length} elements` : elements.join(", ")})`;

/** What somebody made of the difference. */
export type Verdict =
  | { kind: "way"; way: Way }
  /** All the numbers are a little off, by this share. */
  | { kind: "together"; off: number }
  /** The model leaves something out. */
  | { kind: "missing"; what: string }
  | { kind: "model" };

export interface Answered {
  question: Question;
  argument: Argument;
  clues: number;
  verdict: Verdict | null;
}

const said = ({ question, argument }: Answered) =>
  `${question.name} of ${question.element}: the model says ${withUnit(argument.value, question.unit)}, expected was ${withUnit(argument.guess, question.unit)}.`;

/** What is worth looking into after the guesses, as a text to take along. */
export function toCheckText(model: string, answered: Answered[]): string {
  const lines = answered.flatMap((entry) => {
    const { verdict } = entry;
    if (!verdict || verdict.kind === "model") return [];
    const why =
      verdict.kind === "way"
        ? `Check ${verdict.way.name} of ${verdict.way.of}: ${needsText(verdict.way)} would explain it.`
        : verdict.kind === "together"
          ? `Check the numbers behind it: each ${Math.round(verdict.off * 100)} % off would explain it.`
          : `The model may leave something out${verdict.what ? `: ${verdict.what}` : "."}`;
    return [`- ${said(entry)} ${why}`];
  });
  return [`${model}: where the model and what we expected differ`, "", ...(lines.length > 0 ? lines : ["Nothing to check."])].join("\n");
}
