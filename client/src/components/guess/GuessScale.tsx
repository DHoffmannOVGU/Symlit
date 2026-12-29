import { useEffect, useState } from "react";
import type { Argument } from "@shared/guess-first";
import { withUnit } from "./words";

/** The guess and the model's number on one line from zero. The model's starts at the guess and moves to its place. */
export function GuessScale({ argument, unit }: { argument: Argument; unit?: string }) {
  const { value, guess } = argument;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const waiting = setTimeout(() => setShown(true), 60);
    return () => clearTimeout(waiting);
  }, []);
  const at = (number: number) => (number / (Math.max(value, guess) * 1.12)) * 100;
  const model = at(shown ? value : guess);
  // A label stays inside the line at both ends.
  const label = (position: number) => ({ left: `${position}%`, transform: `translateX(-${Math.min(100, Math.max(0, position))}%)` });
  return (
    <div className="py-1 text-sm" data-testid="guess-scale">
      <div className="relative h-6">
        <span className="absolute whitespace-nowrap font-semibold text-accent-text" style={label(at(guess))}>
          You: {withUnit(guess, unit)}
        </span>
      </div>
      <div className="relative h-5">
        <div className="absolute inset-x-0 top-2 h-1 rounded bg-fg/15" />
        <div className="absolute top-2 h-1 bg-warning transition-all duration-1000 ease-out" style={{ left: `${Math.min(model, at(guess))}%`, width: `${Math.abs(model - at(guess))}%` }} />
        <div className="absolute top-0.5 h-4 w-4 -translate-x-1/2 rounded-full border-2 border-primary bg-background" style={{ left: `${at(guess)}%` }} />
        <div className="absolute top-0.5 h-4 w-4 -translate-x-1/2 rounded-full bg-fg transition-all duration-1000 ease-out" style={{ left: `${model}%` }} />
      </div>
      <div className="relative h-6">
        <span className="absolute whitespace-nowrap font-semibold transition-all duration-1000 ease-out" style={label(model)} data-testid="text-model-says">
          The model: {withUnit(value, unit)}
        </span>
      </div>
    </div>
  );
}
