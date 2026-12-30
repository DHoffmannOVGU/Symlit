import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelRule } from "./contracts";
import { RelatedCalculator, type RelatedGraph } from "./related-formula";
import { buildSheetTable, sheetSchema } from "./sheets";
import { relationshipNameCheck, ruleRelationshipIssues } from "./unknown-relationships";

// #622: a rule or a sheet's column that names a relationship nothing here has finds nothing, and says so.

const element = (id: string, power?: string) => ({
  id,
  name: id,
  type: "Object",
  attributes: power ? [{ id: `${id}-p`, name: "Power", type: "number", value: power }] : [],
});
const graphWith = (...names: string[]): RelatedGraph => ({
  elements: [element("Network"), element("Street A", "1020"), element("Street B", "1020")],
  relationships: names.map((name, index) => ({ id: `r${index}`, source: "Network", target: index % 2 ? "Street B" : "Street A", name })),
});
const rule = (expression: string, more: Partial<ModelRule> = {}): ModelRule =>
  ({ id: "r", name: "Total power", enabled: true, targetType: "all", expression, outcome: { kind: "issue", severity: "warning" }, ...more }) as ModelRule;
const total = rule('sum([Power] of "consists of") > 2000');
const messages = (rules: ModelRule[], graph: RelatedGraph, relationNames?: string[]) =>
  ruleRelationshipIssues(rules, graph, graph.elements.map(({ id }) => id), relationNames).map(({ message }) => message);

test("a rule that names a relationship nothing has is an issue, with the way there is", () => {
  assert.deepEqual(messages([total], graphWith("", "")), [
    'Rule "Total power" finds nothing where it looks: no relationship is named "consists of" (the relationships here have no label: of all outgoing takes them all). Check the name in the rule.',
  ]);
  assert.match(messages([total], graphWith())[0], /\(there are no relationships here yet\)/);
  assert.match(messages([total], graphWith("consist of", ""))[0], /\(did you mean "consist of"\?\)/);
  assert.match(messages([rule('none of incoming "feeds"')], graphWith("powers", ""))[0], /\(1 of the 2 relationships here have no label: of all incoming takes them too\)/);
});

test("the way it names works", () => {
  const graph = graphWith("", "");
  graph.elements[0].attributes.push({ id: "t", name: "total", type: "related", value: "", formula: "sum([Power] of all outgoing)" } as never);
  assert.equal(new RelatedCalculator(graph).value("Network", "t"), 2040);
});

test("a relationship that is drawn, or that a metamodel defines, is fine; so is a rule that is off or not about these elements", () => {
  assert.deepEqual(messages([total], graphWith("Consists of ")), []);
  assert.deepEqual(messages([total], graphWith(), ["consists of"]), []);
  assert.deepEqual(messages([rule(total.expression!, { enabled: false }), rule("[Power] > 5"), rule('any of "rel:abc" exists')], graphWith("")), []);
  assert.deepEqual(ruleRelationshipIssues([total], graphWith(""), []), []);
});

test("a sheet's column says it too", () => {
  const sheet = sheetSchema.parse({ id: "sheet", name: "S", levels: [{ type: "Object", columns: [{ header: "Object", value: "name" }, { header: "Leads to", value: 'list([name] of "leads to")' }] }] });
  const problems = (graph: RelatedGraph, relationNames?: string[]) => buildSheetTable(sheet, graph, { relationNames }).problems;
  assert.deepEqual(problems(graphWith("", "")), ['Column "Leads to": no relationship is named "leads to" (the relationships here have no label: of all outgoing takes them all).']);
  assert.deepEqual(problems(graphWith("leads to")), []);
  assert.deepEqual(problems(graphWith(""), ["leads to"]), []);
});

test("a stored reference to a relationship is not read as a name", () => {
  assert.equal(relationshipNameCheck(graphWith(""))({ relationship: "rel:abc" }), null);
  assert.equal(relationshipNameCheck(graphWith(""))({ relationship: null }), null);
});

test("looking for what was meant stays within a limit, however many names are unknown", () => {
  const letters = "abcdefghijklmnopqrst".repeat(3);
  const relationships = Array.from({ length: 5_000 }, (_, index) => ({ id: `r${index}`, source: "a", target: "b", name: `${letters}${index}` }));
  const check = relationshipNameCheck({ relationships } as unknown as Parameters<typeof relationshipNameCheck>[0]);
  assert.match(check({ relationship: `${letters}x` })!, /did you mean/);
  const started = performance.now();
  for (let index = 0; index < 1_000; index += 1) assert.match(check({ relationship: `zzz${index}${letters}` })!, /^no relationship is named/);
  assert.ok(performance.now() - started < 5_000);
});
