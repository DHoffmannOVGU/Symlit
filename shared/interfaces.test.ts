import assert from "node:assert/strict";
import test from "node:test";
import { foldingOf, interfacesOfType, interfaceTypeIds, ModelInterfaces, NO_FOLDING, shownEnds, shownLines, withFoldedInterfaces, type TypeRelation } from "./interfaces";

const element = (id: string, typeId: string) => ({ id, data: { typeId } });
const line = (id: string, source: string, target: string, edgeType = "association") => ({ id, source, target, edgeType });
const interfaceTypes = new Set(["cable", "socket", "pin", "port", "switch"]);

/** A charger with a cable and a port, a bus with a socket. */
const elements = [element("C", "charger"), element("Cc", "cable"), element("Cp", "port"), element("B", "bus"), element("Bs", "socket")];
const lines = [line("1", "C", "Cc", "composition"), line("2", "C", "Cp", "composition"), line("3", "B", "Bs", "composition"), line("4", "Cc", "Bs")];

test("the interface types are those of the kind, and the built-in one", () => {
  assert.deepEqual(Array.from(interfaceTypeIds([{ id: "a", type: "interfacedef" }, { id: "b", type: "partdef" }])), ["__default_interface__", "a"]);
});

test("interfaces are folded into the part that has them, unless it is unfolded", () => {
  const folded = foldingOf(elements, lines, interfaceTypes, () => false);
  assert.deepEqual(Object.fromEntries(folded.shownAt), { Cc: "C", Cp: "C", Bs: "B" });
  assert.deepEqual(folded.interfacesOf.get("C"), ["Cc", "Cp"]);
  assert.deepEqual(shownEnds(lines[3], folded), { source: "C", target: "B" });
  assert.equal(shownEnds(lines[0], folded), null);
  assert.deepEqual(shownLines(lines, folded).map(({ id }) => id), ["4"]);

  const half = foldingOf(elements, lines, interfaceTypes, (id) => id === "C");
  assert.deepEqual(Object.fromEntries(half.shownAt), { Bs: "B" });
  assert.deepEqual(shownEnds(lines[3], half), { source: "Cc", target: "B" });
});

test("an interface that no part in the diagram has is shown", () => {
  const { shownAt } = foldingOf([element("Cc", "cable"), element("B", "bus")], [line("1", "C", "Cc", "composition")], interfaceTypes, () => false);
  assert.equal(shownAt.size, 0);
  assert.equal(foldingOf([element("B", "bus")], [], interfaceTypes, () => false), NO_FOLDING);
});

test("an interface of an interface is shown where that one is; a circle of them is drawn", () => {
  const pins = [...elements, element("P", "pin")];
  const all = [...lines, line("5", "Cc", "P", "composition")];
  assert.equal(foldingOf(pins, all, interfaceTypes, () => false).shownAt.get("P"), "C");
  assert.equal(foldingOf(pins, all, interfaceTypes, (id) => id === "C").shownAt.get("P"), "Cc");
  // Unfolding only the inner one shows nothing yet: the outer part is folded.
  assert.equal(foldingOf(pins, all, interfaceTypes, (id) => id === "Cc").shownAt.get("P"), "C");
  const circle = foldingOf([element("a", "pin"), element("b", "pin")], [line("1", "a", "b", "composition"), line("2", "b", "a", "composition")], interfaceTypes, () => false);
  assert.deepEqual(Object.fromEntries(circle.shownAt), { b: "a" });
});

test("a part is copied and deleted with what is folded into it", () => {
  const folding = foldingOf(elements, lines, interfaceTypes, (id) => id === "B");
  assert.deepEqual(Array.from(withFoldedInterfaces(["C", "B"], folding)).sort(), ["B", "C", "Cc", "Cp"]);
});

const relation = (id: string, sourceTypeId: string, targetTypeId: string, label: string, edgeType: string, multiplicity?: string): TypeRelation => ({ id, sourceTypeId, targetTypeId, label, edgeType, multiplicity });
const types = {
  relations: [
    relation("h1", "charger", "cable", "has", "composition", "1"),
    relation("h1-again", "charger", "cable", "has", "composition", "1"),
    relation("h2", "station", "port", "has", "composition", "2"),
    relation("c", "cable", "socket", "charges", "association", "0..1 : 0..1"),
    relation("m", "switch", "port", "controls", "association", "1 : 0..2"),
  ],
  // A charger is a station.
  parentMap: new Map([["charger", new Set(["station"])]]),
  fitMap: new Map([["charger", new Set(["station"])]]),
  interfaceTypes,
};

test("a type's interfaces are those of the metamodel, inherited ones too, each once", () => {
  assert.deepEqual(
    interfacesOfType("charger", types).map(({ typeId, range }) => [typeId, range.min, range.max]),
    [["cable", 1, 1], ["port", 2, 2]],
  );
  assert.deepEqual(interfacesOfType("bus", types), []);
});

const modelOf = (relationships: Array<[string, string, string, string?]>) =>
  new ModelInterfaces(
    {
      elements: [["C", "charger"], ["Cc", "cable"], ["Cp", "port"], ["D", "charger"], ["Dp", "port"], ["E", "charger"], ["Ep", "port"], ["L", "control"], ["Ls", "switch"], ["Bs", "socket"]].map(([id, typeId]) => ({ id, typeId })),
      relationships: [
        ...[["C", "Cc"], ["C", "Cp"], ["D", "Dp"], ["E", "Ep"], ["L", "Ls"]].map(([source, target]) => ({ source, target, name: "has", kind: "composition" })),
        ...relationships.map(([source, target, name, relationId]) => ({ source, target, name, kind: "association", relationId })),
      ],
    },
    types,
  );

test("an interface is open while it lacks a connection it must have", () => {
  const open = modelOf([]);
  assert.deepEqual(open.missingOf("Cp").map(({ relation }) => relation.id), ["m"]);
  assert.deepEqual(open.missingOf("Cc"), []);
  assert.deepEqual(open.fitting("Cp", open.missingOf("Cp")[0]), [{ id: "Ls", free: 2, max: 2 }]);
  assert.equal(open.ownerOf("Cp"), "C");

  const connected = modelOf([["Ls", "Cp", "controls"]]);
  assert.deepEqual(connected.missingOf("Cp"), []);
  assert.deepEqual(connected.fitting("Dp", connected.missingOf("Dp")[0]), [{ id: "Ls", free: 1, max: 2 }]);
  assert.equal(connected.hasRoom("Ls", "Dp", types.relations[4]), true);
  assert.equal(connected.hasRoom("Ls", "Cp", types.relations[4]), false);
});

test("an interface with as many connections as it can have does not fit", () => {
  const full = modelOf([["Ls", "Cp", "controls", "m"], ["Ls", "Dp", "controls", "m"]]);
  assert.deepEqual(full.fitting("Ep", full.missingOf("Ep")[0]), []);
  assert.equal(full.hasRoom("Ls", "Ep", types.relations[4]), false);
});
