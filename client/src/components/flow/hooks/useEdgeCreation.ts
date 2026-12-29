import { useCallback } from "react";
import type { Connection, FinalConnectionState } from "@xyflow/react";
import type { MagicRelationType } from "@shared/metamodel-setup";
import type { PendingEdgeRelationConfirmation } from "../edges/EdgeRelationConfirmation";
import { useConnectElements } from "./useConnectElements";
import { useDropOnCanvas } from "./useDropOnCanvas";

const pointerOf = (event: MouseEvent | TouchEvent) =>
  "changedTouches" in event && event.changedTouches?.[0]
    ? { x: event.changedTouches[0].clientX, y: event.changedTouches[0].clientY }
    : { x: (event as MouseEvent).clientX, y: (event as MouseEvent).clientY };

const centerOf = (element: Element) => {
  const box = element.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
};

/** Whether the straight line between two points runs through a box, a little inside its edge. */
export function crosses(from: { x: number; y: number }, to: { x: number; y: number }, box: Pick<DOMRect, "left" | "right" | "top" | "bottom">, inset = 4): boolean {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  let [enter, leave] = [0, 1];
  for (const [start, step, low, high] of [
    [from.x, dx, box.left + inset, box.right - inset],
    [from.y, dy, box.top + inset, box.bottom - inset],
  ]) {
    if (step === 0) {
      if (start <= low || start >= high) return false;
      continue;
    }
    const [a, b] = [(low - start) / step, (high - start) / step];
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  return enter < leave;
}

/** Whether a line from the handle it is drawn from gets to this one without running behind a card. */
function isReached(handle: Element, card: Element, fromId: string, fromHandle?: string | null): boolean {
  const canvas = card.closest(".react-flow");
  const cards = Array.from(canvas?.querySelectorAll(".react-flow__node") ?? []);
  const source = cards.find((other) => other.getAttribute("data-id") === fromId);
  const start = Array.from(source?.querySelectorAll(".react-flow__handle") ?? []).find((other) => other.getAttribute("data-handleid") === fromHandle);
  if (!start) return true;
  const [from, to] = [centerOf(start), centerOf(handle)];
  // A container is around the card, not in the way.
  return !cards.some((other) => {
    const box = other.getBoundingClientRect();
    const around = (point: { x: number; y: number }) => point.x > box.left + 4 && point.x < box.right - 4 && point.y > box.top + 4 && point.y < box.bottom - 4;
    return other !== card && other !== source && (around(from) || around(to)) ? false : crosses(from, to, box);
  });
}

/**
 * A relationship let go on another card, not near one of its handles, goes
 * to the handle of that card nearest to the pointer that a straight line
 * reaches without crossing a card (#587): the card is the obvious target, and
 * letting go on it should not do nothing.
 */
export function connectionToCard(
  event: MouseEvent | TouchEvent,
  state: Pick<FinalConnectionState, "isValid" | "toHandle" | "fromNode" | "fromHandle"> | undefined,
  root: Pick<Document, "elementFromPoint"> = document,
): Connection | null {
  if (!state || state.isValid || state.toHandle || !state.fromNode) return null;
  const point = pointerOf(event);
  const under = root.elementFromPoint(point.x, point.y) ?? (event.target as Element | null);
  const card = under?.closest?.(".react-flow__node");
  const target = card?.getAttribute("data-id");
  if (!card || !target || target === state.fromNode.id) return null;
  const distance = (handle: Element) => {
    const box = handle.getBoundingClientRect();
    return Math.hypot(box.left + box.width / 2 - point.x, box.top + box.height / 2 - point.y);
  };
  const handles = Array.from(card.querySelectorAll(".react-flow__handle")).sort((a, b) => distance(a) - distance(b));
  const nearest = handles.find((handle) => isReached(handle, card, state.fromNode!.id, state.fromHandle?.id)) ?? handles[0];
  return {
    source: state.fromNode.id,
    sourceHandle: state.fromHandle?.id ?? null,
    target,
    targetHandle: nearest?.getAttribute("data-handleid") ?? null,
  };
}

/** Everything about drawing relationships on the canvas, for React Flow's connect handlers. */
export function useEdgeCreation(options: {
  allowedEdgeTypes?: MagicRelationType[];
  onEdgeCreated?: (confirmation: PendingEdgeRelationConfirmation | null) => void;
}) {
  const handleConnect = useConnectElements(options);
  const drop = useDropOnCanvas();
  const { handleConnectEnd: endOnCanvas } = drop;
  const handleConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state?: FinalConnectionState) => {
      const onCard = connectionToCard(event, state);
      if (onCard) handleConnect(onCard);
      // Let go beside a handle, the line has snapped to it and is drawn: nothing to create.
      endOnCanvas(event, state?.isValid === true);
    },
    [endOnCanvas, handleConnect],
  );
  return { handleConnect, ...drop, handleConnectEnd };
}
