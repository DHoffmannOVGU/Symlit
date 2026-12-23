import type { TimelineResponse } from "@shared/timeline";

/** A moment the front page can look back to: the start of a session of work. */
export interface Edition {
  /** The step the earlier state is taken after; 0 is before the first. */
  since: number;
  name: string;
  startedAt: string;
}

/**
 * The moments to look back to, the newest first. A session counts from its
 * first step on; steps that were moved into an earlier session do not start
 * it again.
 */
export function editionsOf(timeline: Pick<TimelineResponse, "steps" | "sessions" | "totalSteps">): Edition[] {
  const names = new Map(timeline.sessions.map((session) => [session.id, session.name]));
  const seen = new Set<number>();
  const editions: Edition[] = [];
  timeline.steps.forEach((step, index) => {
    if (seen.has(step.sessionId)) return;
    seen.add(step.sessionId);
    // Older steps that are not listed: before the first listed one is not before all.
    if (index === 0 && timeline.totalSteps > timeline.steps.length) return;
    editions.push({ since: index === 0 ? 0 : timeline.steps[index - 1].id, name: names.get(step.sessionId) ?? "a session", startedAt: step.createdAt });
  });
  return editions.reverse();
}
