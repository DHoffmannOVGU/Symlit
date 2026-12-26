import { caseHolds, middleOf, type Ask, type Guess, type Outcome } from "@shared/how-sure";

export function amount(value: number): string {
  const size = Math.abs(value);
  const digits = size >= 1000 ? 0 : size >= 100 ? 1 : size >= 1 ? 2 : 3;
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: digits }).format(value);
}
export const withUnit = (value: number, unit?: string) => `${amount(value)}${unit ? ` ${unit}` : ""}`;

/** A span of a result, rounded to what its width makes worth saying: 152.9 to 200.1 is "153 to 200". */
export function spanText(low: number, high: number, unit?: string): string {
  const width = high - low;
  const round = (value: number) => {
    if (width <= 0) return amount(value);
    const step = 10 ** Math.floor(Math.log10(width) - 1);
    const digits = Math.max(0, -Math.floor(Math.log10(step)));
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: Math.min(6, digits) }).format(Math.round(value / step) * step);
  };
  const [from, to] = [round(low), round(high)];
  return `${from === to ? from : `${from} to ${to}`}${unit ? ` ${unit}` : ""}`;
}

export const caseTest = (outcome: Pick<Outcome, "operator" | "limit">) =>
  outcome.operator !== undefined && outcome.limit !== undefined
    ? { at: outcome.limit, holds: (value: number) => caseHolds(value, outcome.operator!, outcome.limit!) }
    : undefined;

export const valueText = (guess: Guess) =>
  guess.parts ? guess.parts.map((part) => amount(part.value)).join(" / ") + " %" : withUnit(guess.value, guess.unit);

/** What a guess is taken as, and why. */
export function widthText(guess: Guess): string {
  if (guess.kind === "split") return `${guess.parts?.map((part) => part.name).join(" / ")}. Always adds up to 100 %`;
  const taken = guess.low === guess.high ? "taken as exact" : `taken as ${amount(guess.low)} to ${withUnit(guess.high, guess.unit)}`;
  return `${taken}: ${guess.why}`;
}

/** Where a guess turns a rule on its own, asked from the value entered: "Could it be above 311 patients/day?" */
export function turnText(ask: Ask, guess: Guess): string | null {
  if (!ask.turns) return null;
  const enteredAbove = ask.turns.holds === "above" ? guess.value >= ask.turns.at : guess.value > ask.turns.at;
  return `Could it be ${enteredAbove ? "below" : "above"} ${withUnit(ask.turns.at, guess.unit)}?`;
}

/** The questions as a text to send or to take into a meeting. */
export function questionsText(outcome: Outcome, asks: Ask[], guesses: ReadonlyMap<string, Guess>): string {
  const lines = [`Questions about ${outcome.title} (${outcome.element})`, ""];
  if (outcome.kind === "rule") lines.push(`With the numbers as rough as they are, this holds in ${outcome.chance} of 100 cases.`);
  else if (outcome.cases) {
    const { low, high } = middleOf(outcome.cases);
    lines.push(`The model says ${withUnit(outcome.asWritten ?? 0, outcome.unit)}. With the numbers as rough as they are, 8 of 10 cases lie at ${spanText(low, high, outcome.unit)}.`);
  }
  lines.push("");
  asks.forEach((ask, index) => {
    const guess = guesses.get(ask.key);
    if (!guess) return;
    const turn = turnText(ask, guess);
    const taken = guess.kind === "split" ? "" : `, taken as ${amount(guess.low)} to ${withUnit(guess.high, guess.unit)}`;
    lines.push(`${index + 1}. ${guess.name} of ${guess.of}: the model says ${valueText(guess)}${taken}.${turn ? ` ${turn} That alone would change the answer.` : ""}`);
  });
  return lines.join("\n");
}
