import assert from "node:assert/strict";
import test from "node:test";
import { flowIssues, type FlowGraphEdge, type FlowGraphNode } from "./flow-checks";

const kinds = new Map([
  ["t-step", "actiondef"],
  ["t-thing", "partdef"],
]);
const step = (id: string, duration?: string): FlowGraphNode => ({
  id,
  type: "part",
  data: { label: id, typeId: "t-step", attributes: duration === undefined ? [] : [{ name: "duration", value: duration }] },
});
const thing = (id: string): FlowGraphNode => ({ id, type: "part", data: { label: id, typeId: "t-thing", attributes: [] } });
const flow = (source: string, target: string, edgeType = "association"): FlowGraphEdge => ({
  id: `${source}>${target}`,
  source,
  target,
  edgeType,
});
const messages = (nodes: FlowGraphNode[], edges: FlowGraphEdge[]) => flowIssues(nodes, edges, kinds).map((issue) => `${issue.id}: ${issue.message}`);

test("a proper flow has no issues", () => {
  const nodes = [step("Enter", "1"), step("Ride", "7"), thing("Passenger"), step("Exit", "1"), thing("Line"), thing("Station")];
  const edges = [flow("Enter", "Ride"), flow("Ride", "Passenger"), flow("Passenger", "Exit"), flow("Line", "Station")];
  assert.deepEqual(messages(nodes, edges), []);
});

test("a step with no flow is reported; objects off the flow are not", () => {
  const nodes = [step("Enter"), step("Exit"), step("Lost"), thing("Line")];
  const result = messages(nodes, [flow("Enter", "Exit")]);
  assert.deepEqual(result, ['Lost: "Lost" is not part of the flow: no relationship leads to or from it.']);
});

test("a generalization does not connect a step to the flow", () => {
  const nodes = [step("Enter"), step("Exit"), step("Special")];
  const result = messages(nodes, [flow("Enter", "Exit"), flow("Special", "Enter", "generalization")]);
  assert.equal(result.length, 1);
  assert.match(result[0], /^Special: /);
});

test("several starting steps are named on each", () => {
  const nodes = [step("Board north"), step("Board south"), step("Ride")];
  const result = messages(nodes, [flow("Board north", "Ride"), flow("Board south", "Ride")]);
  assert.equal(result.length, 2);
  assert.match(result[0], /begins in 2 places \("Board north", "Board south"\)/);
});

test("an object handed in at the start does not count as a second start", () => {
  const nodes = [thing("Ticket"), step("Enter"), step("Ride")];
  assert.deepEqual(messages(nodes, [flow("Ticket", "Enter"), flow("Enter", "Ride")]), []);
});

test("a loop nothing enters is reported", () => {
  const nodes = [step("Start"), step("End"), step("North"), step("South")];
  const edges = [flow("Start", "End"), flow("North", "South"), flow("South", "North")];
  const result = messages(nodes, edges);
  assert.deepEqual(result.map((line) => line.split(":")[0]).sort(), ["North", "South"]);
  assert.match(result[0], /loop that nothing enters/);
});

test("a loop with an entry is fine", () => {
  const nodes = [step("Depart"), step("North"), step("South")];
  assert.deepEqual(messages(nodes, [flow("Depart", "North"), flow("North", "South"), flow("South", "North")]), []);
});

test("a step that flows to itself is reported on the relationship", () => {
  const issues = flowIssues([step("Wait"), step("Go")], [flow("Wait", "Go"), flow("Wait", "Wait")], kinds);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].type, "edge");
  assert.equal(issues[0].id, "Wait>Wait");
});

test("a duration that is not a number, or empty beside timed steps, is reported", () => {
  const nodes = [step("Ride", "7.5"), step("Change", "soon"), step("Exit", "")];
  const result = messages(nodes, [flow("Ride", "Change"), flow("Change", "Exit")]);
  assert.deepEqual(result, [
    'Change: The duration of "Change" is "soon", not a number of zero or more; flow mode takes 1.',
    'Exit: "Exit" has no duration while other steps have one; flow mode takes 1.',
  ]);
});

test("empty durations are fine when no step has one", () => {
  assert.deepEqual(messages([step("A", ""), step("B", "")], [flow("A", "B")]), []);
});
