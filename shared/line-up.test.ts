import assert from "node:assert/strict";
import test from "node:test";
import type { ModelRule } from "./contracts";
import { axesOf, calculate, CALENDAR, effectsOf, emptyOn, keyOf, movedBy, packGraph, placesOn, readPoint, relationsOf, roundStep, runsOf, unpackGraph } from "./line-up";
import type { GraphAttribute, GraphElement, RelatedGraph } from "./related-formula";

const date = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "date", value });
const element = (id: string, type: string, attributes: GraphAttribute[] = []): GraphElement => ({ id, name: id, type, attributes });
const relation = (source: string, target: string, name = "then") => ({ id: `${source}-${target}`, source, target, name, kind: "association" });

/** Five steps, one after the other, of which D starts before C, on a site without a date. */
const STARTS = ["2026-01-01", "2026-02-01", "2026-05-01", "2026-04-01", "2026-06-01"];
const plan: RelatedGraph = {
  elements: [
    ...["A", "B", "C", "D", "E"].map((id, index) =>
      element(id, "Step", [
        date("start", STARTS[index]),
        date("as of", "2026-12-01"),
        { id: "days", name: "days", type: "number", value: "10" },
        { id: "end", name: "end", type: "derived", formula: "[start] + [days]" },
        { id: "before", name: "step before", type: "related", formula: 'max([start] of incoming "then")' },
      ]),
    ),
    element("Site", "Site"),
    element("Idea", "Step", [date("start", "")]),
  ],
  relationships: [relation("A", "B"), relation("B", "C"), relation("C", "D"), relation("D", "E"), relation("A", "B"), relation("Site", "B", "hosts"), relation("Site", "E", "hosts")],
};
const relations = relationsOf(plan);
const { shown } = calculate(plan, [], {});
const axes = axesOf(plan.elements, shown);
const axis = (id: string) => axes.find((entry) => entry.id === id)!;

test("an axis is a date or a number with different values, and the calendar takes all dates that are about the element", () => {
  assert.deepEqual(axes.map(({ id }) => id).sort(), [CALENDAR, "end|", "start|", "step before|"]);
  const place = placesOn(axis(CALENDAR), shown, relations, false).get("B")!;
  // Not "as of", which is the same everywhere, nor the date of the step before.
  assert.deepEqual(place.by.map(({ name }) => name), ["start", "end"]);
  assert.equal(place.from, readPoint("2026-02-01")!.at);
  assert.equal(place.to, readPoint("2026-02-11")!.at);
});

test("who has no value stands between the related elements, or nowhere", () => {
  const places = placesOn(axis("start|"), shown, relations, true);
  const site = places.get("Site")!;
  assert.deepEqual([site.by.length, site.from, site.to], [0, readPoint("2026-02-01")!.at, readPoint("2026-06-01")!.at]);
  assert.equal(places.has("Idea"), false);
  assert.deepEqual(emptyOn(axis("start|"), shown), ["Idea"]);
  assert.equal(placesOn(axis("start|"), shown, relations, false).has("Site"), false);
});

test("a relationship that runs against the others is found, and lent places do not count", () => {
  const [run, ...others] = runsOf(relations, placesOn(axis("start|"), shown, relations, true));
  assert.deepEqual([run.name, run.up, run.down, run.usual], ["then", 3, 1, "up"]);
  assert.deepEqual(run.against.map(({ source, target }) => [source, target]), [["C", "D"]]);
  assert.deepEqual(others, []);
});

test("a dragged element changes its entered values, and the rest of the model follows", () => {
  const rule = { id: "r", name: "Too late", enabled: true, targetType: "all", expression: '[end] > "2026-07-01"', outcome: { kind: "issue", severity: "warning" } } as ModelRule;
  const scopes = [{ rules: [rule], elementIds: ["A", "E"] }];
  const before = calculate(plan, scopes, {});
  const changes = movedBy("E", placesOn(axis(CALENDAR), shown, relations, false).get("E")!, 30, 1)!;
  assert.deepEqual(changes, { [keyOf("E", "start")]: "2026-07-01" });
  const effects = effectsOf(before, calculate(plan, scopes, changes));
  assert.deepEqual(effects.starts, [{ rule: "Too late", elementId: "E" }]);
  assert.deepEqual(effects.moved.map(({ name, after }) => [name, after]), [["end", "2026-07-11"]]);
  assert.equal(movedBy("E", placesOn(axis("end|"), shown, relations, false).get("E")!, 30, 1), null);
  // The saved model is as it was.
  assert.equal(plan.elements[4].attributes[0].value, "2026-06-01");
});

test("a graph survives the way to the browser", () => {
  const graph: RelatedGraph = { ...plan, typeParents: new Map([["a", new Set(["b"])]]), generalizations: new Map(), typeNames: new Map([["a", "A"]]) };
  assert.deepEqual(unpackGraph(JSON.parse(JSON.stringify(packGraph(graph)))), graph);
});

test("steps are round", () => {
  assert.deepEqual([roundStep(100, 10), roundStep(730, 10), roundStep(0.3, 10), roundStep(0, 10)].map((step) => Number(step.toPrecision(6))), [10, 100, 0.05, 1]);
});
