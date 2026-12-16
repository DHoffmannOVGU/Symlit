import assert from "node:assert/strict";
import test from "node:test";
import { remapOwnReferences } from "@shared/related-formula";
import type { NodeAttribute } from "../types";
import { evaluateDerivedAttribute, extractFormulaReferences, getDisplayFormula, getStoredFormulaFromDisplay } from "./attribute-formula";

const number = (id: string, name: string, value: string): NodeAttribute => ({ id, name, value, unit: "", type: "number" });
const derived = (id: string, name: string, formula: string): NodeAttribute => ({ id, name, value: "", unit: "", type: "derived", formula });

const errorOf = (formula: string, inputs: NodeAttribute[]) => {
  const self = derived("result", "result", formula);
  try {
    evaluateDerivedAttribute(self, [...inputs, self]);
  } catch (error) {
    return (error as Error).message;
  }
  return null;
};

test("a Derived Formula's references resolve by id or by name, never to the formula's own attribute", () => {
  const inputs = [number("m", "Mass", "3"), number("q", "quantity", "4")];
  const self = derived("result", "result", "[attr:m] * [QUANTITY ]");
  assert.deepEqual(evaluateDerivedAttribute(self, [...inputs, self]), { value: 12, references: ["Mass", "quantity"] });
  assert.equal(errorOf("[result] + 1", inputs), 'Unknown attribute "result".');
  assert.equal(errorOf("[attr:result] + 1", inputs), "Referenced attribute no longer exists.");
});

test("an unknown, deleted or ambiguous reference says so", () => {
  const twice = [number("a", "mass", "1"), number("b", "Mass", "2")];
  assert.equal(errorOf("[weight] * 2", twice), 'Unknown attribute "weight".');
  assert.equal(errorOf("[attr:gone] * 2", twice), "Referenced attribute no longer exists.");
  assert.equal(errorOf("[mass] * 2", twice), 'Attribute reference "mass" is ambiguous.');
});

test("references are shown by name, stored by id, and an unnamed attribute shows as Untitled", () => {
  const attributes = [number("m", "mass", "3"), number("n", "", "4"), derived("result", "result", "")];
  assert.equal(getStoredFormulaFromDisplay("[mass] * [nothing]", attributes, "result"), "[attr:m] * [nothing]");
  assert.equal(getDisplayFormula("[attr:m] + [attr:n]", attributes, "result"), "[mass] + [Untitled]");
  assert.deepEqual(
    extractFormulaReferences("[attr:gone] + [mass]", attributes, "result").map(({ name, missing }) => ({ name, missing })),
    [
      { name: "Missing attribute", missing: true },
      { name: "mass", missing: undefined },
    ],
  );
});

test("a Derived Formula copied from a type gets its references' new ids", () => {
  const ids = new Map([["type-mass", "copy-mass"], ["type-qty", "copy-qty"]]);
  assert.equal(remapOwnReferences("[attr:type-mass] * [attr:type-qty] + [attr:other]", ids), "[attr:copy-mass] * [attr:copy-qty] + [attr:other]");
  // A formula that cannot be read yet is remapped all the same.
  assert.equal(remapOwnReferences("[attr:type-mass] * (", ids), "[attr:copy-mass] * (");
});
