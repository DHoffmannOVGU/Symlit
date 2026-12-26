import assert from "node:assert/strict";
import test from "node:test";
import { deletedTypeConsequence } from "./type-usage";

const use = (nodeId: string, projectName: string, elements: number, diagrams = 1) => ({ nodeId, diagrams, projectId: projectName.length, projectName, elements });

test("says which models use a type that is being deleted", () => {
  const usage = [use("tank", "House", 3), use("pump", "House", 1), use("tank", "Greenhouse", 1), use("valve", "Boat", 9)];
  assert.equal(deletedTypeConsequence(["tank"], usage), "Used by 4 elements in 2 models: House (3), Greenhouse (1). They stay, but have no type any more.");
  assert.equal(deletedTypeConsequence(["pump"], usage), "Used by 1 element in the model House. It stays, but has no type any more.");
  assert.equal(deletedTypeConsequence(["tank", "pump"], usage), "Used by 5 elements in 2 models: House (4), Greenhouse (1). They stay, but have no type any more.");
  assert.equal(deletedTypeConsequence(["other"], usage), null);
});

test("a type shown in another diagram too is only taken off this one", () => {
  assert.equal(deletedTypeConsequence(["tank"], [use("tank", "House", 3, 2)]), null);
});

test("names three models and counts the rest", () => {
  const usage = ["A", "BB", "CCC", "DDDD", "EEEEE"].map((name, index) => use("tank", name, 9 - index));
  assert.match(deletedTypeConsequence(["tank"], usage)!, /in 5 models: A \(9\), BB \(8\), CCC \(7\), 2 more\./);
});
