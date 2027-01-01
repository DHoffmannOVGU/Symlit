import assert from "node:assert/strict";
import { test } from "node:test";
import processFmea from "../server/templates/library/process-fmea.json";
import requirementsLibrary from "../server/templates/library/requirements.json";
import { printExpression, readCondition, readFormula } from "./expression";
import { projectFileSchema } from "./project-file";
import { graphFromFlows, withCalculatedValues, type GraphElement, type RelatedGraph } from "./related-formula";
import { buildSheetTable, leftOutText, readProjectSheets, sheetSchema, sheetTableRows, type Sheet } from "./sheets";

const element = (id: string, type: string, name: string, values: Record<string, string | number> = {}): GraphElement => ({
  id,
  name,
  type,
  attributes: Object.entries(values).map(([key, value]) => ({
    id: `${id}-${key}`,
    name: key,
    type: typeof value === "number" ? "number" : "text",
    value: String(value),
  })),
});
const link = (source: string, name: string, target: string) => ({ source, target, name });

const sheet = (levels: Sheet["levels"]): Sheet => sheetSchema.parse({ id: "test", name: "Test", levels });

const graph: RelatedGraph = {
  elements: [
    element("s1", "Step", "10 Screw"),
    element("s2", "Step", "2 Place"),
    element("f1", "Failure", "Torque low"),
    element("f2", "Failure", "Screw missing"),
    element("c1", "Cause", "Worn bit", { occurrence: 4, owner: "Maintenance" }),
    element("c2", "Cause", "Wrong program", { occurrence: 2 }),
    element("e1", "Effect", "Cover loosens", { severity: 9 }),
    element("e2", "Effect", "Rework", { severity: 4 }),
  ],
  relationships: [
    link("s1", "can fail as", "f1"),
    link("s1", "can fail as", "f2"),
    link("f1", "caused by", "c1"),
    link("f1", "caused by", "c2"),
    link("f1", "leads to", "e1"),
    link("f1", "leads to", "e2"),
  ],
};

const fmea = sheet([
  { type: "Step", columns: [{ header: "Step", value: "name" }] },
  {
    type: "Failure",
    relationship: "can fail as",
    columns: [
      { header: "Failure", value: "name" },
      { header: "Effects", value: 'list([name] of "leads to")' },
      { header: "S", value: 'max([severity] of "leads to")' },
    ],
  },
  {
    type: "Cause",
    relationship: "caused by",
    columns: [
      { header: "Cause", value: "name" },
      { header: "O", value: "[occurrence]" },
      { header: "Owner", value: "[owner]" },
    ],
  },
]);

test("a sheet has one row per end of the spine, with what lies beside it as lists and totals", () => {
  const table = buildSheetTable(fmea, graph);
  assert.deepEqual(table.columns.map((column) => column.header), ["Step", "Failure", "Effects", "S", "Cause", "O", "Owner"]);
  assert.deepEqual(sheetTableRows(table), [
    // Names sort as people read them: 2 before 10.
    ["2 Place", "", "", "", "", "", ""],
    ["10 Screw", "Screw missing", "", "", "", "", ""],
    ["10 Screw", "Torque low", "Cover loosens, Rework", "9", "Worn bit", "4", "Maintenance"],
    ["10 Screw", "Torque low", "Cover loosens, Rework", "9", "Wrong program", "2", ""],
  ]);
  assert.deepEqual(table.problems, []);
});

test("the cells of a level are merged over the rows below it", () => {
  const table = buildSheetTable(fmea, graph);
  const spans = table.rows.map((row) => row.map((cell) => cell?.rowSpan ?? 0));
  assert.deepEqual(spans, [
    [1, 1, 1, 1, 1, 1, 1],
    [3, 1, 1, 1, 1, 1, 1],
    [0, 2, 2, 2, 1, 1, 1],
    [0, 0, 0, 0, 1, 1, 1],
  ]);
  // Numbers stay numbers for the spreadsheet; a text does not become one.
  assert.equal(table.rows[2][3]?.number, 9);
  assert.equal(table.rows[2][5]?.number, 4);
  assert.equal(table.rows[2][6]?.number, undefined);
  assert.equal(table.rows[2][4]?.elementId, "c1");
});

test("an element reached on two paths is shown on each, and not merged across them", () => {
  const shared: RelatedGraph = {
    elements: [...graph.elements],
    relationships: [...graph.relationships, link("f2", "caused by", "c1")],
  };
  const table = buildSheetTable(fmea, shared);
  assert.deepEqual(
    sheetTableRows(table).map((row) => [row[1], row[4]]),
    [["", ""], ["Screw missing", "Worn bit"], ["Torque low", "Worn bit"], ["Torque low", "Wrong program"]],
  );
  assert.deepEqual(table.rows.map((row) => row[4]?.rowSpan), [1, 1, 1, 1]);
});

test("a level can be reached against the relationship's direction, and a loop ends", () => {
  const steps: RelatedGraph = {
    elements: [element("a", "Step", "A"), element("b", "Step", "B")],
    relationships: [link("a", "next", "b"), link("b", "next", "a")],
  };
  const forward = sheet([
    { type: "Step", columns: [{ header: "Step", value: "name" }] },
    { type: "Step", relationship: "next", columns: [{ header: "Then", value: "name" }] },
    { type: "Step", relationship: "next", columns: [{ header: "Then again", value: "name" }] },
  ]);
  assert.deepEqual(sheetTableRows(buildSheetTable(forward, steps)), [["A", "B", ""], ["B", "A", ""]]);
  const back = sheet([
    { type: "Cause", columns: [{ header: "Cause", value: "name" }] },
    { type: "Failure", relationship: "caused by", direction: "incoming", columns: [{ header: "Causes", value: "name" }] },
  ]);
  assert.deepEqual(sheetTableRows(buildSheetTable(back, graph)), [["Worn bit", "Torque low"], ["Wrong program", "Torque low"]]);
});

test("what cannot be shown as defined is said once per column", () => {
  const broken = sheet([
    {
      type: "Cause",
      columns: [
        { header: "Cause", value: "name" },
        { header: "Twice", value: "[occurence] * 2" },
        { header: "Bad", value: "sum(" },
      ],
    },
    { type: "Remedy", relationship: "fixed by", columns: [{ header: "Remedy", value: "name" }] },
  ]);
  const table = buildSheetTable(broken, graph);
  assert.deepEqual(sheetTableRows(table), [["Worn bit", "", "", ""], ["Wrong program", "", "", ""]]);
  assert.equal(table.problems.length, 3);
  assert.match(table.problems[0], /^Column "Bad": /);
  assert.match(table.problems[1], /no elements of the type "Remedy"/);
  assert.match(table.problems[2], /^Column "Twice" for Worn bit \(and 1 more\): Unknown attribute "occurence"/);
});

test("what nothing in the sheet leads to is named, once, with the relationship that is missing (#515)", () => {
  assert.deepEqual(buildSheetTable(fmea, graph).leftOut, []);

  const loose: RelatedGraph = {
    elements: [...graph.elements, element("f3", "Failure", "Cross-threaded"), element("c3", "Cause", "Worn thread"), element("c4", "Cause", "Dirt")],
    // The cause has a failure mode, but that one is not in the sheet either.
    relationships: [...graph.relationships, link("f3", "caused by", "c3")],
  };
  const table = buildSheetTable(fmea, loose);
  assert.deepEqual(sheetTableRows(table), sheetTableRows(buildSheetTable(fmea, graph)));
  assert.deepEqual(table.leftOut, [
    { level: 1, relationship: "can fail as", elements: [{ id: "f3", name: "Cross-threaded" }] },
    { level: 2, relationship: "caused by", elements: [{ id: "c4", name: "Dirt" }, { id: "c3", name: "Worn thread" }] },
  ]);
  assert.equal(
    leftOutText(table, table.leftOut[0]),
    'Not in this sheet: 1 element of the type "Failure", because no "Step" in the sheet leads to it over "can fail as".',
  );
  assert.match(leftOutText(table, table.leftOut[1]), /^Not in this sheet: 2 elements .* leads to them over "caused by"\.$/);
});

test("a type on several levels: what one level shows is not missing on another", () => {
  const steps: RelatedGraph = {
    elements: [element("a", "Step", "A"), element("b", "Step", "B")],
    relationships: [link("a", "next", "b")],
  };
  const chain = sheet([
    { type: "Step", columns: [{ header: "Step", value: "name" }] },
    { type: "Step", relationship: "next", columns: [{ header: "Then", value: "name" }] },
  ]);
  assert.deepEqual(buildSheetTable(chain, steps).leftOut, []);

  // Two later levels of one type name a loose element once.
  const causes = sheet([
    { type: "Failure", columns: [{ header: "Failure", value: "name" }] },
    { type: "Cause", relationship: "caused by", columns: [{ header: "Cause", value: "name" }] },
    { type: "Cause", relationship: "caused by", columns: [{ header: "Root cause", value: "name" }] },
  ]);
  const loose = { ...graph, elements: [...graph.elements, element("c3", "Cause", "Dirt")] };
  assert.deepEqual(buildSheetTable(causes, loose).leftOut.map((entry) => [entry.level, entry.elements.length]), [[1, 1]]);
});

test("a sheet needs a relationship for every level after the first, and a column", () => {
  const levels = [
    { type: "Step", columns: [{ header: "Step", value: "name" }] },
    { type: "Failure", columns: [] },
  ];
  const result = sheetSchema.safeParse({ id: "test", name: "Test", levels });
  assert.equal(result.success, false);
  assert.match(result.error!.issues[0].message, /Level 2 \(Failure\) needs the relationship/);
  assert.equal(sheetSchema.safeParse({ id: "test", name: "Test", levels: [{ type: "Step", columns: [] }] }).success, false);
  // A file with an unusable sheet keeps the others.
  assert.deepEqual(readProjectSheets([{ id: "x" }, fmea, fmea]).map((entry) => entry.id), ["test"]);
});

test("the library's Process FMEA sheet shows the RPN of every cause", () => {
  const file = projectFileSchema.parse(processFmea);
  const [definition] = readProjectSheets((file.referencedMetamodels![0].project as { sheets?: unknown }).sheets);
  assert.equal(definition.name, "Process FMEA");
  const table = buildSheetTable(definition, graphFromFlows(withCalculatedValues(file.views)));
  assert.deepEqual(table.problems, []);
  const rows = sheetTableRows(table);
  const header = table.columns.map((column) => column.header);
  const read = (row: string[], name: string) => row[header.indexOf(name)];
  assert.equal(rows.length, 11);
  const worn = rows.find((row) => read(row, "Cause") === "Worn bit")!;
  assert.deepEqual(["S", "O", "D", "RPN"].map((name) => read(worn, name)), ["9", "4", "3", "108"]);
  // Severity is the worst effect's; detection the best control's.
  const twisted = rows.find((row) => read(row, "Failure mode") === "Gasket twisted")!;
  assert.equal(read(twisted, "Effects"), "Housing leaks, Rework after leak test");
  assert.equal(read(twisted, "S"), "8");
  const program = rows.find((row) => read(row, "Cause") === "Wrong screwing program")!;
  assert.equal(read(program, "D"), "2");
  // Nothing detects it: detection counts as 10. Its two actions are two rows.
  const stripped = rows.filter((row) => read(row, "Cause") === "Screw starts cross-threaded");
  assert.deepEqual(stripped.map((row) => [read(row, "D"), read(row, "RPN"), read(row, "Status")]), [["10", "240", "open"], ["10", "240", "open"]]);
  const rejected = rows.find((row) => read(row, "Failure mode") === "Good unit rejected")!;
  assert.deepEqual([read(rejected, "S"), read(rejected, "Cause"), read(rejected, "RPN")], ["3", "Leak limit set too tight", "18"]);
  // A failure mode without a cause still has its row.
  const causeless = file.views.map((view) => {
    const mode = view.nodes.find((node) => (node.data as { label?: string }).label === "Good unit rejected")?.id;
    return { ...view, edges: view.edges.filter((edge) => !(edge.source === mode && (edge.data as { label?: string }).label === "caused by")) };
  });
  const alone = sheetTableRows(buildSheetTable(definition, graphFromFlows(withCalculatedValues(causeless)))).find((row) => read(row, "Failure mode") === "Good unit rejected")!;
  assert.deepEqual([read(alone, "S"), read(alone, "Cause"), read(alone, "RPN")], ["3", "", ""]);
});

test("a level is ordered by a value, numbers as numbers, and an element without it comes last", () => {
  const parts: RelatedGraph = {
    elements: [
      element("a", "Part", "Axle", { position: 10 }),
      element("b", "Part", "Bolt", { position: 9 }),
      element("c", "Part", "Clip"),
      element("d", "Part", "Disc", { position: 9 }),
    ],
    relationships: [],
  };
  const ordered = sheet([{ type: "Part", sortBy: "[position]", columns: [{ header: "Part", value: "name" }] }]);
  assert.deepEqual(sheetTableRows(buildSheetTable(ordered, parts)).flat(), ["Bolt", "Disc", "Axle", "Clip"]);
  // The largest first (#626): names still from A, and the one without it still last.
  const turned = sheet([{ type: "Part", sortBy: "[position]", descending: true, columns: [{ header: "Part", value: "name" }] }]);
  assert.deepEqual(sheetTableRows(buildSheetTable(turned, parts)).flat(), ["Axle", "Bolt", "Disc", "Clip"]);
  const broken = buildSheetTable(sheet([{ type: "Part", sortBy: "sum(", columns: [{ header: "Part", value: "name" }] }]), parts);
  assert.match(broken.problems[0], /^Level 1 is sorted by a value that does not read/);
  assert.deepEqual(sheetTableRows(broken).flat(), ["Axle", "Bolt", "Clip", "Disc"]);
});

test("a column reads the relationship that leads to the element when the element has no such attribute", () => {
  const allocation: RelatedGraph = {
    elements: [element("m", "Element", "Motor"), element("r1", "Requirement", "Range"), element("r2", "Requirement", "Power")],
    relationships: [
      { ...link("r1", "satisfied by", "m"), attributes: [{ id: "c", name: "contribution", type: "text", value: "12 Wh/km" }] },
      { ...link("r2", "satisfied by", "m"), attributes: [{ id: "c", name: "contribution", type: "text", value: "250 W" }] },
    ],
  };
  const byElement = sheet([
    { type: "Element", columns: [{ header: "Element", value: "name" }] },
    {
      type: "Requirement",
      relationship: "satisfied by",
      direction: "incoming",
      columns: [
        { header: "Requirement", value: "name" },
        { header: "Contribution", value: "[contribution]" },
      ],
    },
  ]);
  const table = buildSheetTable(byElement, allocation);
  assert.deepEqual(sheetTableRows(table), [["Motor", "Power", "250 W"], ["Motor", "Range", "12 Wh/km"]]);
  // The element is one cell over both rows although each row reaches it over its own relationship.
  assert.equal(table.rows[0][0]?.rowSpan, 2);
});

test("a formula of the type that gives nothing is said, not left as an empty cell", () => {
  const stuck: RelatedGraph = {
    elements: [
      {
        ...element("r", "Requirement", "Range", { passed: 1, checks: 1 }),
        attributes: [
          { id: "p", name: "passed", type: "number", value: "1" },
          { id: "c", name: "checks", type: "number", value: "1" },
          { id: "s", name: "status", type: "related", formula: 'if([passed] = [checks], "verified", "open")' },
          { id: "d", name: "deep", type: "related", formula: 'count(of "verified by" of "runs on")' },
        ],
      },
    ],
    relationships: [],
  };
  const columns = [
    { header: "Status", value: "[status]" },
    { header: "Deep", value: "[deep]" },
  ];
  const table = buildSheetTable(sheet([{ type: "Requirement", columns }]), stuck);
  // Two attributes compared in if(…) read since the one expression language (#216).
  assert.deepEqual(sheetTableRows(table), [["verified", ""]]);
  assert.equal(table.problems.length, 1);
  assert.match(table.problems[0], /^Column "Deep" for Range: An aggregate follows one relationship only/);
});

test("the library's Requirements sheets say where every requirement stands", () => {
  const file = projectFileSchema.parse(requirementsLibrary);
  const sheets = readProjectSheets((file.referencedMetamodels![0].project as { sheets?: unknown }).sheets);
  assert.deepEqual(sheets.map((entry) => entry.name), ["Requirements fulfilment", "Allocation by element", "Requirements"]);
  const graph = graphFromFlows(withCalculatedValues(file.views));
  const fulfilment = buildSheetTable(sheets[0], graph);
  assert.deepEqual(fulfilment.problems, []);
  const header = fulfilment.columns.map((column) => column.header);
  const rows = sheetTableRows(fulfilment);
  const read = (row: string[], name: string) => row[header.indexOf(name)];
  // Requirements in the order of their ids under each need; a requirement with two verifications has two rows.
  assert.deepEqual(rows.map((row) => read(row, "ID")), ["SR-01", "SR-02", "SR-02", "SR-05", "SR-06", "SR-07", "SR-08", "", "SR-03", "SR-04"]);
  assert.deepEqual(
    Object.fromEntries(rows.map((row) => [read(row, "ID"), read(row, "Status")])),
    {
      "SR-01": "verified", "SR-02": "in verification", "SR-03": "failed", "SR-04": "not verified",
      "SR-05": "verified", "SR-06": "verified", "SR-07": "not allocated", "SR-08": "in verification", "": "",
    },
  );
  const legal = rows.find((row) => read(row, "Stakeholder need") === "Legal on public roads as a pedelec")!;
  assert.deepEqual([read(legal, "Stated by"), read(legal, "Fulfilled %")], ["Regulator", "67"]);

  const allocation = buildSheetTable(sheets[1], graph);
  assert.deepEqual(allocation.problems, []);
  // The requirement no element satisfies is the one the allocation cannot show in a row (#515).
  assert.deepEqual(fulfilment.leftOut, []);
  assert.deepEqual(allocation.leftOut.map((entry) => [entry.relationship, entry.elements.length]), [["satisfied by", 1]]);
  const motor = sheetTableRows(allocation).filter((row) => row[0] === "Mid-drive motor");
  assert.deepEqual(motor.map((row) => [row[1], row[3], row[4]]), [
    ["SR-03", "Consumption of about 12 Wh/km loaded", "failed"],
    ["SR-06", "250 W continuous rated power", "verified"],
  ]);

  // The requirements alone, in one row each, also when no need leads to them (#553).
  const graphWithoutNeeds = graphFromFlows(withCalculatedValues(file.views.map((view) => ({ ...view, edges: view.edges.filter((edge) => (edge.data as { label?: string }).label !== "refined by") }))));
  const requirements = buildSheetTable(sheets[2], graphWithoutNeeds);
  assert.deepEqual([requirements.problems, requirements.leftOut], [[], []]);
  assert.deepEqual(sheetTableRows(requirements).map((row) => row[0]), ["SR-01", "SR-02", "SR-03", "SR-04", "SR-05", "SR-06", "SR-07", "SR-08"]);
  assert.deepEqual(sheetTableRows(requirements).find((row) => row[0] === "SR-07")!.slice(3), ["", "not allocated"]);
});

/** A hazard log in which one cause leads to two hazards (#342). */
const hazards: RelatedGraph = {
  elements: [
    element("a", "Area", "Tunnel", { severity: 1, factor: 2 }),
    element("fire", "Hazard", "Fire", { severity: 10 }),
    element("smoke", "Hazard", "Smoke", { severity: 9 }),
    element("leak", "Cause", "Leak", { likelihood: 2 }),
    element("spark", "Cause", "Spark", { likelihood: 3 }),
  ],
  relationships: [
    link("a", "has", "fire"),
    link("a", "has", "smoke"),
    link("leak", "can lead to", "fire"),
    { ...link("leak", "can lead to", "smoke"), attributes: element("l", "", "", { exposure: 5 }).attributes },
    link("spark", "can lead to", "smoke"),
  ],
};
const hazardLog = (value: string, more: Partial<Sheet["levels"][number]> = {}) =>
  sheet([
    { type: "Area", columns: [{ header: "Area", value: "name" }] },
    { type: "Hazard", relationship: "has", columns: [{ header: "Hazard", value: "name" }] },
    { type: "Cause", relationship: "can lead to", direction: "incoming", columns: [{ header: "Cause", value: "name" }, { header: "Risk", value }], ...more },
  ]);
const risks = (log: Sheet, of = hazards) => sheetTableRows(buildSheetTable(log, of)).map((row) => row.slice(1));

test("above [x] reads the level above in the same row: a shared cause has a risk with each hazard (#342)", () => {
  // The nearest level that has it: the hazard's severity, not the area's.
  assert.deepEqual(risks(hazardLog("above [severity] * [likelihood]")), [["Fire", "Leak", "20"], ["Smoke", "Leak", "18"], ["Smoke", "Spark", "27"]]);
  // Further up when the hazard has none, and inside an aggregate and a condition.
  assert.deepEqual(risks(hazardLog("above [factor] * [likelihood]")).map((row) => row[2]), ["4", "4", "6"]);
  assert.deepEqual(risks(hazardLog('count(of "can lead to" where [severity] < above [severity])')).map((row) => row[2]), ["1", "0", "0"]);
  assert.deepEqual(risks(hazardLog('if(above [severity] >= 10, "stop", "go")')).map((row) => row[2]), ["stop", "go", "go"]);
  assert.equal(buildSheetTable(hazardLog("above [severity] * [likelihood]"), hazards).rows[1][3]?.number, 18);
});

test("above [x] orders a level within its row, too", () => {
  // Under a severity of 10 the likelier cause comes first, otherwise the less likely one.
  const both: RelatedGraph = { ...hazards, relationships: [...hazards.relationships, link("spark", "can lead to", "fire")] };
  const ordered = hazardLog("[likelihood]", { sortBy: "if(above [severity] = 10, -[likelihood], [likelihood])" });
  assert.deepEqual(risks(ordered, both).map((row) => row[1]), ["Spark", "Leak", "Leak", "Spark"]);
});

test("above [x] stays empty while the nearest value is missing, and says when there is nothing to read", () => {
  const open: RelatedGraph = {
    ...hazards,
    elements: hazards.elements.map((entry) => (entry.id === "smoke" ? { ...entry, attributes: entry.attributes.map((attribute) => ({ ...attribute, value: "" })) } : entry)),
  };
  const table = buildSheetTable(hazardLog("above [severity] * [likelihood]"), open);
  assert.deepEqual(sheetTableRows(table).map((row) => row[3]), ["20", "", ""]);
  assert.deepEqual(table.problems, []);

  assert.deepEqual(buildSheetTable(hazardLog("above [weight]"), hazards).problems, ['Column "Risk" for Leak (and 2 more): No level above has an attribute "weight".']);
  assert.match(buildSheetTable(sheet([{ type: "Hazard", columns: [{ header: "Risk", value: "above [severity]" }] }]), hazards).problems[0], /there is no level above it/);
  assert.match(buildSheetTable(hazardLog("above 3"), hazards).problems[0], /After above comes an attribute in square brackets/);
});

test("only a sheet's column can read a level above", () => {
  assert.throws(() => readFormula("above [severity] * 2", { related: true }), /only a sheet's column can use it/);
  assert.throws(() => readCondition("above [severity] > 2"), /only a sheet's column can use it/);
  assert.equal(printExpression(readFormula("above  [severity]*[likelihood]", { related: true, above: true })), "above [severity] * [likelihood]");
});

test("the Process FMEA form gives a cause of two failure modes the RPN and action priority of each row (#342)", () => {
  const file = projectFileSchema.parse(processFmea);
  const [form] = readProjectSheets((file.referencedMetamodels![0].project as { sheets?: unknown }).sheets);
  const rowsOf = (views: typeof file.views) => {
    const table = buildSheetTable(form, graphFromFlows(withCalculatedValues(views)));
    assert.deepEqual(table.problems, []);
    const at = (name: string) => table.columns.findIndex((column) => column.header === name);
    return sheetTableRows(table).map((row) => ["Failure mode", "S", "Cause", "O", "D", "RPN", "AP"].map((name) => row[at(name)]));
  };
  const before = rowsOf(file.views);
  const [mode, , , occurrence, detection] = before.find((row) => row[2] === "Worn bit")!;
  const other = before.find((row) => row[1] !== "" && row[1] !== "9" && row[0] !== mode)!;
  const nodes = file.views.flatMap((view) => view.nodes);
  const idOf = (label: string) => nodes.find((node) => (node.data as { label?: string }).label === label)!.id;
  const [first, ...rest] = file.views;
  const example = file.views.flatMap((view) => view.edges).find((edge) => (edge.data as { label?: string }).label === "caused by")!;
  const shared = [{ ...first, edges: [...first.edges, { ...example, id: "edge_shared", source: idOf(other[0]), target: idOf("Worn bit") }] }, ...rest];
  const worn = rowsOf(shared).filter((row) => row[2] === "Worn bit");
  assert.equal(worn.length, 2);
  for (const row of worn) assert.equal(Number(row[5]), Number(row[1]) * Number(occurrence) * Number(detection), row.join(" | "));
  assert.notEqual(worn[0][5], worn[1][5]);
});

test("a column can be drawn as a chart: it says its attribute's unit, and mixed units are not drawn (#281)", () => {
  const hour = (id: string, name: string, power: string, unit: string): GraphElement => ({
    id,
    name,
    type: "Hour",
    attributes: [
      { id: `${id}-p`, name: "power", type: "number", value: power, unit },
      { id: `${id}-f`, name: "fill", type: "number", value: "80", unit: "%" },
    ],
  });
  const definition = sheet([
    {
      type: "Hour",
      columns: [
        { header: "Hour", value: "name" },
        { header: "Power", value: "[power]", chart: "bars" },
        { header: "Fill", value: "[fill]", chart: "line" },
        { header: "Double", value: "[fill] * 2", chart: "line" },
      ],
    },
  ]);
  const model = (unit: string): RelatedGraph => ({ elements: [hour("h1", "1", "400", "kW"), hour("h2", "2", "", "MW"), hour("h3", "3", "1", unit)], relationships: [] });
  const table = buildSheetTable(definition, model("kW"));
  assert.deepEqual(table.columns.map(({ chart, unit }) => [chart, unit]), [[undefined, undefined], ["bars", "kW"], ["line", "%"], ["line", undefined]]);
  assert.deepEqual(table.problems, []);
  const mixed = buildSheetTable(definition, model("MW"));
  assert.equal(mixed.columns[1].chart, undefined);
  assert.deepEqual(mixed.problems, ['Column "Power" has no chart: its values are in different units (kW, MW).']);
  assert.equal(readProjectSheets([definition])[0].levels[0].columns[1].chart, "bars");
});

test("a charted formula is in the unit it works out, so a limit of the level above shares the chart (#671)", () => {
  const number = (id: string, name: string, value: string, unit = "") => ({ id, name, type: "number", value, unit });
  const model = (second = "mg/L"): RelatedGraph => ({
    elements: [
      { id: "b1", name: "Brook", type: "Brook", attributes: [number("n1", "trout need", "7", "mg/L")] },
      { id: "b2", name: "Ditch", type: "Brook", attributes: [number("n2", "trout need", "5", second)] },
      ...["p1", "p2", "p3"].map((id, index) => ({
        id,
        name: id,
        type: "Measuring point",
        attributes: [number(`${id}-o`, "oxygen", String(6 + index), "mg/L"), { id: `${id}-l`, name: "left", type: "derived", value: "", formula: "[oxygen] - 1" }],
      })),
    ],
    relationships: [["b1", "p1"], ["b1", "p2"], ["b2", "p3"]].map(([source, target], index) => ({ id: `r${index}`, name: "is measured at", source, target, attributes: [] })),
  });
  const definition = sheet([
    { type: "Brook", columns: [{ header: "Brook", value: "name" }] },
    {
      type: "Measuring point",
      relationship: "is measured at",
      columns: [
        { header: "Oxygen", value: "[oxygen]", chart: "line" },
        { header: "Need", value: "above [trout need]", chart: "line" },
        { header: "Margin", value: "[oxygen] - above [trout need]", chart: "line" },
        { header: "Left", value: "[left]", chart: "line" },
        { header: "Ratio", value: "[oxygen] * 2", chart: "line" },
      ],
    },
  ]);
  const unitsIn = (graph: RelatedGraph) => buildSheetTable(definition, graph).columns.slice(1).map(({ unit }) => unit);
  assert.deepEqual(unitsIn(model()), ["mg/L", "mg/L", "mg/L", "mg/L", undefined]);
  // Limits in different units do not compare; a limit without one in a row leaves the chart as it was.
  const mixed = buildSheetTable(definition, model("g/L"));
  assert.equal(mixed.columns[2].chart, undefined);
  assert.ok(mixed.problems.includes('Column "Need" has no chart: its values are in different units (mg/L, g/L).'), mixed.problems.join("\n"));
  const without = buildSheetTable(definition, model(""));
  assert.deepEqual([without.columns[2].chart, without.columns[2].unit, without.problems], ["line", undefined, []]);
});
