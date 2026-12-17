import { useEffect, useMemo, useRef, useState } from "react";
import type { WhatIfCheck, WhatIfGrid, WhatIfNumber } from "@shared/what-if";
import { contourSegments, formatNumber, withUnit, type Span } from "./desk-model";

export const MAP_STEPS = 41;
/** How many picture points a grid step has each way. */
const FINE = 4;

const WIDTH = 520;
const HEIGHT = 400;
const PLOT = { left: 64, top: 14, right: 16, bottom: 46 };
const PLOT_WIDTH = WIDTH - PLOT.left - PLOT.right;
const PLOT_HEIGHT = HEIGHT - PLOT.top - PLOT.bottom;

/** How strongly a cell is filled for 1, 2, 3 and more issues: one hue, darker with more. */
const ISSUE_ALPHA = [0.2, 0.38, 0.56, 0.74];

export interface MapPoint {
  label: string;
  x: number;
  y: number;
  kind: "model" | "now" | "variant";
}

interface Props {
  x: WhatIfNumber;
  y: WhatIfNumber;
  /** Whether the numbers are of several elements, so that each is named with its element. */
  showElement: boolean;
  xSpan: Span;
  ySpan: Span;
  grid: WhatIfGrid | null;
  /** The rules the grid was asked for, by id. */
  checks: ReadonlyMap<string, WhatIfCheck>;
  /** Issues that neither axis moves: they hold everywhere on the map, or nowhere. */
  issuesElsewhere: number;
  points: MapPoint[];
  selectedCheckId: string | null;
  pending: boolean;
  onPick: (x: number, y: number) => void;
}

/**
 * The design space two numbers span, the other numbers as the sliders have
 * them: every cell filled by how many issues hold there, a line where each
 * rule starts to hold, and where the model, the sliders and the saved
 * variants are. A click or a drag takes the sliders there.
 */
export function DesignSpaceMap({ x, y, showElement, xSpan, ySpan, grid, checks, issuesElsewhere, points, selectedCheckId, pending, onPick }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const plot = useRef<SVGRectElement>(null);
  const [hover, setHover] = useState<{ column: number; row: number } | null>(null);
  const dragging = useRef(false);

  /** How many issues hold in each cell, row by row from the lowest y. */
  const issues = useMemo(() => {
    if (!grid) return null;
    const counts = new Array<number>(MAP_STEPS * MAP_STEPS).fill(issuesElsewhere);
    grid.checkIds.forEach((id, index) => {
      if (checks.get(id)?.outcome !== "issue") return;
      const holds = grid.holds[index];
      for (let cell = 0; cell < counts.length; cell++) if (holds[cell] === "1") counts[cell] += 1;
    });
    return counts;
  }, [grid, checks, issuesElsewhere]);

  // The picture is finer than the grid: where a rule's sides are numbers, its distance to the
  // limit is read between the samples, so that the fill ends where the rule's line runs.
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const size = MAP_STEPS * FINE;
    context.clearRect(0, 0, size, size);
    if (!grid) return;
    const rules = grid.checkIds.flatMap((id, index) => {
      if (checks.get(id)?.outcome !== "issue") return [];
      const margins = grid.margins[index];
      return [{ holds: grid.holds[index], margins: margins.every((margin) => margin !== null) ? (margins as number[]) : null }];
    });
    const fills = ["rgba(10, 172, 35, 0.13)", ...ISSUE_ALPHA.map((alpha) => `rgba(220, 60, 61, ${alpha})`)];
    for (let py = 0; py < size; py++) {
      const v = Math.min(MAP_STEPS - 1, Math.max(0, (py + 0.5) / FINE - 0.5));
      const row = Math.min(MAP_STEPS - 2, Math.floor(v));
      const fv = v - row;
      for (let pxl = 0; pxl < size; pxl++) {
        const u = Math.min(MAP_STEPS - 1, Math.max(0, (pxl + 0.5) / FINE - 0.5));
        const column = Math.min(MAP_STEPS - 2, Math.floor(u));
        const fu = u - column;
        let count = issuesElsewhere;
        for (const rule of rules) {
          if (rule.margins) {
            const at = (c: number, r: number) => rule.margins![r * MAP_STEPS + c];
            const margin =
              at(column, row) * (1 - fu) * (1 - fv) + at(column + 1, row) * fu * (1 - fv) + at(column, row + 1) * (1 - fu) * fv + at(column + 1, row + 1) * fu * fv;
            // On a sample itself, what the rule says there decides (a limit that is just met).
            const nearest = rule.holds[Math.round(v) * MAP_STEPS + Math.round(u)] === "1";
            if (margin < 0 || (margin === 0 && nearest)) count += 1;
          } else if (rule.holds[Math.round(v) * MAP_STEPS + Math.round(u)] === "1") count += 1;
        }
        context.fillStyle = fills[Math.min(count, fills.length - 1)];
        // The canvas has y downwards; the lowest y is at the bottom.
        context.fillRect(pxl, size - 1 - py, 1, 1);
      }
    }
  }, [grid, checks, issuesElsewhere]);

  const px = (value: number) => PLOT.left + ((value - xSpan.lo) / (xSpan.hi - xSpan.lo)) * PLOT_WIDTH;
  const py = (value: number) => PLOT.top + PLOT_HEIGHT - ((value - ySpan.lo) / (ySpan.hi - ySpan.lo)) * PLOT_HEIGHT;
  const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));
  // A sample sits in the middle of its cell.
  const cellWidth = PLOT_WIDTH / MAP_STEPS;
  const cellHeight = PLOT_HEIGHT / MAP_STEPS;
  const gx = (column: number) => PLOT.left + (column + 0.5) * cellWidth;
  const gy = (row: number) => PLOT.top + PLOT_HEIGHT - (row + 0.5) * cellHeight;

  /** One line per rule that starts to hold somewhere on the map. */
  const lines = useMemo(() => {
    if (!grid) return [];
    return grid.checkIds.flatMap((id, index) => {
      const check = checks.get(id);
      const holds = grid.holds[index];
      if (!check || !holds.includes("0") || !holds.includes("1")) return [];
      const margins = grid.margins[index];
      // Where the sides are numbers the line is exact; otherwise it runs between the cells.
      const field = margins.every((margin) => margin !== null) ? margins : Array.from(holds, (bit) => (bit === "1" ? -1 : 1));
      const segments = contourSegments(field, MAP_STEPS, MAP_STEPS);
      if (segments.length === 0) return [];
      const middle = segments[Math.floor(segments.length / 2)];
      return [{ check, segments, tag: { x: (middle[0] + middle[2]) / 2, y: (middle[1] + middle[3]) / 2 } }];
    });
  }, [grid, checks]);

  const valueAt = (clientX: number, clientY: number) => {
    const box = plot.current?.getBoundingClientRect();
    if (!box) return null;
    const fx = clamp((clientX - box.left) / box.width, 0, 1);
    const fy = clamp(1 - (clientY - box.top) / box.height, 0, 1);
    return {
      x: xSpan.lo + fx * (xSpan.hi - xSpan.lo),
      y: ySpan.lo + fy * (ySpan.hi - ySpan.lo),
      column: clamp(Math.floor(fx * MAP_STEPS), 0, MAP_STEPS - 1),
      row: clamp(Math.floor(fy * MAP_STEPS), 0, MAP_STEPS - 1),
    };
  };

  const axisName = (number: WhatIfNumber) =>
    `${number.name}${showElement ? ` of ${number.elementName}` : ""}${number.unit ? ` (${number.unit})` : ""}`;
  const ticks = (span: Span) => [span.lo, (span.lo + span.hi) / 2, span.hi];
  const hoverCount = hover && issues ? issues[hover.row * MAP_STEPS + hover.column] : null;
  const hoverX = hover ? xSpan.lo + ((hover.column + 0.5) / MAP_STEPS) * (xSpan.hi - xSpan.lo) : 0;
  const hoverY = hover ? ySpan.lo + ((hover.row + 0.5) / MAP_STEPS) * (ySpan.hi - ySpan.lo) : 0;
  const most = issues ? Math.max(...issues) : 0;
  const least = issues ? Math.min(...issues) : 0;

  return (
    <div data-testid="variants-map">
      <div className="relative" style={{ width: WIDTH, maxWidth: "100%" }}>
        <canvas
          ref={canvas}
          width={MAP_STEPS * FINE}
          height={MAP_STEPS * FINE}
          className="absolute rounded-sm"
          style={{
            left: `${(PLOT.left / WIDTH) * 100}%`,
            top: `${(PLOT.top / HEIGHT) * 100}%`,
            width: `${(PLOT_WIDTH / WIDTH) * 100}%`,
            height: `${(PLOT_HEIGHT / HEIGHT) * 100}%`,
            imageRendering: "pixelated",
            opacity: pending ? 0.55 : 1,
            transition: "opacity 120ms",
          }}
        />
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="relative block w-full select-none" role="img" aria-label={`Issues over ${x.name} and ${y.name}`}>
          <rect x={PLOT.left} y={PLOT.top} width={PLOT_WIDTH} height={PLOT_HEIGHT} fill="none" className="stroke-border" />
          {ticks(xSpan).map((tick, index) => (
            <text key={index} x={px(tick)} y={PLOT.top + PLOT_HEIGHT + 16} textAnchor={index === 0 ? "start" : index === 2 ? "end" : "middle"} className="fill-muted-foreground text-[11px] tabular-nums">
              {formatNumber(tick)}
            </text>
          ))}
          {ticks(ySpan).map((tick, index) => (
            <text key={index} x={PLOT.left - 8} y={py(tick)} textAnchor="end" dominantBaseline={index === 0 ? "auto" : index === 2 ? "hanging" : "middle"} className="fill-muted-foreground text-[11px] tabular-nums">
              {formatNumber(tick)}
            </text>
          ))}
          <text x={PLOT.left + PLOT_WIDTH / 2} y={HEIGHT - 8} textAnchor="middle" className="fill-foreground text-[12px] font-medium">
            {axisName(x)}
          </text>
          <text transform={`translate(14 ${PLOT.top + PLOT_HEIGHT / 2}) rotate(-90)`} textAnchor="middle" className="fill-foreground text-[12px] font-medium">
            {axisName(y)}
          </text>

          {lines.map(({ check, segments }) => {
            const selected = check.id === selectedCheckId;
            return (
              <g key={check.id} className={selected ? "stroke-primary" : "stroke-foreground"} strokeWidth={selected ? 3 : 1.5} strokeLinecap="round" strokeDasharray={check.outcome === "tag" ? "5 4" : undefined} opacity={selected ? 1 : 0.75}>
                {segments.map(([x1, y1, x2, y2], index) => (
                  <line key={index} x1={gx(x1)} y1={gy(y1)} x2={gx(x2)} y2={gy(y2)} />
                ))}
              </g>
            );
          })}
          {lines.map(({ check, tag }, index) => (
            <g key={check.id} transform={`translate(${gx(tag.x)} ${gy(tag.y)})`}>
              <circle r={9} className={check.id === selectedCheckId ? "fill-primary stroke-card" : "fill-foreground stroke-card"} strokeWidth={2} />
              <text textAnchor="middle" dominantBaseline="central" className="fill-background text-[10px] font-semibold">
                {index + 1}
              </text>
            </g>
          ))}

          {hover && (
            <rect x={PLOT.left + hover.column * cellWidth} y={PLOT.top + PLOT_HEIGHT - (hover.row + 1) * cellHeight} width={cellWidth} height={cellHeight} fill="none" className="stroke-foreground" strokeWidth={1.5} pointerEvents="none" />
          )}

          {points.map((point) => {
            const cx = clamp(px(point.x), PLOT.left, PLOT.left + PLOT_WIDTH);
            const cy = clamp(py(point.y), PLOT.top, PLOT.top + PLOT_HEIGHT);
            if (point.kind === "now") {
              return (
                <g key="now" pointerEvents="none" data-testid="variants-map-now">
                  <line x1={cx} y1={PLOT.top} x2={cx} y2={PLOT.top + PLOT_HEIGHT} className="stroke-primary" strokeWidth={1} opacity={0.45} />
                  <line x1={PLOT.left} y1={cy} x2={PLOT.left + PLOT_WIDTH} y2={cy} className="stroke-primary" strokeWidth={1} opacity={0.45} />
                  <circle cx={cx} cy={cy} r={8} className="fill-primary stroke-card" strokeWidth={2.5} />
                </g>
              );
            }
            return (
              <g key={`${point.kind}-${point.label}`} pointerEvents="none">
                {point.kind === "model" ? (
                  <circle cx={cx} cy={cy} r={6} className="fill-card stroke-foreground" strokeWidth={2.5} />
                ) : (
                  <rect x={cx - 5.5} y={cy - 5.5} width={11} height={11} transform={`rotate(45 ${cx} ${cy})`} className="fill-foreground stroke-card" strokeWidth={2} />
                )}
                <text x={cx + (cx > PLOT.left + PLOT_WIDTH - 90 ? -11 : 11)} y={cy < PLOT.top + 22 ? cy + 19 : cy - 9} textAnchor={cx > PLOT.left + PLOT_WIDTH - 90 ? "end" : "start"} className="fill-foreground stroke-card text-[11px] font-medium" strokeWidth={3} paintOrder="stroke">
                  {point.label}
                </text>
              </g>
            );
          })}

          <rect
            ref={plot}
            x={PLOT.left}
            y={PLOT.top}
            width={PLOT_WIDTH}
            height={PLOT_HEIGHT}
            fill="transparent"
            className="cursor-crosshair"
            data-testid="variants-map-plot"
            onPointerDown={(event) => {
              const at = valueAt(event.clientX, event.clientY);
              if (!at) return;
              dragging.current = true;
              event.currentTarget.setPointerCapture(event.pointerId);
              onPick(at.x, at.y);
            }}
            onPointerMove={(event) => {
              const at = valueAt(event.clientX, event.clientY);
              if (!at) return;
              setHover({ column: at.column, row: at.row });
              if (dragging.current) onPick(at.x, at.y);
            }}
            onPointerUp={() => {
              dragging.current = false;
            }}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
        {hover && hoverCount !== null && (
          <div
            className="pointer-events-none absolute z-10 whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md"
            style={{
              left: `${((PLOT.left + (hover.column + 0.5) * cellWidth) / WIDTH) * 100}%`,
              top: `${((PLOT.top + PLOT_HEIGHT - (hover.row + 1) * cellHeight) / HEIGHT) * 100}%`,
              transform: `translate(${hover.column > MAP_STEPS / 2 ? "calc(-100% - 10px)" : "10px"}, -100%)`,
            }}
          >
            <div className="font-medium">{hoverCount === 0 ? "No issue here" : hoverCount === 1 ? "1 issue here" : `${hoverCount} issues here`}</div>
            <div className="tabular-nums text-muted-foreground">
              {x.name} {withUnit(formatNumber(hoverX), x.unit)} · {y.name} {withUnit(formatNumber(hoverY), y.unit)}
            </div>
          </div>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {issues &&
          Array.from({ length: Math.min(most, ISSUE_ALPHA.length) - Math.min(least, ISSUE_ALPHA.length) + 1 }, (_, index) => Math.min(least, ISSUE_ALPHA.length) + index).map((count) => (
            <span key={count} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-3 w-3 rounded-sm border border-border"
                style={{ background: count === 0 ? "rgba(10, 172, 35, 0.13)" : `rgba(220, 60, 61, ${ISSUE_ALPHA[count - 1]})` }}
              />
              {count === 0 ? "no issue" : count === 1 ? "1 issue" : count >= ISSUE_ALPHA.length && most > count ? `${count} or more issues` : `${count} issues`}
            </span>
          ))}
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="14" aria-hidden>
            <circle cx="7" cy="7" r="4.5" className="fill-card stroke-foreground" strokeWidth={2} />
          </svg>
          the model
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="14" aria-hidden>
            <circle cx="7" cy="7" r="5" className="fill-primary" />
          </svg>
          the sliders
        </span>
      </div>
      {lines.length > 0 && (
        <ol className="mt-2 space-y-0.5 text-xs">
          {lines.map(({ check }, index) => (
            <li key={check.id} className="flex items-baseline gap-2">
              <span className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-background ${check.id === selectedCheckId ? "bg-primary" : "bg-foreground"}`}>
                {index + 1}
              </span>
              <span>
                {check.ruleName}
                <span className="text-muted-foreground">
                  {" "}
                  · {check.elementName}
                  {check.outcome === "tag" ? " · a tag, dashed" : ""}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
      {grid && lines.length === 0 && (
        <p className="mt-2 text-xs text-muted-foreground">No rule changes anywhere between these two numbers' ends. Choose other numbers, or widen their ranges in the model.</p>
      )}
    </div>
  );
}
