import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  DEFAULT_DOMAIN_COLOR,
  defaultDomainColor,
  DOMAIN_SUGGESTIONS,
  moveTimelineMarker,
  rolledBackCount,
  TIMELINE_NAME_MAX,
  timelineDomainInputSchema,
  timelineGroupUpdateSchema,
  timelineMoveStepsInputSchema,
  timelineOpSchema,
  timelineSessionGroupInputSchema,
  TIMELINE_SELECTION_MAX,
  timelineSessionInputSchema,
  timelineSpans,
} from "./timeline";

const steps = (...groups: Array<[sessionId: number, domainId: number | null]>) =>
  groups.map(([sessionId, domainId], index) => ({ id: (index + 1) * 10, sessionId, domainId }));

describe("group spans over the steps", () => {
  test("no steps, no spans", () => {
    assert.deepEqual(timelineSpans([], "session"), []);
    assert.deepEqual(timelineSpans([], "domain"), []);
  });

  test("neighbouring steps of one group form one span", () => {
    const list = steps([1, null], [1, 5], [1, 5], [2, 5], [2, 6]);
    assert.deepEqual(timelineSpans(list, "session"), [
      { groupId: 1, start: 0, end: 2 },
      { groupId: 2, start: 3, end: 4 },
    ]);
    assert.deepEqual(timelineSpans(list, "domain"), [
      { groupId: null, start: 0, end: 0 },
      { groupId: 5, start: 1, end: 3 },
      { groupId: 6, start: 4, end: 4 },
    ]);
  });

  test("a phase that comes back later has a span for each stretch", () => {
    const list = steps([1, 5], [1, 6], [1, 5]);
    assert.deepEqual(
      timelineSpans(list, "domain").map((span) => span.groupId),
      [5, 6, 5],
    );
  });

  test("a session group spans the steps of its sessions, wherever they are", () => {
    const list = steps([1, null], [2, null], [3, null], [1, null], [4, null]);
    const sessions = [
      { id: 1, parentId: 9 },
      { id: 2, parentId: 9 },
      { id: 3, parentId: null },
      { id: 4, parentId: 8 },
    ];
    assert.deepEqual(timelineSpans(list, "session-group", sessions), [
      { groupId: 9, start: 0, end: 1 },
      { groupId: null, start: 2, end: 2 },
      { groupId: 9, start: 3, end: 3 },
      { groupId: 8, start: 4, end: 4 },
    ]);
    // Without the sessions (or for a session that is not listed) no step is in a group.
    assert.deepEqual(timelineSpans(list, "session-group"), [{ groupId: null, start: 0, end: 4 }]);
    assert.deepEqual(timelineSpans(steps([7, null]), "session-group", sessions), [{ groupId: null, start: 0, end: 0 }]);
  });

  test("a step moved into an earlier session gives that session a second span", () => {
    assert.deepEqual(
      timelineSpans(steps([1, null], [2, null], [1, null]), "session").map((span) => span.groupId),
      [1, 2, 1],
    );
  });

  test("a single step is a span of one", () => {
    assert.deepEqual(timelineSpans(steps([3, null]), "session"), [{ groupId: 3, start: 0, end: 0 }]);
  });
});

describe("moving the marker", () => {
  const list = [{ id: 10 }, { id: 20 }, { id: 30 }];

  test("back from the present goes to the step before the last, then on to before the first", () => {
    assert.equal(moveTimelineMarker(list, null, -1), 20);
    assert.equal(moveTimelineMarker(list, 20, -1), 10);
    assert.equal(moveTimelineMarker(list, 10, -1), 0);
    assert.equal(moveTimelineMarker(list, 0, -1), 0, "stays at the start");
  });

  test("forward ends in the present", () => {
    assert.equal(moveTimelineMarker(list, 0, 1), 10);
    assert.equal(moveTimelineMarker(list, 10, 1), 20);
    assert.equal(moveTimelineMarker(list, 20, 1), null, "after the last step is the present");
    assert.equal(moveTimelineMarker(list, null, 1), null);
    assert.equal(moveTimelineMarker(list, 30, 1), null);
  });

  test("when older steps are not listed, the marker stops at the first listed one", () => {
    assert.equal(moveTimelineMarker(list, 10, -1, true), 10);
    assert.equal(moveTimelineMarker(list, 20, -1, true), 10);
  });

  test("an empty timeline, one step, and a marker on a step that is gone", () => {
    assert.equal(moveTimelineMarker([], null, -1), null);
    assert.equal(moveTimelineMarker([], 5, 1), null);
    assert.equal(moveTimelineMarker([{ id: 1 }], null, -1), 0);
    assert.equal(moveTimelineMarker([{ id: 1 }], 0, 1), null);
    // Treated as the present.
    assert.equal(moveTimelineMarker(list, 999, -1), 20);
    assert.equal(moveTimelineMarker(list, 999, 1), null);
  });

  test("how many steps are rolled back", () => {
    assert.equal(rolledBackCount(list, null), 0);
    assert.equal(rolledBackCount(list, 30), 0);
    assert.equal(rolledBackCount(list, 20), 1);
    assert.equal(rolledBackCount(list, 10), 2);
    assert.equal(rolledBackCount(list, 0), 3);
    assert.equal(rolledBackCount(list, 999), 0, "an unknown step rolls nothing back");
    assert.equal(rolledBackCount([], 0), 0);
  });
});

describe("domain phase colours", () => {
  test("a suggested phase gets its colour whatever the spelling, any other the default", () => {
    assert.equal(defaultDomainColor("Mechanical"), DOMAIN_SUGGESTIONS.find((entry) => entry.name === "Mechanical")!.color);
    assert.equal(defaultDomainColor("  mechanical "), defaultDomainColor("Mechanical"));
    assert.equal(defaultDomainColor("Hydraulics"), DEFAULT_DOMAIN_COLOR);
    assert.equal(defaultDomainColor(""), DEFAULT_DOMAIN_COLOR);
  });

  test("the suggestions start with the conceptual phase and have distinct names and colours", () => {
    assert.equal(DOMAIN_SUGGESTIONS[0].name, "Conceptual");
    assert.equal(new Set(DOMAIN_SUGGESTIONS.map((entry) => entry.name)).size, DOMAIN_SUGGESTIONS.length);
    assert.equal(new Set(DOMAIN_SUGGESTIONS.map((entry) => entry.color)).size, DOMAIN_SUGGESTIONS.length);
    for (const entry of DOMAIN_SUGGESTIONS) assert.match(entry.color, /^#[0-9a-f]{6}$/);
  });
});

describe("group inputs", () => {
  const ok = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) => schema.safeParse(value).success;

  test("a domain phase needs a name of sensible length", () => {
    assert.deepEqual(timelineDomainInputSchema.parse({ name: "  Mechanical  " }), { name: "Mechanical" });
    assert.equal(ok(timelineDomainInputSchema, {}), false);
    assert.equal(ok(timelineDomainInputSchema, { name: "" }), false);
    assert.equal(ok(timelineDomainInputSchema, { name: "   " }), false);
    assert.equal(ok(timelineDomainInputSchema, { name: 5 }), false);
    assert.equal(ok(timelineDomainInputSchema, { name: "x".repeat(TIMELINE_NAME_MAX) }), true);
    assert.equal(ok(timelineDomainInputSchema, { name: "x".repeat(TIMELINE_NAME_MAX + 1) }), false);
  });

  test("a colour is #rrggbb and stored in lower case", () => {
    assert.equal(timelineDomainInputSchema.parse({ name: "M", color: "#0EA5E9" }).color, "#0ea5e9");
    for (const color of ["red", "#fff", "#12345", "#1234567", "0ea5e9", "#ggaa00", "", null, 5]) {
      assert.equal(ok(timelineDomainInputSchema, { name: "M", color }), false, String(color));
    }
  });

  test("the step a phase begins with is a positive whole number", () => {
    assert.equal(ok(timelineDomainInputSchema, { name: "M", fromStepId: 12 }), true);
    for (const fromStepId of [0, -1, 1.5, "12", null]) {
      assert.equal(ok(timelineDomainInputSchema, { name: "M", fromStepId }), false, String(fromStepId));
    }
  });

  test("unknown fields are refused instead of dropped", () => {
    assert.equal(ok(timelineDomainInputSchema, { name: "M", kind: "session" }), false);
    assert.equal(ok(timelineSessionInputSchema, { name: "S", endedAt: null }), false);
    assert.equal(ok(timelineGroupUpdateSchema, { name: "S", projectId: 2 }), false);
  });

  test("a session may be started without a name, but not with a blank one", () => {
    assert.deepEqual(timelineSessionInputSchema.parse({}), {});
    assert.equal(ok(timelineSessionInputSchema, { name: " " }), false);
    assert.deepEqual(timelineSessionInputSchema.parse({ name: " Review " }), { name: "Review" });
  });

  test("a session group needs a name and at least one session, each once", () => {
    assert.deepEqual(timelineSessionGroupInputSchema.parse({ name: " Workshop ", sessionIds: [3, 1] }), { name: "Workshop", sessionIds: [3, 1] });
    for (const input of [
      {},
      { name: "W" },
      { sessionIds: [1] },
      { name: "", sessionIds: [1] },
      { name: "W", sessionIds: [] },
      { name: "W", sessionIds: [1, 1] },
      { name: "W", sessionIds: [0] },
      { name: "W", sessionIds: [-2] },
      { name: "W", sessionIds: [1.5] },
      { name: "W", sessionIds: ["1"] },
      { name: "W", sessionIds: 1 },
      { name: "W", sessionIds: [1], color: "#112233" },
      { name: "W", sessionIds: Array.from({ length: TIMELINE_SELECTION_MAX + 1 }, (_, index) => index + 1) },
    ]) {
      assert.equal(ok(timelineSessionGroupInputSchema, input), false, JSON.stringify(input).slice(0, 80));
    }
    assert.equal(ok(timelineSessionGroupInputSchema, { name: "W", sessionIds: Array.from({ length: TIMELINE_SELECTION_MAX }, (_, index) => index + 1) }), true);
  });

  test("steps move to a session or to a new one, never both and never neither", () => {
    assert.equal(ok(timelineMoveStepsInputSchema, { stepIds: [4, 5], sessionId: 2 }), true);
    assert.deepEqual(timelineMoveStepsInputSchema.parse({ stepIds: [4], newSessionName: " Review " }), { stepIds: [4], newSessionName: "Review" });
    for (const input of [
      { stepIds: [4] },
      { stepIds: [4], sessionId: 2, newSessionName: "Review" },
      { stepIds: [], sessionId: 2 },
      { stepIds: [4, 4], sessionId: 2 },
      { stepIds: [0], sessionId: 2 },
      { stepIds: ["4"], sessionId: 2 },
      { stepIds: [4], sessionId: 0 },
      { stepIds: [4], sessionId: "2" },
      { stepIds: [4], sessionId: null },
      { stepIds: [4], newSessionName: "  " },
      { stepIds: [4], newSessionName: "x".repeat(TIMELINE_NAME_MAX + 1) },
      { sessionId: 2 },
      { stepIds: [4], sessionId: 2, domainId: 3 },
      { stepIds: Array.from({ length: TIMELINE_SELECTION_MAX + 1 }, (_, index) => index + 1), sessionId: 2 },
    ]) {
      assert.equal(ok(timelineMoveStepsInputSchema, input), false, JSON.stringify(input).slice(0, 80));
    }
  });

  test("an update can put a session into a group or take it out", () => {
    assert.equal(ok(timelineGroupUpdateSchema, { sessionGroupId: 4 }), true);
    assert.equal(ok(timelineGroupUpdateSchema, { sessionGroupId: null }), true);
    assert.equal(ok(timelineGroupUpdateSchema, { sessionGroupId: 0 }), false);
    assert.equal(ok(timelineGroupUpdateSchema, { sessionGroupId: "4" }), false);
  });

  test("an update changes a name, a colour or both, and never nothing", () => {
    assert.equal(ok(timelineGroupUpdateSchema, {}), false);
    assert.equal(ok(timelineGroupUpdateSchema, { name: "New" }), true);
    assert.equal(ok(timelineGroupUpdateSchema, { color: "#112233" }), true);
    assert.equal(ok(timelineGroupUpdateSchema, { color: null }), true, "a colour can be taken away");
    assert.equal(ok(timelineGroupUpdateSchema, { name: "" }), false);
    assert.equal(ok(timelineGroupUpdateSchema, { color: "blue" }), false);
  });
});

describe("stored operations", () => {
  test("every kind of operation is read back", () => {
    const placement = { position: { x: 1, y: 2 }, parentId: null };
    const node = { id: "n", type: "part", data: { label: "N" } };
    const edge = { id: "e", source: "a", target: "b", edgeType: "association", sourceHandle: null, targetHandle: "left", data: null };
    const view = { id: 1, name: "V", description: null, viewType: "view", modelRules: [], createdAt: null };
    const ops = [
      { op: "node-create", node },
      { op: "node-delete", node },
      { op: "node-update", id: "n", before: { type: "part", data: {} }, after: { type: "part", data: {} } },
      { op: "placement-add", viewId: 1, nodeId: "n", placement },
      { op: "placement-remove", viewId: 1, nodeId: "n", placement },
      { op: "placement-move", viewId: 1, nodeId: "n", before: placement, after: placement },
      { op: "edge-add", viewId: 1, edge },
      { op: "edge-remove", viewId: 1, edge },
      { op: "edge-update", viewId: 1, before: edge, after: edge },
      { op: "view-create", view },
      { op: "view-delete", view },
    ];
    for (const op of ops) assert.equal(timelineOpSchema.safeParse(op).success, true, op.op);
  });

  test("an unknown operation, or one with a broken position, is not", () => {
    assert.equal(timelineOpSchema.safeParse({ op: "node-explode", id: "n" }).success, false);
    assert.equal(
      timelineOpSchema.safeParse({ op: "placement-add", viewId: 1, nodeId: "n", placement: { position: { x: Number.NaN, y: 0 }, parentId: null } }).success,
      false,
    );
    assert.equal(timelineOpSchema.safeParse({ op: "edge-add", viewId: 1, edge: { id: "", source: "a", target: "b" } }).success, false);
  });
});
