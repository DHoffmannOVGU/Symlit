import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { Relation } from "@shared/line-up";
import { ElementIcon } from "@/components/symbols/ElementIcon";
import { elementInk } from "@/lib/element-colors";
import { AXIS_HEIGHT, LABEL_LETTERS, toPixel, ticksOf, type Arrangement, type Pile, type Sheet, type Spot } from "./layout";

/*
 * The picture: discs that fly from where they stood to where they stand next,
 * with their relationships. The discs are HTML (their icons may be symbols of
 * the project), everything below them one SVG.
 */

const FLIGHT = 1100;
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const between = (a: number, b: number, t: number) => a + (b - a) * t;

/** Where everybody is right now, on the way to `target`. With `at once`, there already. */
function useFlight(target: Map<string, Spot>, atOnce: boolean): { now: Map<string, Spot>; flying: boolean } {
  const [now, setNow] = useState(target);
  const [flying, setFlying] = useState(false);
  const shown = useRef(target);
  useEffect(() => {
    const from = shown.current;
    if (from === target) return;
    const show = (spots: Map<string, Spot>) => {
      shown.current = spots;
      setNow(spots);
    };
    if (atOnce || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setFlying(false);
      return show(target);
    }
    setFlying(true);
    let frame = 0;
    const start = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - start) / FLIGHT);
      if (t === 1) {
        setFlying(false);
        return show(target);
      }
      const on = ease(t);
      const spots = new Map<string, Spot>();
      target.forEach((to, id) => {
        const was = from.get(id) ?? to;
        spots.set(id, { ...to, x: between(was.x, to.x, on), y: between(was.y, to.y, on), x1: between(was.x1, to.x1, on), x2: between(was.x2, to.x2, on), r: between(was.r, to.r, on) });
      });
      show(spots);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, atOnce]);
  return { now, flying };
}

export interface StageElement {
  id: string;
  name: string;
  type: string;
  icon?: string;
  color?: string;
}

const Disc = memo(function Disc({ icon, color, r, hollow }: { icon?: string; color?: string; r: number; hollow: boolean }) {
  const paint = color ?? "#64748b";
  const small = r < 7;
  return (
    <span
      className={`flex items-center justify-center rounded-full border ${hollow ? "border-dashed bg-background" : ""}`}
      style={{ width: r * 2, height: r * 2, borderColor: elementInk(paint), ...(hollow ? {} : { background: paint }) }}
    >
      {small ? null : <ElementIcon name={icon} className="h-3 w-3" style={{ color: hollow ? elementInk(paint) : "#fff" }} />}
    </span>
  );
});

export interface LineUpStageProps {
  width: number;
  height: number;
  elements: ReadonlyMap<string, StageElement>;
  arrangement: Arrangement;
  /** Shown instead of lanes and axis: the diagrams as they are drawn. */
  sheets: Sheet[] | null;
  relations: Relation[];
  dates: { x: boolean; y: boolean };
  axisName: { x: string; y: string };
  /** Relationships to stand out: against the stream. */
  against: ReadonlySet<Relation>;
  /** Only this relationship is drawn. */
  onlyName: string | null;
  selected: string | null;
  /** Where those who were moved stand in the saved model. */
  ghosts: Array<{ id: string; x: number; y: number | null }>;
  canDrag: (id: string) => boolean;
  dragging: boolean;
  onSelect: (id: string | null) => void;
  onDrag: (ids: string[], by: { dx: number; y: number; dy: number }, done: boolean) => void;
  onOpenPile: (id: string) => void;
}

const cut = (name: string) => (name.length > LABEL_LETTERS ? `${name.slice(0, LABEL_LETTERS - 1)}…` : name);

export function LineUpStage(props: LineUpStageProps) {
  const { width, height, elements, arrangement, sheets, relations, dates, axisName, against, onlyName, selected, ghosts, canDrag, dragging, onSelect, onDrag, onOpenPile } = props;
  const { now, flying } = useFlight(arrangement.spots, dragging);
  const [pointed, setPointed] = useState<string | null>(null);
  const press = useRef<{ ids: string[]; x: number; y: number; moved: boolean; pile?: string } | null>(null);
  const lit = pointed ?? selected;

  const litIds = useMemo(() => new Set(arrangement.piles.find(({ id }) => id === lit)?.members ?? (lit ? [lit] : [])), [arrangement.piles, lit]);
  const beside = useMemo(() => {
    const ids = new Set(litIds);
    if (ids.size > 0) relations.forEach(({ source, target }) => (litIds.has(source) ? ids.add(target) : litIds.has(target) && ids.add(source)));
    return ids;
  }, [litIds, relations]);

  const { x: xScale, y: yScale, lanes, waiting, piles } = arrangement;
  const bottom = yScale ? yScale.start : height - AXIS_HEIGHT;
  const calm = relations.length > 250 ? 0.16 : relations.length > 100 ? 0.28 : 0.4;

  const stageBox = useRef<HTMLDivElement>(null);
  const start = (event: React.PointerEvent, ids: string[], pile?: string) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    press.current = { ids, x: event.clientX, y: event.clientY, moved: false, pile };
  };
  const move = (event: PointerEvent, done: boolean) => {
    const held = press.current;
    // Asked of the pointer, not of the discs: one that flies away from under it does not say so.
    if (!held) return setPointed((event.target instanceof Element && event.target.closest<HTMLElement>("[data-key]")?.dataset.key) || null);
    const [dx, dy] = [event.clientX - held.x, event.clientY - held.y];
    if (!held.moved && Math.hypot(dx, dy) > 4 && !sheets && canDrag(held.ids[0])) held.moved = true;
    if (done) press.current = null;
    if (held.moved) onDrag(held.ids, { dx, dy, y: event.clientY - (stageBox.current?.getBoundingClientRect().top ?? 0) }, done);
    else if (done) onSelect(held.pile ?? held.ids[0]);
  };
  // Followed on the window: a pile that is dragged is another pile at every place.
  const follow = useRef(move);
  follow.current = move;
  useEffect(() => {
    const [onMove, onUp] = [(event: PointerEvent) => follow.current(event, false), (event: PointerEvent) => follow.current(event, true)];
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  const settled = !flying;
  const discOf = (key: string, ids: string[], spot: Spot | Pile, label: Spot["label"], name: string, pile?: Pile) => {
    const element = elements.get(ids[0])!;
    const isLit = pile ? lit === pile.id : litIds.has(key);
    const pale = litIds.size > 0 && !ids.some((id) => beside.has(id));
    const movable = !sheets && canDrag(ids[0]);
    const showsName = settled && !sheets && label !== null;
    return (
      <div
        key={key}
        className={`absolute left-0 top-0 select-none ${isLit ? "z-20" : "z-10"}`}
        style={{ transform: `translate(${spot.x - spot.r}px, ${spot.y - spot.r}px)`, opacity: pale ? 0.25 : spot.standing === "none" ? 0.6 : 1, transition: "opacity 200ms" }}
      >
        <button
          type="button"
          className={`relative flex touch-none items-center rounded-full outline-none ring-offset-1 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring ${isLit ? "ring-2 ring-fg" : ""} ${movable ? "cursor-ew-resize" : "cursor-pointer"}`}
          aria-label={name}
          data-testid="line-up-element"
          data-key={key}
          data-name={name}
          data-standing={spot.standing}
          data-movable={movable}
          onPointerDown={(event) => start(event, ids, pile?.id)}
          onDoubleClick={() => pile && onOpenPile(pile.id)}
          onKeyDown={(event) => event.key === "Enter" && onSelect(pile?.id ?? key)}
        >
          <Disc icon={element.icon} color={element.color} r={spot.r} hollow={spot.standing === "lent"} />
          {pile ? <span className="absolute -right-2 -top-2 rounded-full bg-fg px-1 text-[9px] font-semibold leading-[13px] text-background">{pile.members.length}</span> : null}
        </button>
        {showsName || isLit ? (
          <span
            className={`pointer-events-none absolute whitespace-nowrap text-[11px] leading-none ${isLit ? "rounded bg-popover px-1 py-0.5 font-semibold shadow-sm" : spot.standing === "own" && spot.x2 - spot.x1 > 1 ? "" : "[text-shadow:0_0_2px_hsl(var(--background)),0_0_3px_hsl(var(--background)),0_0_4px_hsl(var(--background))]"}`}
            style={{ top: spot.r, transform: "translateY(-50%)", ...(label === "left" ? { right: `calc(100% + 4px)` } : { left: spot.r * 2 + (pile ? 8 : 4) }) }}
          >
            {isLit ? name : cut(name)}
          </span>
        ) : null}
      </div>
    );
  };

  return (
    <div ref={stageBox} className="relative overflow-hidden bg-canvas" style={{ width, height }} onPointerDown={() => onSelect(null)} data-testid="line-up-stage" data-flying={flying}>
      <svg width={width} height={height} className="absolute inset-0">
        <defs>
          {["edge", "against"].map((kind) => (
            <marker key={kind} id={`line-up-${kind}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
              <path d="M0 0 8 4 0 8z" fill={kind === "against" ? "hsl(var(--destructive))" : "hsl(var(--edge))"} />
            </marker>
          ))}
        </defs>
        {sheets?.map((sheet) => (
          <g key={sheet.id}>
            <rect x={sheet.left} y={sheet.top} width={sheet.width} height={sheet.height} rx={8} fill="hsl(var(--background))" stroke="hsl(var(--border))" />
            <text x={sheet.left + 12} y={sheet.top + 20} className="fill-muted-foreground text-[11px] font-medium">
              {sheet.name}
            </text>
          </g>
        ))}
        {lanes.map((lane, index) => {
          const nowhere = lane.name === "\tnowhere";
          return (
            <g key={lane.name}>
              <rect x={0} y={lane.top - 4} width={width} height={lane.height + 8} fill={nowhere ? "hsl(var(--muted))" : index % 2 === 0 ? "hsl(var(--background))" : "transparent"} opacity={0.75} />
              <text x={12} y={lane.top + lane.height / 2} dominantBaseline="central" className={nowhere ? "fill-muted-foreground text-[11px] italic" : "fill-fg text-[11px] font-semibold"}>
                {nowhere ? "No place on this axis" : lane.name.length > 25 ? `${lane.name.slice(0, 24)}…` : lane.name}
              </text>
            </g>
          );
        })}
        {xScale ? (
          <g className="text-[11px]">
            {ticksOf(xScale, dates.x).map(({ at, text }) => {
              const x = toPixel(xScale, at);
              return (
                <g key={at}>
                  <line x1={x} x2={x} y1={4} y2={bottom} stroke="hsl(var(--border))" />
                  <text x={x} y={bottom + 15} textAnchor="middle" className="fill-muted-foreground tabular-nums">
                    {text}
                  </text>
                </g>
              );
            })}
            <line x1={yScale ? xScale.start : 0} x2={width} y1={bottom} y2={bottom} stroke="hsl(var(--edge))" />
            <text x={width - 10} y={bottom + 31} textAnchor="end" className="fill-fg font-semibold">
              {axisName.x} →
            </text>
          </g>
        ) : null}
        {yScale && xScale ? (
          <g className="text-[11px]">
            {ticksOf(yScale, dates.y).map(({ at, text }) => {
              const y = toPixel(yScale, at);
              return (
                <g key={at}>
                  <line x1={xScale.start} x2={width} y1={y} y2={y} stroke="hsl(var(--border))" />
                  <text x={xScale.start - 6} y={y} textAnchor="end" dominantBaseline="central" className="fill-muted-foreground tabular-nums">
                    {text}
                  </text>
                </g>
              );
            })}
            <line x1={xScale.start} x2={xScale.start} y1={0} y2={bottom} stroke="hsl(var(--edge))" />
            <text x={12} y={18} className="fill-fg font-semibold">
              ↑ {axisName.y}
            </text>
          </g>
        ) : null}
        {waiting ? (
          <g>
            <line x1={waiting.to} x2={waiting.to} y1={0} y2={bottom} stroke="hsl(var(--edge))" strokeDasharray="2 4" />
            <text x={(waiting.from + waiting.to) / 2} y={bottom + 15} textAnchor="middle" className="fill-muted-foreground text-[11px] italic">
              no value
            </text>
          </g>
        ) : null}

        {relations.map((relation) => {
          if (onlyName !== null && relation.name !== onlyName) return null;
          const [a, b] = [now.get(relation.source), now.get(relation.target)];
          if (!a || !b || (a.pile && a.pile === b.pile)) return null;
          const red = against.has(relation) && settled;
          const held = litIds.has(relation.source) || litIds.has(relation.target);
          // Who has no place has no direction to show either, unless somebody asks.
          if (settled && !held && (a.standing === "none" || b.standing === "none")) return null;
          const away = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          if (away < a.r + b.r) return null;
          const [ax, ay] = [a.x + ((b.x - a.x) / away) * a.r, a.y + ((b.y - a.y) / away) * a.r];
          const [bx, by] = [b.x - ((b.x - a.x) / away) * (b.r + 2), b.y - ((b.y - a.y) / away) * (b.r + 2)];
          // A slight bend keeps there-and-back and rows of the same relationship apart.
          const bend = Math.min(26, away * 0.12);
          const [cx, cy] = [(ax + bx) / 2 - ((by - ay) / away) * bend, (ay + by) / 2 + ((bx - ax) / away) * bend];
          return (
            <path
              key={`${relation.source}\t${relation.target}\t${relation.name}`}
              d={`M${ax.toFixed(1)} ${ay.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`}
              fill="none"
              stroke={red ? "hsl(var(--destructive))" : "hsl(var(--edge))"}
              strokeWidth={red ? 2 : held ? 1.6 : 1}
              opacity={red ? 1 : litIds.size > 0 ? (held ? 0.95 : 0.06) : onlyName !== null ? 0.75 : calm}
              markerEnd={`url(#line-up-${red ? "against" : "edge"})`}
              data-against={red || undefined}
            />
          );
        })}

        {settled
          ? [...Array.from(now).filter(([, spot]) => !spot.pile), ...piles.map((pile): [string, Pile] => [pile.id, pile])].map(([id, spot]) => {
              if (spot.x2 - spot.x1 < 1) return null;
              const element = elements.get("members" in spot ? spot.members[0] : id);
              const paint = element?.color ?? "#64748b";
              const lent = spot.standing === "lent";
              const pale = litIds.size > 0 && !beside.has("members" in spot ? spot.members[0] : id);
              return lent ? (
                <line key={id} x1={spot.x1} x2={spot.x2} y1={spot.y} y2={spot.y} stroke={paint} strokeWidth={1.5} strokeDasharray="3 3" opacity={pale ? 0.1 : 0.55} />
              ) : (
                <line key={id} x1={spot.x1} x2={spot.x2} y1={spot.y} y2={spot.y} stroke={paint} strokeWidth={Math.max(3, spot.r * 0.9)} strokeLinecap="round" opacity={pale ? 0.08 : 0.35} />
              );
            })
          : null}
        {ghosts.map(({ id, x, y }) => {
          const spot = now.get(id);
          return spot ? (
            <g key={id} data-testid="line-up-ghost">
              <circle cx={x} cy={y ?? spot.y} r={spot.r} fill="none" stroke="hsl(var(--primary))" strokeDasharray="3 2" />
              <line x1={x} x2={spot.x} y1={y ?? spot.y} y2={spot.y} stroke="hsl(var(--primary))" strokeWidth={2} />
            </g>
          ) : null;
        })}
      </svg>
      {Array.from(now).map(([id, spot]) => (spot.pile && settled ? null : discOf(id, [id], spot, spot.label, elements.get(id)?.name ?? "")))}
      {settled ? piles.map((pile) => discOf(pile.id, pile.members, pile, pile.label, `${pile.members.length} × ${pile.type}`, pile)) : null}
    </div>
  );
}
