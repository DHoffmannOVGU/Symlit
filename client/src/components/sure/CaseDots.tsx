import { useEffect, useMemo, useRef, useState } from "react";
import type { Outcome } from "@shared/how-sure";
import { frameFor, placeDots, ticksFor, xOf } from "./dot-layout";
import { amount, caseTest, withUnit } from "./words";

const LEFT = 24;
const TOP = 30;
const FOOT = 48;

/**
 * An outcome as 100 dots, each an equally likely case. `known`: the same 100
 * cases once one guess is known; the dots move there and the axis stays.
 */
export function CaseDots({ outcome, known, height }: { outcome: Outcome; known: number[] | null; height: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(Math.max(320, element.clientWidth)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const inner = width - 2 * LEFT;
  const tall = height - TOP - FOOT;
  const holds = outcome.gives === "tag" ? "fill-primary" : "fill-destructive";
  const test = useMemo(() => caseTest(outcome), [outcome]);
  const frame = useMemo(
    () =>
      outcome.cases
        ? frameFor(outcome.cases, inner, tall, [...(test ? [test.at] : []), ...(outcome.asWritten !== null ? [outcome.asWritten] : [])], test)
        : null,
    [outcome, inner, tall, test],
  );

  // A rule that is only yes or no: a block of dots, those that hold first.
  if (!outcome.cases || !frame) {
    const radius = 8;
    return (
      <div ref={box} data-testid="plot-how-sure">
        <svg width={width} height={TOP + 4 * 24} role="img" aria-label={`Holds in ${outcome.chance} of 100 cases`}>
          {Array.from({ length: 100 }, (_, index) => (
            <circle
              key={index}
              cx={LEFT + 10 + (index % 25) * 24}
              cy={TOP + 10 + Math.floor(index / 25) * 24}
              r={radius}
              className={index < (outcome.chance ?? 0) ? holds : "fill-slate-400"}
            />
          ))}
        </svg>
      </div>
    );
  }

  const cases = known ?? outcome.cases;
  const places = placeDots(frame, cases, test);
  const entered = outcome.asWritten;
  const at = (value: number) => LEFT + xOf(frame, value);
  const anchor = (x: number) => (x < 90 ? "start" : x > width - 90 ? "end" : "middle");
  return (
    <div ref={box} data-testid="plot-how-sure">
      <svg width={width} height={height} role="img" aria-label={`${outcome.subject ?? outcome.title} in 100 equally likely cases`}>
        {ticksFor(frame.from, frame.to, inner / 110).map((tick) => (
          <g key={tick}>
            <line x1={at(tick)} x2={at(tick)} y1={TOP + tall} y2={TOP + tall + 5} className="stroke-border" />
            <text x={at(tick)} y={TOP + tall + 18} textAnchor="middle" className="fill-muted-foreground text-[11px] tabular-nums">
              {amount(tick)}
            </text>
          </g>
        ))}
        <line x1={LEFT} x2={LEFT + inner} y1={TOP + tall + 0.5} y2={TOP + tall + 0.5} className="stroke-border" />
        {/* A new outcome or another width is drawn afresh; only a guess becoming known moves the dots. */}
        <g key={`${outcome.id} ${width} ${frame.from} ${frame.to}`}>
        {places.map((place, index) => (
          <circle
            // The same case keeps its dot when a guess becomes known, so it is seen to move.
            key={index}
            r={frame.radius}
            className={test ? (test.holds(cases[index]) ? holds : "fill-slate-400") : index < 10 || index >= 90 ? "fill-primary/35" : "fill-primary"}
            style={{ transform: `translate(${LEFT + place.x}px, ${TOP + place.y}px)`, transition: "transform 350ms ease, fill 350ms ease" }}
          >
            <title>{withUnit(cases[index], outcome.unit)}</title>
          </circle>
        ))}
        </g>
        {test ? (
          <g>
            <line x1={at(test.at)} x2={at(test.at)} y1={TOP - 8} y2={TOP + tall} className="stroke-foreground" strokeWidth={1.5} />
            <text x={at(test.at)} y={TOP - 14} textAnchor={anchor(at(test.at))} className="fill-foreground text-xs font-medium">
              {outcome.limit === 0 ? "even" : `limit ${withUnit(test.at, outcome.unit)}`}
            </text>
          </g>
        ) : null}
        {entered !== null ? (
          <g>
            <path d={`M${at(entered)} ${TOP + tall + 22} l5 8 h-10 z`} className="fill-foreground" />
            <text x={at(entered)} y={TOP + tall + 43} textAnchor={anchor(at(entered))} className="fill-foreground text-xs">
              as entered: {withUnit(entered, outcome.unit)}
            </text>
          </g>
        ) : null}
      </svg>
    </div>
  );
}
