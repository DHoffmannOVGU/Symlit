import assert from "node:assert/strict";
import { test } from "node:test";
import { projectsBuildingOn } from "./metamodel-references";

test("the metamodels that build on one, also further down, cannot be built on by it (#100)", () => {
  const projects = [
    { id: 1, referencedMetamodels: [] },
    { id: 2, referencedMetamodels: [1] },
    { id: 3, referencedMetamodels: [2] },
    { id: 4, referencedMetamodels: [] },
    // A circle elsewhere does not hang.
    { id: 5, referencedMetamodels: [6] },
    { id: 6, referencedMetamodels: [5] },
    { id: 7, referencedMetamodels: null },
  ];
  assert.deepEqual(Array.from(projectsBuildingOn(projects, 1)).sort(), [2, 3]);
  assert.deepEqual(Array.from(projectsBuildingOn(projects, 3)), []);
  assert.deepEqual(Array.from(projectsBuildingOn(projects, 5)).sort(), [6]);
});
