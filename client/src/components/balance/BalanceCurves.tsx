import { useMemo, useRef, useState } from "react";
import { formatBalanceNumber, formatCurveNumber, type SpaceCurveValues } from "@shared/balance-spaces";
import type { TimeUnit } from "@shared/time-units";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/*
 * The curves of a balance space over its time span: one chart for each unit,
 * under each other on one time axis, so that no chart has two scales. The
 * pointer (or the arrow keys) reads all of them at one moment.
 */

const WIDTH = 520;
const HEIGHT = 170;
const LEFT = 48;
const TOP = 10;
const BOTTOM = 22;
/** Room for the names at the ends of the curves. */
const NAMES = 112;
/** Up to this many curves are named at their ends; more are named in the legend only. */
const NAMED_AT_END = 4;
const MAX_IN_CHART = 8;

interface Chart {
  unit: string;
  curves: SpaceCurveValues[];
}

/** Curves in one unit share a chart; a value without a unit has one of its own, and so does a ninth curve. */
export function chartsOf(curves: SpaceCurveValues[]): Chart[] {
  const charts: Chart[] = [];
  for (const curve of curves) {
    const chart = curve.unit ? charts.find((candidate) => candidate.unit === curve.unit && candidate.curves.length < MAX_IN_CHART) : undefined;
    if (chart) chart.curves.push(curve);
    else charts.push({ unit: curve.unit, curves: [curve] });
  }
  return charts;
}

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

const nameOf = (curve: SpaceCurveValues, all: SpaceCurveValues[]) =>
  all.every((other) => other.elementId === all[0].elementId) ? curve.attribute : `${curve.element}: ${curve.attribute}`;
const short = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);
const shown = (curve: SpaceCurveValues, index: number, none: string) => {
  const value = curve.points[index]?.value;
  return value === null || value === undefined ? none : formatCurveNumber(value, curve.points);
};

export function BalanceCurves({ curves, time, narrow }: { curves: SpaceCurveValues[]; time: { span: number; step: number; unit: TimeUnit }; narrow: boolean }) {
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const charts = useMemo(() => chartsOf(curves), [curves]);
  // All curves of a space have a value at the same moments.
  const moments = curves[0]?.points ?? [];
  if (moments.length === 0) return null;
  const grid = moments
    .map((point, index) => ({ time: point.time, index }))
    .filter(({ time: moment }, index) => {
      const steps = moment / time.step;
      return Math.abs(steps - Math.round(steps)) < 1e-6 && moments[index + 1]?.time !== moment;
    });
  return (
    <section className="balance-curves space-y-3" data-testid="balance-curves">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">
          Over {formatBalanceNumber(time.span)} {time.unit}
        </h3>
        <Button size="sm" variant="ghost" onClick={() => setTable(!table)} data-testid="button-balance-curves-table">
          {table ? "Show curves" : "Show as table"}
        </Button>
      </div>
      {table ? (
        <div className="max-h-[420px] overflow-auto">
          <table className="border-collapse text-sm tabular-nums" data-testid="balance-curves-table">
            <thead>
              <tr>
                <th className="sticky top-0 border bg-muted px-2 py-1 text-right font-semibold">{time.unit}</th>
                {curves.map((curve) => (
                  <th key={`${curve.elementId} ${curve.attributeId}`} className="sticky top-0 border bg-muted px-2 py-1 text-right font-semibold">
                    {nameOf(curve, curves)}
                    {curve.unit ? <span className="block font-normal text-muted-foreground">{curve.unit}</span> : null}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.map(({ time: moment, index }) => (
                <tr key={index}>
                  <td className="border px-2 py-0.5 text-right">{formatBalanceNumber(moment)}</td>
                  {curves.map((curve) => (
                    <td key={`${curve.elementId} ${curve.attributeId}`} className="border px-2 py-0.5 text-right">
                      {shown(curve, index, "–")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={cn("grid gap-x-6 gap-y-4", !narrow && "lg:grid-cols-2")}>
          {charts.map((chart, index) => (
            <CurveChart key={index} chart={chart} time={time} at={at} onAt={setAt} />
          ))}
        </div>
      )}
    </section>
  );
}

function CurveChart({
  chart,
  time,
  at,
  onAt,
}: {
  chart: Chart;
  time: { span: number; unit: TimeUnit };
  at: number | null;
  onAt: (index: number | null) => void;
}) {
  const area = useRef<SVGSVGElement>(null);
  // The crosshair runs through every chart; only the one pointed at says its values, so that the others stay in view.
  const [looked, setLooked] = useState(false);
  const { curves, unit } = chart;
  const named = curves.length > 1 && curves.length <= NAMED_AT_END;
  const right = named ? NAMES : 16;
  const moments = curves[0].points;
  const { ticks, x, y } = useMemo(() => {
    const values = curves.flatMap((curve) => curve.points.flatMap((point) => (point.value === null ? [] : [point.value])));
    const [low, high] = [Math.min(...values), Math.max(...values)];
    // From 0 where that costs no more than half the height; a pressure of 149 to 192 bar is shown for itself.
    const from = low > 0 && low < high / 2 ? 0 : low;
    // A curve that moves by a rounding is a straight line.
    const flat = high - from <= 1e-6 * Math.max(Math.abs(high), Math.abs(low));
    const steps = values.length === 0 ? [0, 1] : flat ? ticksOf(high, high) : ticksOf(from, high);
    const [bottom, top] = [steps[0], steps[steps.length - 1]];
    return {
      ticks: steps,
      x: (moment: number) => LEFT + (moment / time.span) * (WIDTH - LEFT - right),
      y: (value: number) => TOP + ((top - value) / (top - bottom)) * (HEIGHT - TOP - BOTTOM),
    };
  }, [curves, right, time.span]);

  const hours = ticksOf(0, time.span, 6).filter((tick) => tick <= time.span * (1 + 1e-9));
  const path = (curve: SpaceCurveValues) => {
    let pen = "M";
    return curve.points
      .map((point) => {
        if (point.value === null) {
          pen = "M";
          return "";
        }
        const command = `${pen}${x(point.time).toFixed(1)},${y(point.value).toFixed(1)}`;
        pen = "L";
        return command;
      })
      .join("");
  };
  // Names at the ends, moved apart where the curves end close together.
  const ends = curves
    .map((curve, index) => ({ curve, index, y: y([...curve.points].reverse().find((point) => point.value !== null)?.value ?? ticks[0]) }))
    .sort((a, b) => a.y - b.y);
  for (let index = 1; index < ends.length; index += 1) ends[index].y = Math.max(ends[index].y, ends[index - 1].y + 13);
  const over = (ends[ends.length - 1]?.y ?? 0) - (HEIGHT - BOTTOM);
  if (over > 0) for (const end of ends) end.y -= over;

  const leave = () => {
    setLooked(false);
    onAt(null);
  };
  const follow = (clientX: number) => {
    const box = area.current?.getBoundingClientRect();
    if (!box) return;
    const moment = (((clientX - box.left) * (WIDTH / box.width) - LEFT) / (WIDTH - LEFT - right)) * time.span;
    let nearest = 0;
    moments.forEach((point, index) => {
      if (Math.abs(point.time - moment) < Math.abs(moments[nearest].time - moment)) nearest = index;
    });
    setLooked(true);
    onAt(nearest);
  };
  const moment = at === null ? null : moments[at];
  return (
    <figure className="m-0" data-testid="balance-chart">
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">
          {curves.length === 1 ? nameOf(curves[0], []) : ""}
          {curves.length === 1 && unit ? ", " : ""}
          {unit}
        </span>
        {curves.length > 1
          ? curves.map((curve, index) => (
              <span key={index} className="inline-flex items-center gap-1">
                <span className="inline-block h-0.5 w-3" style={{ background: `var(--curve-${index + 1})` }} aria-hidden />
                {nameOf(curve, curves)}
              </span>
            ))
          : null}
      </figcaption>
      <div className="relative">
        <svg
          ref={area}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="block w-full outline-none focus-visible:ring-1 focus-visible:ring-ring"
          role="img"
          tabIndex={0}
          aria-label={`${curves.map((curve) => nameOf(curve, [])).join(", ")}${unit ? ` in ${unit}` : ""} over ${formatBalanceNumber(time.span)} ${time.unit}`}
          onPointerMove={(event) => follow(event.clientX)}
          onPointerLeave={leave}
          onBlur={leave}
          onKeyDown={(event) => {
            const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            if (step === 0) return;
            event.preventDefault();
            setLooked(true);
            onAt(Math.max(0, Math.min(moments.length - 1, (at ?? (step > 0 ? -1 : moments.length)) + step)));
          }}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={LEFT} x2={WIDTH - right} y1={y(tick)} y2={y(tick)} className="stroke-border" strokeWidth={1} />
              <text x={LEFT - 6} y={y(tick) + 3.5} textAnchor="end" className="fill-muted-foreground text-[10px] tabular-nums">
                {tick.toLocaleString("en", { maximumSignificantDigits: 6, notation: Math.abs(tick) >= 1e6 ? "compact" : "standard" })}
              </text>
            </g>
          ))}
          {hours.map((tick) => (
            <text key={tick} x={x(tick)} y={HEIGHT - 6} textAnchor="middle" className="fill-muted-foreground text-[10px] tabular-nums">
              {tick}
              {tick === hours[hours.length - 1] ? ` ${time.unit}` : ""}
            </text>
          ))}
          {moment ? <line x1={x(moment.time)} x2={x(moment.time)} y1={TOP} y2={HEIGHT - BOTTOM} className="stroke-muted-foreground" strokeWidth={1} /> : null}
          {curves.map((curve, index) => (
            <path key={index} d={path(curve)} fill="none" stroke={`var(--curve-${index + 1})`} strokeWidth={2} strokeLinejoin="round" />
          ))}
          {at === null
            ? null
            : curves.map((curve, index) => {
                const value = curve.points[at]?.value;
                return value === null || value === undefined ? null : (
                  <circle key={index} cx={x(curve.points[at].time)} cy={y(value)} r={4} fill={`var(--curve-${index + 1})`} className="stroke-background" strokeWidth={2} />
                );
              })}
          {named
            ? ends.map(({ curve, index, y: height }) => (
                <text key={index} x={WIDTH - right + 6} y={height + 3.5} className="fill-foreground text-[10px]">
                  {short(curves.every((other) => other.elementId === curve.elementId) ? curve.attribute : curves.every((other) => other.attribute === curve.attribute) ? curve.element : nameOf(curve, curves), 21)}
                </text>
              ))
            : null}
        </svg>
        {moment && looked ? (
          <div
            className="pointer-events-none absolute top-0 z-10 rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm"
            style={
              x(moment.time) > WIDTH / 2
                ? { right: `${(1 - x(moment.time) / WIDTH) * 100 + 1.5}%` }
                : { left: `${(x(moment.time) / WIDTH) * 100 + 1.5}%` }
            }
            data-testid="balance-chart-reading"
          >
            <div className="text-muted-foreground">
              {formatBalanceNumber(moment.time)} {time.unit}
            </div>
            {curves.map((curve, index) => (
              <div key={index} className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="inline-block h-0.5 w-3" style={{ background: `var(--curve-${index + 1})` }} aria-hidden />
                <span className="font-semibold tabular-nums">
                  {shown(curve, at!, "no value")} {unit}
                </span>
                <span className="text-muted-foreground">{nameOf(curve, curves)}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </figure>
  );
}
