import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceIssues, balanceOf, balanceSpaceSchema } from "./balance-spaces";
import { linkRelationships, type GraphAttribute, type RelatedGraph } from "./related-formula";
import { buildSheetTable, sheetSchema, sheetTableRows } from "./sheets";
import { withValue, type ValueList } from "./value-lists";

const gases: ValueList = { id: "gases", name: "Gases", entries: [{ id: "hydrogen", name: "H2" }, { id: "nitrogen", name: "N2" }] };
const flow = (values: Record<string, string>): GraphAttribute => ({ id: "flow", name: "flow", type: "number", unit: "kg/h", value: "", per: "gases", values });
const unfolded = (graph: RelatedGraph) => linkRelationships(graph, [], new Map(), new Map(), undefined, [gases]);

/** A tank fed with both gases; all the hydrogen comes out, half of the nitrogen stays. */
const plant = (time: boolean) => {
  const space = balanceSpaceSchema.parse({
    id: "tankspace",
    name: "Tank",
    members: ["tank"],
    quantities: [{ attribute: "flow", conserved: true, ...(time ? { held: "content" } : {}) }],
    ...(time ? { time: { span: 2, step: 1, unit: "h" }, curves: [{ element: "tank", attribute: "content" }] } : {}),
  });
  const graph = unfolded({
    elements: [
      { id: "feed", name: "Feed", type: "Stream", attributes: [flow({ hydrogen: "6", nitrogen: "4" })] },
      {
        id: "tank",
        name: "Tank",
        type: "Tank",
        attributes: time
          ? [{ id: "content", name: "content", type: "stock", unit: "kg", value: "", per: "gases", values: {}, formula: 'starts at 0 changes by sum([flow] of incoming "feeds") - sum([flow] of "feeds") per h' }]
          : [],
      },
      { id: "drain", name: "Drain", type: "Stream", attributes: [flow({ hydrogen: "6", nitrogen: "2" })] },
    ],
    relationships: [
      { id: "in", source: "feed", name: "feeds", target: "tank" },
      { id: "out", source: "tank", name: "feeds", target: "drain" },
    ],
    spaces: [space],
  });
  return balanceOf(space, graph);
};

/** Without the solver's last digits, and without a minus before 0. */
const rounded = (value: number | null | undefined) => Number((value ?? Number.NaN).toFixed(9)) + 0;

test("a balance space balances a quantity with a value per gas for each gas", () => {
  const balance = plant(false);
  assert.deepEqual(balance.quantities.map(({ attribute, in: into, out, balanced }) => [attribute, into, out, balanced]), [
    ["flow for H2", 6, 6, true],
    ["flow for N2", 4, 2, false],
  ]);
  assert.deepEqual(balance.candidates, ["flow"]);
  assert.match(balanceIssues([balance])[0].message, /does not balance "flow for N2": 4 kg\/h goes in and 2 kg\/h comes out/);
});

test("over time each gas is balanced with what is held of it, and has a curve of its own", () => {
  const balance = plant(true);
  assert.deepEqual(balanceIssues([balance]), []);
  assert.deepEqual(balance.quantities.map(({ over }) => rounded(over?.held?.end)), [0, 4]);
  assert.deepEqual(balance.curves?.map(({ attribute, points }) => [attribute, points.filter(({ time }) => Number.isInteger(rounded(time))).map(({ value }) => rounded(value))]), [
    ["content for H2", [0, 0, 0]],
    ["content for N2", [0, 2, 4]],
  ]);
});

test("a sheet's column of such an attribute is one for each gas", () => {
  const sheet = sheetSchema.parse({
    id: "test",
    name: "Streams",
    levels: [{ type: "Stream", sortBy: '[flow] for "N2"', columns: [{ header: "Stream", value: "name" }, { header: "Flow", value: "[flow]" }, { header: "Total", value: "sum([flow])" }] }],
  });
  const graph = unfolded({
    elements: [
      { id: "feed", name: "Feed", type: "Stream", attributes: [flow({ hydrogen: "6", nitrogen: "4" })] },
      { id: "drain", name: "Waste", type: "Stream", attributes: [flow({ hydrogen: "5", nitrogen: "2" })] },
    ],
    relationships: [],
  });
  const table = buildSheetTable(sheet, graph);
  assert.deepEqual(table.problems, []);
  assert.deepEqual(table.columns.map(({ header }) => header), ["Stream", "Flow (H2)", "Flow (N2)", "Total"]);
  assert.deepEqual(sheetTableRows(table), [
    ["Waste", "5", "2", "7"],
    ["Feed", "6", "4", "10"],
  ]);

  const unclear = buildSheetTable({ ...sheet, levels: [{ ...sheet.levels[0], sortBy: "[flow]" }] }, graph);
  assert.match(unclear.problems.join(), /sorted by \[flow\], which has a value for each of Gases: say which, as in \[flow\] for "H2"/);
});

test("changing a value by the id of one gas changes that gas only", () => {
  const plain: GraphAttribute = { id: "mass", name: "mass", type: "number", value: "1" };
  const [changed, other] = withValue([flow({ hydrogen: "6", nitrogen: "4" }), plain], "flow@nitrogen", "5");
  assert.deepEqual(changed.values, { hydrogen: "6", nitrogen: "5" });
  assert.equal(other, plain);
  assert.equal(withValue([plain], "mass", "2")[0].value, "2");
});
