import { useMemo, useRef, useState } from "react";
import type { SheetTable } from "@shared/sheets";
import { scaleOf, short, tickText } from "@/lib/chart-scale";
import { cn } from "@/lib/utils";
import { chartsOfSheet, undrawnColumns, type SheetChart } from "./sheet-charts";

/*
 * The charts above a sheet (#281), drawn as the curves of a balance space
 * are (BalanceCurves.tsx), over rows instead of time.
 */

const WIDTH = 760;
const HEIGHT = 220;
const LEFT = 52;
const RIGHT = 16;
const TOP = 20;
const BOTTOM = 24;
/** About what a letter of the axis takes. */
const LETTER = 5.6;
const LONGEST_NAME = 16;

export function SheetCharts({ table }: { table: SheetTable }) {
  const charts = useMemo(() => chartsOfSheet(table), [table]);
  const undrawn = useMemo(() => undrawnColumns(table), [table]);
  if (table.rows.length === 0 || (charts.length === 0 && undrawn.length === 0)) return null;
  return (
    <section className="balance-curves grid grid-cols-[repeat(auto-fit,minmax(min(100%,640px),1fr))] gap-4 p-3" aria-label="Charts" data-testid="sheet-charts">
      {charts.map((chart, index) => (
        <Chart key={index} chart={chart} />
      ))}
      {undrawn.length > 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="sheet-charts-empty">
          No numbers to draw yet: {undrawn.join(", ")}.
        </p>
      ) : null}
    </section>
  );
}

function Chart({ chart }: { chart: SheetChart }) {
  const area = useRef<SVGSVGElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const { series, places, parts, unit, note } = chart;
  const bars = series.filter(({ kind }) => kind === "bars");
  const ticks = useMemo(
    () => scaleOf(series.flatMap(({ values }) => values.filter((value) => value !== null)), series.some(({ kind }) => kind === "bars")),
    [series],
  );
  const [bottom, top] = [ticks[0], ticks[ticks.length - 1]];
  const slot = (WIDTH - LEFT - RIGHT) / places.length;
  const x = (place: number) => LEFT + (place + 0.5) * slot;
  const y = (value: number) => TOP + ((top - value) / (top - bottom)) * (HEIGHT - TOP - BOTTOM);
  const colour = (index: number) => `var(--curve-${index + 1})`;

  const names = places.map((name) => short(name, LONGEST_NAME));
  // As many names as fit side by side.
  const every = Math.ceil((Math.max(...names.map((name) => name.length)) * LETTER + 8) / slot);
  const begins = new Set(parts.map(({ from }) => from));
  const partOf = (place: number) => [...parts].reverse().find(({ from }) => from <= place)?.name;

  /** A line stops at an empty cell and where the level above changes. */
  const path = (values: Array<number | null>) =>
    values
      .map((value, place) => {
        if (value === null) return "";
        const begun = place > 0 && values[place - 1] !== null && !begins.has(place);
        return `${begun ? "L" : "M"}${x(place).toFixed(1)},${y(value).toFixed(1)}`;
      })
      .join("");
  /** A value with an empty cell or a part's end on either side has no line, and one place alone has none. */
  const alone = (values: Array<number | null>, place: number) =>
    (place === 0 || values[place - 1] === null || begins.has(place)) && (place === values.length - 1 || values[place + 1] === null || begins.has(place + 1));
  const barWidth = Math.min(28, (slot * 0.8) / Math.max(1, bars.length));

  const follow = (clientX: number) => {
    const box = area.current?.getBoundingClientRect();
    if (!box) return;
    setAt(Math.max(0, Math.min(places.length - 1, Math.floor(((clientX - box.left) * (WIDTH / box.width) - LEFT) / slot))));
  };
  const valueText = (value: number | null) => (value === null ? "no value" : `${value.toLocaleString("en", { maximumSignificantDigits: 6 })}${unit ? ` ${unit}` : ""}`);
  return (
    <figure className="m-0 min-w-0 max-w-[900px]" data-testid="sheet-chart">
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        {unit ? <span className="font-medium text-foreground">{unit}</span> : null}
        {series.map(({ header, kind }, index) => (
          <span key={index} className="inline-flex items-center gap-1">
            <span className={cn("inline-block w-3", kind === "bars" ? "h-2.5 rounded-[2px]" : "h-0.5")} style={{ background: colour(index) }} aria-hidden />
            {header}
          </span>
        ))}
      </figcaption>
      <div className="relative">
        <svg
          ref={area}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="block w-full outline-none focus-visible:ring-1 focus-visible:ring-ring"
          role="img"
          tabIndex={0}
          aria-label={`${series.map(({ header }) => header).join(", ")}${unit ? ` in ${unit}` : ""}, from ${places[0]} to ${places[places.length - 1]}`}
          onPointerMove={(event) => follow(event.clientX)}
          onPointerLeave={() => setAt(null)}
          onBlur={() => setAt(null)}
          onKeyDown={(event) => {
            const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            if (step === 0) return;
            event.preventDefault();
            setAt(Math.max(0, Math.min(places.length - 1, (at ?? (step > 0 ? -1 : places.length)) + step)));
          }}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={LEFT} x2={WIDTH - RIGHT} y1={y(tick)} y2={y(tick)} className={tick === 0 ? "stroke-muted-foreground" : "stroke-border"} strokeWidth={1} />
              <text x={LEFT - 6} y={y(tick) + 3.5} textAnchor="end" className="fill-muted-foreground text-[10px] tabular-nums">
                {tickText(tick)}
              </text>
            </g>
          ))}
          {parts.map(({ from, name }, index) => {
            const room = ((parts[index + 1]?.from ?? places.length) - from) * slot;
            return (
              <g key={from}>
                {from > 0 ? <line x1={LEFT + from * slot} x2={LEFT + from * slot} y1={4} y2={HEIGHT - BOTTOM} className="stroke-border" strokeWidth={1} strokeDasharray="3 3" /> : null}
                {room > 24 ? (
                  <text x={LEFT + from * slot + 4} y={12} className="fill-muted-foreground text-[10px]">
                    {short(name, Math.floor((room - 8) / LETTER))}
                  </text>
                ) : null}
              </g>
            );
          })}
          {names.map((name, place) =>
            place % every === 0 ? (
              <text key={place} x={x(place)} y={HEIGHT - 8} textAnchor="middle" className="fill-muted-foreground text-[10px]" data-testid="sheet-chart-place">
                {name}
              </text>
            ) : null,
          )}
          {at === null ? null : <rect x={LEFT + at * slot} y={TOP} width={slot} height={HEIGHT - TOP - BOTTOM} className="fill-muted-foreground" opacity={0.12} />}
          {series.map(({ kind, values, header }, index) =>
            kind === "bars" ? (
              <g key={index} fill={colour(index)}>
                {values.map((value, place) =>
                  value === null ? null : (
                    <rect
                      key={place}
                      x={x(place) + (bars.findIndex((bar) => bar === series[index]) - bars.length / 2) * barWidth}
                      y={Math.min(y(value), y(0))}
                      width={Math.max(0.5, barWidth - (barWidth > 4 ? 1 : 0))}
                      height={Math.abs(y(value) - y(0))}
                      data-testid={`sheet-chart-bar-${header}`}
                    />
                  ),
                )}
              </g>
            ) : null,
          )}
          {series.map(({ kind, values, header }, index) =>
            kind === "line" ? (
              <g key={index}>
                <path d={path(values)} fill="none" stroke={colour(index)} strokeWidth={2} strokeLinejoin="round" data-testid={`sheet-chart-line-${header}`} />
                {values.map((value, place) =>
                  value !== null && (place === at || alone(values, place)) ? (
                    <circle key={place} cx={x(place)} cy={y(value)} r={place === at ? 4 : 2.5} fill={colour(index)} className="stroke-background" strokeWidth={place === at ? 2 : 0} />
                  ) : null,
                )}
              </g>
            ) : null,
          )}
        </svg>
        {at !== null && at < places.length ? (
          <div
            className="pointer-events-none absolute top-0 z-20 rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm"
            style={x(at) > WIDTH / 2 ? { right: `${(1 - (LEFT + at * slot) / WIDTH) * 100 + 1}%` } : { left: `${((LEFT + (at + 1) * slot) / WIDTH) * 100 + 1}%` }}
            data-testid="sheet-chart-reading"
          >
            <div className="text-muted-foreground">{[partOf(at), places[at]].filter(Boolean).join(", ")}</div>
            {series.map(({ header, values }, index) => (
              <div key={index} className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="inline-block h-0.5 w-3" style={{ background: colour(index) }} aria-hidden />
                <span className="font-semibold tabular-nums">{valueText(values[at])}</span>
                <span className="text-muted-foreground">{header}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      {note ? (
        <p className="text-xs text-muted-foreground" data-testid="sheet-chart-note">
          {note}
        </p>
      ) : null}
    </figure>
  );
}
