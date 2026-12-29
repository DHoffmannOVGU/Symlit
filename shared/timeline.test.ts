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
  timelineOpSchema,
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

  test("a session can begin at an earlier step, a new one or one there is", () => {
    assert.deepEqual(timelineSessionInputSchema.parse({ name: "Review", fromStepId: 4 }), { name: "Review", fromStepId: 4 });
    assert.equal(ok(timelineSessionInputSchema, { fromStepId: 4 }), true);
    assert.deepEqual(timelineGroupUpdateSchema.parse({ fromStepId: 4 }), { fromStepId: 4 });
    for (const fromStepId of [0, -1, 1.5, "4", null]) {
      assert.equal(ok(timelineSessionInputSchema, { fromStepId }), false, String(fromStepId));
      assert.equal(ok(timelineGroupUpdateSchema, { fromStepId }), false, String(fromStepId));
    }
    assert.equal(ok(timelineGroupUpdateSchema, {}), false, "nothing to change");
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
