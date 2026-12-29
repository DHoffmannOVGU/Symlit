import { useCallback, useEffect, useState } from "react";
import { useReactFlow, useStoreApi, type OnMove } from "@xyflow/react";
import { X } from "lucide-react";

const SEEN_KEY = "symlit.hint.selectSeveral";
const SHOWN_FOR_MS = 12_000;

const wasSeen = () => {
  try {
    return window.localStorage.getItem(SEEN_KEY) !== null;
  } catch {
    return false;
  }
};

/**
 * Dragging the empty canvas moves the view. People who drag a frame around
 * elements to select them, as in other drawing tools, lose sight of them
 * instead: the first such drag says how to select several (#507, David's
 * choice of a hint over a select/move switch). Once per browser.
 */
export function useSelectSeveralHint() {
  const { screenToFlowPosition, getIntersectingNodes } = useReactFlow();
  const store = useStoreApi();
  const [seen, setSeen] = useState(wasSeen);
  const [shown, setShown] = useState(false);

  const onMove = useCallback<OnMove>(
    (event) => {
      // The wheel, touch and fits move the view too, but nobody means to select with them.
      if (seen || event?.type !== "mousemove") return;
      const { nodes, domNode } = store.getState();
      const box = domNode?.getBoundingClientRect();
      if (!box || nodes.length < 2) return;
      const from = screenToFlowPosition({ x: box.left, y: box.top }, { snapToGrid: false });
      const to = screenToFlowPosition({ x: box.right, y: box.bottom }, { snapToGrid: false });
      if (getIntersectingNodes({ x: from.x, y: from.y, width: to.x - from.x, height: to.y - from.y }).length === 0) return;
      setSeen(true);
      setShown(true);
      try {
        window.localStorage.setItem(SEEN_KEY, "true");
      } catch {
        // Storage unavailable (private window): seen for as long as the diagram is open.
      }
    },
    [getIntersectingNodes, screenToFlowPosition, seen, store],
  );

  const close = useCallback(() => setShown(false), []);
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(close, SHOWN_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [close, shown]);

  return { onMove, shown, close };
}

export function SelectSeveralHint({ onClose }: { onClose: () => void }) {
  return (
    <div
      role="status"
      className="absolute bottom-4 left-1/2 z-[5] flex -translate-x-1/2 items-center gap-2 rounded-md border border-border bg-raised px-3 py-2 text-sm shadow-lg"
      data-testid="hint-select-several"
    >
      <span>
        Dragging moves the view. To select several elements, hold <kbd className="rounded border border-border px-1 text-xs">Shift</kbd> and
        drag a box around them.
      </span>
      <button type="button" className="text-muted-foreground hover:text-foreground" aria-label="Close hint" onClick={onClose}>
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
