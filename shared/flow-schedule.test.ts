import assert from "node:assert/strict";
import test from "node:test";
import {
  computeFlowRun,
  durationOf,
  flowLinksOf,
  isActiveAt,
  type FlowElement,
  type FlowLink,
} from "./flow-schedule";

const b = (id: string, duration?: number): FlowElement => ({ id, kind: "behavior", duration });
const o = (id: string, duration?: number): FlowElement => ({ id, kind: "object", duration });
const l = (source: string, target: string, info = false): FlowLink => ({ source, target, info });
const starts = (run: ReturnType<typeof computeFlowRun>, id: string) =>
  (run.occurrences.get(id) ?? []).map((occurrence) => occurrence.start);

test("only relationships with a behaviour at one end are flows", () => {
  const elements = [b("ride"), o("passenger"), o("line"), o("station")];
  const links = [l("ride", "passenger"), l("line", "station"), l("ride", "line")];
  assert.deepEqual(flowLinksOf(elements, links), [links[0], links[2]]);
});

test("without durations a behaviour takes one step and an object none", () => {
  const elements = [b("enter"), b("ride"), o("passenger"), b("change"), b("exit")];
  const links = [l("enter", "ride"), l("ride", "passenger"), l("passenger", "change"), l("change", "exit")];
  const run = computeFlowRun(elements, links, "enter", "exit");
  assert.deepEqual(starts(run, "enter"), [0]);
  assert.deepEqual(starts(run, "ride"), [1]);
  assert.deepEqual(starts(run, "passenger"), [2]);
  assert.deepEqual(starts(run, "change"), [2]);
  assert.deepEqual(starts(run, "exit"), [3]);
  assert.equal(run.endTime, 4);
  assert.deepEqual(run.steps, [0, 1, 2, 3, 4]);
});

test("durations set when the next element starts", () => {
  const elements = [b("ride m3", 7.5), o("passenger", 0), b("change", 2), b("ride m4", 4)];
  const links = [l("ride m3", "passenger"), l("passenger", "change"), l("change", "ride m4")];
  const run = computeFlowRun(elements, links, "ride m3", "ride m4");
  assert.deepEqual(starts(run, "ride m4"), [9.5]);
  assert.equal(run.endTime, 13.5);
});

test("an info flow starts the target with the source", () => {
  const elements = [b("ride", 5), o("line")];
  const run = computeFlowRun(elements, [l("ride", "line", true)], "ride");
  assert.deepEqual(starts(run, "line"), [0]);
});

test("a join waits for every input the run reaches", () => {
  const elements = [b("start", 0), b("fast", 2), b("slow", 6), b("join", 1), b("never", 1)];
  const links = [l("start", "fast"), l("start", "slow"), l("fast", "join"), l("slow", "join"), l("never", "join")];
  const run = computeFlowRun(elements, links, "start", "join");
  assert.deepEqual(starts(run, "join"), [6]);
  assert.equal(run.endTime, 7);
});

test("a loop does not hold up the element it comes back to, and stops at the limit", () => {
  const elements = [b("depart"), b("north", 15), o("train"), b("turn", 3), b("south", 15)];
  const links = [
    l("depart", "north"),
    l("north", "train"),
    l("train", "turn"),
    l("turn", "south"),
    l("south", "north"),
  ];
  const run = computeFlowRun(elements, links, "depart", "south");
  assert.deepEqual(starts(run, "north").slice(0, 2), [1, 34]);
  assert.equal(run.endTime, 34);
  assert.equal(run.limitHit, true);
  assert.equal(starts(run, "north").length, 5);
});

test("the end element that is never reached has no end time", () => {
  const run = computeFlowRun([b("a"), b("b"), b("c")], [l("a", "b")], "a", "c");
  assert.equal(run.endTime, null);
});

test("an element is active from its start until it finishes", () => {
  assert.equal(isActiveAt([{ start: 2, finish: 5 }], 2), true);
  assert.equal(isActiveAt([{ start: 2, finish: 5 }], 5), false);
  assert.equal(isActiveAt([{ start: 3, finish: 3 }], 3), true);
});

test("duration is read from an attribute named duration", () => {
  assert.equal(durationOf([{ name: "Duration", value: "12.5" }]), 12.5);
  assert.equal(durationOf([{ name: "duration", value: "" }]), undefined);
  assert.equal(durationOf([{ name: "duration", value: "-1" }]), undefined);
  assert.equal(durationOf([{ name: "length", value: "3" }]), undefined);
});
