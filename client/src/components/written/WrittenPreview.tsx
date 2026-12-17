import { useEffect, useMemo, useState } from "react";
import type { Reading, Vocabulary } from "@shared/written-model";
import { apiRequest } from "@/lib/queryClient";

/*
 * Experiment (a model written as sentences): the picture of what was read,
 * drawn while the text is typed. Magic layout places it (its preview mode
 * stores nothing); this file only draws boxes and lines.
 */

interface Box {
  id: string;
  name: string;
  type: string;
  color?: string;
  isNew: boolean;
  width: number;
  height: number;
}
interface Line {
  id: string;
  source: string;
  target: string;
  label: string;
  isNew: boolean;
}
interface Placed {
  key: string;
  nodes: Map<string, { x: number; y: number }>;
  edges: Map<string, { points: { x: number; y: number }[]; label?: { x: number; y: number } }>;
}

const BOX_HEIGHT = 56;
const boxWidth = (name: string, type: string) => Math.max(150, Math.min(320, Math.max(name.length * 8.4, type.length * 6.6) + 34));

/** What the picture shows: every element the text names and every relationship it states. */
export function pictureOf(reading: Reading, vocabulary: Vocabulary): { boxes: Box[]; lines: Line[] } {
  const typeById = new Map(vocabulary.types.map((type) => [type.id, type]));
  const boxes = reading.elements
    .filter((element) => element.typeId)
    .map((element) => {
      const type = typeById.get(element.typeId!);
      const label = type?.label ?? "";
      return {
        id: element.key,
        name: element.name,
        type: label,
        ...(type?.color ? { color: type.color } : {}),
        isNew: !element.existingId,
        width: boxWidth(element.name, label),
        height: BOX_HEIGHT,
      };
    });
  const shown = new Set(boxes.map((box) => box.id));
  const lines = reading.relationships
    .filter((relationship) => shown.has(relationship.sourceKey) && shown.has(relationship.targetKey))
    .map((relationship, index) => ({
      id: `line-${index}`,
      source: relationship.sourceKey,
      target: relationship.targetKey,
      label: relationship.relation.label,
      isNew: !relationship.exists,
    }));
  return { boxes, lines };
}

export function WrittenPreview({ reading, vocabulary, layoutViewId }: { reading: Reading; vocabulary: Vocabulary; layoutViewId: number | null }) {
  const { boxes, lines } = useMemo(() => pictureOf(reading, vocabulary), [reading, vocabulary]);
  // The layout only depends on what is joined to what and on the sizes, not on what is new.
  const key = useMemo(
    () => JSON.stringify([boxes.map((box) => [box.id, box.width]), lines.map((line) => [line.source, line.target, line.label])]),
    [boxes, lines],
  );
  const [placed, setPlaced] = useState<Placed | null>(null);

  useEffect(() => {
    if (layoutViewId === null || boxes.length === 0) return;
    let stale = false;
    const timer = window.setTimeout(async () => {
      try {
        const response = await apiRequest("POST", `/api/views/${layoutViewId}/layout`, {
          // The panel is taller than wide.
          direction: "DOWN",
          preview: {
            nodes: boxes.map((box) => ({ id: box.id, type: "part", width: box.width, height: box.height, data: { label: box.name } })),
            edges: lines.map((line) => ({ id: line.id, source: line.source, target: line.target, data: { label: line.label } })),
          },
        });
        const result = (await response.json()) as {
          nodes: { id: string; position: { x: number; y: number } }[];
          edges: { id: string; route: { points: { x: number; y: number }[]; label?: { x: number; y: number } } }[];
        };
        if (stale) return;
        setPlaced({
          key,
          nodes: new Map(result.nodes.map((node) => [node.id, node.position])),
          edges: new Map(result.edges.map((edge) => [edge.id, edge.route])),
        });
      } catch {
        // The picture is a help, not the result: without it the reading still stands.
      }
    }, 350);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, layoutViewId]);

  if (boxes.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground" data-testid="written-preview-empty">
        The picture of what you write appears here.
      </div>
    );
  }

  // Until the layout answers for this text, the last picture stays, with what it does not know yet left out.
  const positions = placed?.nodes ?? new Map<string, { x: number; y: number }>();
  const visible = boxes.filter((box) => positions.has(box.id));
  const fresh = placed?.key === key;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const box of visible) {
    const at = positions.get(box.id)!;
    grow(at.x, at.y);
    grow(at.x + box.width, at.y + box.height);
  }
  const routed = lines.flatMap((line) => {
    const route = fresh ? placed?.edges.get(line.id) : undefined;
    if (!route) return [];
    route.points.forEach((point) => grow(point.x, point.y));
    return [{ line, route }];
  });
  if (visible.length === 0) {
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground" role="status">Drawing…</div>;
  }
  const pad = 28;
  const width = maxX - minX + pad * 2;
  const height = maxY - minY + pad * 2;

  return (
    <svg
      viewBox={`${minX - pad} ${minY - pad} ${width} ${height}`}
      className="h-full w-full"
      style={{ maxHeight: "100%" }}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="What the text says, as a diagram"
      data-testid="written-preview"
    >
      <defs>
        <marker id="written-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 9 5 L 0 9 z" fill="context-stroke" />
        </marker>
      </defs>
      {routed.map(({ line, route }) => (
        <g key={line.id} className={line.isNew ? "text-accent-text" : "text-muted-foreground"}>
          <polyline
            points={route.points.map((point) => `${point.x},${point.y}`).join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth={line.isNew ? 1.8 : 1.2}
            strokeDasharray={line.isNew ? undefined : "5 4"}
            strokeLinejoin="round"
            markerEnd="url(#written-arrow)"
          />
          {route.label ? (
            <text
              x={route.label.x}
              y={route.label.y}
              textAnchor="middle"
              dominantBaseline="middle"
              fontSize={11.5}
              fill="currentColor"
              stroke="hsl(var(--card))"
              strokeWidth={5}
              paintOrder="stroke"
            >
              {line.label}
            </text>
          ) : null}
        </g>
      ))}
      {visible.map((box) => {
        const at = positions.get(box.id)!;
        const accent = box.color ?? "hsl(var(--muted-foreground))";
        return (
          <g key={box.id} transform={`translate(${at.x} ${at.y})`} opacity={box.isNew ? 1 : 0.62}>
            <rect
              width={box.width}
              height={box.height}
              rx={10}
              fill="hsl(var(--node))"
              stroke={accent}
              strokeWidth={box.isNew ? 2 : 1.2}
              strokeDasharray={box.isNew ? undefined : "5 4"}
            />
            <rect x={0.5} y={10} width={4} height={box.height - 20} rx={2} fill={accent} />
            <text x={16} y={22} fontSize={10.5} fill="hsl(var(--muted-foreground))">
              {box.type}
            </text>
            <text x={16} y={41} fontSize={13.5} fontWeight={600} fill="hsl(var(--foreground))">
              {box.name.length > 34 ? `${box.name.slice(0, 33)}…` : box.name}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
