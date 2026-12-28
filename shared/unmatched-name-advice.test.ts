import assert from "node:assert/strict";
import test from "node:test";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type RelatedGraph } from "./related-formula";
import { unmatchedNameIssues } from "./unmatched-name-advice";

/* An aggregate that looks for an element by a name that no element has gives 0 without a word (#596). */

const element = (id: string, name: string, attributes: object[] = []): GraphElement => ({ id, name, type: "Thing", attributes: attributes as GraphAttribute[] });
const gives = (value: string) => [{ id: "g", name: "gives", type: "number", value }];

/** A crew that does activities, and what it gives off in the one it is doing. */
function issues(crew: object[], options: { over?: boolean } = {}) {
  const graph: RelatedGraph = {
    elements: [element("crew", "Crew", crew), element("work", "Work and leisure", gives("2")), element("sleep", "Sleep", gives("1")), element("spare", "Exercise", gives("5"))],
    relationships: ["work", "sleep"].map((target) => ({ id: target, source: "crew", target, name: "does" })),
    ...(options.over ? { spaces: [{ id: "s", name: "Cabin", members: ["crew"], time: { span: 24, step: 1, unit: "h" as const } }] } : {}),
  };
  return unmatchedNameIssues(graph, new RelatedCalculator(graph), ["crew"]);
}
const doing = (value: string) => ({ id: "d", name: "doing", type: "text", value });
const sum = (formula = 'sum([gives] of "does" where name = own [doing])', name = "gives off") => ({ id: name, name, type: "related", formula, value: "" });

test("a misspelt name is told, with where it comes from and the one that is probably meant", () => {
  const found = issues([doing("Work and liesure"), sum()]);
  assert.equal(found.length, 1);
  assert.equal(found[0].id, "crew");
  assert.equal(
    found[0].message,
    '"gives off" of Crew finds nothing: it looks for an element named "Work and liesure" (its [doing]), but no element of the model has that name (did you mean "Work and leisure"?). Formula: sum([gives] of "does" where name = own [doing])',
  );
  // By the attribute's id, turned round, beside another condition, and written in the formula.
  assert.match(issues([doing("Slep"), sum('count(of "does" where [gives] > 0 and own [attr:d] = name)')])[0].message, /"Slep" \(its \[doing\]\).*did you mean "Sleep"/);
  assert.match(issues([sum('sum([gives] of "does" where name = "Slep")')])[0].message, /named "Slep", but/);
});

test("a filter that can be meant to find nothing is left alone", () => {
  // There, ignoring case; an element of that name that is not related; no name yet; a name that is left out.
  for (const crew of [
    [doing("work and Leisure"), sum()],
    [doing("Exercise"), sum()],
    [doing(""), sum()],
    [doing("Slep"), sum('sum([gives] of "does" where name != own [doing])')],
    [doing("Slep"), sum('sum([gives] of "does" where not (name = own [doing]))')],
    [doing("Slep"), sum('count(of "does" where [gives] = 5)')],
  ]) assert.deepEqual(issues(crew), [], JSON.stringify(crew));
});

test("over a time span a name that holds only for some hours is told with its first moment", () => {
  const day = (name: string) => [
    { id: "t", name: "day", type: "table", value: `from ; activity\n0 ; Sleep\n8 ; ${name}\n16 ; Sleep` },
    { id: "d", name: "doing", type: "derived", value: "", formula: 'step([day], time in h, "activity")' },
    sum(),
    sum('2 * sum([gives] of "does" where name = own [doing])', "twice"),
    { id: "l", name: "given", type: "stock", value: "", formula: "starts at 0 changes by [gives off] per h" },
  ];
  assert.deepEqual(issues(day("Work and leisure"), { over: true }), []);
  const found = issues(day("Work and liesure"), { over: true });
  assert.equal(found.length, 2);
  assert.match(found[0].message, /"Work and liesure" \(its \[doing\]\) at 8 h, but no element/);
});
