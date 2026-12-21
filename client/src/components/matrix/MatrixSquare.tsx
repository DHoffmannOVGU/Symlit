import { useMemo, useState, type MouseEvent } from "react";
import type { MatrixCell, MatrixGroupKind } from "@shared/relation-matrix";

/*
 * Experiment: the square itself. Rows and columns are the same list; a mark
 * in a row says that the row's element has a relationship to the column's.
 * Drawn as plain SVG: the marks are few even where the square is large.
 */

export interface SquareRow {
  label: string;
  /** How many elements the row stands for. */
  count: number;
}

export interface SquareBox {
  kind: MatrixGroupKind;
  start: number;
  size: number;
  label: string;
}

export interface SquareSpot {
  row: number;
  col: number;
}

interface Props {
  rows: SquareRow[];
  cells: Array<MatrixCell & { sum: boolean }>;
  boxes: SquareBox[];
  /** Room for the square with its labels, in pixels. */
  room: number;
  colourOf: (name: string) => string;
  /** Marks below the diagonal are ringed: the relationship points back up the list. */
  markBack: boolean;
  /** Every row is a group: the cells may be larger. */
  roomy: boolean;
  litBox: number | null;
  picked: SquareSpot | null;
  onHover: (spot: SquareSpot | null) => void;
  onPick: (spot: SquareSpot | null) => void;
}

export const BACK_COLOUR = "#dc2626";
const LINE = "hsl(var(--foreground) / 0.08)";
const BOX_FILL: Record<MatrixGroupKind, string> = {
  cluster: "hsl(var(--accent-text) / 0.07)",
  type: "hsl(var(--accent-text) / 0.07)",
  loop: "rgb(220 38 38 / 0.09)",
  hubs: "rgb(217 119 6 / 0.10)",
  single: "transparent",
  alone: "hsl(var(--foreground) / 0.04)",
};
const BOX_LINE: Record<MatrixGroupKind, string> = {
  cluster: "hsl(var(--accent-text) / 0.75)",
  type: "hsl(var(--accent-text) / 0.75)",
  loop: BACK_COLOUR,
  hubs: "#d97706",
  single: "hsl(var(--foreground) / 0.25)",
  alone: "hsl(var(--foreground) / 0.25)",
};

const shortened = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

export function MatrixSquare({ rows, cells, boxes, room, colourOf, markBack, roomy, litBox, picked, onHover, onPick }: Props) {
  const n = rows.length;
  const [spot, setSpot] = useState<SquareSpot | null>(null);

  // Names beside every row where a row is high enough to read one; else only the groups are named.
  const wide = Math.max(1, Math.floor((room - 210) / Math.max(1, n)));
  const named = wide >= 11;
  const left = named ? 200 : 150;
  const top = named ? 128 : 14;
  const cell = named ? Math.min(wide, roomy ? 44 : 26) : Math.max(3, Math.min(10, Math.floor((room - left - 10) / Math.max(1, n))));
  const side = n * cell;
  const most = Math.max(...cells.filter((entry) => entry.sum).map((entry) => entry.count), 1);

  const marks = useMemo(
    () =>
      cells.map((entry) => {
        const x = left + entry.col * cell;
        const y = top + entry.row * cell;
        const back = markBack && entry.row > entry.col;
        if (entry.sum) {
          const own = entry.row === entry.col;
          return (
            <g key={`${entry.row}:${entry.col}`}>
              <rect
                x={x + 1}
                y={y + 1}
                width={cell - 2}
                height={cell - 2}
                rx={2}
                fill={own ? "hsl(var(--foreground))" : "hsl(var(--accent-text))"}
                opacity={own ? 0.1 + 0.25 * Math.sqrt(entry.count / most) : 0.18 + 0.6 * Math.sqrt(entry.count / most)}
              />
              {cell >= 16 ? (
                <text x={x + cell / 2} y={y + cell / 2} dy="0.35em" textAnchor="middle" fontSize={Math.min(12, cell * 0.5)} fill="hsl(var(--foreground))">
                  {entry.count}
                </text>
              ) : null}
            </g>
          );
        }
        const inset = cell >= 8 ? 1.5 : cell >= 5 ? 0.5 : 0;
        const size = cell - inset * 2;
        const colours = entry.names.length > 0 ? entry.names.map(colourOf) : [colourOf("")];
        return (
          <g key={`${entry.row}:${entry.col}`}>
            {colours.slice(0, 3).map((colour, index, all) => (
              <rect key={index} x={x + inset + (size / all.length) * index} y={y + inset} width={size / all.length} height={size} rx={all.length === 1 && cell >= 8 ? 2 : 0} fill={colour} />
            ))}
            {back ? <rect x={x - 0.5} y={y - 0.5} width={cell + 1} height={cell + 1} fill="none" stroke={BACK_COLOUR} strokeWidth={cell >= 8 ? 2 : 1} /> : null}
          </g>
        );
      }),
    [cells, cell, left, top, colourOf, markBack, most],
  );

  const at = (event: MouseEvent<SVGSVGElement>): SquareSpot | null => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const col = Math.floor((event.clientX - bounds.left - left) / cell);
    const row = Math.floor((event.clientY - bounds.top - top) / cell);
    if (row < 0 || row >= n) return null;
    // On a name: the whole row.
    if (col < 0) return { row, col: row };
    return col < n ? { row, col } : null;
  };
  const shown = spot ?? picked;

  return (
    <svg
      width={left + side + (named ? 96 : 12)}
      height={top + side + 12}
      className="select-none"
      role="img"
      aria-label="Every element against every other"
      data-testid="svg-matrix"
      onMouseMove={(event) => {
        const next = at(event);
        if (next?.row === spot?.row && next?.col === spot?.col) return;
        setSpot(next);
        onHover(next);
      }}
      onMouseLeave={() => {
        setSpot(null);
        onHover(null);
      }}
      onClick={(event) => onPick(at(event))}
    >
      <rect x={left} y={top} width={side} height={side} fill="hsl(var(--card))" stroke="hsl(var(--foreground) / 0.25)" />
      {/* The diagonal: an element against itself. */}
      {rows.map((row, index) => (row.count > 1 ? null : <rect key={index} x={left + index * cell} y={top + index * cell} width={cell} height={cell} fill="hsl(var(--foreground) / 0.07)" />))}
      {cell >= 8
        ? rows.map((_, index) =>
            index === 0 ? null : (
              <g key={index}>
                <line x1={left} x2={left + side} y1={top + index * cell} y2={top + index * cell} stroke={LINE} />
                <line y1={top} y2={top + side} x1={left + index * cell} x2={left + index * cell} stroke={LINE} />
              </g>
            ),
          )
        : null}

      {boxes.map((box, index) => {
        const from = box.start * cell;
        const length = box.size * cell;
        const lit = litBox === index;
        return (
          <g key={index}>
            {/* A hub's rows and columns run through every group. */}
            {box.kind === "hubs" || lit ? (
              <>
                <rect x={left} y={top + from} width={side} height={length} fill={lit ? "hsl(var(--accent-text) / 0.12)" : BOX_FILL.hubs} />
                <rect x={left + from} y={top} width={length} height={side} fill={lit ? "hsl(var(--accent-text) / 0.12)" : BOX_FILL.hubs} />
              </>
            ) : null}
            {box.size > 1 || box.kind === "hubs" ? (
              <rect x={left + from} y={top + from} width={length} height={length} fill={BOX_FILL[box.kind]} stroke={BOX_LINE[box.kind]} strokeWidth={lit ? 2.5 : 1.25} />
            ) : null}
            {!named && length >= 11 ? (
              <text x={left - 6} y={top + from + length / 2} dy="0.35em" textAnchor="end" fontSize={11} fill="hsl(var(--foreground))" opacity={box.kind === "alone" || box.kind === "single" ? 0.6 : 1}>
                {shortened(box.label, 22)}
              </text>
            ) : null}
            {!named && length >= 11 ? <line x1={left - 3} x2={left - 3} y1={top + from + 1} y2={top + from + length - 1} stroke={BOX_LINE[box.kind]} strokeWidth={2} /> : null}
          </g>
        );
      })}

      {marks}

      {named
        ? rows.map((row, index) => {
            const lit = shown && (shown.row === index || shown.col === index);
            const size = Math.min(12, Math.max(9, cell - 3));
            return (
              <g key={index} fill="hsl(var(--foreground))" opacity={shown && !lit ? 0.55 : 1} fontWeight={lit ? 600 : 400} fontStyle={row.count > 1 && !roomy ? "italic" : undefined}>
                <text x={left - 6} y={top + index * cell + cell / 2} dy="0.35em" textAnchor="end" fontSize={size}>
                  {shortened(row.label, 28)}
                </text>
                <text transform={`translate(${left + index * cell + cell / 2 + 3}, ${top - 6}) rotate(-55)`} fontSize={size}>
                  {shortened(row.label, 22)}
                </text>
              </g>
            );
          })
        : null}

      {/* The row and the column under the pointer (or of the picked cell). */}
      {shown ? (
        <g pointerEvents="none">
          <rect x={left} y={top + shown.row * cell} width={side} height={cell} fill="hsl(var(--foreground) / 0.08)" />
          <rect x={left + shown.col * cell} y={top} width={cell} height={side} fill="hsl(var(--foreground) / 0.08)" />
          <rect x={left + shown.col * cell - 1} y={top + shown.row * cell - 1} width={cell + 2} height={cell + 2} fill="none" stroke="hsl(var(--foreground))" strokeWidth={1.5} />
        </g>
      ) : null}
    </svg>
  );
}
