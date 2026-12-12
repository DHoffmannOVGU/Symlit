import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  configurationProblems,
  defaultConfiguration,
  evaluatePresence,
  parsePresence,
  PresenceSyntaxError,
  presenceFeatures,
  type FeatureModel,
} from "./variability";

const holds = (condition: string, ...chosen: string[]) =>
  evaluatePresence(parsePresence(condition), new Set(chosen.map((name) => name.toLowerCase())));

describe("presence conditions", () => {
  test("an empty condition always holds", () => {
    assert.equal(holds(""), true);
    assert.equal(holds("   "), true);
  });

  test("and binds tighter than or; not and parentheses", () => {
    assert.equal(holds("Welding and not Manual", "Welding"), true);
    assert.equal(holds("Welding and not Manual", "Welding", "Manual"), false);
    assert.equal(holds("Screwing or Welding and Check", "Screwing"), true);
    assert.equal(holds("(Screwing or Welding) and Check", "Screwing"), false);
    assert.equal(holds("!Manual && (A || B)", "B"), true);
  });

  test("names in quotes may hold spaces; names are compared without case", () => {
    assert.equal(holds('"Quality check" and welding', "quality check", "Welding"), true);
    assert.deepEqual(presenceFeatures(parsePresence('"Quality check" or not Manual')), ["Quality check", "Manual"]);
  });

  test("broken conditions are refused with a reason", () => {
    assert.throws(() => parsePresence("Welding and"), PresenceSyntaxError);
    assert.throws(() => parsePresence("(Welding"), /ends too early/);
    assert.throws(() => parsePresence("(Welding or"), PresenceSyntaxError);
    assert.throws(() => parsePresence('"open'), /not closed/);
    assert.throws(() => parsePresence("A B"), /Unexpected "B"/);
  });
});

describe("feature models", () => {
  const joint: FeatureModel = {
    features: [
      { name: "Joining", parent: null, link: "mandatory" },
      { name: "Screwing", parent: "Joining", link: "alternative" },
      { name: "Welding", parent: "Joining", link: "alternative" },
      { name: "Quality check", parent: null, link: "optional" },
      { name: "Manual", parent: "Screwing", link: "optional" },
    ],
    constraints: [{ kind: "excludes", from: "Manual", to: "Quality check" }],
  };

  test("a valid configuration has no problems", () => {
    assert.deepEqual(configurationProblems(joint, ["Joining", "Welding", "Quality check"]), []);
  });

  test("alternatives take exactly one; mandatory features are required", () => {
    assert.match(configurationProblems(joint, ["Joining", "Screwing", "Welding"]).join(), /exactly one/);
    assert.match(configurationProblems(joint, ["Screwing"]).join(), /"Joining" is required/);
  });

  test("a child needs its parent; cross-tree constraints hold", () => {
    assert.match(configurationProblems(joint, ["Joining", "Welding", "Manual"]).join(), /"Manual" needs "Screwing"/);
    assert.match(
      configurationProblems(joint, ["Joining", "Screwing", "Manual", "Quality check"]).join(),
      /"Manual" excludes "Quality check"/,
    );
  });

  test("the starting configuration is valid", () => {
    const start = defaultConfiguration(joint);
    assert.deepEqual(start.sort(), ["Joining", "Screwing"]);
    assert.deepEqual(configurationProblems(joint, start), []);
  });
});
