import assert from "node:assert/strict";
import test from "node:test";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type RelatedGraph } from "./related-formula";
import { alikeSources, collapseChains, condenseBreakdown, leavesOf, sourcesOf, ValueBreakdown, type BreakdownPart } from "./value-breakdown";

const number = (name: string, value: string, unit?: string): GraphAttribute => ({ id: name, name, type: "number", value, ...(unit ? { unit } : {}) });
const related = (name: string, formula: string, unit?: string): GraphAttribute => ({ id: name, name, type: "related", formula, value: "", ...(unit ? { unit } : {}) });
const derived = (name: string, formula: string, unit?: string): GraphAttribute => ({ id: name, name, type: "derived", formula, value: "", ...(unit ? { unit } : {}) });
const element = (id: string, type: string, attributes: GraphAttribute[] = []): GraphElement => ({ id, name: id, type, attributes });
const link = (source: string, target: string, name = "consists of", attributes?: GraphAttribute[]) => ({ source, target, name, ...(attributes ? { attributes } : {}) });

const TOTAL = '[mass] + sum([total mass] of "consists of")';
const part = (id: string, mass: string) => element(id, "Part", [number("mass", mass, "kg"), related("total mass", TOTAL, "kg")]);

const machine = (): RelatedGraph => ({
  elements: [
    element("Machine", "Machine", [number("mass", "2", "kg"), related("total mass", TOTAL, "kg"), derived("shipping mass", "[total mass] * 1.1", "kg")]),
    part("Boiler group", "1"),
    part("Boiler", "3"),
    part("Heater", "0.5"),
    part("Pump", "1.5"),
  ],
  relationships: [link("Machine", "Boiler group"), link("Boiler group", "Boiler"), link("Boiler group", "Heater"), link("Machine", "Pump")],
});

const breakdown = (graph: RelatedGraph) => new ValueBreakdown(new RelatedCalculator(graph));
const sumOf = (parts: BreakdownPart[]) => parts.reduce((total, child) => total + child.value, 0);
/** Every part with parts is the sum of them. */
function assertAddsUp(current: BreakdownPart) {
  if (current.parts.length === 0) return;
  assert.ok(Math.abs(sumOf(current.parts) - current.value) < 1e-9, `${current.label} ${current.attribute}: ${sumOf(current.parts)} is not ${current.value}`);
  current.parts.forEach(assertAddsUp);
}

test("a roll-up is taken apart down to the entered numbers", () => {
  const top = breakdown(machine()).of("Machine", "total mass")!;
  assert.equal(top.value, 8);
  assertAddsUp(top);
  assert.deepEqual(
    top.parts.map((child) => [child.label, child.attribute, child.value, child.kind]),
    [
      ["Boiler group", "total mass", 4.5, "calculated"],
      ["Machine", "mass", 2, "entered"],
      ["Pump", "total mass", 1.5, "calculated"],
    ],
  );
  assert.equal(top.parts[0].via, "consists of");
  assert.deepEqual(leavesOf(top).map((leaf) => `${leaf.label} ${leaf.value}`).sort(), ["Boiler 3", "Boiler group 1", "Heater 0.5", "Machine 2", "Pump 1.5"]);
});

test("a factor scales everything below it, and a one-step chain collapses", () => {
  const top = breakdown(machine()).of("Machine", "shipping mass")!;
  assert.ok(Math.abs(top.value - 8.8) < 1e-9);
  assertAddsUp(top);
  const boiler = leavesOf(top).find((leaf) => leaf.label === "Boiler")!;
  assert.ok(Math.abs(boiler.value - 3.3) < 1e-9);
  assert.ok(Math.abs(boiler.factor! - 1.1) < 1e-9);
  assert.equal(boiler.own, 3);
  const collapsed = collapseChains(top);
  assert.deepEqual(collapsed.through, ["total mass"]);
  assert.equal(collapsed.parts.length, 3);
});

test("a weighted sum follows the side in the value's unit, with the relationship's share as the factor", () => {
  const TIME = '[duration] + sum([share] * [time to end] of "followed by") / 100';
  const step = (id: string, duration: string) => element(id, "Step", [number("duration", duration, "min"), related("time to end", TIME, "min")]);
  const share = (value: string) => [number("share", value, "%")];
  const graph: RelatedGraph = {
    elements: [step("Triage", "10"), step("Treat", "60"), step("Send home", "5")],
    relationships: [link("Triage", "Treat", "followed by", share("25")), link("Triage", "Send home", "followed by", share("75")), link("Treat", "Send home", "followed by", share("100"))],
  };
  const top = breakdown(graph).of("Triage", "time to end")!;
  assert.equal(top.value, 10 + 0.25 * 65 + 0.75 * 5);
  assertAddsUp(top);
  const sources = sourcesOf(top);
  // Send home is reached two ways; its duration counts once in the list, with both added.
  const home = sources.find((source) => source.label === "Send home")!;
  assert.equal(home.ways, 2);
  assert.equal(home.value, 0.25 * 5 + 0.75 * 5);
  assert.equal(sources[0].label, "Treat");
});

test("what is taken away is a negative part, and max takes one related element", () => {
  const graph: RelatedGraph = {
    elements: [
      element("Burn", "Burn", [number("initial", "100", "kg"), number("burned", "60", "kg"), derived("final", "[initial] - [burned]", "kg"), related("longest", 'max([time] of "has")', "s")]),
      element("A", "Phase", [number("time", "4", "s")]),
      element("B", "Phase", [number("time", "9", "s")]),
    ],
    relationships: [link("Burn", "A", "has"), link("Burn", "B", "has")],
  };
  const final = breakdown(graph).of("Burn", "final")!;
  assert.deepEqual(final.parts.map((child) => child.value), [100, -60]);
  const longest = breakdown(graph).of("Burn", "longest")!;
  assert.deepEqual(longest.parts.map((child) => [child.label, child.value, child.note]), [["B", 9, "the largest of 2"]]);
});

test("a formula that is not a sum stays whole and says what it reads; rounding shows as a rest", () => {
  const graph: RelatedGraph = {
    elements: [
      element("Tank", "Tank", [number("radius", "2", "m"), number("height", "3", "m"), derived("volume", "3.14159 * [radius] ^ 2 * [height]", "m³"), derived("rounded", "round([volume])", "m³")]),
    ],
    relationships: [],
  };
  const volume = breakdown(graph).of("Tank", "volume")!;
  assert.equal(volume.parts.length, 0);
  assert.deepEqual(volume.reads, ["radius", "height"]);
  const rounded = breakdown(graph).of("Tank", "rounded")!;
  assert.deepEqual(rounded.parts.map((child) => child.kind), ["calculated", "rest"]);
  assert.equal(rounded.parts[1].label, "rounding");
  assertAddsUp(rounded);
});

test("many parts are condensed: alike ones as one group, then the smallest", () => {
  const turbines = Array.from({ length: 20 }, (_, index) => element(`WTG ${index + 1}`, "Wind turbine", [number("rated power", "8", "MW")]));
  const others = Array.from({ length: 15 }, (_, index) => element(`Other ${index + 1}`, "Battery", [number("rated power", String(index + 1), "MW")]));
  const graph: RelatedGraph = {
    elements: [element("Farm", "Wind farm", [related("installed capacity", 'sum([rated power] of "consists of")', "MW")]), ...turbines, ...others],
    relationships: [...turbines, ...others].map((member) => link("Farm", member.id)),
  };
  const top = breakdown(graph).of("Farm", "installed capacity")!;
  assert.equal(top.parts.length, 35);
  const condensed = condenseBreakdown(top, 8);
  assert.equal(condensed.parts.length, 8);
  assertAddsUp(condensed);
  const alike = condensed.parts[0];
  assert.deepEqual([alike.kind, alike.count, alike.alike, alike.value, alike.label], ["group", 20, true, 160, "Wind turbine"]);
  const small = condensed.parts[condensed.parts.length - 1];
  assert.deepEqual([small.kind, small.count, small.label], ["group", 9, "smaller ones"]);
  // A part named as whole keeps all its parts.
  assert.equal(condenseBreakdown(top, 8, new Set([top.id])).parts.length, 35);
  const sources = alikeSources(sourcesOf(top));
  assert.deepEqual([sources[0].label, sources[0].count, sources[0].value], ["20 × Wind turbine", 20, 160]);
  assert.equal(breakdown(graph).candidates(graph.elements)[0].entered, 35);
});
