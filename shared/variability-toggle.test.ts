import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  configurationProblems,
  defaultConfiguration,
  toggleFeature,
  type Feature,
  type FeatureLink,
  type FeatureModel,
} from "./variability";

/*
 * Ticking options in the insert dialog (docs/decisions/patterns.md, V6): the
 * configuration stays valid wherever the feature model leaves no choice.
 */

const joint: FeatureModel = {
  features: [
    { name: "Joining", parent: null, link: "mandatory" },
    { name: "Screwing", parent: "Joining", link: "alternative" },
    { name: "Torque log", parent: "Screwing", link: "mandatory" },
    { name: "Manual", parent: "Screwing", link: "optional" },
    { name: "Welding", parent: "Joining", link: "alternative" },
    { name: "Shielding gas", parent: "Welding", link: "optional" },
    { name: "Quality check", parent: null, link: "optional" },
  ],
  constraints: [{ kind: "excludes", from: "Manual", to: "Quality check" }],
};

const toggle = (from: string[], name: string, on: boolean) => toggleFeature(joint, from, name, on).sort();

describe("ticking options", () => {
  test("an alternative replaces the others, with all that refines them, and brings its mandatory options", () => {
    assert.deepEqual(toggle(["Joining", "Welding", "Shielding gas"], "Screwing", true), ["Joining", "Screwing", "Torque log"]);
    assert.deepEqual(toggle(["Joining", "Screwing", "Torque log", "Manual"], "Welding", true), ["Joining", "Welding"]);
  });

  test("an option below an alternative that is not chosen switches to that alternative", () => {
    assert.deepEqual(toggle(["Joining", "Welding", "Shielding gas"], "Manual", true), ["Joining", "Manual", "Screwing", "Torque log"]);
  });

  test("unticking an option unticks what refines it, and nothing else", () => {
    assert.deepEqual(toggle(["Joining", "Quality check", "Screwing", "Torque log", "Manual"], "Screwing", false), ["Joining", "Quality check"]);
  });

  test("names are compared without case; an unknown option changes nothing", () => {
    assert.deepEqual(toggle(["joining", "WELDING"], "screwing", true), ["Joining", "Screwing", "Torque log"]);
    assert.deepEqual(toggle(["Joining", "Welding"], "Gluing", true), ["Joining", "Welding"]);
  });

  test("two options of one name, one below the other, do not loop", () => {
    const model: FeatureModel = {
      features: [
        { name: "Check", parent: null, link: "mandatory" },
        { name: "check", parent: "Check", link: "mandatory" },
      ],
      constraints: [],
    };
    assert.deepEqual(configurationProblems(model, defaultConfiguration(model)), []);
    assert.deepEqual(toggleFeature(model, [], "Check", true).length, 1);
    assert.deepEqual(toggleFeature(model, ["Check"], "Check", false), []);
  });
});

/** Small repeatable random numbers, so a failure can be run again (mulberry32). */
function randomFrom(seed: number) {
  return (below: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

test("in any feature model, only open choices are left after any ticking", () => {
  const links: FeatureLink[] = ["mandatory", "optional", "alternative", "or"];
  for (let seed = 1; seed <= 500; seed++) {
    const random = randomFrom(seed);
    const features: Feature[] = [];
    for (let i = 0; i < 2 + random(7); i++) {
      const parent = random(i + 1);
      features.push({ name: `F${i}`, parent: parent === i ? null : `F${parent}`, link: links[random(4)] });
    }
    const model: FeatureModel = { features, constraints: [] };
    let configuration = defaultConfiguration(model);
    for (let step = 0; step < 20; step++) {
      // The dialog fixes mandatory options: they cannot be clicked.
      const clickable = features.filter((feature) => feature.link !== "mandatory");
      if (clickable.length === 0) break;
      const { name } = clickable[random(clickable.length)];
      const on = !configuration.includes(name);
      configuration = toggleFeature(model, configuration, name, on);
      assert.equal(configuration.includes(name), on);
      const where = `seed ${seed}, step ${step}: ${name} ${on ? "on" : "off"} -> ${configuration.join(", ")}`;
      for (const problem of configurationProblems(model, configuration)) assert.match(problem, /^Choose /, where);
      for (const feature of features.filter((candidate) => candidate.link === "alternative" && configuration.includes(candidate.name))) {
        const rivals = features.filter((other) => other !== feature && other.link === "alternative" && other.parent === feature.parent);
        assert.ok(!rivals.some((other) => configuration.includes(other.name)), where);
      }
    }
  }
});
