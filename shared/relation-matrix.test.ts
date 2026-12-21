import { test } from "node:test";
import assert from "node:assert/strict";
import { matrixRows, modularityGroups, orderedLoops, relationMatrix, relationshipNames, type MatrixElement, type MatrixRelationship } from "./relation-matrix";

const element = (id: string, type = "Thing", views: number[] = []): MatrixElement => ({ id, name: id, type, views });
const link = (source: string, target: string, name = "feeds"): MatrixRelationship => ({ source, target, name });

/** Two triangles joined by one relationship. */
const twoTriangles = () => ({
  elements: ["a1", "a2", "a3", "b1", "b2", "b3"].map((id) => element(id, id[0] === "a" ? "A" : "B", [id[0] === "a" ? 1 : 2])),
  relationships: [link("a1", "a2"), link("a2", "a3"), link("a3", "a1"), link("b1", "b2"), link("b2", "b3"), link("b3", "b1"), link("a1", "b1", "joins")],
});

test("elements that relate among themselves form a group", () => {
  const { elements, relationships } = twoTriangles();
  const matrix = relationMatrix(elements, relationships, { order: "clusters" });
  const clusters = matrix.groups.filter((group) => group.kind === "cluster");
  assert.equal(clusters.length, 2);
  assert.deepEqual(clusters.map((group) => group.size), [3, 3]);
  assert.deepEqual(clusters.map((group) => group.inside), [3, 3]);
  assert.equal(matrix.inside, 6);
  assert.equal(matrix.crossings.length, 1);
  assert.deepEqual(matrix.crossings[0].examples, [{ source: "a1", name: "joins", target: "b1" }]);
  // Each group lies in one diagram.
  assert.deepEqual(clusters.map((group) => group.view), [{ id: 1, shared: 3 }, { id: 2, shared: 3 }]);
  // The members of a group stand side by side.
  const names = matrix.elements.map((entry) => entry.name[0]).join("");
  assert.match(names, /^(aaabbb|bbbaaa)$/);
});

test("an element related to most of the model is a hub, and what hangs on it alone is kept apart", () => {
  const leaves = Array.from({ length: 12 }, (_, i) => element(`leaf ${i + 1}`, "Leaf"));
  const { elements, relationships } = twoTriangles();
  const all = [element("hub", "Hub"), ...elements, ...leaves, element("nobody")];
  const links = [...relationships, ...leaves.map((leaf) => link("hub", leaf.id, "has")), link("hub", "a1", "has"), link("hub", "b1", "has")];
  const matrix = relationMatrix(all, links, { order: "clusters" });
  assert.deepEqual(matrix.groups.map((group) => [group.kind, group.size]), [["hubs", 1], ["cluster", 3], ["cluster", 3], ["single", 12], ["alone", 1]]);
  assert.equal(matrix.elements[0].name, "hub");
  // Twelve leaves that only the hub tells apart become one row.
  const plan = matrixRows(matrix, false);
  assert.deepEqual(plan.rows.slice(-2).map((row) => [row.label, row.count]), [["12 × Leaf", 12], ["nobody", 1]]);
  const toLeaves = plan.cells.find((cell) => cell.row === 0 && cell.col === plan.rows.length - 2);
  assert.deepEqual([toLeaves?.count, toLeaves?.sum], [12, true]);
});

test("a sequence has every relationship pointing down the list, and a circle is a loop", () => {
  const elements = ["d", "c", "b", "a", "x", "y"].map((id) => element(id));
  const chain = [link("a", "b"), link("b", "c"), link("c", "d")];
  const ordered = relationMatrix(elements, chain, { order: "sequence" });
  assert.deepEqual(ordered.elements.map((entry) => entry.name), ["a", "b", "c", "d", "x", "y"]);
  assert.equal(ordered.back, 0);
  assert.equal(ordered.longest, 4);
  assert.equal(ordered.groups[ordered.groups.length - 1].kind, "alone");

  const looped = relationMatrix(elements, [...chain, link("c", "b", "back to"), link("x", "y")], { order: "sequence" });
  const loops = looped.groups.filter((group) => group.kind === "loop");
  assert.equal(loops.length, 1);
  assert.deepEqual(looped.elements.slice(loops[0].start, loops[0].start + 2).map((entry) => entry.name).sort(), ["b", "c"]);
  assert.equal(looped.back, 1);
  // Outside the loop the order still holds: a before the loop, d after it.
  const at = (name: string) => looped.elements.findIndex((entry) => entry.name === name);
  assert.ok(at("a") < loops[0].start && at("d") > loops[0].start + 1);
});

test("by type: the elements of a type stand together, the type that points first", () => {
  const elements = [element("t1", "Tank"), element("s1", "Stage"), element("t2", "Tank"), element("s2", "Stage")];
  const matrix = relationMatrix(elements, [link("s1", "t1", "uses"), link("s2", "t2", "uses"), link("s1", "s2", "then")], { order: "type" });
  assert.deepEqual(matrix.groups.map((group) => [group.label, group.size, group.inside]), [["Stage", 2, 1], ["Tank", 2, 0]]);
  assert.equal(matrix.back, 0);
  // Folded: one row per type, with how many relationships go from type to type.
  const folded = matrixRows(matrix, true);
  assert.deepEqual(folded.rows.map((row) => row.label), ["Stage (2)", "Tank (2)"]);
  assert.deepEqual(folded.cells.map((cell) => [cell.row, cell.col, cell.count]).sort(), [[0, 0, 1], [0, 1, 2]]);
});

test("only the relationships that count are read, copies of a mark are one cell", () => {
  const elements = [element("a"), element("b"), element("c")];
  const relationships = [link("a", "b", "Feeds"), link("a", "b", "feeds "), link("a", "b", "owns"), link("b", "c", "owns"), link("a", "a", "self"), link("a", "gone")];
  assert.deepEqual(relationshipNames(elements, relationships).map((entry) => [entry.key, entry.count]), [["feeds", 2], ["owns", 2]]);
  const matrix = relationMatrix(elements, relationships, { order: "sequence", relationships: new Set(["feeds"]) });
  assert.equal(matrix.relationships, 2);
  assert.deepEqual(matrix.cells.map((cell) => [cell.count, cell.names]), [[2, ["Feeds", "feeds"]]]);
  assert.equal(matrix.groups[matrix.groups.length - 1].kind, "alone");
});

test("the helpers leave out what is not active", () => {
  const neighbours = [new Map([[1, 1]]), new Map([[0, 1], [2, 1]]), new Map([[1, 1]])];
  assert.deepEqual(modularityGroups(neighbours, [true, true, false]).map((group) => group >= 0), [true, true, false]);
  // The element in the middle does not take part, so the other two are parts of their own.
  assert.deepEqual(orderedLoops([new Set([1]), new Set([2]), new Set<number>()], [true, false, true]).sort(), [[0], [2]]);
});
