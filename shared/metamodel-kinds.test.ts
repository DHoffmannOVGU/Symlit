import assert from "node:assert/strict";
import test from "node:test";
import { isMagicNodeType, magicNodeTypeCatalog, magicNodeTypeEnum } from "./metamodel-setup";

test("the built-in kinds are told apart from model elements in one place", () => {
  for (const kind of magicNodeTypeEnum) assert.ok(isMagicNodeType(kind), kind);
  for (const other of ["part", "default", "", null, undefined, 3, "Partdef"]) assert.equal(isMagicNodeType(other), false, String(other));
});

test("every kind has its built-in type, under the id project files store", () => {
  assert.deepEqual(
    magicNodeTypeCatalog.map((kind) => [kind.id, kind.builtInTypeId]),
    [
      ["partdef", "__default_part__"],
      ["actiondef", "__default_action__"],
      ["concerndef", "__default_concern__"],
      ["agentdef", "__default_agent__"],
      ["requirementdef", "__default_requirement__"],
      ["eventdef", "__default_event__"],
      ["capabilitydef", "__default_capability__"],
      ["measuredef", "__default_measure__"],
      ["interfacedef", "__default_interface__"],
    ],
  );
});
