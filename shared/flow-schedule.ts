/**
 * Flow mode: how a behaviour runs through an instance diagram.
 *
 * Only relationships with a Behavior or Event element at one end are flows
 * (Behavior to Behavior is control flow, Behavior to Object to Behavior is an
 * object flow). Relationships between two Objects, such as a line that serves
 * a station, are not followed.
 *
 * Each element on the run takes its `duration` attribute, if it has a number
 * there; otherwise a Behavior takes 1 and an Object or Event takes 0. The next
 * element starts when this one finishes; over an Info flow it starts when
 * this one starts. An element with several incoming flows waits until every
 * one of them that the run reaches has delivered (a join). Inputs that come
 * back round a loop do not hold it up. An element runs at most
 * {@link FLOW_MAX_RUNS_PER_ELEMENT} times, so loops end.
 */

export const FLOW_MAX_RUNS_PER_ELEMENT = 5;
const MAX_EVENTS = 20_000;

export type FlowElementKind = "behavior" | "event" | "object";

export interface FlowElement {
  id: string;
  kind: FlowElementKind;
  /** The element's `duration` attribute, when it holds a number. */
  duration?: number;
}

export interface FlowLink {
  id?: string;
  source: string;
  target: string;
  /** An Info flow: the target starts with the source, not after it. */
  info?: boolean;
}

export interface FlowOccurrence {
  start: number;
  finish: number;
}

export interface FlowRun {
  /** Each element's runs, in time order. */
  occurrences: Map<string, FlowOccurrence[]>;
  /** The moments something starts or finishes, in order: the steps of playback. */
  steps: number[];
  /** When the end element first finishes; null when the run never gets there. */
  endTime: number | null;
  /** An element hit the run limit (a loop). */
  limitHit: boolean;
}

/** The relationships flow mode follows: those with a Behavior or Event at one end. */
export function flowLinksOf<L extends FlowLink>(elements: FlowElement[], links: L[]): L[] {
  const kindById = new Map(elements.map((element) => [element.id, element.kind]));
  const active = (id: string) => {
    const kind = kindById.get(id);
    return kind === "behavior" || kind === "event";
  };
  return links.filter(
    (link) => kindById.has(link.source) && kindById.has(link.target) && (active(link.source) || active(link.target)),
  );
}

/** Reads a `duration` attribute (any case) holding a number of zero or more. */
export function durationOf(attributes: Array<{ name?: string; value?: unknown }> | undefined): number | undefined {
  const attribute = attributes?.find((candidate) => candidate.name?.trim().toLowerCase() === "duration");
  if (!attribute) return undefined;
  const raw = String(attribute.value ?? "").trim();
  if (raw === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

const defaultDuration = (kind: FlowElementKind) => (kind === "behavior" ? 1 : 0);

function reachable(from: string, next: Map<string, string[]>): Set<string> {
  const seen = new Set<string>([from]);
  const stack = [from];
  while (stack.length > 0) {
    const id = stack.pop()!;
    for (const target of next.get(id) ?? []) {
      if (seen.has(target)) continue;
      seen.add(target);
      stack.push(target);
    }
  }
  return seen;
}

/**
 * Runs the flow from the start element. `links` are the flows already
 * chosen (see {@link flowLinksOf}).
 */
export function computeFlowRun(
  elements: FlowElement[],
  links: FlowLink[],
  startId: string,
  endId?: string | null,
): FlowRun {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const occurrences = new Map<string, FlowOccurrence[]>();
  if (!byId.has(startId)) return { occurrences, steps: [], endTime: null, limitHit: false };

  const outgoing = new Map<string, FlowLink[]>();
  const next = new Map<string, string[]>();
  for (const link of links) {
    if (!byId.has(link.source) || !byId.has(link.target) || link.source === link.target) continue;
    outgoing.set(link.source, [...(outgoing.get(link.source) ?? []), link]);
    next.set(link.source, [...(next.get(link.source) ?? []), link.target]);
  }

  // A join waits for the inputs the run reaches, except those that come back round a loop.
  const fromStart = reachable(startId, next);
  const reachCache = new Map<string, Set<string>>();
  const reachFrom = (id: string) => {
    let set = reachCache.get(id);
    if (!set) {
      set = reachable(id, next);
      reachCache.set(id, set);
    }
    return set;
  };
  const required = new Map<string, Set<string>>();
  for (const link of links) {
    if (link.info || !fromStart.has(link.source) || !fromStart.has(link.target)) continue;
    if (link.source === link.target || reachFrom(link.target).has(link.source)) continue;
    const set = required.get(link.target) ?? new Set<string>();
    set.add(link.source);
    required.set(link.target, set);
  }

  type Arrival = { target: string; from: string | null; time: number; order: number };
  const queue: Arrival[] = [];
  let order = 0;
  const push = (target: string, from: string | null, time: number) => {
    queue.push({ target, from, time, order: order++ });
  };
  const waiting = new Map<string, { from: Set<string>; time: number }>();
  let limitHit = false;

  const run = (id: string, time: number) => {
    const runs = occurrences.get(id) ?? [];
    if (runs.some((existing) => existing.start === time)) return;
    if (runs.length >= FLOW_MAX_RUNS_PER_ELEMENT) {
      limitHit = true;
      return;
    }
    const element = byId.get(id)!;
    const finish = time + (element.duration ?? defaultDuration(element.kind));
    runs.push({ start: time, finish });
    occurrences.set(id, runs);
    for (const link of outgoing.get(id) ?? []) {
      push(link.target, id, link.info ? time : finish);
    }
  };

  push(startId, null, 0);
  let processed = 0;
  while (queue.length > 0 && processed < MAX_EVENTS) {
    processed += 1;
    let best = 0;
    for (let index = 1; index < queue.length; index += 1) {
      const a = queue[index];
      const b = queue[best];
      if (a.time < b.time || (a.time === b.time && a.order < b.order)) best = index;
    }
    const arrival = queue.splice(best, 1)[0];
    const needs = required.get(arrival.target);
    if (arrival.from !== null && needs?.has(arrival.from)) {
      const pending = waiting.get(arrival.target) ?? { from: new Set<string>(), time: 0 };
      pending.from.add(arrival.from);
      pending.time = Math.max(pending.time, arrival.time);
      if (pending.from.size < needs.size) {
        waiting.set(arrival.target, pending);
        continue;
      }
      waiting.delete(arrival.target);
      run(arrival.target, pending.time);
    } else {
      run(arrival.target, arrival.time);
    }
  }
  if (queue.length > 0) limitHit = true;

  const stepSet = new Set<number>();
  occurrences.forEach((runs) =>
    runs.forEach((occurrence) => {
      stepSet.add(occurrence.start);
      stepSet.add(occurrence.finish);
    }),
  );
  const steps = Array.from(stepSet).sort((a, b) => a - b);
  const endRuns = endId ? occurrences.get(endId) : undefined;
  const endTime = endRuns && endRuns.length > 0 ? endRuns[0].finish : null;
  return { occurrences, steps, endTime, limitHit };
}

/** The elements running at a moment: started and not yet finished (or starting and finishing then). */
export function isActiveAt(runs: FlowOccurrence[] | undefined, time: number): boolean {
  return (runs ?? []).some((occurrence) =>
    occurrence.start === occurrence.finish
      ? occurrence.start === time
      : occurrence.start <= time && time < occurrence.finish,
  );
}

/** Rounds a time for display (formula results can carry float noise). */
export function formatFlowTime(time: number): string {
  return Number.isInteger(time) ? String(time) : String(Number(time.toFixed(3)));
}
