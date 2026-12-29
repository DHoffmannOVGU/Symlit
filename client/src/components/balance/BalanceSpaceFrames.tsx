import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ViewportPortal, useNodes, useReactFlow, useViewport } from "@xyflow/react";
import { balanceOf, formatBalanceNumber, readBalanceSpaces, type QuantityBalance, type SpaceBalance } from "@shared/balance-spaces";
import { calculatorFor } from "@shared/model-rules";
import { useRelatedCalculation } from "@/components/flow/related/RelatedCalculationProvider";
import { useDiagramModel } from "@/components/flow/state/DiagramModelProvider";
import { useProject } from "@/hooks/use-projects";
import { openBalanceSpaces, setDiagramSelection } from "./balance-selection";
import { framePaddings, labelLifts } from "./frame-layout";

/*
 * Balance spaces (shared/balance-spaces.ts) in the open diagram: each space
 * is a frame around its elements that the diagram shows, with what crosses
 * its edge above it. The frame is not an element: it follows its elements
 * when they move and cannot be selected, so nothing about the diagram's
 * elements, relationships or checks changes.
 */

/** Each element inside is marked by itself too: a diagram may show others between them. */
const HALO = 10;
/** Between a frame and its label, in the diagram's units. */
const LABEL_GAP = 6;
/** Between two labels that are stacked, on the screen. */
const STACK_GAP = 3;

/** One quantity as the frame's label says it. */
export function balanceLine(quantity: QuantityBalance): { text: string; state: "ok" | "off" | "open" | "note" } {
  const unit = quantity.unit ? ` ${quantity.unit}` : "";
  if (quantity.problems.length > 0) return { text: `${quantity.attribute}: ${quantity.problems[0]}`, state: "open" };
  const flows = `${quantity.attribute}: ${formatBalanceNumber(quantity.in)} in, ${formatBalanceNumber(quantity.out)} out${unit}`;
  const { over } = quantity;
  // A forgotten value looks like a loss: how many relationships are not in the sum (#605).
  const count = quantity.notCounted.length;
  const without = count > 0 ? `; ${count} ${count === 1 ? "relationship has" : "relationships have"} no ${quantity.attribute}` : "";
  if (over) {
    const held = over.held ? `, held ${formatBalanceNumber(over.held.start)} at first and ${formatBalanceNumber(over.held.end)} at last` : "";
    const sums = `${quantity.attribute}: ${formatBalanceNumber(over.in)} in, ${formatBalanceNumber(over.out)} out${held}${over.unit ? ` ${over.unit}` : ""}`;
    if (!quantity.conserved) return { text: sums, state: "note" };
    if (!over.off) return { text: sums, state: "ok" };
    const missing = Math.abs(over.off.out + over.off.kept - over.off.in);
    return { text: `${sums}; does not balance (${formatBalanceNumber(missing)}${unit} at ${formatBalanceNumber(over.off.time)})${without}`, state: "off" };
  }
  if (quantity.balanced) return { text: flows, state: quantity.conserved ? "ok" : "note" };
  const left = `${formatBalanceNumber(Math.abs(quantity.difference))}${unit}`;
  if (quantity.conserved) return { text: `${flows}; ${left} ${quantity.difference > 0 ? "appears" : "is lost"} inside${without}`, state: "off" };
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

  // How large each label is on the screen: they are drawn at the same size whatever the zoom.
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const [labelSizes, setLabelSizes] = useState<Record<string, { width: number; height: number }>>({});
  useLayoutEffect(() => {
    const sizes = Object.fromEntries(Array.from(labels.current, ([id, label]) => [id, { width: label.offsetWidth, height: label.offsetHeight }]));
    setLabelSizes((known) => (JSON.stringify(known) === JSON.stringify(sizes) ? known : sizes));
    // What a label says comes from the balances, and whether it is there from the elements shown.
  }, [balances, nodes]);

  if (balances.length === 0) return null;

  const measured = balances.flatMap((balance) => {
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
    return [{ balance, inside, left, top, right, bottom }];
  });
  const paddings = framePaddings(measured.map(({ inside }) => new Set(inside.map(({ id }) => id))));
  const frames = measured.map(({ balance, inside, left, top, right, bottom }, index) => {
    const padding = paddings[index];
    return { balance, inside, x: left - padding, y: top - padding, width: right - left + 2 * padding, height: bottom - top + 2 * padding };
  });
  const scale = 1 / Math.max(zoom, 0.1);
  const lifts = labelLifts(
    frames.map(({ balance, x, y }) => {
      const { width = 0, height = 0 } = labelSizes[balance.id] ?? {};
      return { x, y: y - LABEL_GAP - height * scale, width: width * scale, height: height * scale };
    }),
    STACK_GAP * scale,
  );

  return (
    <ViewportPortal>
      {frames.map(({ balance, inside, x, y, width, height }, index) => (
        <div key={balance.id} data-testid={`balance-space-${balance.id}`}>
          <div
            data-balance-frame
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
            ref={(label) => {
              if (label) labels.current.set(balance.id, label);
              else labels.current.delete(balance.id);
            }}
            type="button"
            className="absolute w-max max-w-[560px] rounded-md border border-sky-600/40 bg-background/95 px-2 py-1 text-left text-xs shadow-sm hover:border-sky-600"
            style={{
              transform: `translate(${x}px, ${y - LABEL_GAP - lifts[index]}px) scale(${scale}) translateY(-100%)`,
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
