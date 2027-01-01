import type { LineEnd } from "@shared/line-notation";

/**
 * The shape at the end of a line that points to the right and ends at 0,0.
 * `paint` is the line's colour; a hollow shape covers the line with `surface`.
 */
export function LineEndShape({ end, paint, surface }: { end: LineEnd; paint: string; surface: string }) {
  const stroke = { stroke: paint, strokeWidth: 1.75, strokeLinejoin: "round", strokeLinecap: "round" } as const;
  switch (end) {
    case "arrow":
      return <path d="M -6 -4.5 L 0 0 L -6 4.5" fill="none" {...stroke} />;
    case "arrow-filled":
      return <path d="M -6 -4.5 L 0 0 L -6 4.5 Z" fill={paint} {...stroke} />;
    case "triangle":
      return <path d="M -10 -6 L 0 0 L -10 6 Z" fill={surface} {...stroke} />;
    case "diamond":
    case "diamond-filled":
      return <path d="M -10 0 L -5 -5 L 0 0 L -5 5 Z" fill={end === "diamond" ? surface : paint} {...stroke} />;
    case "circle":
    case "circle-filled":
      return <circle cx={-3} cy={0} r={3} fill={end === "circle" ? surface : paint} {...stroke} />;
    case "slash":
      return <path d="M -9 4.5 L -5 -4.5" fill="none" {...stroke} />;
    default:
      return null;
  }
}
