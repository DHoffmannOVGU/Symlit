import { test } from "node:test";
import assert from "node:assert/strict";
import { balanceIssues, balanceOf, formatCurveNumber, notCountedText, readBalanceSpaces, type BalanceSpace } from "./balance-spaces";
import type { GraphAttribute, RelatedGraph } from "./related-formula";

const number = (name: string, value: number | string, unit = "t/h"): GraphAttribute =>
  ({ id: `a-${name}`, name, type: "number", value: String(value), unit }) as GraphAttribute;
const stream = (id: string, mass: number | string, unit = "t/h") => ({ id, name: id, type: "Stream", attributes: [number("mass flow", mass, unit), number("NH3", id === "product" ? 50 : 0, "kmol/h")] });
const unit = (id: string) => ({ id, name: id, type: "Unit", attributes: [] });
const rel = (id: string, source: string, target: string, name: string) => ({ id, source, target, name, kind: "association" });

/** feed → mixer → s1 → reactor → s2 → separator → product, and separator → recycle → mixer. */
const plant = (product = 10): RelatedGraph => ({
  elements: [stream("feed", 10), unit("mixer"), stream("s1", 40), unit("reactor"), stream("s2", 40), unit("separator"), stream("product", product), stream("recycle", 30)],
  relationships: [
    rel("r1", "feed", "mixer", "feeds"),
    rel("r2", "mixer", "s1", "discharges"),
    rel("r3", "s1", "reactor", "feeds"),
    rel("r4", "reactor", "s2", "discharges"),
    rel("r5", "s2", "separator", "feeds"),
    rel("r6", "separator", "product", "discharges"),
    rel("r7", "separator", "recycle", "discharges"),
    rel("r8", "recycle", "mixer", "feeds"),
  ],
});

const loop: BalanceSpace = {
  id: "loop",
  name: "Loop",
  members: ["mixer", "s1", "reactor", "s2", "separator", "recycle"],
  quantities: [
    { attribute: "mass flow", conserved: true },
    { attribute: "NH3", conserved: false },
  ],
};

test("a balance space adds up what crosses its edge, and the recycle inside does not count", () => {
  const balance = balanceOf(loop, plant());
  assert.equal(balance.crossings, 2);
  const [mass, ammonia] = balance.quantities;
  assert.deepEqual([mass.in, mass.out, mass.difference, mass.balanced, mass.unit], [10, 10, 0, true, "t/h"]);
  assert.deepEqual(mass.crossings.map((crossing) => [crossing.direction, crossing.outside, crossing.readFrom]), [
    ["in", "feed", "outside"],
    ["out", "product", "outside"],
  ]);
  // A substance made inside is not an issue unless it is marked as conserved.
  assert.deepEqual([ammonia.in, ammonia.out, ammonia.balanced], [0, 50, false]);
  assert.deepEqual(balanceIssues([balance]), []);
});

test("a boundary cut on the other side of a stream reads the same stream", () => {
  const wide = { ...loop, members: [...loop.members, "feed", "product"] };
  // Nothing crosses now: the feed has no source and the product no target.
  assert.equal(balanceOf(wide, plant()).crossings, 0);
  const narrow = { ...loop, members: ["reactor"] };
  const [mass] = balanceOf(narrow, plant()).quantities;
  assert.deepEqual([mass.in, mass.out], [40, 40]);
});

test("a conserved quantity that does not come out as it goes in is an error that says how much", () => {
  const issues = balanceIssues([balanceOf(loop, plant(9.5))]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, "error");
  assert.match(issues[0].message, /does not balance "mass flow": 10 t\/h goes in and 9\.5 t\/h comes out, so 0\.5 t\/h is lost inside/);
});

test("a balance that cannot be trusted says why instead of a number", () => {
  const graph = plant();
  graph.elements[6] = stream("product", "", "t/h");
  assert.match(balanceIssues([balanceOf(loop, graph)])[0].message, /"mass flow" has no value at product/);
  const mixed = plant();
  mixed.elements[6] = stream("product", 10000, "kg/h");
  assert.match(balanceIssues([balanceOf(loop, mixed)])[0].message, /different units \(t\/h, kg\/h\)/);
  const none = balanceOf({ ...loop, quantities: [{ attribute: "energy", conserved: true }] }, plant());
  assert.match(none.quantities[0].problems[0], /Nothing at the edge has an attribute "energy"/);
});

test("a relationship's own value comes first, members that are gone are left out, copies count once", () => {
  const graph = plant();
  graph.relationships[0] = { ...graph.relationships[0], attributes: [number("mass flow", 12)] };
  graph.relationships.push({ ...rel("r6b", "separator", "product", "discharges"), key: "r6" });
  graph.relationships[5] = { ...graph.relationships[5], key: "r6" };
  const balance = balanceOf({ ...loop, members: [...loop.members, "gone"] }, graph);
  assert.equal(balance.missing, 1);
  assert.equal(balance.crossings, 2);
  assert.equal(balance.quantities[0].in, 12);
  assert.equal(balance.quantities[0].crossings[0].readFrom, "relationship");
  assert.ok(balance.candidates.includes("mass flow"));
});

test("balance spaces are read leniently from a file", () => {
  const spaces = readBalanceSpaces([loop, { id: "x" }, loop, { id: "second", name: "B" }]);
  assert.deepEqual(spaces.map((space) => space.id), ["loop", "second"]);
  assert.deepEqual(spaces[1].members, []);
});

test("what calculating in steps leaves of 0 reads 0 on a curve (#557)", () => {
  const points = [{ value: 40 }, { value: null }, { value: 3e-12 }];
  assert.equal(formatCurveNumber(3e-12, points), "0");
  assert.notEqual(formatCurveNumber(3e-12, [{ value: 5e-12 }]), "0", "a small value among small ones is one");
});

test("a relationship at the edge without the attribute is named, with and without a loss (#605)", () => {
  const graph: RelatedGraph = {
    elements: [unit("Milk"), unit("Vat"), unit("Whey"), unit("Curd"), unit("Dairy")],
    relationships: [
      { ...rel("r1", "Milk", "Vat", "flows to"), attributes: [number("mass", 1000, "kg")] },
      { ...rel("r2", "Vat", "Curd", "flows to"), attributes: [number("mass", 130, "kg")] },
      rel("r3", "Vat", "Whey", "flows to"),
      rel("r4", "Dairy", "Vat", "owns"),
    ],
  };
  const vat: BalanceSpace = { id: "vatt", name: "Vat", members: ["Vat"], quantities: [{ attribute: "mass", conserved: true }] };
  const balance = balanceOf(vat, graph);
  assert.deepEqual(balance.quantities[0].notCounted.map((crossing) => crossing.relationship), ["flows to", "owns"]);
  assert.match(
    balanceIssues([balance])[0].message,
    /so 870 kg is lost inside\. "Vat flows to Whey" and "Dairy owns Vat" have no "mass" and are not counted\.$/,
  );
  // The "owns" that rightly carries nothing does not make a balance an issue.
  graph.relationships[2] = { ...graph.relationships[2], attributes: [number("mass", 870, "kg")] };
  const whole = balanceOf(vat, graph);
  assert.equal(notCountedText(whole.quantities[0]), '"Dairy owns Vat" has no "mass" and is not counted.');
  assert.deepEqual(balanceIssues([whole]), []);
  // Where none has the attribute, the balance says that instead.
  assert.equal(notCountedText(balanceOf({ ...vat, quantities: [{ attribute: "energy", conserved: true }] }, graph).quantities[0]), null);
});
