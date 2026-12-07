import assert from "node:assert/strict";
import test from "node:test";
import { parseMultiplicityRange, parseRelationshipMultiplicity } from "./multiplicity";

test("parses UML ranges", () => {
  assert.deepEqual(parseMultiplicityRange("1"), { min: 1, max: 1 });
  assert.deepEqual(parseMultiplicityRange("0..1"), { min: 0, max: 1 });
  assert.deepEqual(parseMultiplicityRange(" 2 .. * "), { min: 2, max: null });
  assert.deepEqual(parseMultiplicityRange("1..n"), { min: 1, max: null });
  assert.deepEqual(parseMultiplicityRange("*"), { min: 0, max: null });
  assert.equal(parseMultiplicityRange("2..1"), undefined);
  assert.equal(parseMultiplicityRange("many"), undefined);
});

test("a single range is the target end; two ranges are source : target", () => {
  assert.deepEqual(parseRelationshipMultiplicity("1..*"), { target: { min: 1, max: null } });
  assert.deepEqual(parseRelationshipMultiplicity("2..* : 1..2"), {
    source: { min: 2, max: null },
    target: { min: 1, max: 2 },
  });
  assert.deepEqual(parseRelationshipMultiplicity("1:1"), { source: { min: 1, max: 1 }, target: { min: 1, max: 1 } });
  assert.deepEqual(parseRelationshipMultiplicity("1 : x"), {});
  assert.deepEqual(parseRelationshipMultiplicity(undefined), {});
});
