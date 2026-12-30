import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { importProjectFile } from "./services/project-import";
import { validateProject, validateView } from "./services/model-validation";
import { storage } from "./storage";
import { withTestDatabase } from "./testing/test-db";

/*
 * Mistakes that used to pass without a word: a rule for a relationship
 * (#400), an unknown attribute kind (#196), an entered attribute in place of
 * an inherited calculation (#255) and an element that stands for many added
 * up once (#316); and a subtype's formula that reads what it inherits, which
 * was wrongly reported (#358).
 */

const number = (id: string, value = "") => ({ id, name: id, type: "number", unit: "", value });
const derived = (id: string, formula: string, type = "derived") => ({ id, name: id, type, unit: "", value: "", formula });
const type = (id: string, attributes: unknown[], typeId?: string) => ({
  id,
  type: "partdef",
  position: { x: 0, y: 0 },
  data: { label: id, attributes, ...(typeId ? { typeId } : {}) },
});
const element = (id: string, typeId: string, attributes: unknown[]) => ({
  id: `m-${id}`,
  type: "part",
  position: { x: 0, y: 0 },
  data: { label: id, type: typeId, typeId: `mm:2:${typeId}`, attributes },
});
const edge = (id: string, source: string, target: string, label: string, edgeType: string, attributes?: unknown[]) => ({
  id,
  source,
  target,
  edgeType,
  data: { label, ...(attributes ? { attributes } : {}) },
});
const rule = (id: string, targetType: string, expression: string) => ({
  id,
  name: id,
  enabled: true,
  targetType,
  expression,
  outcome: { kind: "issue", severity: "warning", message: "look at it" },
});

const file = (loopFormula: string, rackAttributes = [number("power", "100")]) => ({
  export: { version: 1 },
  project: { id: 1, name: "Data centre", projectType: "instance", referencedMetamodels: [2] },
  views: [
    {
      id: 11,
      name: "Cooling",
      nodes: [
        element("Module", "Module", []),
        element("Booster rack", "Rack", rackAttributes),
        element("Loop", "Loop", [derived("heat", loopFormula, "related"), { id: "k", name: "range", type: "range", value: "1..2" }]),
        element("Pump", "Plant", [number("removal", "99")]),
      ],
      edges: [
        edge("e1", "m-Module", "m-Booster rack", "consists of", "composition", [number("quantity", "116")]),
        edge("e2", "m-Loop", "m-Booster rack", "cools", "association"),
      ],
    },
  ],
  referencedMetamodels: [
    {
      project: { id: 2, name: "Types", projectType: "metamodel" },
      views: [
        {
          id: 21,
          name: "Types",
          nodes: [
            type("Module", []),
            type("Rack", [{ id: "code", name: "code", type: "text", value: "", unique: true }, number("power")]),
            type("Loop", []),
            type("Discharger", [number("in"), derived("removal", "[in] * 2")]),
            type("Plant", [number("removal"), derived("double in", "[in] * 2")], "Discharger"),
          ],
          edges: [
            edge("t1", "Module", "Rack", "consists of", "composition"),
            edge("t2", "Loop", "Rack", "cools", "association"),
          ],
          modelRules: [
            rule("cooled late", "cools", "[power] > 1"),
            rule("misspelt", "Rackk", "[power] > 1"),
            rule("named by its id", "Rack", "[power] > 50"),
            rule("by id", "node:Rack", "[power] > 100000"),
            rule("no elements yet", "Discharger", "[in] > 100000"),
          ],
        },
      ],
    },
  ],
});

describe("mistakes Validate names", () => {
  withTestDatabase();
  let userId = 0;
  const load = async (formula: string, rack?: Parameters<typeof file>[1]) => {
    const { projects, firstViewIds } = await importProjectFile(file(formula, rack), { userId });
    return { model: projects.get(1)!, types: projects.get(2)!, viewId: firstViewIds.get(1)! };
  };
  let plain: Awaited<ReturnType<typeof load>>;
  let messages: string[];
  before(async () => {
    userId = (await storage.getOrCreateUser("mistakes@example.com"))!.id;
    plain = await load('sum([power] of "cools")');
    messages = (await validateProject(plain.model.id))!.map((issue) => issue.message);
  });
  const about = (text: string, from = messages) => from.filter((message) => message.includes(text));

  test("a rule for a relationship, or for no type at all, says that it checks nothing", () => {
    assert.match(about('"cooled late"')[0], /is for "cools", which is a relationship: it checks nothing/);
    assert.match(about('"misspelt"')[0], /is no type of the metamodel \(did you mean "Rack"\?\)/);
    // Given by its bare id, a target reaches the model's elements.
    assert.equal(about("named by its id: Booster rack").length, 1);
    assert.deepEqual(messages.filter((message) => /^Rule /.test(message) && !/cooled late|misspelt/.test(message)), []);
  });

  test("the diagram's own Validate says the same", async () => {
    const own = (await validateView(plain.viewId))!.map((issue) => issue.message);
    for (const text of ['"cooled late"', '"range" of Loop', '"heat" of Loop']) assert.equal(about(text, own).length, 1, text);
  });

  test("an unknown kind is named with the kinds there are; text is Text", async () => {
    assert.match(about('"range" of Loop')[0], /unknown kind "range".*Choose one of Text, Number, /);
    const [view] = await storage.getViews(plain.types.id);
    const flow = (await storage.getFlow(view.id))!;
    const rack = flow.nodes.find((node) => (node.data as { label?: string }).label === "Rack")!;
    assert.equal((rack.data as { attributes: Array<{ type: string }> }).attributes[0].type, "string");
    assert.deepEqual(about("unknown kind", (await validateProject(plain.types.id))!.map((issue) => issue.message)), []);
  });

  test("an element standing for 116 that is added up once is named", async () => {
    assert.match(about('"heat" of Loop')[0], /Booster rack stands for ×116 in its whole, and is added up once/);
    // Its power says it is for all of them already.
    const total = await load('sum([total] of "cools")', [number("power", "100"), number("count", "116"), derived("total", "[power] * [count]")] as never);
    const issues = (await validateProject(total.model.id))!.map((issue) => issue.message);
    assert.deepEqual(about("stands for", issues), []);
    // Counted, it is named no more.
    const counted = await load('sum([power] * instances of "cools")');
    assert.deepEqual(about('"heat"', (await validateProject(counted.model.id))!.map((issue) => issue.message)), []);
    // The largest is the same however many there are.
    const largest = await load('max([power] of "cools")');
    assert.deepEqual(about("stands for", (await validateProject(largest.model.id))!.map((issue) => issue.message)), []);
  });

  test("on the types, a part of itself or of several wholes is no mistake: only elements are counted", async () => {
    const parts = { export: { version: 1 }, project: { id: 1, name: "Parts", projectType: "metamodel" }, views: [{
      id: 11,
      name: "Types",
      nodes: [type("System", []), type("Component", [number("power", "1")]), type("Loop", [derived("heat", 'sum([power] * instances of "cools")', "related")])],
      edges: [
        edge("s", "System", "Component", "consists of", "composition"),
        edge("c", "Component", "Component", "consists of", "composition"),
        edge("l", "Loop", "Component", "cools", "association"),
      ],
    }] };
    const { projects, firstViewIds } = await importProjectFile(parts, { userId });
    const issues = [...(await validateProject(projects.get(1)!.id))!, ...(await validateView(firstViewIds.get(1)!))!];
    assert.deepEqual(issues.map((issue) => issue.message), []);
  });

  test("on the types: an entered attribute that hides a calculation is named, a formula reading an inherited one is fine", async () => {
    const issues = (await validateProject(plain.types.id))!.map((issue) => issue.message);
    assert.equal(about('"removal" of Plant (Number) takes the place of the one Discharger calculates', issues).length, 1);
    assert.deepEqual(about("invalid formula", issues), []);
  });
});
