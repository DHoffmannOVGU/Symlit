import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  configurationProblems,
  configurePattern,
  parseRepeat,
  parseValuesByOption,
  defaultConfiguration,
  evaluatePresence,
  featureModelOf,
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

describe("what options set: values and counts (#134)", () => {
  const mass = (value: string) => ({ id: "m", name: "mass", type: "number", value });
  const pack = () => ({
    nodes: [
      { id: "pack", position: { x: 0, y: 0 }, data: { label: "Pack", attributes: [mass("119")], valuesByOption: '[mass] = 96 if "9 modules"\n[Mass] = 88 if "8 modules"' } },
      { id: "module", position: { x: 300, y: 0 }, data: { label: "Module {n}", repeat: '12 if "12 modules"; 9 if "9 modules"; 8' } },
      { id: "cell", position: { x: 600, y: 0 }, data: { label: "Cell", slot: {}, repeat: "4" } },
      { id: "screw", parentId: "module", position: { x: 10, y: 10 }, data: { label: "Screw" } },
    ],
    edges: [
      { id: "contains", source: "pack", target: "module", data: { label: "contains" } },
      { id: "uses", source: "module", target: "cell", data: { label: "uses cell" } },
    ],
  });
  const value = (flow: { nodes: Array<{ id: string; data?: unknown }> }, id: string) =>
    ((flow.nodes.find((node) => node.id === id)!.data as { attributes: Array<{ value: string }> }).attributes[0]).value;

  test("an option sets an attribute's value; without one that holds, the pattern's value stays", () => {
    assert.equal(value(configurePattern(pack(), ["9 modules"]), "pack"), "96");
    assert.equal(value(configurePattern(pack(), ["8 modules"]), "pack"), "88");
    assert.equal(value(configurePattern(pack(), ["12 modules"]), "pack"), "119");
    // What configured it is not copied.
    const data = configurePattern(pack(), ["9 modules"]).nodes[0].data as Record<string, unknown>;
    assert.equal("valuesByOption" in data, false);
  });

  test("a count repeats an element with its relationships and what is nested in it", () => {
    const nine = configurePattern(pack(), ["9 modules"]);
    const modules = nine.nodes.filter((node) => String((node.data as { label: string }).label).startsWith("Module"));
    assert.deepEqual(modules.map((node) => (node.data as { label: string }).label), Array.from({ length: 9 }, (_, i) => `Module ${i + 1}`));
    assert.equal(modules[0].id, "module", "the first copy keeps the pattern element's id");
    assert.equal(nine.edges.filter((edge) => edge.data.label === "contains").length, 9);
    // The slot is not repeated: every module uses the one cell.
    assert.deepEqual(new Set(nine.edges.filter((edge) => edge.data.label === "uses cell").map((edge) => edge.target)), new Set(["cell"]));
    // Each module has its own screw.
    const screws = nine.nodes.filter((node) => (node.data as { label: string }).label === "Screw");
    assert.equal(screws.length, 9);
    assert.deepEqual(new Set(screws.map((screw) => screw.parentId)), new Set(modules.map((module) => module.id)));
    // Copies are laid out one below the other; ids are unique.
    assert.equal(new Set(nine.nodes.map((node) => node.id)).size, nine.nodes.length);
    assert.equal(new Set(nine.edges.map((edge) => edge.id)).size, nine.edges.length);
    // No entry holds and no fallback: once; a count of 0 leaves it out.
    assert.equal(configurePattern(pack(), ["12 modules"]).nodes.filter((node) => node.id.startsWith("module")).length, 12);
    const none = pack();
    (none.nodes[1].data as { repeat: string }).repeat = '0 if Bare; 2';
    assert.equal(configurePattern(none, ["Bare"]).nodes.some((node) => node.id.startsWith("module")), false);
    assert.equal(configurePattern(none, []).edges.filter((edge) => edge.data.label === "contains").length, 2);
  });

  test("broken settings are refused, naming the element", () => {
    const broken = pack();
    (broken.nodes[1].data as { repeat: string }).repeat = "many";
    assert.throws(() => configurePattern(broken, []), /Repeat of "Module \{n\}": "many" is not a count/);
    const unknown = pack();
    (unknown.nodes[0].data as { valuesByOption: string }).valuesByOption = "[weight] = 3";
    assert.throws(() => configurePattern(unknown, []), /Values of "Pack": It has no attribute \[weight\]/);
    assert.throws(() => parseRepeat('3 if ("x"'), PresenceSyntaxError);
    assert.deepEqual(parseValuesByOption('[note] = "a; b" if X'), [{ attribute: "note", value: "a; b", when: "X" }]);
  });
});

test("the starting option is the one drawn first, in whatever order the elements are read (#424)", () => {
  const option = (id: string, label: string, x: number, y = 0) => ({ id, position: { x, y }, data: { label, feature: { link: "alternative" } } });
  const start = (nodes: ReturnType<typeof option>[]) => defaultConfiguration(featureModelOf({ nodes, edges: [] })!);
  const [screwing, welding, gluing] = [option("s", "Screwing", 0), option("w", "Welding", 200), option("a", "Gluing", 0, 100)];
  assert.deepEqual(start([screwing, welding]), ["Screwing"]);
  assert.deepEqual(start([welding, screwing]), ["Screwing"]);
  // Below each other: the topmost.
  assert.deepEqual(start([gluing, screwing]), ["Screwing"]);
});
