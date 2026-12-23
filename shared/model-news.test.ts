import assert from "node:assert/strict";
import test from "node:test";
import type { ModelRule } from "./contracts";
import { decimalsFor, modelNews, newsAsText, sayEffect, type NewsDiagram } from "./model-news";
import { graphFromFlows } from "./related-formula";

/* A cart with two crates: load = sum of the crates' masses, fill = load as a share of the capacity. */
const crate = (id: string, mass: number, label = id) => ({ id, type: "part", data: { label, type: "Crate", attributes: [{ id: `${id}-mass`, name: "mass", type: "number", value: String(mass), unit: "kg" }] } });
const cart = (capacity: number, extra: object[] = []) => ({
  id: "cart",
  type: "part",
  data: {
    label: "Cart",
    type: "Cart",
    attributes: [
      { id: "capacity", name: "capacity", type: "number", value: String(capacity), unit: "kg" },
      { id: "colour", name: "colour", type: "text", value: "red" },
      { id: "load", name: "load", type: "related", formula: 'sum([mass] of "carries")', unit: "kg" },
      { id: "fill", name: "fill", type: "derived", formula: "[load] / [capacity] * 100", unit: "%" },
      ...extra,
    ],
  },
});
const carries = (target: string) => ({ id: `cart-${target}`, source: "cart", target, edgeType: "association", data: { label: "carries" } });
const tooFull = { id: "full", name: "Too full", enabled: true, targetType: "all", expression: "[fill] > 90", outcome: { kind: "issue", severity: "error" } } as unknown as ModelRule;
const diagram = (nodes: NewsDiagram["nodes"], targets: string[], rules: ModelRule[] = []): NewsDiagram[] => [{ id: 1, name: "Cart", nodes, edges: targets.map(carries), rules }];
const news = (before: NewsDiagram[], now: NewsDiagram[]) => modelNews(before, now, graphFromFlows);

test("nothing changed is no news", () => {
  const same = diagram([cart(100), crate("a", 40)], ["a"], [tooFull]);
  const { stories, numbers, changes } = news(same, same);
  assert.deepEqual({ stories, numbers, changes }, { stories: [], numbers: [], changes: 0 });
});

test("a rule that turned leads, with what each change did to its number alone", () => {
  const before = diagram([cart(100), crate("a", 40), crate("b", 40)], ["a", "b"], [tooFull]);
  const now = diagram([cart(125), crate("a", 80), crate("b", 45)], ["a", "b"], [tooFull]);
  const [lead, ...others] = news(before, now).stories;
  assert.equal(lead.kind, "issue");
  assert.equal(lead.headline, "Too full: fill now at 100 %");
  assert.deepEqual([lead.subject?.before, lead.subject?.now, lead.limit], [80, 100, 90]);
  // Without the heavier crate: 85 / 125. Without the larger cart: 125 / 100.
  assert.deepEqual(lead.causes.map(({ what, effect, decides }) => [what, Math.round(effect!), decides]), [
    ["mass of a: 40 → 80 kg", 32, true],
    ["capacity of Cart: 100 → 125 kg", -25, false],
    ["mass of b: 40 → 45 kg", 4, false],
  ]);
  assert.ok(Math.abs(lead.together! - 9) < 1e-9);
  assert.match(sayEffect(lead, lead.causes[1]), /−25 of \+20 points/);
  // The load stands behind the fill: it is told on the way, not as a story.
  assert.deepEqual(lead.way.map((move) => move.attribute), ["load"]);
  assert.equal(others.length, 0);
});

test("a rule that no longer reports is over; one that still does is still open", () => {
  const full = diagram([cart(100), crate("a", 95)], ["a"], [tooFull]);
  const [story] = news(full, diagram([cart(100), crate("a", 50)], ["a"], [tooFull])).stories;
  assert.equal(story.kind, "solved");
  assert.equal(story.headline, "“Too full” is over: fill now at 50 %");
  const still = news(full, diagram([cart(100), crate("a", 99)], ["a"], [tooFull]));
  assert.deepEqual(still.stillOpen.map((notice) => notice.text), ["Too full: Cart"]);
  assert.deepEqual(still.openIssues, { before: 1, now: 1 });
});

test("a number near its limit is close, once it came nearer", () => {
  const { close, stories } = news(diagram([cart(100), crate("a", 40)], ["a"], [tooFull]), diagram([cart(100), crate("a", 85)], ["a"], [tooFull]));
  assert.equal(close.length, 1);
  assert.equal(stories[0].kind, "number");
  assert.equal(stories[0].headline, "Fill up 45 points, to 85 %");
});

test("new, gone and renamed elements, and a value nothing took notice of", () => {
  const red = cart(100);
  const blue = { ...red, data: { ...red.data, attributes: red.data.attributes.map((attribute) => (attribute.id === "colour" ? { ...attribute, value: "blue" } : attribute)) } };
  const page = news(diagram([red, crate("a", 40), crate("b", 10)], ["a", "b"]), diagram([blue, crate("a", 40, "Box"), crate("c", 30)], ["a", "c"]));
  assert.deepEqual(page.arrivals.map((notice) => notice.text), ["c (Crate) is new"]);
  assert.deepEqual(page.departures.map((notice) => notice.text), ["b (Crate) has left"]);
  assert.deepEqual(page.renamed.map((notice) => notice.text), ["a is now called Box"]);
  assert.deepEqual(page.withoutEffect.map((notice) => notice.text), ["colour of Cart: red → blue"]);
  // Taking the new crate out, or putting the old one back, moves the number.
  assert.deepEqual(page.stories[0].causes.map(({ what, effect }) => [what, Math.round(effect!)]), [
    ["c (Crate) is new", 30],
    ["b (Crate) is gone", -10],
  ]);
});

test("a value that can no longer be calculated is a story, with the change that did it", () => {
  const empty = { ...crate("b", 0), data: { ...crate("b", 0).data, attributes: [{ id: "b-mass", name: "mass", type: "number", value: "", unit: "kg" }] } };
  const { stories } = news(diagram([cart(100), crate("a", 40)], ["a"]), diagram([cart(100), crate("a", 40), empty], ["a", "b"]));
  assert.deepEqual(stories.map(({ kind, headline }) => [kind, headline]), [["lost", "Load can no longer be calculated"]]);
  assert.deepEqual(stories[0].causes.map(({ what, decides }) => [what, decides]), [["b (Crate) is new", true]]);
});

test("the page as text names the stories and their causes", () => {
  const text = newsAsText("Cart", "Monday", news(diagram([cart(100), crate("a", 40)], ["a"]), diagram([cart(100), crate("a", 60)], ["a"])));
  assert.match(text, /^Cart: what is new since Monday\n\nFill up 20 points, to 60 %\n/);
  assert.match(text, /- mass of a: 40 → 60 kg \(\+20 of \+20 points\)/);
});

test("a difference shows with two digits", () => {
  assert.deepEqual([33.7, 6, 0.42, 0.003].map(decimalsFor), [0, 1, 2, 4]);
});
