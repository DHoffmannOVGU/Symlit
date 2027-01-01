import assert from "node:assert/strict";
import test from "node:test";
import { partRelationships, topOwners } from "./interface-relationships";

const has = (source: string, target: string) => ({ source, target, kind: "composition", name: "has" });
const line = (source: string, target: string, name = "charges") => ({ source, target, kind: "association", name });
/** Interfaces are written in lower case. */
const isInterface = (id: string) => id === id.toLowerCase();
const read = (relationships: ReturnType<typeof line>[], types?: Map<string, Set<string>>) =>
  partRelationships(relationships, { isInterface, types }).map(({ part, end, relationship }) => `${part} ${end}: ${relationship.source} ${relationship.name} ${relationship.target}`);

const bay = [has("Charger", "cable"), has("Bus", "socket")];

test("a relationship between interfaces is one between their parts, for each of them", () => {
  assert.deepEqual(read([...bay, line("cable", "socket")]), ["Charger source: Charger charges Bus", "Bus target: Charger charges Bus"]);
});

test("without interfaces there is nothing to add, and what a part has is not among it", () => {
  assert.deepEqual(read([has("Charger", "Cable"), line("Cable", "Bus")]), []);
  assert.deepEqual(read(bay), []);
});

test("an interface connected straight to a part, or that no part has, is at the other end as it is", () => {
  assert.deepEqual(read([...bay, line("cable", "Depot")]), ["Charger source: Charger charges Depot"]);
  assert.deepEqual(read([...bay, line("cable", "plug")]), ["Charger source: Charger charges plug"]);
  // Drawn from the part itself to another's interface: the charger's is what was drawn.
  assert.deepEqual(read([...bay, line("Charger", "socket")]), ["Bus target: Charger charges Bus"]);
});

test("what connects two interfaces of one part is inside it", () => {
  assert.deepEqual(read([has("Charger", "cable"), has("Charger", "port"), line("cable", "port")]), []);
});

test("an interface of an interface: the connector sees the connector, the part the part", () => {
  const pins = [has("Charger", "cable"), has("cable", "pin1"), has("Bus", "socket"), has("socket", "pin2"), line("pin1", "pin2")];
  assert.deepEqual(read(pins), [
    "cable source: cable charges socket",
    "Charger source: Charger charges Bus",
    "socket target: cable charges socket",
    "Bus target: Charger charges Bus",
  ]);
});

test("a circle of interfaces ends", () => {
  assert.ok(read([has("a", "b"), has("b", "a"), line("a", "Bus")]).length > 0);
  assert.equal(typeof topOwners([has("a", "b"), has("b", "a")], { isInterface })("a"), "string");
});

test("between types, a type can be related to itself, and specialised interfaces count", () => {
  assert.deepEqual(read([has("Switch", "port"), line("port", "port", "links")], new Map()), ["Switch source: Switch links Switch", "Switch target: Switch links Switch"]);
  // A cable is a connector; connectors charge.
  assert.deepEqual(read([has("Charger", "cable"), line("connector", "Bus")], new Map([["cable", new Set(["connector"])]])), ["Charger source: Charger charges Bus"]);
});

test("the part on top stands for an interface", () => {
  const top = topOwners([has("Charger", "cable"), has("cable", "pin")], { isInterface });
  assert.deepEqual(["pin", "cable", "Charger", "plug"].map(top), ["Charger", "Charger", "Charger", "plug"]);
});
