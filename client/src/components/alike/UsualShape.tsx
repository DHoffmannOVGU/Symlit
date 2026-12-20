import type { AlikeColumn, TypeLikeness } from "@shared/look-alike";

/*
 * Experiment: these look alike. The picture of a type's usual shape: the type
 * in the middle, what points at its elements on the left, what they point at
 * on the right. Plain SVG.
 */

const BOX_WIDTH = 190;
const BOX_HEIGHT = 44;
const ROW = 58;
export const STANDING_COLOUR: Record<AlikeColumn["standing"], string> = {
  always: "hsl(var(--accent-text))",
  usual: "hsl(var(--accent-text))",
  some: "#94a3b8",
  rare: "#d97706",
};

/** How many of the other end an element has: "× 2", "1 to 4", or nothing for exactly one. */
export function countWords(column: Pick<AlikeColumn, "usualCount" | "least" | "most">): string {
  if (column.least === column.most) return column.least === 1 ? "" : `× ${column.least}`;
  if (column.usualCount !== null) return `mostly ${column.usualCount}`;
  return `${column.least} to ${column.most}`;
}

const clip = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

interface Props {
  likeness: TypeLikeness;
  width: number;
  /** The column under the pointer (index into the type's columns). */
  lit: number | null;
  onLight: (column: number | null) => void;
}

export function UsualShape({ likeness, width, lit, onLight }: Props) {
  const drawn = likeness.columns.map((column, index) => ({ column, index })).filter((entry) => entry.column.standing !== "rare");
  const left = drawn.filter((entry) => entry.column.direction === "in");
  const right = drawn.filter((entry) => entry.column.direction === "out");
  const rows = Math.max(left.length, right.length, 1);
  const height = rows * ROW + 16;
  const centre = { x: width / 2, y: height / 2 };
  const centreWidth = Math.min(220, Math.max(150, width * 0.22));

  const placed = [...left.map((entry, position) => ({ ...entry, position, onLeft: true, of: left.length })), ...right.map((entry, position) => ({ ...entry, position, onLeft: false, of: right.length }))].map(
    ({ column, index, position, onLeft, of }) => {
      const y = height / 2 + (position - (of - 1) / 2) * ROW;
      const boxX = onLeft ? 0 : width - BOX_WIDTH;
      // The line runs between the box and the type, spread a little along the type's side.
      const outer = { x: onLeft ? BOX_WIDTH : width - BOX_WIDTH, y };
      const spread = Math.min(16, (BOX_HEIGHT + 12) / Math.max(1, of)) * (position - (of - 1) / 2);
      const inner = { x: onLeft ? centre.x - centreWidth / 2 : centre.x + centreWidth / 2, y: centre.y + spread };
      // "in": the other element points at this one, so the arrow ends at the type.
      const [from, to] = column.direction === "in" ? [outer, inner] : [inner, outer];
      const below = [countWords(column), column.standing === "always" ? "" : `${column.have} of ${likeness.elements}`].filter(Boolean).join(" · ");
      return { column, index, y, boxX, from, to, below, colour: STANDING_COLOUR[column.standing], dashed: column.standing === "some", labelAt: { x: (outer.x + inner.x) / 2, y: (outer.y + inner.y) / 2 } };
    },
  );
  const hover = (index: number) => ({ onMouseEnter: () => onLight(index), onMouseLeave: () => onLight(null), opacity: lit !== null && lit !== index ? 0.25 : 1 });

  return (
    <svg width={width} height={height} role="img" aria-label={`What the elements of the type ${likeness.type} mostly have`} data-testid="alike-usual-shape">
      <defs>
        {(Object.keys(STANDING_COLOUR) as Array<AlikeColumn["standing"]>).map((standing) => (
          <marker key={standing} id={`alike-arrow-${standing}`} viewBox="0 0 10 10" refX={9} refY={5} markerWidth={7} markerHeight={7} orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={STANDING_COLOUR[standing]} />
          </marker>
        ))}
      </defs>
      {placed.map((part) => (
        <line key={part.column.key} x1={part.from.x} y1={part.from.y} x2={part.to.x} y2={part.to.y} stroke={part.colour} strokeWidth={part.column.standing === "always" ? 2 : 1.5} strokeDasharray={part.dashed ? "5 4" : undefined} markerEnd={`url(#alike-arrow-${part.column.standing})`} opacity={lit !== null && lit !== part.index ? 0.25 : 1} />
      ))}
      {placed.map((part) => (
        <g key={part.column.key} {...hover(part.index)} data-testid="alike-shape-part">
          <rect x={part.boxX} y={part.y - BOX_HEIGHT / 2} width={BOX_WIDTH} height={BOX_HEIGHT} rx={8} fill="hsl(var(--background))" stroke={part.colour} strokeWidth={1.5} strokeDasharray={part.dashed ? "5 4" : undefined} />
          <text x={part.boxX + BOX_WIDTH / 2} y={part.below ? part.y - 3 : part.y + 4} textAnchor="middle" fontSize={13} fontWeight={600} fill="currentColor">
            {clip(part.column.otherType, 24)}
          </text>
          {part.below ? (
            <text x={part.boxX + BOX_WIDTH / 2} y={part.y + 13} textAnchor="middle" fontSize={11} fill="hsl(var(--muted-foreground))">
              {part.below}
            </text>
          ) : null}
          <text x={part.labelAt.x} y={part.labelAt.y + 4} textAnchor="middle" fontSize={11.5} fill="currentColor" stroke="hsl(var(--background))" strokeWidth={5} paintOrder="stroke">
            {clip(part.column.relationship, 22)}
          </text>
        </g>
      ))}
      <rect x={centre.x - centreWidth / 2} y={centre.y - 32} width={centreWidth} height={64} rx={10} fill="hsl(var(--accent-text))" />
      <text x={centre.x} y={centre.y - 3} textAnchor="middle" fontSize={15} fontWeight={700} fill="hsl(var(--background))">
        {clip(likeness.type, 22)}
      </text>
      <text x={centre.x} y={centre.y + 16} textAnchor="middle" fontSize={11.5} fill="hsl(var(--background))" opacity={0.85}>
        {likeness.elements} elements{likeness.kinds ? ` of ${likeness.kinds} types` : ""}
      </text>
    </svg>
  );
}
