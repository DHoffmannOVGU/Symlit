import assert from "node:assert/strict";
import { test } from "node:test";
import { cellOf, earlierElements, valueColumns } from "./timeline-values";

test("an earlier diagram's elements show entered values as stored and calculated ones as given (#200)", () => {
  const nodes = [
    {
      id: "rc1",
      type: "part",
      data: {
        label: "RC 01",
        type: "Crane",
        description: "Liebherr",
        attributes: [
          { id: "cap", name: "capacity", type: "number", value: "40", unit: "t" },
          { id: "twin", name: "twin lift", type: "derived", value: "999", unit: "t", formula: "[cap] * 2" },
          { id: "status", name: "Status", type: "list", value: "retired", unit: "" },
        ],
      },
    },
    { id: "b1", type: "part", data: { label: "Berth 1", type: "Berth", attributes: [{ id: "len", name: "length", type: "number", value: "", unit: "m" }] } },
    { id: "port", type: "port", data: {} },
  ];
  const elements = earlierElements(nodes, { rc1: { twin: "80" } });
  assert.deepEqual(
    elements.map((element) => element.name),
    ["Berth 1", "RC 01"],
  );
  const crane = elements[1];
  assert.equal(crane.description, "Liebherr");
  // A stored calculated value is never shown: only the one worked out for that point.
  assert.deepEqual(
    crane.values.map((value) => [value.name, value.value, value.calculated]),
    [
      ["capacity", "40", false],
      ["twin lift", "80", true],
      ["Status", "retired", false],
    ],
  );
  assert.deepEqual(valueColumns(elements), ["length", "capacity", "twin lift", "Status"]);
  assert.equal(cellOf(crane, "capacity"), "40 t");
  assert.equal(cellOf(crane, "status"), "retired");
  assert.equal(cellOf(elements[0], "length"), "");
  assert.equal(cellOf(elements[0], "capacity"), "");
  // Without values from the server, a calculated value is empty, not the stale stored one.
  assert.equal(earlierElements(nodes)[1].values[1].value, "");
});
