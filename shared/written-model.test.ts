import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { nearestWords, readText, writeText, type Vocabulary } from "./written-model";

/** A small plant metamodel: a Machine is abstract, a Pump and a Mixer are its kinds. */
const vocabulary = (): Vocabulary => ({
  types: [
    { id: "plant", label: "Plant", attributes: [{ id: "a-op", name: "operator", type: "string" }] },
    { id: "machine", label: "Machine", abstract: true, attributes: [{ id: "a-power", name: "power", type: "number", unit: "kW" }] },
    {
      id: "pump",
      label: "Pump",
      attributes: [
        { id: "a-flow", name: "flow", type: "number", unit: "m³/h" },
        { id: "a-power", name: "power", type: "number", unit: "kW" },
        { id: "a-energy", name: "energy", type: "derived", unit: "kWh" },
      ],
    },
    { id: "mixer", label: "Mixer", attributes: [{ id: "a-power", name: "power", type: "number", unit: "kW" }] },
    { id: "tank", label: "Tank", attributes: [{ id: "a-vol", name: "volume", type: "number", unit: "m³" }] },
  ],
  relations: [
    { id: "r-has", label: "has tank", edgeType: "composition", sourceTypeId: "plant", targetTypeId: "tank", attributes: [{ id: "a-q", name: "quantity", type: "number" }] },
    { id: "r-feeds", label: "feeds", edgeType: "association", sourceTypeId: "pump", targetTypeId: "tank" },
    { id: "r-serves", label: "serves", edgeType: "association", sourceTypeId: "machine", targetTypeId: "tank" },
    { id: "r-owns", label: "has machine", edgeType: "composition", sourceTypeId: "plant", targetTypeId: "machine" },
  ],
  parents: { pump: ["machine"], mixer: ["machine"] },
  elements: [
    { id: "e-plant", name: "North works", typeId: "plant", attributes: [{ id: "a-op", name: "operator", type: "string", value: "City" }] },
    { id: "e-t1", name: "T-1", typeId: "tank", attributes: [{ id: "a-vol", name: "volume", type: "number", unit: "m³", value: "40" }] },
    { id: "e-p1", name: "P-1", typeId: "pump", attributes: [{ id: "a-flow", name: "flow", type: "number", unit: "m³/h" }] },
  ],
  relationships: [{ source: "e-plant", target: "e-t1", label: "has tank", relationId: "r-has", attributes: [{ id: "a-q", name: "quantity", type: "number", value: "2" }] }],
});

const typeOf = (reading: ReturnType<typeof readText>, name: string) => reading.elements.find((element) => element.name === name)?.typeId;

describe("a model written as sentences", () => {
  test("a relationship says what its ends are", () => {
    const reading = readText("North works has tank T-2 and T-3", vocabulary());
    assert.equal(typeOf(reading, "T-2"), "tank");
    assert.equal(typeOf(reading, "T-3"), "tank");
    assert.deepEqual(reading.counts, { newElements: 2, newRelationships: 2, newValues: 0, problems: 0 });
    assert.equal(reading.elements.find((element) => element.name === "T-2")?.typedBy, "relationship");
  });

  test("a type said on a later line is known on the lines above it", () => {
    const reading = readText("P-9 feeds T-1\nM-1 serves T-1\nM-1 is a Mixer", vocabulary());
    assert.equal(typeOf(reading, "P-9"), "pump");
    assert.equal(typeOf(reading, "M-1"), "mixer");
    assert.equal(reading.counts.problems, 0);
  });

  test("an abstract end cannot be guessed: the line asks", () => {
    const reading = readText("M-1 serves T-1", vocabulary());
    assert.equal(reading.lines[0].kind, "problem");
    assert.match(reading.lines[0].problem ?? "", /What is M-1\?/);
    assert.match(reading.lines[0].hint ?? "", /a Pump or a Mixer/);
    assert.equal(reading.counts.newRelationships, 0);
  });

  test("the other lines that name an element have a say in what it is", () => {
    // "serves" leaves a Pump or a Mixer; "feeds" below it settles it.
    const settled = readText("M-1 serves T-1\nM-1 feeds T-1", vocabulary());
    assert.equal(typeOf(settled, "M-1"), "pump");
    assert.equal(settled.counts.problems, 0);
    // "has machine" alone would make X-1 a Plant's machine; "has tank" says it is a Plant. Nothing is guessed.
    const words = vocabulary();
    words.relations.push({ id: "r-in", label: "stands in", edgeType: "association", sourceTypeId: "tank", targetTypeId: "plant" });
    const torn = readText("X-1 has tank T-1\nT-1 stands in X-1\nP-1 feeds X-1", words);
    assert.equal(typeOf(torn, "X-1"), undefined);
    assert.match(torn.lines[0].hint ?? "", /another line uses it differently/);
  });

  test("a new name close to a name of the model is pointed out", () => {
    const reading = readText("P-1 feeds North work", vocabulary());
    assert.deepEqual(reading.elements.find((element) => element.name === "North work")?.near, ["North works"]);
  });

  test("the type can stand before the name", () => {
    const reading = readText("pump P-7 feeds tank T-9\nNorth works has tank Tank 3", vocabulary());
    assert.equal(typeOf(reading, "P-7"), "pump");
    assert.equal(typeOf(reading, "T-9"), "tank");
    assert.equal(typeOf(reading, "Tank 3"), "tank");
  });

  test("a relationship that does not fit the types is refused, with what the metamodel says", () => {
    const reading = readText("T-1 feeds P-1", vocabulary());
    assert.equal(reading.lines[0].problem, 'A Tank does not "feeds" a Pump.');
    assert.equal(reading.lines[0].hint, "The metamodel says: Pump feeds Tank.");
  });

  test("words the metamodel lacks are collected", () => {
    const reading = readText("P-1 drains T-1\nR-1 is a Reactor\nT-1 has colour 3", vocabulary());
    assert.deepEqual(
      reading.missingWords.map((word) => `${word.kind}: ${word.word}`).sort(),
      ["attribute: colour", "relationship: drains", "type: Reactor"],
    );
    assert.equal(reading.lines[0].hint, "Between Pump and Tank it has: feeds, serves.");
  });

  test("values are read with their unit, numbers are checked, calculated ones refused", () => {
    const reading = readText("T-1 has volume 55 m³\nP-1's flow is 12\nP-1 has power lots\nP-1 has energy 5\nT-1 has volume 40", vocabulary());
    assert.deepEqual(reading.values.map((value) => [value.attribute.name, value.value, value.exists]), [
      ["volume", "55", false],
      ["flow", "12", false],
      ["volume", "40", true],
    ]);
    assert.match(reading.lines[2].problem ?? "", /power is a number in kW/);
    assert.match(reading.lines[3].problem ?? "", /energy is calculated/);
    assert.equal(reading.lines[4].known, true);
  });

  test("indented lines go on about the subject above, and brackets hold a relationship's values", () => {
    const reading = readText("North works has tank T-2 (quantity 4)\n  has machine pump P-2\n  has operator Stadtwerke", vocabulary());
    assert.equal(reading.counts.problems, 0);
    assert.deepEqual(reading.relationships[0].attributes, [{ name: "quantity", id: "a-q", value: "4" }]);
    assert.equal(reading.relationships[1].relation.id, "r-owns");
    assert.equal(reading.values[0].value, "Stadtwerke");
  });

  test("what the model already has is recognized, and an element keeps its type", () => {
    const reading = readText("North works has tank T-1\nT-1 is a Pump", vocabulary());
    assert.equal(reading.lines[0].known, true);
    assert.equal(reading.lines[1].problem, "T-1 is already a Tank in the model.");
    assert.equal(reading.counts.newRelationships, 0);
  });

  test("a model written out reads back as nothing new", () => {
    const words = vocabulary();
    words.elements.push({ id: "e-odd", name: "Tank, old and has tank", typeId: "tank", attributes: [] });
    words.relationships.push({ source: "e-plant", target: "e-odd", label: "has tank", relationId: "r-has" });
    const text = writeText(words, words.elements.map((element) => element.id), { values: true });
    assert.match(text, /North works has tank T-1 \(quantity 2\) and "Tank, old and has tank"\./);
    const reading = readText(text, words);
    assert.deepEqual(reading.counts, { newElements: 0, newRelationships: 0, newValues: 0, problems: 0 });
  });

  test("a known name with an \"and\" in it stays whole in a list", () => {
    const words = vocabulary();
    words.elements.push({ id: "e-mix", name: "Mix and settle basin", typeId: "tank", attributes: [] });
    const reading = readText("North works has tank Mix and settle basin and T-7\n\"Surge, old\" is a Tank\nP-1 feeds Surge, old and T-7", words);
    assert.deepEqual(reading.relationships.map((entry) => entry.targetKey), ["mix and settle basin", "t-7", "surge, old", "t-7"]);
    assert.equal(reading.counts.problems, 0);
  });

  test("a choice takes one of its options", () => {
    const words = vocabulary();
    words.types[4].attributes.push({ id: "a-st", name: "status", type: "list", options: ["In service", "Planned"] });
    const reading = readText("T-9 is a Tank\n  has status planned\n  has status broken", words);
    assert.equal(reading.values[0].value, "Planned");
    assert.equal(reading.lines[2].problem, "status is one of: In service, Planned.");
  });

  test("two elements of one name are told apart by their type", () => {
    const words = vocabulary();
    words.elements.push({ id: "e-twin", name: "T-1", typeId: "pump", attributes: [] });
    const text = writeText(words, words.elements.map((element) => element.id));
    const reading = readText(`${text}\nPump "T-1" feeds Tank "T-1"`, words);
    assert.equal(reading.counts.problems, 0);
    assert.equal(reading.counts.newElements, 0);
    assert.equal(reading.counts.newRelationships, 1);
  });

  test("near words", () => {
    assert.deepEqual(nearestWords("Pmp", ["Pump", "Tank", "Plant"]), ["Pump"]);
  });
});
