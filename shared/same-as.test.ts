import assert from "node:assert/strict";
import test from "node:test";
import type { ModelRule } from "./contracts";
import { modelRuleIssues } from "./model-rules";
import { validateInstanceModel } from "./model-validation";
import { linkRelationships, type GraphAttribute, type RelatedGraph } from "./related-formula";
import { fittingTypes, sameAsOf } from "./same-as";

const number = (id: string, name: string, value = ""): GraphAttribute => ({ id, name, type: "number", value });

// Two metamodels made separately: a Material here is a Substance there.
const types: Record<string, GraphAttribute[]> = {
  material: [number("m-density", "density"), number("m-cost", "cost"), number("m-hazard", "hazard class")],
  substance: [number("s-rho", "specific weight"), number("s-price", "price")],
  third: [number("t-d", "D")],
};
const sameAs = sameAsOf(
  [
    {
      edgeType: "equivalence",
      sourceTypeId: "material",
      targetTypeId: "substance",
      correspondences: [
        { sourceAttributeId: "m-density", targetAttributeId: "s-rho", match: "same" },
        { sourceAttributeId: "m-cost", targetAttributeId: "s-price", match: "similar" },
      ],
    },
    { edgeType: "equivalence", sourceTypeId: "third", targetTypeId: "substance", correspondences: [{ sourceAttributeId: "t-d", targetAttributeId: "s-rho", match: "same" }] },
    { edgeType: "association", sourceTypeId: "material", targetTypeId: "third" },
  ],
  (id) => types[id],
  new Map(),
);
const element = (id: string, typeId: string, type: string, attributes: GraphAttribute[]) => ({ id, name: id, type, typeId, attributes });
const elements = [
  element("steel", "material", "Material", [number("m-density", "density", "7850"), number("m-cost", "cost", "2"), number("m-hazard", "hazard class", "1")]),
  element("oil", "substance", "Substance", [number("s-rho", "specific weight", "900"), number("s-price", "price", "3")]),
  element("tar", "third", "Third", [number("t-d", "D", "1100")]),
];
const names = new Map([["material", "Material"], ["substance", "Substance"], ["third", "Third"]]);
const graph = (): RelatedGraph => linkRelationships({ elements, relationships: [] }, [], new Map(), names, sameAs);
const check = (expression: string, target = "node:material", only?: string) => {
  const rule = { id: "r", name: "Rule", enabled: true, targetType: target, expression, outcome: { kind: "issue", severity: "error" } } as ModelRule;
  const nodes = elements.filter(({ id }) => !only || id === only).map(({ id, name, type, typeId }) => ({ id, type: "part", data: { label: name, type, typeId } }));
  return modelRuleIssues([rule], nodes, [], graph(), { projectType: "instance" });
};
const errors = (expression: string, target?: string) =>
  check(expression, target).filter((issue) => issue.message.endsWith("matches this condition.")).map((issue) => issue.id);

test("a rule reads an element of a Same as type by the attributes that are the same (#382)", () => {
  // Also from Same as to Same as, and by the attribute's id.
  assert.deepEqual(errors("[density] < 1000"), ["oil"]);
  assert.deepEqual(errors("[density] > 1000"), ["steel", "tar"]);
  assert.deepEqual(errors("[attr:m-density] > 1000"), ["steel", "tar"]);
  assert.deepEqual(errors("[specific weight] > 1000", "node:substance"), ["steel", "tar"]);
});

test("an attribute it has none for is not reported as missing, but as not checked (#382)", () => {
  for (const expression of ["[hazard class] is not set", "[attr:m-hazard] is not set", "[hazard class] != 1", "not ([hazard class] is set)"]) {
    assert.deepEqual(errors(expression), [], expression);
    const unchecked = check(expression).filter((issue) => issue.message.includes("could not be checked"));
    assert.ok(unchecked.length > 0, expression);
    assert.ok(unchecked[0].message.includes("no attribute said to be the same"), unchecked[0].message);
  }
  // "Similar" is not the same: the price is not read as the cost.
  assert.deepEqual(errors("[cost] > 1"), ["steel"]);
  assert.equal(
    check("[hazard class] = 1", "node:material", "oil").map((issue) => issue.message).join("\n"),
    'Model rule · Rule: could not be checked for oil: it reads "hazard class" of oil (Substance has no attribute said to be the same).',
  );
  // What decides the rule without it, does.
  assert.deepEqual(errors("[density] < 1000 or [hazard class] = 9"), ["oil"]);
});

test("a relationship is open to elements of a Same as type, and not asked of them (#381)", () => {
  const parents = new Map<string, Set<string>>();
  const relations = [{ id: "stored", edgeType: "association", label: "stored in", multiplicity: "* : 1..1", sourceTypeId: "material", targetTypeId: "tank" }];
  const fitMap = fittingTypes([...relations, { edgeType: "equivalence", sourceTypeId: "material", targetTypeId: "substance" }], parents);
  const typeNodes = ["material", "substance", "tank"].map((id) => ({ id, label: id, attributes: [] }));
  const part = (id: string, typeId: string) => ({ id, type: "part", data: { label: id, typeId, attributes: [] } });
  const edge = (id: string, source: string, target: string) => ({ id, source, target, edgeType: "association", data: { label: "stored in" } });
  const issues = (sources: string[], fit = true) =>
    validateInstanceModel(
      { nodes: [part("oil", "substance"), part("T1", "tank"), part("T2", "tank")], edges: sources.map((tank) => edge(tank, "oil", tank)) },
      { typeNodes, relationEdges: relations, parentMap: parents, ...(fit ? { fitMap } : {}) } as Parameters<typeof validateInstanceModel>[1],
    ).map((issue) => issue.message);
  assert.deepEqual(issues([]), []);
  assert.deepEqual(issues(["T1"]), []);
  assert.equal(issues(["T1"], false).length, 1, "without the Same as, it is not a relationship of the metamodel");
  assert.equal(issues(["T1", "T2"]).length, 1, "once drawn, its multiplicity counts");
});

test("a drawn relationship is linked to the Same as type's only when its own type has none (#381)", () => {
  const relation = (id: string, sourceTypeId: string) => ({ id, name: "stored in", kind: "association", edgeType: "association", label: "stored in", sourceTypeId, targetTypeId: "tank" });
  const linked = (relations: ReturnType<typeof relation>[]) =>
    linkRelationships(
      { elements: [...elements, element("T1", "tank", "Tank", [])], relationships: [{ id: "e", source: "oil", target: "T1", name: "stored in", kind: "association" }] },
      relations as unknown as Parameters<typeof linkRelationships>[1],
      new Map(),
      names,
      sameAs,
    ).relationships[0].relationId;
  assert.equal(linked([relation("a", "material")]), "a");
  assert.equal(linked([relation("a", "material"), relation("b", "substance")]), "b");
});

/** The elements a rule for Material holds for, and what Validate says it could not check. */
const checkedBy = (expression: string, elements: ReturnType<typeof element>[], graph: RelatedGraph) => {
  const rule = { id: "r", name: "Rule", enabled: true, targetType: "node:material", expression, outcome: { kind: "issue", severity: "error" } } as ModelRule;
  const nodes = elements.map(({ id, name, type, typeId }) => ({ id, type: "part", data: { label: name, type, typeId } }));
  return modelRuleIssues([rule], nodes, [], graph, { projectType: "instance" }).map((issue) => issue.message);
};

test("a rule reads what its type inherits by name too, where its text names the attribute by id", () => {
  // Material specializes Thing, which defines the mass; a Substance has a mass of its own.
  const parents = new Map([["material", new Set(["thing"])]]);
  const withThing: Record<string, GraphAttribute[]> = { ...types, thing: [number("t-mass", "mass")], substance: [number("s-mass", "mass")] };
  const same = sameAsOf([{ edgeType: "equivalence", sourceTypeId: "material", targetTypeId: "substance" }], (id) => withThing[id], parents);
  const both = [
    element("steel", "material", "Material", [number("t-mass", "mass", "5")]),
    element("oil", "substance", "Substance", [number("s-mass", "mass", "9")]),
  ];
  const linked = linkRelationships({ elements: both, relationships: [] }, [], parents, names, same);
  const expected = ["Model rule · Rule: steel matches this condition.", "Model rule · Rule: oil matches this condition."];
  assert.deepEqual(checkedBy("[mass] > 1", both, linked), expected);
  assert.deepEqual(checkedBy("[attr:t-mass] > 1", both, linked), expected);
});

test("a Same as between other types says nothing about an element", () => {
  // Elsewhere a Crate's "weight" is the same as a Box's "load"; an oil's load is not its weight.
  const elsewhere: Record<string, GraphAttribute[]> = { ...types, crate: [number("c-weight", "weight")], box: [number("b-load", "load")] };
  const same = sameAsOf(
    [
      { edgeType: "equivalence", sourceTypeId: "material", targetTypeId: "substance" },
      { edgeType: "equivalence", sourceTypeId: "crate", targetTypeId: "box", correspondences: [{ sourceAttributeId: "c-weight", targetAttributeId: "b-load", match: "same" }] },
    ],
    (id) => elsewhere[id],
    new Map(),
  );
  const oil = [element("oil", "substance", "Substance", [number("s-load", "load", "3")])];
  const linked = linkRelationships({ elements: oil, relationships: [] }, [], new Map(), names, same);
  assert.deepEqual(checkedBy("[weight] > 1", oil, linked), [
    'Model rule · Rule: could not be checked for oil: it reads "weight" of oil (Substance has no attribute said to be the same).',
  ]);
});
