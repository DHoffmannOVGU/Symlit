import type { Picture } from "./turn";

/*
 * Experiment ("the model asks you"): what was said so far as a diagram, with
 * the gap that is being asked about in it. Placed by Magic layout on the
 * server; boxes slide to their new place when an answer adds one.
 */

const LINE_COLOUR = { known: "text-muted-foreground/70", new: "text-accent-text", gap: "text-warning" };
const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

export function InterviewPicture({ picture }: { picture: Picture }) {
  const { boxes, lines } = picture;
  if (boxes.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground" data-testid="interview-picture-empty">
        What you say appears here.
      </div>
    );
  }
  const xs = [...boxes.flatMap((box) => [box.x, box.x + box.width]), ...lines.flatMap((line) => line.points.map((point) => point.x))];
  const ys = [...boxes.flatMap((box) => [box.y, box.y + box.height]), ...lines.flatMap((line) => line.points.map((point) => point.y))];
  const pad = 32;
  // A few boxes are not blown up to fill the panel.
  const width = Math.max(560, Math.max(...xs) - Math.min(...xs) + pad * 2);
  const height = Math.max(420, Math.max(...ys) - Math.min(...ys) + pad * 2);
  const left = (Math.min(...xs) + Math.max(...xs) - width) / 2;
  const top = (Math.min(...ys) + Math.max(...ys) - height) / 2;

  return (
    <svg viewBox={`${left} ${top} ${width} ${height}`} className="h-full w-full" preserveAspectRatio="xMidYMid meet" role="img" aria-label="What was said so far, as a diagram" data-testid="interview-picture">
      <defs>
        {(["known", "new", "gap"] as const).map((state) => (
          <marker key={state} id={`interview-arrow-${state}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
            <path d="M 0 1 L 9 5 L 0 9 z" className={LINE_COLOUR[state]} fill="currentColor" />
          </marker>
        ))}
      </defs>
      {lines.map((line) => (
        <g key={line.id} className={LINE_COLOUR[line.state]}>
          <polyline
            points={line.points.map((point) => `${point.x},${point.y}`).join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth={line.state === "known" ? 1.2 : 2}
            strokeDasharray={line.state === "gap" ? "6 5" : undefined}
            strokeLinejoin="round"
            markerEnd={`url(#interview-arrow-${line.state})`}
          />
          {line.at && line.label ? (
            <text x={line.at.x} y={line.at.y} textAnchor="middle" dominantBaseline="middle" fontSize={12} fill="currentColor" stroke="hsl(var(--canvas))" strokeWidth={5} paintOrder="stroke">
              {line.label}
            </text>
          ) : null}
        </g>
      ))}
      {boxes.map((box) => {
        const accent = box.state === "gap" ? "hsl(var(--warning))" : (box.color ?? "hsl(var(--muted-foreground))");
        return (
          <g key={box.id} style={{ transform: `translate(${box.x}px, ${box.y}px)`, transition: "transform 450ms ease" }} data-testid={`interview-box-${box.state}`}>
            {box.asked && box.state !== "gap" ? <rect x={-5} y={-5} width={box.width + 10} height={box.height + 10} rx={14} fill="none" stroke="hsl(var(--warning))" strokeWidth={2} opacity={0.75} /> : null}
            <rect
              width={box.width}
              height={box.height}
              rx={10}
              fill="hsl(var(--node))"
              stroke={box.state === "known" ? "hsl(var(--node-border))" : accent}
              strokeWidth={box.state === "known" ? 1.2 : 2}
              strokeDasharray={box.state === "gap" ? "6 5" : undefined}
            />
            {box.state === "gap" ? null : <rect y={10} width={4} height={box.height - 20} rx={2} fill={accent} />}
            <text x={16} y={21} fontSize={11} fill="hsl(var(--muted-foreground))">
              {box.type}
            </text>
            <text x={16} y={41} fontSize={box.state === "gap" ? 18 : 14} fontWeight={600} fill={box.state === "gap" ? "hsl(var(--warning))" : "hsl(var(--foreground))"}>
              {cut(box.name, 33)}
            </text>
            {box.values.map((value, index) => (
              <text key={value} x={16} y={59 + index * 15} fontSize={11.5} fill={value.endsWith(" ?") ? "hsl(var(--warning))" : "hsl(var(--accent-text))"}>
                {cut(value, 42)}
              </text>
            ))}
          </g>
        );
      })}
    </svg>
  );
}
