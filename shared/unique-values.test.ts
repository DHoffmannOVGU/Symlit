import assert from "node:assert/strict";
import { test } from "node:test";
import { duplicateValueIssues } from "./unique-values";

test("a value marked unique within its type is reported where elements share it, in all diagrams (#190)", () => {
  const types = [
    { id: "mm:1:person", label: "Person", attributes: [{ id: "id", name: "staff id", type: "string" }] },
    { id: "mm:1:driver", label: "Driver", attributes: [{ id: "no", name: "car number", type: "number", unique: true }] },
    { id: "mm:1:reserve", label: "Reserve driver", attributes: [] },
  ];
  // A reserve driver is a Driver.
  const parents = new Map([["mm:1:reserve", new Set(["mm:1:driver"])]]);
  const driver = (id: string, name: string, number: string, typeId = "mm:1:driver") => ({
    id,
    name,
    typeId,
    attributes: [{ id: `${id}-no`, name: "car number", type: "number", value: number, inheritedFrom: { attrId: "no" } }],
  });
  const elements = [
    driver("jake", "Jake Dennis", "27"),
    driver("felipe", "Felipe Drugovich", "27.0", "mm:1:reserve"),
    driver("nick", "Nick Cassidy", "37"),
    driver("new", "New driver", ""),
    driver("other", "Other new", ""),
    // Not a driver: a person with the same staff id is not compared.
    { id: "p1", name: "Ann", typeId: "mm:1:person", attributes: [{ id: "x", name: "car number", value: "37" }] },
  ];
  // Felipe is in another diagram: Jake's issue names him, but only Jake is reported here.
  const issues = duplicateValueIssues(types, parents, elements, ["jake", "nick", "new", "other", "p1"]);
  assert.deepEqual(issues, [
    {
      type: "node",
      id: "jake",
      message: '"car number" 27 is not unique among Driver elements: Felipe Drugovich has it too.',
      relatedNodeIds: ["felipe"],
    },
  ]);
  // Without the mark nothing is checked.
  const unmarked = types.map((type) => ({ ...type, attributes: type.attributes.map((attribute) => ({ ...attribute, unique: false })) }));
  assert.deepEqual(duplicateValueIssues(unmarked, parents, elements, ["jake", "felipe"]), []);
});

test("text values compare without case, and an element without the attribute's id is matched by name", () => {
  const types = [{ id: "t", label: "Station", attributes: [{ id: "code", name: "Code", type: "string", unique: true }] }];
  const elements = [
    { id: "a", name: "Kongens Nytorv", typeId: "t", attributes: [{ id: "a1", name: "code", value: "KGN" }] },
    { id: "b", name: "Kgs. Nytorv (copy)", typeId: "t", attributes: [{ id: "b1", name: "Code", value: " kgn " }] },
    { id: "c", name: "Nørreport", typeId: "t", attributes: [{ id: "c1", name: "Code", value: "NRP" }] },
  ];
  const issues = duplicateValueIssues(types, new Map(), elements, ["a", "b", "c"]);
  assert.deepEqual(
    issues.map((issue) => [issue.id, issue.relatedNodeIds]),
    [
      ["a", ["b"]],
      ["b", ["a"]],
    ],
  );
});
