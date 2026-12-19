import { useMemo } from "react";
import type { BreakdownPart } from "@shared/value-breakdown";
import { BAR_WIDTH, bandPath, formatAmount, layoutBreakdown, type PlacedPart } from "./layout";

/*
 * Experiment: where a calculated number comes from. The picture: bars and
 * bands, drawn as plain SVG (no charting library).
 */

/** One colour per first-level part; a rest is grey, what is taken away is red. */
export const BRANCH_COLOURS = ["#2563eb", "#d97706", "#059669", "#7c3aed", "#0891b2", "#c026d3", "#65a30d", "#ea580c", "#4f46e5", "#0d9488", "#b45309", "#64748b"];
const REST_COLOUR = "#94a3b8";
const NEGATIVE_COLOUR = "#dc2626";

export const colourOf = (branch: number) => (branch < 0 ? "#334155" : BRANCH_COLOURS[branch % BRANCH_COLOURS.length]);

/** What tells two parts apart as "the same number of the same element". */
export const sameNumberKey = (part: BreakdownPart) => (part.elementId ? `${part.elementId}\u0000${part.attributeId ?? part.kind}` : null);

export function partTitle(part: BreakdownPart): string {
  if (part.kind === "group") return part.alike ? `${part.count} × ${part.label}` : `${part.count} ${part.label}`;
  return part.label || "(no name)";
}

interface Props {
  root: BreakdownPart;
  unit?: string;
  width: number;
  height: number;
  cut: ReadonlySet<string>;
  /** The part under the pointer, or the number picked in the list beside the picture. */
  hovered: string | null;
  highlightKey: string | null;
  onHover: (id: string | null) => void;
  onPick: (part: BreakdownPart) => void;
}

export function BreakdownBands({ root, unit, width, height, cut, hovered, highlightKey, onHover, onPick }: Props) {
  const layout = useMemo(() => layoutBreakdown(root, width, height, cut), [root, width, height, cut]);
  const byId = useMemo(() => new Map(layout.parts.map((placed) => [placed.part.id, placed])), [layout]);

  // What is lit: the hovered part with everything above and below it, and its twins elsewhere in the picture.
  const lit = useMemo(() => {
    const ids = new Set<string>();
    const key = highlightKey ?? (hovered ? sameNumberKey(byId.get(hovered)?.part ?? root) : null);
    const starts: PlacedPart[] = [];
    if (hovered && byId.has(hovered)) starts.push(byId.get(hovered)!);
    if (key && (highlightKey || hovered)) for (const placed of layout.parts) if (sameNumberKey(placed.part) === key && placed.depth > 0) starts.push(placed);
    for (const start of starts) {
      for (let current: PlacedPart | undefined = start; current; current = current.parentId ? byId.get(current.parentId) : undefined) ids.add(current.part.id);
      const down = (part: BreakdownPart) => {
        ids.add(part.id);
        part.parts.forEach(down);
      };
      down(start.part);
    }
    return ids;
  }, [hovered, highlightKey, layout, byId, root]);
  const dimmed = lit.size > 0;

  const colour = (placed: { branch: number }, part: BreakdownPart, negative: boolean) =>
    negative ? NEGATIVE_COLOUR : part.kind === "rest" ? REST_COLOUR : colourOf(placed.branch);

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="The number and what it is made of" data-testid="breakdown-picture">
      <defs>
        <pattern id="breakdown-taken-away" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" fill={NEGATIVE_COLOUR} opacity="0.18" />
          <line x1="0" y1="0" x2="0" y2="6" stroke={NEGATIVE_COLOUR} strokeWidth="2.5" opacity="0.55" />
        </pattern>
      </defs>
      <g>
        {layout.bands.map((band) => {
          const child = byId.get(band.to)!;
          const on = lit.has(band.to) && lit.has(band.from);
          return (
            <path
              key={band.id}
              d={bandPath(band)}
              fill={band.negative ? "url(#breakdown-taken-away)" : colour(band, child.part, false)}
              opacity={band.negative ? (dimmed && !on ? 0.3 : 1) : dimmed ? (on ? 0.6 : 0.1) : 0.32}
              onMouseEnter={() => onHover(band.to)}
              onMouseLeave={() => onHover(null)}
            />
          );
        })}
      </g>
      <g>
        {layout.parts.map((placed) => {
          const { part } = placed;
          const negative = placed.depth > 0 && part.value < 0 !== root.value < 0;
          const on = !dimmed || lit.has(part.id);
          const canOpen = placed.depth > 0 && (part.parts.length > 0 || placed.cut || part.kind === "group");
          const twoLines = placed.room >= 30;
          const showLabel = placed.room >= 13;
          const middle = placed.y + placed.height / 2;
          // A label has its column's width, the last column what is left of the picture.
          const letters = Math.max(8, Math.floor(((placed.depth === layout.columns - 1 ? width - placed.x : layout.columnWidth) - BAR_WIDTH - 14) / 6.4));
          const amount = `${negative ? "−" : ""}${formatAmount(Math.abs(part.value))}${unit ? ` ${unit}` : ""}`;
          return (
            <g
              key={part.id}
              opacity={on ? 1 : 0.3}
              className={canOpen ? "cursor-pointer" : undefined}
              onMouseEnter={() => onHover(part.id)}
              onMouseLeave={() => onHover(null)}
              onClick={canOpen ? () => onPick(part) : undefined}
              data-testid={`breakdown-part-${placed.depth}`}
            >
              {/* A wider thing to point at than a two-pixel bar. */}
              <rect x={placed.x - 2} y={placed.y - 1} width={BAR_WIDTH + 4} height={placed.height + 2} fill="transparent" />
              <rect
                x={placed.x}
                y={placed.y}
                width={BAR_WIDTH}
                height={placed.height}
                rx={Math.min(2, placed.height / 2)}
                fill={colour(placed, part, negative)}
                opacity={part.kind === "entered" || part.kind === "counted" || part.kind === "constant" ? 1 : 0.72}
              />
              {placed.cut || part.kind === "group" ? (
                <text x={placed.x + BAR_WIDTH / 2} y={middle + 4} textAnchor="middle" className="pointer-events-none fill-white text-[11px] font-bold">
                  {placed.height >= 14 ? "+" : ""}
                </text>
              ) : null}
              {showLabel ? (
                <text x={placed.x + BAR_WIDTH + 6} y={twoLines ? middle - 3 : middle + 4} className="fill-current text-[12px]" style={{ paintOrder: "stroke" }} stroke="hsl(var(--background))" strokeWidth={3} strokeOpacity={0.75}>
                  <tspan className={placed.depth === 0 ? "font-semibold" : "font-medium"}>{clip(partTitle(part), twoLines ? letters : Math.max(6, letters - amount.length - 2))}</tspan>
                  {twoLines ? (
                    <tspan x={placed.x + BAR_WIDTH + 6} dy={15} className="fill-current opacity-70">
                      {part.attribute && part.kind !== "group" && letters - amount.length - 3 >= 5 ? `${clip(part.attribute, letters - amount.length - 3)} · ` : ""}
                      {amount}
                    </tspan>
                  ) : (
                    <tspan className="opacity-70">{`  ${amount}`}</tspan>
                  )}
                </text>
              ) : null}
            </g>
          );
        })}
      </g>
    </svg>
  );
}

const clip = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);
