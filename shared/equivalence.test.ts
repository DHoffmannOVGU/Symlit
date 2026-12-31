import assert from "node:assert/strict";
import test from "node:test";
import {
  conceptRelationshipsOf,
  conceptSideOf,
  describeConceptRelationship,
  equivalencePairsOf,
  readRelationCorrespondences,
  relationCorrespondencesFrom,
  relationPairIssues,
  sameConceptFrom,
  suggestRelationPairs,
  swapRelationCorrespondences,
  correspondencesFrom,
  matchAttributesByName,
  readCorrespondences,
  swapCorrespondences,
} from "./equivalence";
import { getMetamodelRelationTypes, isTypeLevelRelationType, magicRelationTypeCatalog } from "./metamodel-setup";
import { normalizeRelationship, relationshipDataSchema } from "./relationships";
import { metamodelRelationsOf, type RelatedGraph } from "./related-formula";

test("Same as is a built-in relationship type without direction markers", () => {
  const sameAs = magicRelationTypeCatalog.find((relation) => relation.id === "equivalence");
  assert.equal(sameAs?.label, "Same as");
  assert.equal(sameAs?.semantics.sourceMarker, "none");
  assert.equal(sameAs?.semantics.targetMarker, "none");
  assert.equal(normalizeRelationship({ edgeType: "equivalence", data: {} }).edgeType, "equivalence");
});

test("Same as and Generalization are about types, not links between model elements", () => {
  assert.ok(isTypeLevelRelationType("equivalence"));
  assert.ok(isTypeLevelRelationType("generalization"));
  assert.ok(!isTypeLevelRelationType("association"));
});

test("every metamodel offers Same as, whatever its setup", () => {
  assert.deepEqual(getMetamodelRelationTypes(null), ["association", "aggregation", "generalization", "equivalence"]);
  assert.deepEqual(
    getMetamodelRelationTypes({ version: 1, purpose: "custom", description: "", nodeTypes: ["partdef"], relationTypes: ["association"] }),
    ["association", "equivalence"],
  );
});

test("correspondences are checked on save and read leniently", () => {
  const good = { sourceAttributeId: "a", targetAttributeId: "b", match: "similar", note: "kW vs. W" };
  assert.ok(relationshipDataSchema.safeParse({ correspondences: [good] }).success);
  assert.ok(!relationshipDataSchema.safeParse({ correspondences: [{ ...good, match: "maybe" }] }).success);
  assert.deepEqual(readCorrespondences({ correspondences: [good, { match: "same" }, "x"] }), [good]);
  assert.deepEqual(readCorrespondences(undefined), []);
});

test("pairing by name ignores case and spaces and keeps existing pairs", () => {
  const source = [
    { id: "s1", name: "Power" },
    { id: "s2", name: "mass" },
    { id: "s3", name: "cost" },
  ];
  const target = [
    { id: "t1", name: " power " },
    { id: "t2", name: "weight" },
    { id: "t3", name: "Cost" },
  ];
  const existing = [{ sourceAttributeId: "s2", targetAttributeId: "t2", match: "similar" as const }];
  assert.deepEqual(matchAttributesByName(source, target, existing), [
    ...existing,
    { sourceAttributeId: "s1", targetAttributeId: "t1", match: "same" },
    { sourceAttributeId: "s3", targetAttributeId: "t3", match: "same" },
  ]);
});

test("each end sees the pairs from its own side; reversing keeps pairs with their concept", () => {
  const edge = {
    source: "machine",
    target: "resource",
    data: { correspondences: [{ sourceAttributeId: "m-power", targetAttributeId: "r-power", match: "same" }] },
  };
  assert.deepEqual(correspondencesFrom(edge, "machine"), [{ ownAttributeId: "m-power", otherAttributeId: "r-power", match: "same" }]);
  assert.deepEqual(correspondencesFrom(edge, "resource"), [{ ownAttributeId: "r-power", otherAttributeId: "m-power", match: "same" }]);
  const reversed = { source: "resource", target: "machine", data: { correspondences: swapCorrespondences(readCorrespondences(edge.data)) } };
  assert.deepEqual(correspondencesFrom(reversed, "machine"), correspondencesFrom(edge, "machine"));
});

test("formulas and rules do not follow Same as", () => {
  const { relations, parentMap } = metamodelRelationsOf({
    elements: [],
    relationships: [
      { id: "e1", name: "", kind: "equivalence", source: "machine", target: "resource" },
      { id: "e2", name: "uses", kind: "association", source: "machine", target: "tool" },
    ],
  } as unknown as RelatedGraph);
  assert.deepEqual(relations.map((relation) => relation.id), ["e2"]);
  assert.equal(parentMap.size, 0);
});

// --- Relationships paired on a Same as ---

const metaNode = (id: string, typeId?: string) => ({ id, data: { label: id, ...(typeId ? { typeId } : {}) } });
const metaEdge = (id: string, source: string, target: string, label: string, edgeType = "association") => ({
  id,
  source,
  target,
  edgeType,
  data: { label, edgeType },
});

// Lineage A: Machine -uses-> Tool, Process -runs on-> Machine, Machine is a Asset, Asset -located in-> Site.
// Lineage B: Resource -uses-> Equipment, Resource -executes-> Skill (the inverse of "runs on"), Resource -part of-> Resource.
const pairingNodes = ["Machine", "Tool", "Process", "Asset", "Site", "Resource", "Equipment", "Skill"].map((id) => metaNode(id));
const pairingEdges = [
  metaEdge("a-uses", "Machine", "Tool", "uses"),
  metaEdge("a-runs", "Process", "Machine", "runs on"),
  metaEdge("a-gen", "Machine", "Asset", "", "generalization"),
  metaEdge("a-site", "Asset", "Site", "located in"),
  metaEdge("b-uses", "Resource", "Equipment", "uses", "aggregation"),
  metaEdge("b-exec", "Resource", "Skill", "executes"),
  metaEdge("b-self", "Resource", "Resource", "part of"),
  metaEdge("same-1", "Machine", "Resource", "", "equivalence"),
  metaEdge("same-2", "Tool", "Equipment", "", "equivalence"),
  metaEdge("same-3", "Process", "Skill", "", "equivalence"),
];

test("a concept's relationships: outgoing, incoming and inherited, without Generalization and Same as", () => {
  const machine = conceptRelationshipsOf("Machine", pairingNodes, pairingEdges);
  assert.deepEqual(
    machine.map((relationship) => describeConceptRelationship(relationship)).sort(),
    ["located in → Site (from Asset)", "runs on ← Process", "uses → Tool"],
  );
  // A relationship of a concept to itself is listed once.
  const resource = conceptRelationshipsOf("Resource", pairingNodes, pairingEdges);
  assert.deepEqual(resource.filter((relationship) => relationship.id === "b-self").map((relationship) => relationship.direction), ["outgoing"]);
  // A type that specializes another by typeId inherits as well.
  const viaTypeId = conceptRelationshipsOf("Robot", [...pairingNodes, metaNode("Robot", "Machine")], pairingEdges);
  assert.ok(viaTypeId.some((relationship) => relationship.id === "a-uses" && relationship.inheritedFrom === "Machine"));
});

test("Same as groups concepts, also over several steps", () => {
  const same = sameConceptFrom([["a", "b"], ["c", "b"]]);
  assert.ok(same("a", "c"));
  assert.ok(same("x", "x"));
  assert.ok(!same("a", "x"));
  assert.deepEqual(equivalencePairsOf(pairingEdges).length, 3);
});

test("a pair says what does not line up", () => {
  const same = sameConceptFrom(equivalencePairsOf(pairingEdges));
  const [uses] = conceptRelationshipsOf("Machine", pairingNodes, pairingEdges).filter((relationship) => relationship.id === "a-uses");
  const resource = conceptRelationshipsOf("Resource", pairingNodes, pairingEdges);
  const of = (id: string) => resource.find((relationship) => relationship.id === id)!;
  assert.deepEqual(relationPairIssues(uses, of("b-uses"), same), ["kind-differs"]);
  assert.deepEqual(relationPairIssues(uses, of("b-exec"), same), ["ends-differ"]);
  const runs = conceptRelationshipsOf("Machine", pairingNodes, pairingEdges).find((relationship) => relationship.id === "a-runs")!;
  assert.deepEqual(relationPairIssues(runs, of("b-exec"), same), ["opposite-direction"]);
});

test("suggestions pair outgoing, then incoming, then inverses, and leave the rest alone", () => {
  const same = sameConceptFrom(equivalencePairsOf(pairingEdges));
  const machine = conceptRelationshipsOf("Machine", pairingNodes, pairingEdges);
  const resource = conceptRelationshipsOf("Resource", pairingNodes, pairingEdges);
  const { pairs, ambiguous } = suggestRelationPairs(machine, resource, same);
  assert.deepEqual(pairs, [
    // Same name and ends, but an Aggregation on one side: similar, and it says why.
    { sourceRelationId: "a-uses", targetRelationId: "b-uses", match: "similar", note: "different kind of relationship" },
    // "runs on" arrives at Machine, "executes" leaves Resource: an inverse.
    { sourceRelationId: "a-runs", targetRelationId: "b-exec", match: "similar", note: "different name, opposite direction" },
  ]);
  assert.equal(ambiguous, 0);
  // The inherited "located in" and Resource's "part of" have no partner and stay unpaired.
  // Existing pairs are kept and not paired again.
  const kept = [{ sourceRelationId: "a-uses", targetRelationId: "b-exec", match: "similar" as const }];
  assert.deepEqual(suggestRelationPairs(machine, resource, same, kept).pairs.slice(0, 1), kept);
});

test("several relationships between the same two concepts: the name decides, otherwise nobody guesses", () => {
  const nodes = ["A", "X", "B", "Y"].map((id) => metaNode(id));
  const base = [metaEdge("s1", "A", "B", "", "equivalence"), metaEdge("s2", "X", "Y", "", "equivalence")];
  const same = sameConceptFrom(equivalencePairsOf(base));
  const named = [...base, metaEdge("a-in", "A", "X", "input"), metaEdge("a-out", "A", "X", "output"), metaEdge("b-out", "B", "Y", "Output"), metaEdge("b-in", "B", "Y", "input")];
  assert.deepEqual(
    suggestRelationPairs(conceptRelationshipsOf("A", nodes, named), conceptRelationshipsOf("B", nodes, named), same).pairs,
    [
      { sourceRelationId: "a-in", targetRelationId: "b-in", match: "same" },
      { sourceRelationId: "a-out", targetRelationId: "b-out", match: "same" },
    ],
  );
  const unnamed = [...base, metaEdge("a-1", "A", "X", "consumes"), metaEdge("a-2", "A", "X", "creates"), metaEdge("b-1", "B", "Y", "input"), metaEdge("b-2", "B", "Y", "output")];
  const guess = suggestRelationPairs(conceptRelationshipsOf("A", nodes, unnamed), conceptRelationshipsOf("B", nodes, unnamed), same);
  assert.deepEqual(guess.pairs, []);
  assert.equal(guess.ambiguous, 2);
});

test("relationships to itself pair up, and an equal name pairs although the ends are not said to be the same", () => {
  const nodes = ["A", "B", "P", "Q"].map((id) => metaNode(id));
  const edges = [
    metaEdge("s1", "A", "B", "", "equivalence"),
    metaEdge("a-self", "A", "A", "consists of", "composition"),
    metaEdge("b-self", "B", "B", "has part", "composition"),
    metaEdge("a-p", "A", "P", "requires"),
    metaEdge("b-q", "B", "Q", "Requires"),
  ];
  const same = sameConceptFrom(equivalencePairsOf(edges));
  assert.deepEqual(suggestRelationPairs(conceptRelationshipsOf("A", nodes, edges), conceptRelationshipsOf("B", nodes, edges), same).pairs, [
    { sourceRelationId: "a-self", targetRelationId: "b-self", match: "similar", note: "different name" },
    { sourceRelationId: "a-p", targetRelationId: "b-q", match: "similar", note: "the other ends are not the same concept" },
  ]);
});

test("relationship pairs are checked on save, seen from each end, and follow a reversal", () => {
  const pair = { sourceRelationId: "a-uses", targetRelationId: "b-uses", match: "same" };
  assert.ok(relationshipDataSchema.safeParse({ relationCorrespondences: [pair] }).success);
  assert.ok(!relationshipDataSchema.safeParse({ relationCorrespondences: [{ ...pair, targetRelationId: "" }] }).success);
  const edge = { source: "Machine", target: "Resource", data: { relationCorrespondences: [pair, "junk"] } };
  assert.deepEqual(relationCorrespondencesFrom(edge, "Resource"), [{ ownRelationId: "b-uses", otherRelationId: "a-uses", match: "same" }]);
  const reversed = { source: "Resource", target: "Machine", data: { relationCorrespondences: swapRelationCorrespondences(readRelationCorrespondences(edge.data)) } };
  assert.deepEqual(relationCorrespondencesFrom(reversed, "Machine"), relationCorrespondencesFrom(edge, "Machine"));
});

test("a concept as Same as shows it: its label or a fallback, and attributes with an id and a name", () => {
  const side = conceptSideOf(
    {
      data: {
        label: "Pump",
        attributes: [
          { id: "a1", name: " Mass " },
          { id: "a2", name: "  " },
          { name: "no id" },
          null,
          { id: "a3", name: "Flow" },
        ],
      },
    },
    "n1",
  );
  assert.deepEqual(side, { label: "Pump", attributes: [{ id: "a1", name: "Mass" }, { id: "a3", name: "Flow" }] });
  assert.deepEqual(conceptSideOf({ data: { label: "  " } }, "n1"), { label: "n1", attributes: [] });
  assert.deepEqual(conceptSideOf(undefined, "Source"), { label: "Source", attributes: [] });
});
