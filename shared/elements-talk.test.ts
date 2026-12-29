import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelRule } from "./contracts";
import { aboutOf, conversationOf, earsOf, keyOf, listenTo, packGraph, readersOf, unpackGraph, type Conversation } from "./elements-talk";
import type { RelatedGraph } from "./related-formula";

const number = (id: string, value: string) => ({ id, name: id, type: "number", value });
const formula = (id: string, text: string) => ({ id, name: id, type: "related", formula: text });
const part = (id: string, attributes: RelatedGraph["elements"][number]["attributes"], type = "Part") => ({ id, name: id, type, attributes });
const has = (source: string, target: string) => ({ id: `${source}-${target}`, source, target, name: "has" });

/** A plant with a line of two pumps; the sign beside it reads nothing, and nobody reads the pump's colour. */
const graph: RelatedGraph = {
  elements: [
    part("plant", [formula("flow", 'sum([flow] of "has")'), number("needed", "15")], "Plant"),
    part("line", [formula("flow", 'sum([flow] of "has")'), formula("daily", "[flow] * 24")], "Line"),
    part("pump a", [number("speed", "2"), number("gain", "5"), formula("flow", "[speed] * [gain]"), number("weight", "80")]),
    part("pump b", [formula("speed", 'sum([speed] of "follows")'), number("gain", "5"), formula("flow", "[speed] * [gain]")]),
    part("sign", [], "Sign"),
  ],
  relationships: [has("plant", "line"), has("line", "pump a"), has("line", "pump b"), { id: "f", source: "pump b", target: "pump a", name: "follows" }, { id: "s", source: "sign", target: "pump a", name: "marks" }],
};
const rule: ModelRule = { id: "r", name: "Too little", enabled: true, targetType: "all", expression: "[flow] < [needed]", outcome: { kind: "issue", severity: "error" } };
const scopes = [{ rules: [rule], elementIds: ["plant"] }];
const talk = (attribute: string, value: string, on = graph): Conversation => {
  const key = keyOf("pump a", attribute);
  return conversationOf(on, listenTo(on, scopes), listenTo(on, scopes, { [key]: value }), [key]);
};

test("a change is told in the order it travels in, with whom it was heard from", () => {
  const { speeches } = talk("speed", "1");
  assert.deepEqual(speeches.map(({ speakers, from }) => [speakers, from]), [
    [["pump a"], []],
    [["pump b"], ["pump a"]],
    [["line"], ["pump a", "pump b"]],
    [["plant"], ["line"]],
  ]);
  assert.deepEqual(speeches[2].lines.map(({ name, before, after }) => [name, before, after]), [["flow", "20", "10"], ["daily", "480", "240"]]);
  assert.deepEqual(speeches[3].starts.map((verdict) => verdict.rule), ["Too little"]);
});

test("elements of a type with the same to say speak together", () => {
  const twins: RelatedGraph = { ...graph, elements: graph.elements.map((element) => (element.id === "pump b" ? { ...element, attributes: [...element.attributes] } : element)) };
  twins.elements.push(part("pump c", [formula("speed", 'sum([speed] of "follows")'), number("gain", "5"), formula("flow", "[speed] * [gain]")]));
  twins.relationships.push({ id: "g", source: "pump c", target: "pump a", name: "follows" });
  assert.deepEqual(talk("speed", "3", twins).speeches[1].speakers, ["pump b", "pump c"]);
});

test("who stands beside and says nothing is named, and why", () => {
  assert.deepEqual(talk("speed", "1").silent, [{ elementId: "sign", why: "mute" }]);
  const nobody = talk("weight", "90");
  assert.deepEqual(nobody.speeches, []);
  assert.deepEqual(new Map(nobody.silent.map(({ elementId, why }) => [elementId, why])), new Map([["line", "elsewhere"], ["pump b", "elsewhere"], ["sign", "mute"]]));
});

test("formulas in a loop do not keep everybody waiting", () => {
  const loop: RelatedGraph = {
    elements: [part("a", [number("in", "10"), formula("out", '[in] + 0.5 * sum([out] of "to")')]), part("b", [formula("out", '0.5 * sum([out] of incoming "to")')])],
    relationships: [{ id: "1", source: "a", target: "b", name: "to" }],
  };
  const key = keyOf("a", "in");
  const { speeches } = conversationOf(loop, listenTo(loop, []), listenTo(loop, [], { [key]: "20" }), [key]);
  assert.deepEqual(speeches.flatMap(({ speakers }) => speakers).sort(), ["a", "b"]);
});

test("values that nothing reads are found, and how far the others are heard", () => {
  const heard = listenTo(unpackGraph(packGraph(graph)), scopes);
  const ears = earsOf(heard);
  assert.deepEqual(ears.deaf.map(({ key }) => key), [keyOf("pump a", "weight")]);
  assert.deepEqual([ears.heard[0].value.key, ears.heard[0].reaches], [keyOf("pump a", "speed"), 3]);
});

test("an element knows whom it asks, who asks it, and what it lacks", () => {
  const lacking: RelatedGraph = { ...graph, elements: graph.elements.map((element) => (element.id === "pump a" ? { ...element, attributes: element.attributes.map((attribute) => (attribute.id === "gain" ? { ...attribute, value: "" } : attribute)) } : element)) };
  const heard = listenTo(lacking, scopes);
  const about = aboutOf(lacking, heard, readersOf(heard), "pump a");
  assert.deepEqual(about.missing, [{ name: "gain", elementIds: ["pump a"] }]);
  assert.deepEqual(about.cannotSay, ["flow"]);
  assert.deepEqual(about.unheard, ["weight"]);
  assert.deepEqual(about.heardBy, [{ name: "speed", elementIds: ["pump b"] }, { name: "flow", elementIds: ["line"] }]);
  assert.deepEqual(about.into.map(({ name }) => name), ["has", "follows", "marks"]);
});
