import type { WhatIfNumber } from "@shared/what-if";
import { formatNumber, withUnit } from "./desk-model";

export interface Swing {
  number: WhatIfNumber;
  /** The quantity with the number at its lowest and at its highest, the rest as the sliders have it. */
  atLo: number | null;
  atHi: number | null;
  lo: number;
  hi: number;
}

interface Props {
  swings: Swing[];
  now: number | null;
  /** The value at which the rule starts to hold, where there is one. */
  limit: number | null;
  unit?: string;
  showElement: boolean;
}

const ROWS = 8;

/**
 * Which numbers move a quantity most: one bar per number, from the quantity
 * with the number at its lowest to the quantity with it at its highest, the
 * widest first. A bar that crosses the limit can turn the rule on its own.
 */
export function SwingChart({ swings, now, limit, unit, showElement }: Props) {
  const moving = swings
    .flatMap((swing) => (swing.atLo === null || swing.atHi === null ? [] : [{ ...swing, atLo: swing.atLo, atHi: swing.atHi }]))
    .filter((swing) => Math.abs(swing.atHi - swing.atLo) > 1e-9)
    .sort((a, b) => Math.abs(b.atHi - b.atLo) - Math.abs(a.atHi - a.atLo));
  const shown = moving.slice(0, ROWS);
  if (shown.length === 0 || now === null) {
    return <p className="text-xs text-muted-foreground">None of these numbers moves it between its ends.</p>;
  }
  const values = [...shown.flatMap((swing) => [swing.atLo, swing.atHi]), now, ...(limit === null ? [] : [limit])];
  const least = Math.min(...values);
  const most = Math.max(...values);
  const pad = (most - least || 1) * 0.14;
  const from = least - pad;
  const to = most + pad;
  const at = (value: number) => `${((value - from) / (to - from)) * 100}%`;
  const crosses = (swing: { atLo: number; atHi: number }) => limit !== null && Math.min(swing.atLo, swing.atHi) < limit !== Math.max(swing.atLo, swing.atHi) < limit;

  return (
    <div data-testid="variants-swings">
      <div className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
        {shown.map((swing) => {
          const left = Math.min(swing.atLo, swing.atHi);
          const right = Math.max(swing.atLo, swing.atHi);
          const rising = swing.atHi >= swing.atLo;
          return (
            <div key={swing.number.key} className="contents" title={`${swing.number.name} from ${formatNumber(swing.lo)} to ${formatNumber(swing.hi)}: ${formatNumber(swing.atLo)} to ${formatNumber(swing.atHi)}${unit ? ` ${unit}` : ""}`}>
              <div className="min-w-0 self-center leading-tight">
                <div className="truncate font-medium">{swing.number.name}</div>
                {showElement && <div className="truncate text-[10px] text-muted-foreground">{swing.number.elementName}</div>}
              </div>
              <div className="relative h-7">
                <div
                  className={`absolute top-1.5 h-4 rounded-[4px] ${crosses(swing) ? "bg-primary" : "bg-muted-foreground/40"}`}
                  style={{ left: at(left), width: `calc(${at(right)} - ${at(left)})`, minWidth: 2 }}
                />
                <span
                  className="absolute top-1.5 flex h-4 items-center whitespace-nowrap px-1 text-[10px] tabular-nums text-muted-foreground"
                  style={rising ? { right: `calc(100% - ${at(left)})` } : { left: at(right) }}
                >
                  {formatNumber(swing.lo)}
                </span>
                <span
                  className="absolute top-1.5 flex h-4 items-center whitespace-nowrap px-1 text-[10px] tabular-nums text-muted-foreground"
                  style={rising ? { left: at(right) } : { right: `calc(100% - ${at(left)})` }}
                >
                  {formatNumber(swing.hi)}
                </span>
                <div className="absolute inset-y-0 w-px bg-foreground" style={{ left: at(now) }} />
                {limit !== null && <div className="absolute inset-y-0 border-l-2 border-dashed" style={{ left: at(limit), borderColor: "#dc3c3d" }} />}
              </div>
            </div>
          );
        })}
        <div />
        <div className="relative h-8 text-[10px] tabular-nums">
          <span className="absolute top-0 -translate-x-1/2 whitespace-nowrap font-medium text-foreground" style={{ left: at(now) }}>
            now {withUnit(formatNumber(now), unit)}
          </span>
          {limit !== null && (
            <span className="absolute top-3.5 -translate-x-1/2 whitespace-nowrap font-medium" style={{ left: at(limit), color: "#b42a2b" }}>
              limit {withUnit(formatNumber(limit), unit)}
            </span>
          )}
        </div>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Each bar: one number taken from its lowest to its highest value (the small figures), the others as the sliders have them.
        {limit !== null && shown.some(crosses) ? " A blue bar crosses the limit: that number alone can turn the rule." : ""}
        {moving.length > shown.length ? ` ${moving.length - shown.length} more numbers move it less.` : ""}
      </p>
    </div>
  );
}
