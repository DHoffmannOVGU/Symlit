import assert from "node:assert/strict";
import test from "node:test";
import { modelRuleIssues } from "./model-rules";
import type { RelatedGraph } from "./related-formula";
import type { ModelRule } from "./schema";

test("a rule that cannot be checked because a value it reads cannot be calculated says so (#151)", () => {
  // A line's shortest station box; one station has none, so the line's is not calculated yet.
  const station = (id: string, box: string) => ({
    id,
    name: id,
    type: "Station",
    attributes: [{ id: "box", name: "box length", type: "number", value: box }],
  });
  const line = (id: string) => ({
    id,
    name: id,
    type: "Line",
    attributes: [{ id: "shortest", name: "shortest station box", type: "related", value: "", formula: 'min([box length] of "serves")' }],
  });
  const graph: RelatedGraph = {
    elements: [
      line("M3"),
      line("M4"),
      station("Nørreport", "120"),
      station("Orientkaj", ""),
      { id: "Train", name: "Train", type: "Stock", attributes: [{ id: "length", name: "length", type: "number", value: "130" }] },
    ],
    relationships: [
      { source: "M3", target: "Nørreport", name: "serves" },
      { source: "M4", target: "Nørreport", name: "serves" },
      { source: "M4", target: "Orientkaj", name: "serves" },
      { source: "M3", target: "Train", name: "operated with" },
      { source: "M4", target: "Train", name: "operated with" },
    ],
  };
  const rule: ModelRule = {
    id: "r1",
    name: "Train longer than a station box",
    enabled: true,
    targetType: "all",
    expression: 'any of "operated with" has [length] > own [shortest station box]',
    outcome: { kind: "issue", severity: "warning" },
  } as ModelRule;
  const nodes = graph.elements.filter((element) => element.type === "Line").map((element) => ({ id: element.id, type: "part", data: { label: element.name } }));
  const issues = modelRuleIssues([rule], nodes, [], graph, { projectType: "instance" });
  assert.deepEqual(
    issues.map((issue) => [issue.id, issue.message]),
    [
      ["M3", "Model rule · Train longer than a station box: M3 matches this condition. Because of Train (length = 130, shortest station box of M3 = 120)."],
      [
        "M4",
        'Model rule · Train longer than a station box: could not be checked for M4: it reads "shortest station box" of M4 ("box length" of Orientkaj has no value yet), which cannot be calculated. Give the missing value, or let the formula leave out related elements without one (`where [attribute] is set`).',
      ],
    ],
  );

  // With the value, M4 is checked and nothing more is said.
  const filled: RelatedGraph = { ...graph, elements: graph.elements.map((element) => (element.id === "Orientkaj" ? station("Orientkaj", "140") : element)) };
  assert.deepEqual(
    modelRuleIssues([rule], nodes, [], filled, { projectType: "instance" }).map((issue) => issue.id),
    ["M3", "M4"],
  );
});

const moduleGraph = (spare: Record<string, string>): RelatedGraph => ({
  elements: [
    { id: "phone", name: "Phone", type: "Phone", attributes: [{ id: "price", name: "price", type: "number", value: "600" }] },
    ...Object.entries(spare).map(([id, value]) => ({
      id,
      name: id,
      type: "Module",
      attributes: [
        { id: "spare", name: "spare price", type: "number", value },
        { id: "x5", name: "spare price x5", type: "derived", value: "", formula: "[spare price] * 5" },
      ],
    })),
  ],
  relationships: Object.keys(spare).map((id) => ({ source: "phone", target: id, name: "consists of" })),
});
const moduleNodes = (graph: RelatedGraph) =>
  graph.elements.filter((element) => element.type === "Module").map((element) => ({ id: element.id, type: "part", data: { label: element.name } }));
const spareRule = (expression: string): ModelRule =>
  ({
    id: "spare",
    name: "Spare part over 20 % of a phone's price",
    enabled: true,
    targetType: "all",
    expression,
    outcome: { kind: "issue", severity: "warning" },
  }) as ModelRule;

test("a guard that already fails leaves nothing that could not be checked (#180)", () => {
  const graph = moduleGraph({ Camera: "150", Speaker: "", Frame: "" });
  const issues = (expression: string) =>
    modelRuleIssues([spareRule(expression)], moduleNodes(graph), [], graph, { projectType: "instance" }).map((issue) => [issue.id, issue.message]);
  const guarded = issues('[spare price] is set and any of incoming "consists of" has [price] < own [spare price x5]');
  assert.deepEqual(guarded, [
    ["Camera", "Model rule · Spare part over 20 % of a phone's price: Camera matches this condition. Because of Phone (price = 600, spare price x5 of Camera = 750)."],
  ]);
  // The guard on the right, and an `or` whose other side holds, decide as well.
  assert.deepEqual(issues('any of incoming "consists of" has [price] < own [spare price x5] and [spare price] is set'), guarded);
  assert.deepEqual(issues('not ([spare price] is not set or [spare price x5] < 1000)'), []);
  // Without the guard, the rule depends on the value and says so, once for both modules (#132).
  const unguarded = issues('any of incoming "consists of" has [price] < own [spare price x5]');
  assert.equal(unguarded.length, 2);
  assert.equal(
    unguarded[1][1],
    'Model rule · Spare part over 20 % of a phone\'s price: could not be checked for 2 elements (Speaker, Frame): they read "spare price x5" ("spare price" has no value yet), which cannot be calculated. Give the missing value, or let the formula leave out related elements without one (`where [attribute] is set`).',
  );
});

test("a rule that cannot be checked for many elements is one issue that marks them all (#132)", () => {
  const graph = moduleGraph(Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`M${index + 1}`, ""])));
  const issues = modelRuleIssues([spareRule('any of incoming "consists of" has [price] < own [spare price x5]')], moduleNodes(graph), [], graph, {
    projectType: "instance",
    inheritedRuleIds: new Set(["spare"]),
  });
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /^Metamodel rule · Spare part over 20 % of a phone's price: could not be checked for 8 elements \(M1, M2, M3, M4, M5 and 3 more\): they read "spare price x5"/);
  assert.equal(issues[0].id, "M1");
  assert.deepEqual(issues[0].relatedNodeIds, ["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"]);
});

test("a rule's issue names the related elements that made it hold, with the values compared (#176)", () => {
  const requirement = (id: string, minimum: string) => ({
    id,
    name: id,
    type: "Requirement",
    attributes: [{ id: "min", name: "minimum usable satellites", type: "number", value: minimum }],
  });
  const graph: RelatedGraph = {
    elements: [
      { id: "Galileo", name: "Galileo", type: "Constellation", attributes: [{ id: "usable", name: "usable satellites", type: "number", value: "28" }] },
      requirement("Initial service", "24"),
      requirement("Full service", "30"),
      requirement("Extended service", "32"),
    ],
    relationships: ["Initial service", "Full service", "Extended service"].map((target) => ({ source: "Galileo", target, name: "must meet" })),
  };
  const rule: ModelRule = {
    id: "service",
    name: "Constellation misses a service requirement",
    enabled: true,
    targetType: "all",
    expression: 'any of "must meet" has [minimum usable satellites] > own [usable satellites]',
    outcome: { kind: "issue", severity: "warning" },
  } as ModelRule;
  const nodes = [{ id: "Galileo", type: "part", data: { label: "Galileo" } }];
  const [issue] = modelRuleIssues([rule], nodes, [], graph, { projectType: "instance", inheritedRuleIds: new Set(["service"]) });
  assert.equal(
    issue.message,
    "Metamodel rule · Constellation misses a service requirement: Galileo matches this condition. Because of Full service (minimum usable satellites = 30, usable satellites of Galileo = 28); Extended service (minimum usable satellites = 32, usable satellites of Galileo = 28).",
  );
  assert.deepEqual(issue.relatedNodeIds, ["Galileo", "Full service", "Extended service"]);

  // none of: no related element makes it hold, so none is named.
  const none = { ...rule, expression: 'none of "must meet" has [minimum usable satellites] > 40' } as ModelRule;
  const [plain] = modelRuleIssues([none], nodes, [], graph, { projectType: "instance" });
  assert.equal(plain.message, "Model rule · Constellation misses a service requirement: Galileo matches this condition.");
  assert.equal(plain.relatedNodeIds, undefined);
});

test("list() and only() take a text from related elements (#182)", async () => {
  const { RelatedCalculator } = await import("./related-formula");
  const { formulaLoopIssues } = await import("./model-validation");
  const supplier = (id: string, country: string) => ({
    id,
    name: id,
    type: "Supplier",
    attributes: [
      { id: "country", name: "country", type: "string", value: country },
      { id: "staff", name: "staff", type: "number", value: "10" },
    ],
  });
  const module = (id: string) => ({
    id,
    name: id,
    type: "Module",
    attributes: [
      { id: "where", name: "made in", type: "related", value: "", formula: 'list([country] of "made by")' },
      { id: "only", name: "supplier country", type: "related", value: "", formula: 'only([country] of "made by")' },
      { id: "staff", name: "supplier staff", type: "related", value: "", formula: 'only([staff] of "made by")' },
    ],
  });
  const graph: RelatedGraph = {
    elements: [module("Camera"), module("Battery"), supplier("Sunny", "China"), supplier("Foxlink", "Taiwan"), supplier("BOE", "China"), supplier("New", "")],
    relationships: [
      { source: "Camera", target: "Sunny", name: "made by" },
      { source: "Camera", target: "BOE", name: "made by" },
      { source: "Camera", target: "New", name: "made by" },
      { source: "Battery", target: "Sunny", name: "made by" },
      { source: "Battery", target: "Foxlink", name: "made by" },
    ],
  };
  const calculator = new RelatedCalculator(graph);
  const value = (element: string, attribute: string) => calculator.calculatedValues(element).get(attribute);
  // Distinct, sorted; a supplier without a country is left out.
  assert.equal(value("Camera", "where"), "China");
  assert.equal(value("Battery", "where"), "China, Taiwan");
  assert.equal(value("Camera", "only"), "China");
  assert.equal(value("Camera", "staff"), "10");
  // They differ: empty, and Validate says why.
  assert.equal(value("Battery", "only"), "");
  const messages = formulaLoopIssues(calculator, ["Battery"]).map((issue) => issue.message);
  assert.ok(
    messages.some((message) => message.includes('only(…) takes one value, but the related elements have "China", "Taiwan"')),
    messages.join("\n"),
  );
});

test("list() and only() read a related element's name, type and description (#189)", async () => {
  const { RelatedCalculator } = await import("./related-formula");
  const { formulaLoopIssues, unmatchedAggregateIssues } = await import("./model-validation");
  const graph: RelatedGraph = {
    elements: [
      {
        id: "call",
        name: "Call 1",
        type: "Vessel call",
        attributes: [
          { id: "berth", name: "berth", type: "related", value: "", formula: 'only([name] of "at berth")' },
          { id: "kind", name: "berth kind", type: "related", value: "", formula: 'only([type] of "at berth")' },
          { id: "note", name: "berth note", type: "related", value: "", formula: 'list([description] of "at berth")' },
          { id: "crew", name: "crew", type: "related", value: "", formula: 'list([name] of "crewed by")' },
          { id: "label", name: "label", type: "related", value: "", formula: 'list([name] of "labelled")' },
          { id: "sum", name: "sum of names", type: "related", value: "", formula: 'sum([name] of "crewed by")' },
        ],
      },
      { id: "b2", name: "Berth 2", type: "Berth", description: "", attributes: [] },
      { id: "p1", name: "Ana", type: "Person", attributes: [] },
      { id: "p2", name: "Ben", type: "Person", attributes: [] },
      // An attribute called name comes first.
      { id: "l1", name: "Tag", type: "Label", attributes: [{ id: "n", name: "Name", type: "string", value: "Shown" }] },
    ],
    relationships: [
      { source: "call", target: "b2", name: "at berth" },
      { source: "call", target: "p2", name: "crewed by" },
      { source: "call", target: "p1", name: "crewed by" },
      { source: "call", target: "l1", name: "labelled" },
    ],
  };
  const calculator = new RelatedCalculator(graph);
  const values = calculator.calculatedValues("call");
  assert.equal(values.get("berth"), "Berth 2");
  assert.equal(values.get("kind"), "Berth");
  assert.equal(values.get("crew"), "Ana, Ben");
  assert.equal(values.get("label"), "Shown");
  // An empty description is left out, as an empty value is.
  assert.equal(values.get("note"), "");
  // Validate does not call [name] misspelt in list/only, but still does in sum.
  const named = unmatchedAggregateIssues(graph, calculator, ["call"]).map((issue) => issue.message);
  assert.ok(!named.some((message) => message.includes('"berth"') || message.includes('"crew"')), named.join("\n"));
  assert.ok(named.some((message) => message.includes('"sum of names"')), named.join("\n"));
  // Nothing else is reported for these formulas.
  const loops = formulaLoopIssues(calculator, ["call"]).map((issue) => issue.message);
  assert.ok(!loops.some((message) => message.includes('"berth"') || message.includes('"crew"')), loops.join("\n"));
});

test("name of \"…\" reads with and without brackets (#189)", async () => {
  const { readFormula, printExpression } = await import("./expression");
  assert.equal(printExpression(readFormula('list(name of "at berth")', { related: true })), 'list(name of "at berth")');
  assert.equal(printExpression(readFormula('list([name] of "at berth")', { related: true })), 'list([name] of "at berth")');
});

test("a rule for a type looks at elements of a type that is Same as it (#68)", async () => {
  const { linkRelationships } = await import("./related-formula");
  const { sameAsOf } = await import("./same-as");
  const graph: RelatedGraph = {
    elements: [
      { id: "ann", name: "Ann", type: "Staff member", typeId: "staff", attributes: [{ id: "h", name: "hours", type: "number", value: "50" }] },
      { id: "team", name: "Night nurses", type: "Nurse team", typeId: "team", attributes: [{ id: "h", name: "hours", type: "number", value: "60" }] },
      { id: "bed", name: "Bed 1", type: "Bed", typeId: "bed", attributes: [{ id: "h", name: "hours", type: "number", value: "70" }] },
    ],
    relationships: [],
  };
  const relations = [
    { id: "same", edgeType: "equivalence", sourceTypeId: "team", targetTypeId: "staff" },
    { id: "gen", edgeType: "generalization", sourceTypeId: "staff", targetTypeId: "person" },
  ];
  const parents = new Map([["staff", new Set(["person"])]]);
  const linked = linkRelationships(graph, [], parents, new Map([["staff", "Staff member"], ["team", "Nurse team"], ["person", "Person"]]), sameAsOf(relations, () => [], parents));
  const nodes = graph.elements.map((element) => ({ id: element.id, type: "part", data: { label: element.name, typeId: element.typeId, type: element.type } }));
  const rule = (targetType: string, expression = "[hours] > 40") =>
    ({ id: targetType, name: "Over 40 hours", enabled: true, targetType, expression, outcome: { kind: "issue", severity: "warning" } }) as ModelRule;
  const flagged = (target: string, expression?: string) =>
    modelRuleIssues([rule(target, expression)], nodes, [], linked, { projectType: "instance" }).map((issue) => issue.id);
  assert.deepEqual(flagged("node:staff"), ["ann", "team"]);
  // Both ways, and through the Same as type's supertypes, as for a subtype.
  assert.deepEqual(flagged("node:team"), ["ann", "team"]);
  assert.deepEqual(flagged("node:person"), ["ann", "team"]);
  assert.deepEqual(flagged("all", 'type = "Staff member" and [hours] > 40'), ["ann", "team"]);
  // Without the Same as, only the staff member.
  const plain = linkRelationships(graph, [], new Map([["staff", new Set(["person"])]]));
  assert.deepEqual(
    modelRuleIssues([rule("node:staff")], nodes, [], plain, { projectType: "instance" }).map((issue) => issue.id),
    ["ann"],
  );
});

test("a rule that reads an attribute no element of its type has says so, with the name meant (#215)", () => {
  const requirement = (id: string, reliability: string) => ({
    id,
    name: id,
    type: "Reliability requirement",
    attributes: [
      { id: "r", name: "reliability", type: "number", value: reliability },
      { id: "t", name: "threshold", type: "number", value: "0.99" },
    ],
  });
  const graph: RelatedGraph = {
    elements: [
      requirement("crewSafety", "0.903"),
      requirement("missionSuccess", "0.995"),
      { id: "Lander", name: "Lander", type: "Vehicle", attributes: [{ id: "m", name: "mass", type: "number", value: "15" }] },
    ],
    relationships: [{ source: "Lander", target: "crewSafety", name: "must meet", attributes: [{ id: "w", name: "weight", type: "number", value: "1" }] }],
  };
  const nodes = graph.elements.map((element) => ({ id: element.id, type: "part", data: { label: element.name, type: element.type } }));
  const rule = (expression: string, targetType = "Reliability requirement"): ModelRule =>
    ({
      id: "rel",
      name: "Reliability below the threshold",
      enabled: true,
      targetType,
      expression,
      outcome: { kind: "issue", severity: "error" },
    }) as ModelRule;
  const messages = (expression: string, targetType?: string) =>
    modelRuleIssues([rule(expression, targetType)], nodes, [], graph, { projectType: "instance" }).map((issue) => [issue.id, issue.message]);

  // Spelt right: the requirement that misses its threshold, nothing else.
  assert.deepEqual(messages("[reliability] < [threshold]"), [
    ["crewSafety", "Model rule · Reliability below the threshold: crewSafety matches this condition."],
  ]);
  // Misspelt: no requirement matches, and Validate says why, once.
  assert.deepEqual(messages("[reliabilty] < [threshold]"), [
    [
      "crewSafety",
      "Model rule · Reliability below the threshold: reads [reliabilty], which no Reliability requirement has (did you mean [reliability]?): it compares nothing there. Check the name in the rule.",
    ],
  ]);
  // Inside a calculation and in own [...] too; a name far from any has no suggestion.
  assert.match(messages("[reliability] * 2 < [treshold]")[0][1], /reads \[treshold\], which no Reliability requirement has \(did you mean \[threshold\]\?\)/);
  assert.match(messages("[colour] = \"red\"")[0][1], /reads \[colour\], which no Reliability requirement has: it compares/);
  // What has reads of related elements: known on any element or relationship of the model.
  assert.deepEqual(messages('any of "must meet" has [weight] > 0', "Vehicle"), [["Lander", "Model rule · Reliability below the threshold: Lander matches this condition. Because of crewSafety (weight = 1)."]]);
  assert.match(
    messages('any of "must meet" has [reliabilityy] < own [mass]', "Vehicle")[0][1],
    /reads \[reliabilityy\], which no element or relationship of the model has \(did you mean \[reliability\]\?\)/,
  );
  // A type with no element in the diagram gives nothing.
  assert.deepEqual(messages("[reliabilty] < 1", "Satellite"), []);
});

test("a metamodel's rules are not applied to its types, which have no values, only read (#678)", () => {
  const number = (name: string, value = "") => ({ id: name, name, type: "number", value });
  const graph: RelatedGraph = {
    elements: [
      { id: "event", name: "Event", type: "Object", attributes: [number("probability")] },
      { id: "basic", name: "Basic event", type: "Object", attributes: [number("rate", "0")] },
    ],
    relationships: [],
    typeParents: new Map([["basic", new Set(["event"])]]),
  };
  const nodes = graph.elements.map((element) => ({ id: element.id, type: "partdef", data: { label: element.name, type: element.type } }));
  const messages = (expression: string) =>
    modelRuleIssues(
      [{ id: "r", name: "Has its numbers", enabled: true, targetType: "node:basic", expression, outcome: { kind: "issue", severity: "warning" } } as ModelRule],
      nodes,
      [],
      graph,
      { projectType: "metamodel" },
    ).map((issue) => issue.message);
  // It would hold for the type: the rate is 0 and nothing is an input.
  assert.deepEqual(messages('[rate] = 0 and none of incoming "has input"'), []);
  // An attribute the type inherits is there for its elements.
  assert.deepEqual(messages("[probability] is not set"), []);
  // One that no element will have is a mistake in the rule.
  const [misspelt] = messages("[probabilty] > 1");
  assert.match(misspelt, /^Has its numbers: .*probabilty.*no Basic event has.*probability/);
});
