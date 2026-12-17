import assert from "node:assert/strict";
import test from "node:test";
import type { WhatIfCheck } from "@shared/what-if";
import { contourSegments, defaultAxes, effectOf, formatNumber, nextVariantName, snap, spanOf, stepOf } from "./desk-model";

test("a slider spans the model's range, or half to one and a half times the value", () => {
  assert.deepEqual(spanOf({ value: 625, min: 400, max: 800 }), { lo: 400, hi: 800, given: true });
  assert.deepEqual(spanOf({ value: 200 }), { lo: 100, hi: 300, given: false });
  assert.deepEqual(spanOf({ value: 0 }), { lo: 0, hi: 1, given: false });
  assert.deepEqual(spanOf({ value: -10 }), { lo: -15, hi: -5, given: false });
  // One bound given: the other from the value. A value outside its range stays on the slider.
  assert.deepEqual(spanOf({ value: 200, max: 250 }), { lo: 100, hi: 250, given: false });
  assert.deepEqual(spanOf({ value: 500, min: 0, max: 250 }), { lo: 0, hi: 500, given: true });
});

test("slider steps are on 1, 2 and 5, and whole numbers stay whole", () => {
  assert.equal(stepOf({ lo: 400, hi: 800, given: true }, 625), 2);
  assert.equal(stepOf({ lo: 0.85, hi: 0.95, given: true }, 0.9), 0.0005);
  assert.equal(stepOf({ lo: 3, hi: 9, given: false }, 6), 1);
  assert.equal(snap(623.7, { lo: 400, hi: 800, given: true }, 2), 624);
  assert.equal(snap(0.9123, { lo: 0.85, hi: 0.95, given: true }, 0.0005), 0.9125);
  assert.equal(snap(900, { lo: 400, hi: 800, given: true }, 2), 800);
});

test("numbers read short", () => {
  assert.equal(formatNumber(157.1), "157.1");
  assert.equal(formatNumber(225.3585), "225.4");
  assert.equal(formatNumber(2943728), "2\u202f943\u202f728");
  assert.equal(formatNumber(0.000123456), "0.0001235");
  assert.equal(formatNumber(null), "–");
});

test("a contour runs where the field crosses 0", () => {
  // 3 x 2 samples, negative on the left column only: one vertical line between columns 0 and 1.
  const segments = contourSegments([-1, 1, 1, -1, 1, 1], 3, 2);
  assert.deepEqual(segments, [[0.5, 0, 0.5, 1]]);
  assert.deepEqual(contourSegments([1, 1, 1, 1], 2, 2), []);
  assert.deepEqual(contourSegments([1, null, 1, -1], 2, 2), []);
});

test("the map starts with the number that turns the most rules and one that reaches another rule", () => {
  const check = (id: string): WhatIfCheck => ({ id, ruleId: id, ruleName: id, elementId: "e", elementName: "E", elementType: "T", outcome: "issue", operator: "<", reads: [] });
  const checks = [check("range"), check("weight")];
  const effect = (key: string, lo: Record<string, [boolean, number]>, hi: Record<string, [boolean, number]>, ranged = false) =>
    effectOf(
      { key, ...(ranged ? { min: 0, max: 1 } : {}) },
      checks,
      (c) => ({ holds: lo[c.id][0], left: lo[c.id][1], right: 60 }),
      (c) => ({ holds: hi[c.id][0], left: hi[c.id][1], right: 60 }),
    );
  const effects = [
    effect("usable share", { range: [true, 44], weight: [false, 90] }, { range: [true, 49], weight: [false, 90] }),
    effect("capacity", { range: [true, 30], weight: [false, 90] }, { range: [false, 70], weight: [false, 90] }, true),
    effect("consumption", { range: [false, 80], weight: [false, 90] }, { range: [true, 30], weight: [false, 90] }),
    effect("payload", { range: [true, 47], weight: [false, 90] }, { range: [true, 47], weight: [true, 40] }),
  ];
  assert.deepEqual(defaultAxes(effects), ["consumption", "payload"]);
  // Two numbers with a range that do something come before a stronger one without.
  const ranged = [effects[1], effect("usable share", { range: [true, 44], weight: [false, 90] }, { range: [true, 49], weight: [false, 90] }, true), effects[3]];
  assert.deepEqual(defaultAxes(ranged), ["capacity", "usable share"]);
  assert.equal(defaultAxes(effects.slice(0, 1)), null);
});

test("a new variant takes the first free name", () => {
  assert.equal(nextVariantName([]), "Variant 1");
  assert.equal(nextVariantName([{ id: "a", name: "Variant 2", values: {} }]), "Variant 3");
  assert.equal(nextVariantName([{ id: "a", name: "variant 2", values: {} }, { id: "b", name: "Big battery", values: {} }]), "Variant 3");
});
