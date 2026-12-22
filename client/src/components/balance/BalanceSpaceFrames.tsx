import { useEffect, useMemo } from "react";
import { ViewportPortal, useNodes, useReactFlow, useViewport } from "@xyflow/react";
import { balanceOf, formatBalanceNumber, readBalanceSpaces, type QuantityBalance, type SpaceBalance } from "@shared/balance-spaces";
import { calculatorFor } from "@shared/model-rules";
import { useRelatedCalculation } from "@/components/flow/related/RelatedCalculationProvider";
import { useDiagramModel } from "@/components/flow/state/DiagramModelProvider";
import { useProject } from "@/hooks/use-projects";
import { openBalanceSpaces, setDiagramSelection } from "./balance-selection";

/*
 * Balance spaces (shared/balance-spaces.ts) in the open diagram: each space
 * is a frame around its elements that the diagram shows, with what crosses
 * its edge above it. The frame is not an element: it follows its elements
 * when they move and cannot be selected, so nothing about the diagram's
 * elements, relationships or checks changes.
 */

const PADDING = 26;
/** Each element inside is marked by itself too: a diagram may show others between them. */
const HALO = 10;

/** One quantity as the frame's label says it. */
export function balanceLine(quantity: QuantityBalance): { text: string; state: "ok" | "off" | "open" | "note" } {
  const unit = quantity.unit ? ` ${quantity.unit}` : "";
  if (quantity.problems.length > 0) return { text: `${quantity.attribute}: ${quantity.problems[0]}`, state: "open" };
  const flows = `${quantity.attribute}: ${formatBalanceNumber(quantity.in)} in, ${formatBalanceNumber(quantity.out)} out${unit}`;
  const { over } = quantity;
  if (over) {
    const held = over.held ? `, held ${formatBalanceNumber(over.held.start)} at first and ${formatBalanceNumber(over.held.end)} at last` : "";
    const sums = `${quantity.attribute}: ${formatBalanceNumber(over.in)} in, ${formatBalanceNumber(over.out)} out${held}${over.unit ? ` ${over.unit}` : ""}`;
    if (!quantity.conserved) return { text: sums, state: "note" };
    if (!over.off) return { text: sums, state: "ok" };
    const missing = Math.abs(over.off.out + over.off.kept - over.off.in);
    return { text: `${sums}; does not balance (${formatBalanceNumber(missing)}${unit} at ${formatBalanceNumber(over.off.time)})`, state: "off" };
  }
  if (quantity.balanced) return { text: flows, state: quantity.conserved ? "ok" : "note" };
  const left = `${formatBalanceNumber(Math.abs(quantity.difference))}${unit}`;
  if (quantity.conserved) return { text: `${flows}; ${left} ${quantity.difference > 0 ? "appears" : "is lost"} inside`, state: "off" };
  return { text: `${flows}; ${left} ${quantity.difference > 0 ? "made" : "used up or kept"} inside`, state: "note" };
}

const MARK = { ok: "✓", off: "✗", open: "?", note: "" } as const;
const TONE = {
  ok: "text-emerald-700 dark:text-emerald-400",
  off: "text-red-700 dark:text-red-400",
  open: "text-amber-700 dark:text-amber-400",
  note: "text-fg/70",
} as const;

export function BalanceSpaceFrames() {
  const { projectId, projectType } = useDiagramModel();
  const { data: project } = useProject(projectId);
  const { ruleGraph, requestGraph } = useRelatedCalculation();
  const nodes = useNodes();
  const { getInternalNode } = useReactFlow();
  const { zoom } = useViewport();

  const spaces = useMemo(() => (projectType === "instance" ? readBalanceSpaces(project?.balanceSpaces) : []), [project?.balanceSpaces, projectType]);

  // The dialog's "Add the selection" reads what is marked here.
  const selected = useMemo(() => nodes.filter((node) => node.selected).map((node) => node.id), [nodes]);
  useEffect(() => {
    setDiagramSelection(selected);
  }, [selected]);
  useEffect(() => () => setDiagramSelection([]), []);

  // A balance reads the whole model: relationships of other diagrams cross the edge too.
  useEffect(() => {
    if (spaces.length > 0) requestGraph();
  }, [requestGraph, spaces.length]);

  const balances = useMemo<SpaceBalance[]>(() => {
    if (spaces.length === 0 || !ruleGraph) return [];
    const calculator = calculatorFor(ruleGraph);
    return spaces.map((space) => balanceOf(space, ruleGraph, calculator));
  }, [ruleGraph, spaces]);

  if (balances.length === 0) return null;

  const frames = balances.flatMap((balance) => {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    const inside: Array<{ id: string; x: number; y: number; width: number; height: number }> = [];
    for (const id of balance.members) {
      const node = getInternalNode(id);
      const width = node?.measured?.width;
      const height = node?.measured?.height;
      if (!node || !width || !height) continue;
      const { x, y } = node.internals.positionAbsolute;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + width);
      bottom = Math.max(bottom, y + height);
      inside.push({ id, x: x - HALO, y: y - HALO, width: width + 2 * HALO, height: height + 2 * HALO });
    }
    if (!Number.isFinite(left)) return [];
    return [{ balance, inside, x: left - PADDING, y: top - PADDING, width: right - left + 2 * PADDING, height: bottom - top + 2 * PADDING }];
  });

  return (
    <ViewportPortal>
      {frames.map(({ balance, inside, x, y, width, height }) => (
        <div key={balance.id} data-testid={`balance-space-${balance.id}`}>
          <div
            className="pointer-events-none absolute rounded-2xl border-2 border-dashed border-sky-600/70"
            style={{ transform: `translate(${x}px, ${y}px)`, width, height, zIndex: -1 }}
          />
          {inside.map((member) => (
            <div
              key={member.id}
              className="pointer-events-none absolute rounded-xl bg-sky-500/15"
              style={{ transform: `translate(${member.x}px, ${member.y}px)`, width: member.width, height: member.height, zIndex: -1 }}
            />
          ))}
          <button
            type="button"
            className="absolute w-max max-w-[560px] rounded-md border border-sky-600/40 bg-background/95 px-2 py-1 text-left text-xs shadow-sm hover:border-sky-600"
            style={{
              transform: `translate(${x}px, ${y - 6}px) scale(${1 / Math.max(zoom, 0.1)}) translateY(-100%)`,
              transformOrigin: "top left",
              pointerEvents: "all",
            }}
            onClick={() => openBalanceSpaces(balance.id)}
            title="Open the balance space"
            data-testid={`balance-space-label-${balance.id}`}
          >
            <span className="font-semibold text-sky-800 dark:text-sky-300">
              {balance.name}
              {balance.time ? `, over ${formatBalanceNumber(balance.time.span)} ${balance.time.unit}` : ""}
            </span>
            {balance.stockProblem ? <span className={`block ${TONE.off}`}>✗ {balance.stockProblem}</span> : null}
            {balance.quantities.map((quantity) => {
              const line = balanceLine(quantity);
              return (
                <span key={quantity.attribute} className={`block ${TONE[line.state]}`}>
                  {MARK[line.state] ? `${MARK[line.state]} ` : ""}
                  {line.text}
                </span>
              );
            })}
          </button>
        </div>
      ))}
    </ViewportPortal>
  );
}
