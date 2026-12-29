import { useState } from "react";
import { convertedQuantity, isStoredNumber, pastedCells, readNumber, readQuantity } from "@/lib/number-text";
import { Input } from "./input";

interface NumberInputProps extends Omit<React.ComponentProps<typeof Input>, "type" | "value" | "onChange"> {
  value: string | number | null | undefined;
  /** The number with a point, or, when it cannot be read, the text as typed: never another number. */
  onValueChange: (value: string) => void;
  /** Takes several pasted cells; gives false when they do not fit. Without it they are refused. */
  onPasteCells?: (values: string[]) => boolean;
  /** The unit the number is in, and what takes a number typed with a unit: "1000 kg" (#570). */
  unit?: string;
  onQuantityChange?: (value: string, unit: string) => void;
}

/** Typed halfway: a sign, or an exponent that is still to come. */
const isHalfTyped = (text: string) => /^\s*[-+\u2212]?$|e[-+]?$/i.test(text);

/**
 * A field for a number that takes both 3.2 and 3,2 (#483). A browser's own
 * number field drops a comma that is not its language's, which turns 3,2 into
 * 32 without a word. What cannot be read is said under the field.
 */
export function NumberInput({ value, onValueChange, onPasteCells, unit = "", onQuantityChange, onBlur, onKeyDown, "data-testid": testId, ...props }: NumberInputProps & { "data-testid"?: string }) {
  // The text as typed, while it stands for the value; the value itself once the field is left.
  const [typed, setTyped] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const stored = value == null ? "" : String(value);
  const reading = typed === null ? null : readNumber(typed);
  // Kept while it still stands for the value, which may be stored as a number: "5." is 5.
  const amount = (text: string) => Number(text) || 0;
  const given = reading?.text ?? typed;
  const current = given !== null && (given === stored || amount(given) === amount(stored)) ? typed : null;
  const shown = current ?? stored;

  const chosen = unit.trim();
  // With its unit: read once the field is left or Enter pressed, since "130 m" may become "130 mm".
  const quantity = onQuantityChange ? readQuantity(stored) : null;
  const other = quantity && chosen && quantity.unit !== chosen ? quantity : null;
  const takeQuantity = () => {
    if (!quantity || other || !onQuantityChange) return false;
    setTyped(null);
    onQuantityChange(quantity.value, quantity.unit);
    return true;
  };
  const converted = other && convertedQuantity(other, chosen);

  const problem = (() => {
    if (refused) return refused;
    if (other) return current === null ? `The unit here is ${chosen}.` : null;
    if (quantity) return null;
    if (current !== null) return isHalfTyped(current) ? null : readNumber(current).problem ?? null;
    if (isStoredNumber(stored)) return null;
    const read = readNumber(stored);
    return read.problem ?? `Not a number to formulas: write ${read.text}.`;
  })();

  const take = (text: string) => {
    setRefused(null);
    setTyped(text);
    onValueChange(readNumber(text).text ?? text);
  };

  return (
    <div className="min-w-0 flex-1">
      <Input
        {...props}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={shown}
        aria-invalid={problem ? true : undefined}
        data-testid={testId}
        onChange={(event) => take(event.target.value)}
        onKeyDown={(event) => {
          // The first Enter reads the unit; the panel's own Enter comes after it.
          if (event.key === "Enter" && quantity) {
            event.preventDefault();
            event.stopPropagation();
            if (!takeQuantity()) setTyped(null);
            return;
          }
          onKeyDown?.(event);
        }}
        onBlur={(event) => {
          takeQuantity();
          setTyped(null);
          setRefused(null);
          onBlur?.(event);
        }}
        onPaste={(event) => {
          // The browser would join the cells to one long number.
          const cells = pastedCells(event.clipboardData.getData("text"));
          if (!cells) return;
          event.preventDefault();
          const numbers = cells.map((cell) => readNumber(cell).text);
          if (onPasteCells && numbers.every((number) => number !== undefined) && onPasteCells(numbers as string[])) {
            setTyped(null);
            setRefused(null);
            return;
          }
          setRefused(
            onPasteCells
              ? `Nothing pasted: ${cells.length} cells do not fit here, or are not all numbers.`
              : `Nothing pasted: ${cells.length} cells, and one number fits here.`,
          );
        }}
      />
      {problem ? (
        // Takes the field's width, so that a message does not widen a table's column.
        <p className="mt-0.5 w-0 min-w-full text-[11px] leading-tight text-destructive" role="alert" data-testid={testId ? `${testId}-problem` : undefined}>
          {problem}
          {other && current === null && !refused ? (
            <>
              {converted !== null ? (
                <button type="button" className="ml-1 underline" onClick={(event) => { event.stopPropagation(); onValueChange(converted); }} data-testid={testId ? `${testId}-convert` : undefined}>
                  Write {converted} {chosen}
                </button>
              ) : null}
              <button type="button" className="ml-1 underline" onClick={(event) => { event.stopPropagation(); onQuantityChange?.(other.value, other.unit); }} data-testid={testId ? `${testId}-use-unit` : undefined}>
                Use {other.unit}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
