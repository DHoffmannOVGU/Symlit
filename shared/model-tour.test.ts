import assert from "node:assert/strict";
import { test } from "node:test";
import { article, draftTour, elementStop, formatNumber, issueWords, listNames, phraseOf, plural, tourAsText, type TourInput } from "./model-tour";

const number = (name: string, value: number, unit = "", formula?: string) => ({ name, type: formula ? "related" : "number", unit, value: String(value), formula });
const step = (id: string, name: string, volume: number) => ({ id, name, type: "Treatment stage", attributes: [number("tank volume", volume, "m³")] });

/** A small plant: four stages in a row, two tanks, a total that is added up. */
const plant: TourInput = {
  projectName: "Small plant",
  description: "A plant to test with. More words that are not said.",
  metamodels: ["Wastewater treatment plant"],
  diagrams: [
    { id: 1, name: "Overview", description: "The plant and its tanks", elementIds: ["plant", "tank-a", "tank-b"] },
    { id: 2, name: "Water line", elementIds: ["inlet", "biology", "clarifier", "outfall", "tank-a"] },
    { id: 3, name: "Empty", elementIds: [] },
  ],
  elements: [
    { id: "plant", name: "Plant", type: "Treatment plant", description: "Serves 600,000 people. Built in 1910.", attributes: [number("tank volume", 3000, "m³", 'sum([tank volume] of "has tank")'), number("staff", 12)] },
    { id: "tank-a", name: "Tank A", type: "Tank", attributes: [number("tank volume", 2000, "m³")] },
    { id: "tank-b", name: "Tank B", type: "Tank", attributes: [number("tank volume", 1000, "m³")] },
    step("inlet", "Inlet", 0),
    step("biology", "Biology", 2000),
    step("clarifier", "Clarifier", 500),
    step("outfall", "Outfall", 0),
  ],
  relationships: [
    { key: "r1", source: "plant", target: "tank-a", name: "has tank", kind: "composition", viewId: 1 },
    { key: "r2", source: "plant", target: "tank-b", name: "has tank", kind: "composition", viewId: 1 },
    { key: "r3", source: "inlet", target: "biology", name: "then", kind: "association", viewId: 2 },
    { key: "r4", source: "biology", target: "clarifier", name: "then", kind: "association", viewId: 2 },
    { key: "r5", source: "clarifier", target: "outfall", name: "then", kind: "association", viewId: 2 },
    { key: "r6", source: "biology", target: "tank-a", name: "uses", kind: "association", viewId: 2 },
    // A linked copy of r6 in another diagram is the same relationship.
    { key: "r6", source: "biology", target: "tank-a", name: "uses", kind: "association", viewId: 1 },
  ],
  issues: [{ id: "biology", message: "Meta rule · Too small: Biology matches this condition." }],
};

test("words: articles, plurals, lists and numbers", () => {
  assert.equal(article("Energy unit"), "an");
  assert.equal(article("unit"), "a");
  assert.equal(article("Tank"), "a");
  assert.equal(plural("Care step"), "Care steps");
  assert.equal(plural("Category"), "Categories");
  assert.equal(plural("Process"), "Processes");
  assert.equal(listNames(["A", "B", "C"]), "A, B and C");
  assert.equal(listNames(["A", "B", "C", "D"]), "A, B, C and D");
  assert.equal(listNames(["A", "B", "C", "D", "E"]), "A, B, C and 2 more");
  assert.equal(formatNumber(2943728), "2,943,728");
  assert.equal(formatNumber(11.666), "11.67");
  assert.equal(formatNumber(0.12345), "0.123");
});

test("a relationship's name decides how it is said", () => {
  assert.equal(phraseOf("uses"), "verb");
  assert.equal(phraseOf("must meet"), "verb");
  assert.equal(phraseOf("then"), "sequence");
  assert.equal(phraseOf("followed by"), "sequence");
  assert.equal(phraseOf("met by"), "passive");
  assert.equal(phraseOf("stack"), "label");
});

test("the drafted tour opens, shows every diagram with elements, and closes", () => {
  const stops = draftTour(plant);
  assert.equal(stops[0].kind, "opening");
  assert.match(stops[0].text, /^Small plant is a model of 7 elements and 6 relationships in 2 diagrams\. A plant to test with\. It builds on Wastewater treatment plant\./);
  assert.match(stops[0].text, /4 Treatment stages, 2 Tanks and 1 Treatment plant/);
  assert.deepEqual(stops.filter((stop) => stop.kind === "diagram").map((stop) => stop.title), ["Overview", "Water line"]);
  assert.equal(stops.at(-1)?.kind, "closing");
  assert.match(stops.at(-1)?.text ?? "", /1 open issue, and the tour has shown it\./);
  assert.equal(new Set(stops.map((stop) => stop.id)).size, stops.length);
});

test("an element is told in the metamodel's words", () => {
  const stop = elementStop(plant, 1, "plant");
  assert.ok(stop);
  assert.equal(stop.text, "Plant is a Treatment plant. Serves 600,000 people. It has tank Tank A and Tank B. Its values: tank volume 3,000 m³ (calculated), staff 12.");
  assert.deepEqual(stop.focus, ["plant", "tank-a", "tank-b"]);
  const tank = elementStop(plant, 2, "tank-a");
  assert.match(tank?.text ?? "", /It is a tank of Plant\. Biology uses it\./);
  const biology = elementStop(plant, 2, "biology");
  assert.match(biology?.text ?? "", /Then comes Clarifier\. It uses Tank A\. It comes after Inlet\./);
});

test("a path, a total and an open issue get stops of their own", () => {
  const stops = draftTour(plant);
  const path = stops.find((stop) => stop.kind === "path");
  assert.deepEqual(path?.focus, ["inlet", "biology", "clarifier", "outfall"]);
  assert.equal(path?.title, "From Inlet to Outfall");
  const total = stops.find((stop) => stop.kind === "number");
  assert.equal(total?.title, "tank volume: 3,000 m³");
  assert.equal(total?.main, "plant");
  assert.match(total?.text ?? "", /Tank A \(2,000 m³\) and Tank B \(1,000 m³\)/);
  const issue = stops.find((stop) => stop.kind === "issue");
  assert.equal(issue?.viewId, 2);
  assert.equal(issue?.text, 'The rule "Too small" holds for Biology. Validate reports it as an issue.');
});

test("short tells the diagrams only, long tells more elements", () => {
  const short = draftTour({ ...plant, length: "short" });
  assert.deepEqual(short.map((stop) => stop.kind), ["opening", "diagram", "diagram", "closing"]);
  assert.match(short.at(-1)?.text ?? "", /Validate reports 1 open issue\./);
  const long = draftTour({ ...plant, length: "long" });
  assert.ok(long.filter((stop) => stop.kind === "element").length > draftTour(plant).filter((stop) => stop.kind === "element").length);
});

test("an element is featured once, a model without diagrams has no tour", () => {
  const mains = draftTour({ ...plant, length: "long" }).filter((stop) => stop.kind === "element").map((stop) => stop.main);
  assert.equal(new Set(mains).size, mains.length);
  assert.deepEqual(draftTour({ ...plant, diagrams: [] }), []);
});

test("Validate's messages become a title and a sentence", () => {
  assert.deepEqual(issueWords("Something else."), { title: "Still open", text: "Something else." });
  const unchecked = issueWords('Meta rule · Train too long: could not be checked for M4: it reads "box length" of Orientkaj, which has no value. Give the value.');
  assert.equal(unchecked.title, "Not checked: Train too long");
  assert.match(unchecked.text, /^The rule "Train too long" could not be checked for M4\. It reads "box length" of Orientkaj, which has no value\.$/);
});

test("the tour as text has a heading per diagram and numbered stops", () => {
  const text = tourAsText(draftTour({ ...plant, length: "short" }), new Map([[1, "Overview"], [2, "Water line"]]));
  assert.match(text, /^## Overview\n\n1\. Small plant\n/);
  assert.match(text, /\n## Water line\n\n3\. Water line\n/);
});
