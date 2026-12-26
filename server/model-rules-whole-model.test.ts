import assert from "node:assert/strict";
import { before, beforeEach, describe, test } from "node:test";
import type { ModelRule } from "@shared/schema";
import { importProjectFile } from "./services/project-import";
import { modelRuleDestinations, moveModelRule, updateModelRules } from "./services/model-rule-store";
import { validateProject, validateView } from "./services/model-validation";
import { getTimeline, restoreTimeline } from "./services/timeline";
import { storage } from "./storage";
import { withTestDatabase } from "./testing/test-db";

/*
 * A rule written in a model applies to all its diagrams, and can be moved to
 * a metamodel, where it applies to every model that uses it (#530).
 */

const number = (id: string, value = "") => ({ id, name: id, type: "number", unit: "", value });
const type = (id: string, attributes: unknown[]) => ({ id, type: "partdef", position: { x: 0, y: 0 }, data: { label: id, attributes } });
const element = (id: string, typeId: string, attributes: unknown[]) => ({
  id,
  type: "part",
  position: { x: 0, y: 0 },
  data: { label: id, type: typeId, typeId: `mm:2:${typeId}`, attributes },
});
const edge = (id: string, source: string, target: string) => ({ id, source, target, edgeType: "association", data: { label: "has" } });
const rule = (id: string, targetType: string, expression: string, name = id): ModelRule => ({
  id,
  name,
  enabled: true,
  targetType,
  expression,
  outcome: { kind: "issue", severity: "warning", message: name },
});

const model = {
  export: { version: 1 },
  project: { id: 1, name: "Fleet", projectType: "instance", referencedMetamodels: [2] },
  views: [
    { id: 11, name: "North", nodes: [element("D1", "Drone", [number("range", "10")]), element("B1", "Battery", [number("capacity", "5")])], edges: [edge("h1", "D1", "B1")] },
    { id: 12, name: "South", nodes: [element("D2", "Drone", [number("range", "12"), number("paint", "3")])], edges: [] },
  ],
  referencedMetamodels: [
    {
      project: { id: 2, name: "Drones", projectType: "metamodel" },
      views: [
        { id: 21, name: "Overview", nodes: [type("Pilot", [])], edges: [] },
        { id: 22, name: "Types", nodes: [type("Drone", [number("range")]), type("Battery", [number("capacity")])], edges: [edge("t1", "Drone", "Battery")] },
      ],
    },
  ],
};

describe("rules of a whole model", () => {
  withTestDatabase();
  let userId = 0;
  let projectId = 0;
  let metamodelId = 0;
  let north = 0;
  let south = 0;
  let typeRef: (label: string) => string;
  let relationId = "";
  before(async () => {
    userId = (await storage.getOrCreateUser("rules@example.com"))!.id;
  });
  beforeEach(async () => {
    const { projects } = await importProjectFile(model, { userId });
    projectId = projects.get(1)!.id;
    metamodelId = projects.get(2)!.id;
    [north, south] = (await storage.getViews(projectId)).map((view) => view.id);
    const types = await storage.getFlow((await storage.getViews(metamodelId))[1].id);
    typeRef = (label) => `mm:${metamodelId}:${types.nodes.find((node) => (node.data as { label: string }).label === label)!.id}`;
    relationId = types.edges[0].id;
  });

  const rulesOf = async (id: number) => (await storage.getViews(id)).map((view) => (view.modelRules ?? []).map((stored) => stored.name));
  const messages = async (viewId: number, text: string) => (await validateView(viewId))!.map((issue) => issue.message).filter((message) => message.includes(text));

  test("a rule written in one diagram is checked in all, also one saved before", async () => {
    await storage.updateView(north, { modelRules: [rule("short", typeRef("Drone"), "[range] < 15")] });
    assert.equal((await messages(north, "short")).length, 1);
    assert.match((await messages(south, "short"))[0], /Model rule · short: D2/);
    const whole = (await validateProject(projectId))!.filter((issue) => issue.message.includes("short"));
    assert.equal(whole.length, 2);
  });

  test("a rule copied into several diagrams counts once; changing or deleting it changes all copies", async () => {
    const copied = (id: string) => rule(id, typeRef("Drone"), "[range] < 15", "short");
    await storage.updateView(north, { modelRules: [copied("a")] });
    await storage.updateView(south, { modelRules: [copied("b"), rule("a", "all", "[range] > 11", "other")] });
    assert.equal((await messages(south, "short")).length, 1);
    // "a" is two different rules: both are there, each with an id of its own.
    const rules = await updateModelRules(projectId, { rules: [{ ...copied("a"), expression: "[range] < 5" }], removed: [] });
    assert.deepEqual(rules.map(({ name, expression }) => [name, expression]), [["short", "[range] < 5"], ["other", "[range] > 11"]]);
    assert.equal(new Set(rules.map(({ id }) => id)).size, 2);
    assert.deepEqual(await rulesOf(projectId), [["short"], ["other"]]);
    await updateModelRules(projectId, { rules: [], removed: [rules[1].id] });
    assert.deepEqual(await rulesOf(projectId), [["short"], []]);
  });

  test("a new rule goes with the open diagram, and rules that are not named stay", async () => {
    await storage.updateView(north, { modelRules: [rule("kept", "all", "")] });
    await updateModelRules(projectId, { viewId: south, rules: [rule("new", "all", "")], removed: ["never there"] });
    assert.deepEqual(await rulesOf(projectId), [["kept"], ["new"]]);
    await assert.rejects(updateModelRules(metamodelId, { rules: [rule("x", "all", "")], removed: [] }), /Only a model/);
  });

  test("deleting a diagram keeps the model's rules, and bringing it back does not double them", async () => {
    await storage.updateView(north, { modelRules: [rule("short", typeRef("Drone"), "[range] < 15")] });
    const last = (await getTimeline(projectId)).steps.at(-1)?.id ?? 0;
    await storage.deleteView(north);
    assert.deepEqual(await rulesOf(projectId), [["short"]]);
    await updateModelRules(projectId, { rules: [rule("short", typeRef("Drone"), "[range] < 5")], removed: [] });
    await restoreTimeline(projectId, last);
    assert.deepEqual((await rulesOf(projectId)).flat(), ["short"]);
  });

  test("the last diagram takes the rules with it, and brings them back", async () => {
    await storage.deleteView(south);
    await storage.updateView(north, { modelRules: [rule("short", typeRef("Drone"), "[range] < 15")] });
    const last = (await getTimeline(projectId)).steps.at(-1)!.id;
    await storage.deleteView(north);
    assert.deepEqual(await rulesOf(projectId), []);
    await restoreTimeline(projectId, last);
    assert.deepEqual(await rulesOf(projectId), [["short"]]);
  });

  test("restoring a point before a diagram was made keeps the rules written in it", async () => {
    const extra = await storage.createView({ projectId, name: "Late" });
    await storage.updateView(extra.id, { modelRules: [rule("late", "all", "")] });
    await restoreTimeline(projectId, 0);
    assert.equal(await storage.getView(extra.id), undefined);
    assert.deepEqual(await rulesOf(projectId), [["late"], []]);
  });

  test("a restore that replaces every diagram keeps the model's rules, and so does undoing it", async () => {
    await storage.updateView(north, { modelRules: [rule("short", typeRef("Drone"), "[range] < 15")] });
    const later = await storage.createView({ projectId, name: "Later" });
    await storage.deleteView(north);
    await storage.deleteView(south);
    assert.deepEqual(await rulesOf(projectId), [["short"]]);
    const end = (await getTimeline(projectId)).steps.at(-1)!.id;

    await restoreTimeline(projectId, 0);
    assert.equal(await storage.getView(later.id), undefined);
    assert.deepEqual((await rulesOf(projectId)).flat(), ["short"]);
    await restoreTimeline(projectId, end);
    assert.deepEqual((await storage.getViews(projectId)).map((view) => view.id), [later.id]);
    assert.deepEqual(await rulesOf(projectId), [["short"]]);
  });

  test("a moved rule goes with its type's diagram and is checked in the other models", async () => {
    const other = await storage.createProject({ userId, name: "Second fleet", projectType: "instance", referencedMetamodels: [metamodelId] } as never);
    const otherView = await storage.createView({ projectId: other.id, name: "All" });
    await storage.syncFlow(
      otherView.id,
      [{ id: `other-${projectId}`, type: "part", position: { x: 0, y: 0 }, data: { label: "D9", type: "Drone", typeId: typeRef("Drone"), attributes: [number("range", "1")] } }],
      [],
    );
    const text = `[attr:range] < 15 and none of "rel:${relationId}" where type = "type:${typeRef("Battery")}"`;
    await storage.updateView(south, { modelRules: [rule("lonely", typeRef("Drone"), text)] });
    const before = await messages(south, "lonely");
    assert.equal(before.length, 1);

    assert.deepEqual(await modelRuleDestinations(projectId, "lonely"), [{ id: metamodelId, name: "Drones", otherModels: ["Second fleet"] }]);
    await moveModelRule(projectId, "lonely", metamodelId);

    assert.deepEqual(await rulesOf(projectId), [[], []]);
    assert.deepEqual(await rulesOf(metamodelId), [[], ["lonely"]]);
    const stored = (await storage.getViews(metamodelId))[1].modelRules![0];
    const local = (label: string) => `node:${typeRef(label).split(":").slice(2).join(":")}`;
    assert.equal(stored.targetType, local("Drone"));
    assert.equal(stored.expression, `[attr:range] < 15 and none of "rel:${relationId}" where type = "type:${local("Battery")}"`);
    // The same finding as before, now from the metamodel; D1 has a battery.
    assert.deepEqual(await messages(south, "lonely"), before.map((message) => message.replace("Model rule", "Metamodel rule")));
    assert.deepEqual(await messages(north, "lonely"), []);
    assert.match((await messages(otherView.id, "lonely"))[0], /Metamodel rule · lonely: D9/);
  });

  test("a rule that reads what only this model has cannot be moved, and says why", async () => {
    const element = (await storage.getFlow(south)).nodes[0].id;
    await storage.updateView(south, {
      modelRules: [
        rule("paint", typeRef("Drone"), "[attr:paint] > 1"),
        rule("one", `node:${element}`, "[range] > 1"),
        rule("carries", typeRef("Drone"), 'none of "carries"'),
      ],
    });
    const problem = async (id: string) => (await modelRuleDestinations(projectId, id))[0].problem;
    assert.match((await problem("paint"))!, /reads \[paint\], which no type in Drones has/);
    assert.match((await problem("one"))!, /type the rule is for is not in Drones/);
    assert.match((await problem("carries"))!, /relationship “carries”/);
    await assert.rejects(moveModelRule(projectId, "paint", metamodelId), /reads \[paint\]/);
    await assert.rejects(moveModelRule(projectId, "gone", metamodelId), /not there any more/);
    assert.deepEqual((await rulesOf(projectId)).flat(), ["paint", "one", "carries"]);
  });

  test("moving the same rule from a second model does not write it twice", async () => {
    await storage.updateView(north, { modelRules: [rule("short", typeRef("Drone"), "[range] < 15")] });
    await moveModelRule(projectId, "short", metamodelId);
    await storage.updateView(north, { modelRules: [rule("again", typeRef("Drone"), "[range] < 15", "short")] });
    await moveModelRule(projectId, "again", metamodelId);
    assert.deepEqual((await rulesOf(metamodelId)).flat(), ["short"]);
    assert.deepEqual((await rulesOf(projectId)).flat(), []);
  });
});
