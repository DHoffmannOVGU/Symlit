import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import type { Project } from "@shared/schema";
import {
  matrixRows,
  relationMatrix,
  relationshipNameKey,
  relationshipNames,
  type Matrix,
  type MatrixElement,
  type MatrixGroup,
  type MatrixOrder,
  type MatrixRelationship,
} from "@shared/relation-matrix";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { BACK_COLOUR, MatrixSquare, type SquareBox, type SquareRow, type SquareSpot } from "./MatrixSquare";

/*
 * Experiment: who relates to whom (shared/relation-matrix.ts). On the left
 * how the square is ordered and which relationships count, in the middle the
 * square, on the right what the order shows: the groups, what joins them,
 * and what points back. Reads the saved model and changes nothing.
 */

interface Answer {
  elements: MatrixElement[];
  relationships: MatrixRelationship[];
  views: Array<{ id: number; name: string }>;
}

/** Colours for the most used relationship names (told apart in both themes, and by the colour-blind); the rest are grey. */
const COLOURS = ["#2563eb", "#e69f00", "#009e73", "#cc79a7", "#56b4e9", "#d55e00", "#7c3aed", "#84cc16"];
const OTHER_COLOUR = "#94a3b8";

const ORDERS: Array<{ key: MatrixOrder; name: string; says: string }> = [
  { key: "clusters", name: "What belongs together", says: "Elements that mostly relate among themselves stand together. What is related to many groups stands first." },
  { key: "sequence", name: "What comes before what", says: "Every relationship points down the list where that is possible. What cannot be ordered is a loop." },
  { key: "type", name: "By type", says: "The elements of a type stand together. A block of marks says: these two types relate." },
];

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function RelationMatrixView({ project }: { project: Project }) {
  const projectId = project.id;
  const answer = useQuery({
    queryKey: ["relation-matrix", projectId],
    queryFn: async (): Promise<Answer> => (await apiRequest("GET", `/api/projects/${projectId}/matrix`)).json(),
  });
  const elements = useMemo(() => answer.data?.elements ?? [], [answer.data]);
  const relationships = useMemo(() => answer.data?.relationships ?? [], [answer.data]);
  const viewName = useMemo(() => new Map((answer.data?.views ?? []).map((view) => [view.id, view.name])), [answer.data]);

  const names = useMemo(() => relationshipNames(elements, relationships), [elements, relationships]);
  const colours = useMemo(() => new Map(names.map((entry, index) => [entry.key, COLOURS[index] ?? OTHER_COLOUR])), [names]);
  const colourOf = useCallback((name: string) => colours.get(relationshipNameKey(name)) ?? OTHER_COLOUR, [colours]);

  const [order, setOrder] = useState<MatrixOrder>("clusters");
  const [folded, setFolded] = useState(false);
  /** The relationship names left out. */
  const [off, setOff] = useState<Set<string>>(new Set());
  const [litGroup, setLitGroup] = useState<number | null>(null);
  const [hovered, setHovered] = useState<SquareSpot | null>(null);
  const [picked, setPicked] = useState<SquareSpot | null>(null);
  const [opened, setOpened] = useState<string | null>(null);

  const matrix: Matrix = useMemo(
    () => relationMatrix(elements, relationships, { order, ...(off.size > 0 ? { relationships: new Set(names.filter((entry) => !off.has(entry.key)).map((entry) => entry.key)) } : {}) }),
    [elements, relationships, order, off, names],
  );
  useEffect(() => {
    setPicked(null);
    setHovered(null);
    setLitGroup(null);
    setOpened(null);
  }, [matrix, folded]);

  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(760);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setRoom(Math.max(420, Math.min(element.clientWidth, element.clientHeight) - 32));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [answer.data]);

  const groupWords = (group: MatrixGroup) =>
    group.types
      .slice(0, 3)
      .map((entry) => `${entry.count} ${entry.type || "without a type"}`)
      .join(", ")
      .concat(group.types.length > 3 ? " …" : "");

  const plan = useMemo(() => matrixRows(matrix, folded), [matrix, folded]);
  const { rows, cells } = plan;
  const squareRows: SquareRow[] = rows;
  const boxes: SquareBox[] = useMemo(
    () => (folded ? [] : matrix.groups.map((group, index) => ({ kind: group.kind, start: plan.spans[index].start, size: plan.spans[index].size, label: group.label }))),
    [matrix, plan, folded],
  );

  const viewLink = (element: MatrixElement, words?: ReactNode) => {
    const viewId = element.views?.[0];
    return viewId ? (
      <Link href={`/project/${projectId}/view/${viewId}`} className="text-accent-text hover:underline" title={`Open the diagram "${viewName.get(viewId) ?? ""}"`}>
        {words ?? element.name}
      </Link>
    ) : (
      <span>{words ?? element.name}</span>
    );
  };

  // What the row and the column under the pointer (or the picked cell) say.
  const spot = hovered ?? picked;
  const spotCell = spot ? cells.find((entry) => entry.row === spot.row && entry.col === spot.col) : undefined;
  const opposite = spot ? cells.find((entry) => entry.row === spot.col && entry.col === spot.row && spot.row !== spot.col) : undefined;
  let spotWords: ReactNode = <span className="text-muted-foreground">A mark says: the row's element has a relationship to the column's. Move over the square, click to keep a cell.</span>;
  if (spot && rows[spot.row] && rows[spot.col]) {
    const from = rows[spot.row];
    const to = rows[spot.col];
    const element = (position: number) =>
      rows[position].count > 1 || folded ? <span className="font-medium">{rows[position].label}</span> : <span className="font-medium">{viewLink(matrix.elements[rows[position].from])}</span>;
    spotWords =
      spot.row === spot.col ? (
        <span>
          {element(spot.row)} <span className="text-muted-foreground">· {from.detail}</span>
          {spotCell ? <span> · {plural(spotCell.count, "relationship")} inside</span> : null}
        </span>
      ) : (
        <span>
          {element(spot.row)}{" "}
          {spotCell ? (
            <>
              <span className="text-muted-foreground">→</span>{" "}
              {spotCell.names.length > 0 ? (
                spotCell.names.map((name, index) => (
                  <span key={name} style={{ color: colourOf(name) }} className="font-medium">
                    {index > 0 ? ", " : ""}
                    {name}
                  </span>
                ))
              ) : (
                <span className="italic text-muted-foreground">unnamed</span>
              )}
              {spotCell.count > spotCell.names.length ? <span className="text-muted-foreground"> ({spotCell.count})</span> : null} <span className="text-muted-foreground">→</span>
            </>
          ) : (
            <span className="text-muted-foreground">has nothing to</span>
          )}{" "}
          {element(spot.col)}
          {opposite ? <span className="text-muted-foreground"> · and back: {opposite.names.join(", ") || "unnamed"}</span> : null}
          <span className="text-muted-foreground">
            {" "}
            · {from.detail}
            {to.detail !== from.detail ? ` / ${to.detail}` : ""}
          </span>
        </span>
      );
  }

  // The right side: what this order shows.
  const hubs = matrix.groups.find((group) => group.kind === "hubs");
  const real = matrix.groups.flatMap((group, index) => (group.kind === "cluster" || group.kind === "loop" || (group.kind === "type" && order === "type") ? [{ group, index }] : []));
  const hubIndex = hubs ? matrix.groups.indexOf(hubs) : -1;
  const toHubs = matrix.crossings.filter((crossing) => crossing.a === hubIndex || crossing.b === hubIndex).reduce((sum, crossing) => sum + crossing.count, 0);
  const between = matrix.crossings.filter((crossing) => crossing.a !== hubIndex && crossing.b !== hubIndex);
  const betweenCount = between.reduce((sum, crossing) => sum + crossing.count, 0);
  const percent = (part: number) => (matrix.relationships > 0 ? Math.round((part / matrix.relationships) * 100) : 0);
  const oneDiagram = real.filter(({ group }) => group.view && group.view.shared === group.size).length;
  const backCells = order === "sequence" ? matrix.cells.filter((entry) => entry.row > entry.col) : [];
  const starts =
    order === "sequence"
      ? matrix.elements.filter((_, position) => matrix.groups[matrix.groupOf[position]].kind !== "alone" && !matrix.cells.some((entry) => entry.col === position))
      : [];

  const groupEntry = ({ group, index }: { group: MatrixGroup; index: number }) => (
    <li
      key={index}
      className={`cursor-default rounded-md px-2 py-1.5 ${litGroup === index ? "bg-fg/10" : "hover:bg-fg/5"}`}
      onMouseEnter={() => setLitGroup(index)}
      onMouseLeave={() => setLitGroup(null)}
      data-testid="item-matrix-group"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate font-medium">{group.kind === "type" ? group.label : `around ${group.label}`}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{group.size}</span>
      </div>
      <div className="text-xs text-muted-foreground">
        {group.kind === "type" ? null : <div>{groupWords(group)}</div>}
        <div>
          {group.inside} inside, {group.outside} to others
          {group.view && group.kind !== "type"
            ? group.view.shared === group.size
              ? ` · all in the diagram "${viewName.get(group.view.id) ?? ""}"`
              : ` · ${group.view.shared} of ${group.size} in "${viewName.get(group.view.id) ?? ""}"`
            : ""}
        </div>
      </div>
    </li>
  );

  const crossingEntry = (crossing: Matrix["crossings"][number]) => {
    const key = `${crossing.a}:${crossing.b}`;
    const open = opened === key;
    return (
      <li key={key} className="rounded-md px-2 py-1 hover:bg-fg/5">
        <button type="button" className="flex w-full items-baseline justify-between gap-2 text-left" onClick={() => setOpened(open ? null : key)} data-testid="button-matrix-crossing">
          <span className="min-w-0">
            {matrix.groups[crossing.a].label} <span className="text-muted-foreground">↔</span> {matrix.groups[crossing.b].label}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">{crossing.count}</span>
        </button>
        {open ? (
          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
            {crossing.examples.map((example, index) => (
              <li key={index}>
                {example.source} → <span style={{ color: colourOf(example.name) }}>{example.name || "unnamed"}</span> → {example.target}
              </li>
            ))}
            {crossing.count > crossing.examples.length ? <li>and {crossing.count - crossing.examples.length} more</li> : null}
          </ul>
        ) : null}
      </li>
    );
  };

  const heading = (words: string) => <div className="mt-4 text-xs font-medium uppercase tracking-wide text-muted-foreground first:mt-0">{words}</div>;

  return (
    <div className="flex h-screen flex-col bg-background text-fg" data-testid="page-relation-matrix">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href={`/project/${projectId}`}>
            <ArrowLeft className="h-4 w-4" /> Back to the model
          </Link>
        </Button>
        <h1 className="min-w-0 truncate text-base font-semibold">Who relates to whom · {project.name}</h1>
        <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">Experiment</span>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-72 shrink-0 flex-col overflow-y-auto border-r border-border p-3 text-sm">
          {heading("Order")}
          <div className="mt-1.5 space-y-1" role="radiogroup" aria-label="Order of the rows">
            {ORDERS.map((entry) => (
              <button
                key={entry.key}
                type="button"
                role="radio"
                aria-checked={order === entry.key}
                onClick={() => setOrder(entry.key)}
                className={`block w-full rounded-md border px-2.5 py-1.5 text-left ${order === entry.key ? "border-accent-text bg-fg/5" : "border-transparent hover:bg-fg/5"}`}
                data-testid={`button-matrix-order-${entry.key}`}
              >
                <div className="font-medium">{entry.name}</div>
                <div className="text-xs text-muted-foreground">{entry.says}</div>
              </button>
            ))}
          </div>
          <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-md px-2.5 py-1.5 hover:bg-fg/5">
            <input type="checkbox" className="mt-0.5" checked={folded} onChange={(event) => setFolded(event.target.checked)} data-testid="checkbox-matrix-fold" />
            <span>
              <span className="font-medium">Fold the groups</span>
              <span className="block text-xs text-muted-foreground">One row per group, with how many relationships go from group to group.</span>
            </span>
          </label>

          {heading("Relationships that count")}
          <div className="mt-1 flex gap-3 px-2.5 text-xs">
            <button type="button" className="text-accent-text hover:underline" onClick={() => setOff(new Set())} data-testid="button-matrix-all">
              All
            </button>
            <button type="button" className="text-accent-text hover:underline" onClick={() => setOff(new Set(names.map((entry) => entry.key)))} data-testid="button-matrix-none">
              None
            </button>
          </div>
          <ul className="mt-1" data-testid="list-matrix-relationships">
            {names.map((entry) => (
              <li key={entry.key}>
                <label className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1 hover:bg-fg/5">
                  <input
                    type="checkbox"
                    checked={!off.has(entry.key)}
                    onChange={() => {
                      const next = new Set(off);
                      if (next.has(entry.key)) next.delete(entry.key);
                      else next.add(entry.key);
                      setOff(next);
                    }}
                  />
                  <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: colours.get(entry.key) }} />
                  <span className={`min-w-0 flex-1 truncate ${entry.name ? "" : "italic text-muted-foreground"}`}>{entry.name || "unnamed"}</span>
                  <span className="text-xs text-muted-foreground">{entry.count}</span>
                </label>
              </li>
            ))}
          </ul>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-[2.75rem] border-b border-border px-4 py-2 text-sm" data-testid="text-matrix-spot">
            {spotWords}
          </div>
          <div ref={stage} className="min-h-0 flex-1 overflow-auto p-4">
            {answer.isLoading ? <p className="text-sm text-muted-foreground">Reading the model…</p> : null}
            {!answer.isLoading && elements.length === 0 ? <p className="text-sm text-muted-foreground">This model has no elements yet.</p> : null}
            {rows.length > 0 ? (
              <MatrixSquare
                rows={squareRows}
                cells={cells}
                boxes={boxes}
                room={room}
                colourOf={colourOf}
                markBack={order === "sequence" && !folded}
                roomy={folded}
                litBox={folded ? null : litGroup}
                picked={picked}
                onHover={setHovered}
                onPick={(next) => setPicked(next && picked && next.row === picked.row && next.col === picked.col ? null : next)}
              />
            ) : null}
          </div>
        </main>

        <aside className="w-80 shrink-0 overflow-y-auto border-l border-border p-3 text-sm" data-testid="panel-matrix-findings">
          {heading("What this order shows")}
          <p className="mt-1.5" data-testid="text-matrix-summary">
            {plural(matrix.elements.length, "element")}, {plural(matrix.relationships, "relationship")}.{" "}
            {order === "clusters" ? (
              real.length === 0 ? (
                "No groups: nothing here relates more among itself than to the rest."
              ) : (
                <>
                  {plural(real.length, "group")}. {percent(matrix.inside)} % of the relationships stay inside a group
                  {hubs ? `, ${percent(toHubs)} % go to or from ${hubs.size === 1 ? "the hub" : `the ${hubs.size} hubs`}` : ""}, {percent(betweenCount)} % join two groups.
                </>
              )
            ) : null}
            {order === "sequence" ? (
              backCells.length === 0 ? (
                <>
                  Everything can be put in one order: no relationship points back.
                  {matrix.longest ? ` The longest way runs over ${plural(matrix.longest, "element")}.` : ""}
                </>
              ) : (
                <>
                  {plural(real.length, "loop")}: {backCells.length === 1 ? "1 relationship points" : `${backCells.length} relationships point`} back up the list (ringed in red).
                  {matrix.longest ? ` The longest way runs over ${plural(matrix.longest, "element")}.` : ""}
                </>
              )
            ) : null}
            {order === "type" ? `${plural(matrix.groups.length, "type")}. ${percent(matrix.inside)} % of the relationships join two elements of the same type.` : null}
          </p>
          {order === "clusters" && real.length > 1 ? (
            <p className="mt-1.5 text-xs text-muted-foreground">
              {oneDiagram === real.length ? "Every group lies in one diagram." : `${oneDiagram} of ${real.length} groups lie in one diagram; the others are spread over several.`}
            </p>
          ) : null}
          {order === "sequence" ? <p className="mt-1.5 text-xs text-muted-foreground">Tick only the relationships that mean an order ("followed by", "feeds", "consists of") to read this as a sequence.</p> : null}

          {order === "clusters" && hubs ? (
            <>
              {heading(hubs.size === 1 ? "The hub" : "Hubs")}
              <ul className="mt-1 space-y-0.5 px-2">
                {matrix.elements.slice(hubs.start, hubs.start + hubs.size).map((element, index) => {
                  const position = hubs.start + index;
                  const count = matrix.cells.filter((entry) => entry.row === position || entry.col === position).reduce((sum, entry) => sum + entry.count, 0);
                  return (
                    <li key={element.id} className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate">
                        {viewLink(element)} <span className="text-xs text-muted-foreground">{element.type}</span>
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">{count}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}

          {order !== "sequence" && real.length > 0 ? (
            <>
              {heading(order === "type" ? "Types" : "Groups")}
              <ul className="mt-1" data-testid="list-matrix-groups">
                {real.map(groupEntry)}
              </ul>
            </>
          ) : null}

          {order === "sequence" && real.length > 0 ? (
            <>
              {heading("Loops")}
              <ul className="mt-1 space-y-1.5 px-2" data-testid="list-matrix-loops">
                {real.map(({ group, index }) => (
                  <li key={index} onMouseEnter={() => setLitGroup(index)} onMouseLeave={() => setLitGroup(null)}>
                    {matrix.elements.slice(group.start, group.start + group.size).map((element, at) => (
                      <span key={element.id}>
                        {at > 0 ? <span className="text-muted-foreground"> · </span> : null}
                        {viewLink(element)}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
              {heading("Pointing back")}
              <ul className="mt-1 space-y-0.5 px-2 text-xs">
                {backCells.slice(0, 20).map((entry) => (
                  <li key={`${entry.row}:${entry.col}`}>
                    {matrix.elements[entry.row].name} → <span style={{ color: BACK_COLOUR }}>{entry.names.join(", ") || "unnamed"}</span> → {matrix.elements[entry.col].name}
                  </li>
                ))}
                {backCells.length > 20 ? <li className="text-muted-foreground">and {backCells.length - 20} more</li> : null}
              </ul>
            </>
          ) : null}
          {order === "sequence" && starts.length > 0 ? (
            <>
              {heading("Nothing points at")}
              <p className="mt-1 px-2 text-xs">
                {starts.slice(0, 14).map((element, index) => (
                  <span key={element.id}>
                    {index > 0 ? ", " : ""}
                    {viewLink(element)}
                  </span>
                ))}
                {starts.length > 14 ? ` and ${starts.length - 14} more` : ""}
              </p>
            </>
          ) : null}

          {order !== "sequence" && between.length > 0 ? (
            <>
              {heading(order === "type" ? "Which types relate" : "What joins the groups")}
              <ul className="mt-1" data-testid="list-matrix-crossings">
                {between.slice(0, 40).map(crossingEntry)}
              </ul>
            </>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
