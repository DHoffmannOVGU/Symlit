import assert from "node:assert/strict";
import test from "node:test";
import type { TimelineGroup, TimelineStep } from "@shared/timeline";
import { editionsOf } from "./editions";

const session = (id: number, name: string): TimelineGroup => ({ id, kind: "session", name, color: null, parentId: null, startedAt: "2026-12-01T10:00:00.000Z", endedAt: null });
const step = (id: number, sessionId: number): TimelineStep => ({
  id,
  kind: "element-changed",
  title: "",
  count: 1,
  viewId: 1,
  viewName: "",
  sessionId,
  domainId: null,
  createdAt: `2026-12-01T10:0${id % 10}:00.000Z`,
});

test("each session is a moment to look back to: the state after the step before it", () => {
  const editions = editionsOf({ sessions: [session(1, "Start"), session(2, "Workshop")], steps: [step(5, 1), step(6, 1), step(8, 2)], totalSteps: 3 });
  assert.deepEqual(editions.map(({ since, name }) => ({ since, name })), [
    { since: 6, name: "Workshop" },
    { since: 0, name: "Start" },
  ]);
});

test("a step moved into an earlier session does not start it again, and unlisted steps leave the first session out", () => {
  const editions = editionsOf({ sessions: [session(1, "Start"), session(2, "Workshop")], steps: [step(5, 1), step(6, 2), step(7, 1)], totalSteps: 900 });
  assert.deepEqual(editions.map((edition) => edition.since), [5]);
});
