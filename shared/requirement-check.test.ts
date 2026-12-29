import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { printExpression } from "./expression";
import { RelatedCalculator, storedFormulaValue, withCalculatedValues, type GraphAttribute, type GraphRelationship, type RelatedGraph } from "./related-formula";
import { formulaLoopIssues } from "./model-validation";
import { changedTypeAttributes, followTypeAttributeChanges } from "./type-attributes";
import { unfoldGraph } from "./value-lists";
import { CASES, type Case, type Value } from "./requirement-check.cases";
import { evaluateCheck, readCheck, type CheckRelationship } from "./requirement-check";
import { describeCheck, invalidCheckIssues, requirementCheckIssues } from "./requirement-check-issues";

const attributeOf = (name: string, given: Value): GraphAttribute => {
  const [value, unit] = Array.isArray(given) ? given : [given, undefined];
  const base = { id: `a-${name}`, name, ...(unit ? { unit } : {}) };
  if (typeof value === "number") return { ...base, type: "number", value: String(value) };
  if (typeof value === "boolean") return { ...base, type: "boolean", value: String(value) };
  if (value.startsWith("=")) return { ...base, type: value.includes(" of ") ? "related" : "derived", formula: value.slice(1) };
  if (value.startsWith("~")) return { ...base, type: "stock", formula: value.slice(1) };
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return { ...base, type: "date", value };
  return { ...base, type: value === "" || value.startsWith("about") ? "number" : "string", value };
};
const attributesOf = (values: Record<string, Value> = {}) => Object.entries(values).map(([name, value]) => attributeOf(name, value));

/** The graph of a case; the requirement is "R" and its check the attribute "check". */
function graphOf(given: Omit<Case, "id" | "group" | "title" | "then">) {
  const names = Object.keys(given.elements);
  const lines = (given.satisfiedBy ?? names).map((name): GraphRelationship => ({
    id: `R-${name}`,
    key: `R-${name}`,
    source: "R",
    target: name,
    name: "satisfied by",
    attributes: attributesOf(given.onLine?.[name]),
  }));
  return {
    elements: [
      {
        id: "R",
        name: "Requirement",
        type: "System requirement",
        attributes: [...attributesOf(given.requirement), { id: "check", name: "check", type: "check", formula: given.check, ...(given.follows ? { checks: given.follows } : {}) }],
      },
      ...names.map((name) => ({ id: name, name, type: "Part", attributes: attributesOf(given.elements[name]) })),
    ],
    relationships: [
      ...lines,
      ...(given.also ?? []).map(([source, name, target]): GraphRelationship => ({ id: `${source}-${name}-${target}`, key: `${source}-${name}-${target}`, source, target, name })),
    ],
    spaces: given.span ? [{ id: "s", name: "Space", members: names, time: { span: given.span, step: 1, unit: "h" as const } }] : [],
  };
}

function play(given: Omit<Case, "id" | "group" | "title" | "then">) {
  const calculator = new RelatedCalculator(graphOf(given));
  const requirement = calculator.element("R")!;
  const result = evaluateCheck(calculator, requirement, requirement.attributes.find((attribute) => attribute.id === "check")!);
  return { result, calculator };
}

const names = (found: Array<{ element: { name: string } }>) => found.map(({ element }) => element.name).sort();

describe("the check on a requirement (#299)", () => {
  for (const { id, title, then, ...given } of CASES) {
    if (!given.check) continue;
    it(`${id} ${title}`, () => {
      const { result, calculator } = play(given);
      assert.equal(result.state, then.outcome, JSON.stringify({ problems: result.problems, together: result.together, undecided: result.undecided.map((one) => one.because) }));
      if (then.failing) assert.deepEqual(names(result.failing), [...then.failing].sort());
      if (then.undecided) assert.deepEqual(names(result.undecided), [...then.undecided].sort());
      if (then.leftOut) assert.deepEqual(result.leftOut.map((element) => element.name).sort(), [...then.leftOut].sort());
      if (then.outcome === "passed") assert.deepEqual(result.failing, []);
      const value = calculator.calculatedValues("R").get("check");
      assert.equal(value, then.outcome === "passed" || then.outcome === "failed" ? then.outcome : "undecided");
    });
  }
});

/** What the library's metamodel gives its system requirements. */
const LIBRARY = JSON.parse(readFileSync(new URL("../server/templates/library/requirements.json", import.meta.url), "utf8")) as {
  referencedMetamodels: Array<{ views: Array<{ nodes: Array<{ data: { label: string; attributes: GraphAttribute[] } }> }> }>;
};
const requirementAttributes = LIBRARY.referencedMetamodels[0].views.flatMap((view) => view.nodes).find((node) => node.data.label === "System requirement")!.data.attributes;

describe("the status that follows a check (#343)", () => {
  for (const { id, title, then, ...given } of CASES) {
    if (!then.status) continue;
    it(`${id} ${title}`, () => {
      const graph = graphOf(given);
      graph.elements[0].attributes = requirementAttributes.map((attribute) => (attribute.name === "check" ? { ...attribute, formula: given.check } : attribute));
      (given.verifications ?? []).forEach((result, index) => {
        graph.elements.push({ id: `V${index}`, name: `Test ${index}`, type: "Verification", attributes: attributesOf({ result }) });
        graph.relationships.push({ id: `R-V${index}`, source: "R", target: `V${index}`, name: "verified by" });
      });
      const status = requirementAttributes.find((attribute) => attribute.name === "status")!.id;
      assert.equal(new RelatedCalculator(graph).calculatedValues("R").get(status), then.status);
    });
  }
});

const satisfied = (source: string, target: string, more: Partial<GraphRelationship> = {}): GraphRelationship => ({
  id: `${source}-${target}`,
  key: `${source}-${target}`,
  source,
  target,
  name: "satisfied by",
  ...more,
});
const requirement = (id: string, formula: string, more: GraphAttribute[] = [], checks?: CheckRelationship) => ({
  id,
  name: id,
  type: "Requirement",
  attributes: [...more, { id: "check", name: "check", type: "check", formula, ...(checks ? { checks } : {}) }],
});
const part = (name: string, values: Record<string, Value>) => ({ id: name, name, type: "Part", attributes: attributesOf(values) });
const said = (graph: RelatedGraph, relationNames: string[] = []) =>
  requirementCheckIssues(graph, new RelatedCalculator(graph), graph.elements.map((element) => element.id), relationNames);
const messages = (graph: RelatedGraph) => said(graph).map((issue) => issue.message);

describe("what Validate says of a check", () => {
  it("names the requirement, the limit and the value of each element that breaks it, and marks them", () => {
    const graph = {
      elements: [requirement("Passage", "[spacing] <= own [limit]", attributesOf({ limit: [500, "m"] })), part("East", { spacing: [322, "m"] }), part("West", { spacing: [565, "m"] })],
      relationships: [satisfied("Passage", "East"), satisfied("Passage", "West")],
    };
    assert.deepEqual(said(graph), [
      {
        type: "node",
        id: "Passage",
        message: '"Passage" is not met: its check [spacing] <= own [limit] is broken by West ([spacing] = 565 m, own [limit] = 500 m).',
        relatedNodeIds: ["Passage", "West"],
      },
    ]);
  });

  it("gives the total the unit of what it adds up (#585)", () => {
    const { result } = play({ check: 'sum([mass] of "satisfied by") <= 120', elements: { A: { mass: [100, "kg"] }, B: { mass: [30, "kg"] } } });
    assert.deepEqual(result.together, ['sum([mass] of "satisfied by") = 130 kg']);
    assert.match(describeCheck(result).text, /^Failed: broken by all of them together \(.* = 130 kg\)\.$/);
  });

  it("shows the total of a limit for all of them together, and names no single one", () => {
    const graph = {
      elements: [requirement("Weight", 'sum([mass] of "satisfied by") <= 120'), part("LED", { mass: 40 }), part("Battery", { mass: 90 })],
      relationships: [satisfied("Weight", "LED"), satisfied("Weight", "Battery")],
    };
    assert.deepEqual(messages(graph), ['"Weight" is not met: its check sum([mass] of "satisfied by") <= 120 is broken by all of them together (sum([mass] of "satisfied by") = 130).']);
  });

  it("says what a check that cannot be decided waits for", () => {
    const graph = {
      elements: [requirement("Runtime", "[runtime] >= 6"), part("Battery", { runtime: "" }), part("Spare", { runtime: "about seven" })],
      relationships: [satisfied("Runtime", "Battery"), satisfied("Runtime", "Spare")],
    };
    assert.deepEqual(messages(graph), [
      'Whether "Runtime" is met cannot be decided yet: "runtime" of Battery has no value yet; "runtime" of Spare holds "about seven", which is not a number. Its check: [runtime] >= 6',
    ]);
  });

  it("offers the name that was meant: a misspelt one, or the requirement's own", () => {
    const of = (check: string) => ({ elements: [requirement("R", check, attributesOf({ limit: 500 })), part("East", { spacing: 1 })], relationships: [satisfied("R", "East")] });
    assert.deepEqual(messages(of("[spacng] <= 500")), ['The check of "R" cannot be used: East has no attribute "spacng". Did you mean [spacing]? It reads: [spacng] <= 500']);
    assert.deepEqual(messages(of("[spacing] <= [limit]")), ['The check of "R" cannot be used: East has no attribute "limit". Did you mean own [limit], the requirement\'s? It reads: [spacing] <= [limit]']);
    assert.deepEqual(messages(of("[spacing] <= own [limt]")), ['The check of "R" cannot be used: the requirement has no attribute "limt". Did you mean own [limit]? It reads: [spacing] <= own [limt]']);
  });

  it("reports units that do not fit, also those of a unit in the check, with the factor", () => {
    const of = (check: string) => ({ elements: [requirement("R", check), part("Light", { mass: [0.5, "kg"] })], relationships: [satisfied("R", "Light")] });
    assert.deepEqual(messages(of("[mass] <= 120 g")), ['Units: the check of "R" is not decided: it compares kg and g without converting (1 kg = 1000 g). It reads: [mass] <= 120 g']);
    assert.deepEqual(messages(of("[mass] <= 1 kg")), []);
  });

  it("says nothing of a requirement nothing satisfies yet, but does of a relationship that is not there", () => {
    const of = (checks?: CheckRelationship) => ({ elements: [requirement("R", "[mass] <= 5", [], checks)], relationships: [] });
    assert.deepEqual(messages(of()), []);
    assert.deepEqual(
      said(of({ relationship: "aplies to", direction: "outgoing" }), ["applies to"]).map((issue) => issue.message),
      ['The check of "R" cannot be used: it is read on the elements of "aplies to", but no relationship is named that. Did you mean "applies to"?'],
    );
  });

  it("reports on a type only what is wrong whatever satisfies its elements", () => {
    const type = (check: string) => [{ id: "T", name: "Requirement", attributes: [{ id: "c", name: "check", type: "check", formula: check }, { id: "l", name: "limit", type: "number" }] }];
    assert.deepEqual(invalidCheckIssues(type("[anything] <= own [limit]")), []);
    assert.deepEqual(invalidCheckIssues(type("[anything] <=")).map((issue) => issue.message), [
      'The check "check" of Requirement cannot be used: The condition is incomplete: something is missing after "<=". It reads: [anything] <=',
    ]);
    assert.equal(invalidCheckIssues(type("[anything] <= own [limits]")).length, 1);
  });
});

describe("a check in a model that changes", () => {
  const graphWith = (spacing: Value, name = "spacing") => ({ elements: [requirement("R", "[spacing] <= 500"), part("East", { [name]: spacing })], relationships: [satisfied("R", "East")] });
  const value = (graph: RelatedGraph) => new RelatedCalculator(graph).calculatedValues("R").get("check");

  it("two requirements on one element are decided each for itself", () => {
    const graph = {
      elements: [requirement("Short", "[spacing] <= 500"), requirement("Light", "[mass] <= 20"), part("East", { spacing: 565, mass: 12 })],
      relationships: [satisfied("Short", "East"), satisfied("Light", "East")],
    };
    const calculator = new RelatedCalculator(graph);
    assert.equal(calculator.calculatedValues("Short").get("check"), "failed");
    assert.equal(calculator.calculatedValues("Light").get("check"), "passed");
  });

  it("an attribute renamed on the element makes the check a mistake, not passed", () => {
    assert.equal(value(graphWith(322)), "passed");
    assert.equal(value(graphWith(322, "spacing between passages")), "undecided");
    assert.match(messages(graphWith(322, "spacings"))[0], /Did you mean \[spacings\]/);
  });

  it("an element that is removed takes its verdict along", () => {
    const { elements, relationships } = graphWith(565);
    assert.equal(value({ elements, relationships }), "failed");
    assert.equal(value({ elements: elements.slice(0, 1), relationships }), "undecided");
    assert.deepEqual(messages({ elements: elements.slice(0, 1), relationships }), []);
  });

  it("a check that reads a value which depends on the check is a loop, and reported as one", () => {
    const graph = {
      elements: [requirement("R", "[spacing] <= 500"), { ...part("East", {}), attributes: [{ id: "s", name: "spacing", type: "related", formula: 'if(count(of incoming "satisfied by" where [check] = "failed") > 0, 1, 900)' }] }],
      relationships: [satisfied("R", "East")],
    };
    const calculator = new RelatedCalculator(graph);
    assert.equal(calculator.calculatedValues("R").get("check"), "");
    assert.equal(formulaLoopIssues(calculator, ["R"]).length, 1);
    assert.deepEqual(messages(graph), []);
  });

  it("a stored value is brought up to date when a model is read", () => {
    const attributes = [{ id: "check", name: "check", type: "check", formula: "[spacing] <= 500", value: "passed" }];
    const flow = {
      nodes: [
        { id: "R", type: "part", data: { label: "R", attributes } },
        { id: "East", type: "part", data: { label: "East", attributes: attributesOf({ spacing: 565 }) } },
      ],
      edges: [{ id: "e", source: "R", target: "East", data: { label: "satisfied by" } }],
    };
    const [{ nodes }] = withCalculatedValues([flow]);
    assert.equal((nodes[0].data as { attributes: GraphAttribute[] }).attributes[0].value, "failed");
    assert.equal(storedFormulaValue("failed", "check"), "failed");
  });
});

describe("a check defined on the requirement's type", () => {
  const type = (formula: string, checks?: CheckRelationship) => ({ attributes: [{ id: "c", name: "check", type: "check", formula, ...(checks ? { checks } : {}) }] });
  const copy = (formula: string) => [{ id: "c1", name: "check", type: "check", formula, inheritedFrom: { nodeId: "mm:1:T", attrId: "c" } }];

  it("reaches the requirements that still have the type's, and leaves those with their own", () => {
    const changes = changedTypeAttributes(1, "T", type("[mass] <= 5"), type("[mass] <= 7"));
    assert.equal(followTypeAttributeChanges(copy("[mass] <= 5"), changes)?.[0].formula, "[mass] <= 7");
    assert.equal(followTypeAttributeChanges(copy("[mass] <= 3"), changes), null);
  });

  it("the relationship it follows reaches them all, also those with a check of their own", () => {
    const follows: CheckRelationship = { relationship: "applies to", direction: "outgoing" };
    const changes = changedTypeAttributes(1, "T", type(""), type("", follows));
    const [changed] = followTypeAttributeChanges(copy("[mass] <= 3"), changes)!;
    assert.deepEqual(changed.checks, follows);
    assert.equal(changed.formula, "[mass] <= 3");
  });
});

describe("a check and the rest of the language", () => {
  it("reads units after numbers, and prints them again", () => {
    for (const text of ["[spacing] <= 500 m", "[u] >= 0.24 W/m²K and [t] < 20 °C", "[share] <= 5 % or [a] = 2", "[level] at 6 h <= 5 m"]) {
      assert.equal(printExpression(readCheck(text)!), text);
    }
    assert.equal(printExpression(readCheck("[m]<=120kg")!), "[m] <= 120 kg");
    // Words that join conditions, an attribute's name and a text are no units.
    assert.equal(printExpression(readCheck('[5 m] = "5 m" or [x] > 3 and [y] < 2')!), '[5 m] = "5 m" or [x] > 3 and [y] < 2');
    assert.throws(() => readCheck("[mass] <= 5 6"));
  });

  it("is read for each entry of a list, and says which entry breaks it", () => {
    const lists = [{ id: "gases", name: "Gases", entries: [{ id: "h", name: "H2" }, { id: "n", name: "NH3" }] }];
    const flow: GraphAttribute = { id: "f", name: "flow", type: "number", per: "gases", values: { h: "3", n: "9" } };
    const graph = unfoldGraph({ elements: [requirement("R", "[flow] <= 5"), { ...part("Pipe", {}), attributes: [flow] }], relationships: [satisfied("R", "Pipe")] }, lists);
    assert.deepEqual(messages(graph), ['"R" is not met: its check [flow] <= 5 is broken by Pipe ([flow] = 9 for NH3).']);
  });

  it("over a time span, says when it is first broken, also of all together", () => {
    const tank = (name: string) => ({ ...part(name, {}), attributes: [{ id: "l", name: "level", type: "stock", formula: "starts at 0 changes by 5 per h" }] });
    const graph = {
      elements: [requirement("Each", "[level] <= 40"), requirement("All", 'sum([level] of "satisfied by") <= 40'), tank("A"), tank("B")],
      relationships: ["Each", "All"].flatMap((id) => [satisfied(id, "A"), satisfied(id, "B")]),
      spaces: [{ id: "s", name: "Space", members: ["A", "B"], time: { span: 10, step: 1, unit: "h" as const } }],
    };
    const [each, all] = messages({ ...graph, elements: graph.elements });
    assert.match(each, /broken by A \(\[level\] = 50\); B \(\[level\] = 50\)/);
    assert.match(all, /all of them together/);
    const falling = { ...graph, elements: [requirement("Each", "[level] <= 40"), { ...tank("A"), attributes: [{ id: "l", name: "level", type: "stock", formula: "starts at 50 changes by 0 - 5 per h" }] }], relationships: [satisfied("Each", "A")] };
    assert.match(messages(falling)[0], /broken by A \(\[level\] = 50 at 0 h\)/);
  });

  it("names the elements that break an all of, and those a total leaves out", () => {
    const { result } = play({ check: 'all of "satisfied by" have [mass] <= 5', elements: { A: { mass: 4 }, B: { mass: 6 }, C: { colour: "red" } } });
    assert.equal(result.state, "failed");
    assert.deepEqual(result.together, ["B: [mass] = 6"]);
    assert.deepEqual(result.leftOut.map((element) => element.name), ["C"]);
  });

  it("a text or a Yes/No of a wrong element is shown as the person entered it", () => {
    const { result } = play({ check: "[waterproof]", elements: { Plug: { waterproof: false } } });
    assert.deepEqual(result.failing[0].because, ["[waterproof] = No"]);
  });
});
