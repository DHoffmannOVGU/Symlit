import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react";
import { useInterfacesOnCards } from "./interfaces-context";

// The list needs much of the editor; the cards themselves do not.
const InterfaceList = lazy(() => import("../panels/InterfaceList"));

/** So much room the list wants under its card; with less it stands above, if there is more there. */
const LIST_HEIGHT = 220;

const openTitle = (count: number) =>
  `${count === 1 ? "An interface" : `${count} interfaces`} of this element must be connected and ${count === 1 ? "is" : "are"} not`;

/**
 * Under a card: how many of its interfaces are open, the button that folds
 * them again, and, while the element alone is selected, the list of them.
 */
export function ElementInterfaces({ id, label, showList, isReadOnly, listBelowBar }: {
  id: string;
  label: string;
  showList: boolean;
  isReadOnly: boolean;
  /** The edit/duplicate/delete bar is under the card too. */
  listBelowBar: boolean;
}) {
  const interfaces = useInterfacesOnCards();
  const list = useRef<HTMLDivElement>(null);
  const [above, setAbove] = useState(false);
  const listed = showList && interfaces?.of(id)?.folded === true;
  useLayoutEffect(() => {
    const card = list.current?.parentElement?.getBoundingClientRect();
    const canvas = list.current?.closest(".react-flow")?.getBoundingClientRect();
    if (!listed || !card || !canvas) return;
    const below = canvas.bottom - card.bottom;
    setAbove(below < LIST_HEIGHT && card.top - canvas.top > below);
  }, [listed]);
  const own = interfaces?.of(id);
  if (!own) return null;
  const { folded, open, isInterface } = own;
  return (
    <>
      {open > 0 || folded === false ? (
        <div className="absolute bottom-0 left-0 flex -translate-x-1 translate-y-[calc(100%+4px)] gap-1">
          {open > 0 ? (
            <span
              className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 shadow-sm"
              title={isInterface ? "This interface must be connected and is not" : openTitle(open)}
              data-testid="element-open-interfaces"
            >
              {isInterface ? "open" : `${open} open`}
            </span>
          ) : null}
          {folded === false && !isReadOnly ? (
            <button
              type="button"
              className="nodrag rounded border border-border bg-card px-1.5 py-0.5 text-[10px] font-semibold text-foreground shadow-sm hover:bg-muted"
              title="Draw the interfaces in this element again"
              data-testid="button-fold-interfaces"
              onClick={(event) => {
                event.stopPropagation();
                interfaces?.setUnfolded(id, false);
              }}
            >
              − Fold
            </button>
          ) : null}
        </div>
      ) : null}
      {listed ? (
        <div
          ref={list}
          className="nodrag nopan nowheel absolute left-0 z-10 w-80 -translate-x-1 cursor-default"
          style={above ? { bottom: `calc(100% + ${listBelowBar ? 14 : 40}px)` } : { top: `calc(100% + ${listBelowBar ? 48 : 34}px)` }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Suspense fallback={null}>
            <InterfaceList partId={id} label={label} onUnfold={isReadOnly ? undefined : () => interfaces?.setUnfolded(id, true)} />
          </Suspense>
        </div>
      ) : null}
    </>
  );
}
