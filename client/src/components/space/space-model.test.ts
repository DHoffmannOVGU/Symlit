import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSpaceModel,
  calculatedFromCsv,
  cardSize,
  elementPosition,
  FLAT_RISE,
  numberOf,
  numericAttributes,
  parseCsv,
  projectStack,
  type SpaceFlowInput,
  type SpaceModelInput,
  type SpaceProjectInput,
  type SpaceViewInput,
} from "./space-model";

const project = (id: number, projectType: string, referencedMetamodels: number[] = []): SpaceProjectInput => ({
  id,
  name: `Project ${id}`,
  projectType,
  referencedMetamodels,
});

const view = (id: number, projectId: number, name = `Diagram ${id}`, viewType = "diagram"): SpaceViewInput => ({ id, projectId, name, viewType });

const node = (id: string, x: number, y: number, data: Record<string, unknown> = {}, type = "part", projectId?: number) => ({
  id,
  type,
  position: { x, y },
  data: { label: id, ...data },
  ...(projectId === undefined ? {} : { projectId }),
});

/**
 * A plant model (project 1) on a plant metamodel (2) that builds on a
 * regulation metamodel (3). The pump is shown in both of the model's
 * diagrams; the base type "Limit" is also shown in the plant metamodel.
 */
function plant(overrides: Partial<SpaceModelInput> = {}): SpaceModelInput {
  const flows = new Map<number, SpaceFlowInput>([
    [
      10,
      {
        nodes: [
          node("pump", 0, 0, { typeId: "mm:2:t-pump", attributes: [{ name: "power", value: "30", unit: "kW", type: "number" }] }),
          node("tank", 400, 0, { typeId: "mm:2:t-tank", color: "#ff0000", attributes: [{ name: "power", value: "10", unit: "kW", type: "number" }] }),
        ],
        edges: [{ id: "e1", source: "pump", target: "tank", data: { label: "feeds" } }],
      },
    ],
    [
      11,
      {
        nodes: [node("pump", 50, 80, { typeId: "mm:2:t-pump" }), node("limit-a", 50, 400, { typeId: "mm:3:t-limit" })],
        edges: [{ id: "e2", source: "pump", target: "limit-a", data: { copyOf: "e1" } }],
      },
    ],
    [12, { nodes: [node("ignored", 0, 0)], edges: [] }],
    [
      20,
      {
        nodes: [
          node("t-pump", 0, 0, { label: "Pump", color: "#0000ff", icon: "Zap" }, "partdef"),
          node("t-tank", 300, 0, { label: "Tank" }, "partdef"),
          node("t-limit", 600, 0, { label: "Limit" }, "requirementdef", 3),
        ],
        edges: [],
      },
    ],
    [30, { nodes: [node("t-limit", 0, 0, { label: "Limit" }, "requirementdef")], edges: [] }],
  ]);
  return {
    openProjectId: 1,
    projects: [project(1, "instance", [2]), project(2, "metamodel", [3]), project(3, "metamodel"), project(4, "metamodel")],
    viewsByProject: new Map([
      [1, [view(10, 1, "Process"), view(11, 1, "Limits"), view(12, 1, "A pattern", "pattern")]],
      [2, [view(20, 2, "Types")]],
      [3, [view(30, 3, "Regulation")]],
    ]),
    flowsByView: flows,
    ...overrides,
  };
}

test("the stack is the open project and every metamodel below it, each below all that build on it", () => {
  const stack = projectStack(1, [project(1, "instance", [2, 3]), project(2, "metamodel", [3]), project(3, "metamodel"), project(4, "metamodel")]);
  // 3 is used by 1 directly and through 2: it lies below 2.
  assert.deepEqual(stack.map((entry) => [entry.project.id, entry.level]), [[1, 0], [2, 1], [3, 2]]);
});

test("references that form a circle or name a missing project do not derail the stack", () => {
  const stack = projectStack(1, [project(1, "instance", [2, 99]), project(2, "metamodel", [3]), project(3, "metamodel", [2, 1])]);
  assert.deepEqual(stack.map((entry) => entry.project.id).sort(), [1, 2, 3]);
  assert.equal(stack[0].project.id, 1);
  assert.deepEqual(projectStack(7, [project(1, "instance")]), []);
});

test("layers: one floor per level, top down, sharing their front edge; patterns are left out", () => {
  const model = buildSpaceModel(plant());
  assert.equal(model.arrangement, "layers");
  assert.deepEqual(model.sheets.map((sheet) => sheet.name), ["Process", "Limits", "Types", "Regulation"]);
  assert.deepEqual(model.floors.map((floor) => floor.sheets), [[0, 1], [2], [3]]);
  assert.deepEqual(model.floors.map((floor) => floor.projects.map((entry) => entry.id)), [[1], [2], [3]]);
  assert.ok(model.floors[0].y > model.floors[1].y && model.floors[1].y > model.floors[2].y);
  assert.ok(model.floorGap >= 420);
  for (const floor of model.floors) {
    assert.equal(floor.maxZ, 0);
    const front = Math.max(...floor.sheets.map((index) => model.sheets[index].z + model.sheets[index].height));
    assert.ok(Math.abs(front) < 1e-6, "the floor's front row ends at the shared front edge");
  }
});

test("sheets on a floor do not overlap, and every element lies on its sheet", () => {
  const views = Array.from({ length: 7 }, (_, index) => view(100 + index, 1, `D${index}`));
  const flows = new Map<number, SpaceFlowInput>(
    views.map((entry, index) => [
      entry.id,
      { nodes: Array.from({ length: 1 + index * 3 }, (_, n) => node(`n${index}-${n}`, (n % 4) * 260, Math.floor(n / 4) * 200)), edges: [] },
    ]),
  );
  const model = buildSpaceModel({ openProjectId: 1, projects: [project(1, "instance")], viewsByProject: new Map([[1, views]]), flowsByView: flows });
  assert.equal(model.floors.length, 1);
  for (const a of model.sheets) {
    for (const b of model.sheets) {
      if (a.index >= b.index) continue;
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.z + a.height <= b.z || b.z + b.height <= a.z;
      assert.ok(apart, `${a.name} and ${b.name} overlap`);
    }
    for (const element of a.elements) {
      assert.ok(element.x >= 0 && element.y >= 0 && element.x + element.width <= a.width && element.y + element.height <= a.height);
    }
  }
  // Wider than deep: seen from the front, depth is what gets lost.
  const floor = model.floors[0];
  assert.ok(floor.maxX - floor.minX > floor.maxZ - floor.minZ);
});

test("an element's line runs to its type in the type's own metamodel", () => {
  const model = buildSpaceModel(plant());
  const pump = model.elements.get("10:pump")!;
  assert.equal(pump.typeKey, "20:t-pump");
  assert.equal(pump.isType, false);
  // The base type is shown in the plant metamodel too; its home is the regulation metamodel.
  assert.equal(model.elements.get("11:limit-a")!.typeKey, "30:t-limit");
  assert.equal(model.elements.get("20:t-limit")!.projectId, 3);
  assert.equal(model.stats.typeLinks, 4);
  assert.deepEqual(
    model.links.filter((link) => link.kind === "type").map((link) => `${link.from}>${link.to}`).sort(),
    ["10:pump>20:t-pump", "10:tank>20:t-tank", "11:limit-a>30:t-limit", "11:pump>20:t-pump"],
  );
});

test("an element shown in several diagrams is linked to itself, a type shown in two metamodels too", () => {
  const model = buildSpaceModel(plant());
  assert.deepEqual(model.appearances.get("pump"), ["10:pump", "11:pump"]);
  assert.deepEqual(
    model.links.filter((link) => link.kind === "same").map((link) => `${link.from}>${link.to}`).sort(),
    ["10:pump>11:pump", "20:t-limit>30:t-limit"],
  );
  assert.deepEqual(model.stats, { elements: 3, types: 3, relationships: 1, typeLinks: 4, sameLinks: 2 });
});

test("an element that matches its type shows the type's colour and icon; its own colour wins", () => {
  const model = buildSpaceModel(plant());
  assert.equal(model.elements.get("10:pump")!.color, "#0000ff");
  assert.equal(model.elements.get("10:pump")!.icon, "Zap");
  assert.equal(model.elements.get("10:tank")!.color, "#ff0000");
});

test("tower: every diagram is a floor of its own, in order", () => {
  const model = buildSpaceModel(plant({ arrangement: "tower" }));
  assert.deepEqual(model.floors.map((floor) => floor.sheets), [[0], [1], [2], [3]]);
  const heights = model.sheets.map((sheet) => sheet.y);
  assert.deepEqual([...heights].sort((a, b) => b - a), heights);
  assert.equal(new Set(heights).size, 4);
});

test("the distance between floors follows the spacing", () => {
  const usual = buildSpaceModel(plant());
  const wide = buildSpaceModel(plant({ spacing: 2 }));
  assert.ok(Math.abs(wide.floors[1].y - usual.floors[1].y * 2) <= 1);
  assert.ok(wide.floorGap > usual.floorGap);
});

test("height by number of relationships counts a relationship shown twice once", () => {
  const model = buildSpaceModel(plant({ heightBy: "relationships" }));
  assert.equal(model.elements.get("10:pump")!.riseValue, 1);
  assert.equal(model.elements.get("11:pump")!.riseValue, 1);
  assert.equal(model.elements.get("10:tank")!.riseValue, 1);
  assert.equal(model.elements.get("11:limit-a")!.riseValue, undefined);
  assert.deepEqual(model.tallest, { value: 1, unit: "" });
});

test("height by an attribute: the largest value is the tallest, calculated values replace stored ones", () => {
  const stored = buildSpaceModel(plant({ heightBy: "attr:power" }));
  const pump = stored.elements.get("10:pump")!;
  const tank = stored.elements.get("10:tank")!;
  assert.deepEqual(stored.tallest, { value: 30, unit: "kW" });
  assert.ok(pump.rise > tank.rise && tank.rise > FLAT_RISE);
  assert.ok(pump.rise < stored.floorGap, "an element does not reach the floor above");
  // An element is as tall in every diagram it is shown in; one without the attribute stays flat.
  assert.equal(stored.elements.get("11:pump")!.rise, pump.rise);
  assert.equal(stored.elements.get("11:limit-a")!.rise, FLAT_RISE);
  assert.equal(elementPosition(stored, pump).top, stored.sheets[pump.sheet].y + pump.rise);

  const calculated = new Map([["tank", [{ name: "power", value: "90", unit: "kW", type: "related" }]]]);
  const worked = buildSpaceModel(plant({ heightBy: "attr:power", calculated }));
  assert.deepEqual(worked.tallest, { value: 90, unit: "kW" });
  assert.ok(worked.elements.get("10:tank")!.rise > worked.elements.get("10:pump")!.rise);
});

test("number attributes are offered for heights when at least two elements hold a number", () => {
  const model = buildSpaceModel(plant());
  assert.deepEqual(numericAttributes(model), [{ name: "power", count: 2, unit: "kW" }]);
  assert.equal(numberOf("1,5"), 1.5);
  assert.equal(numberOf(" -2e3 "), -2000);
  assert.equal(numberOf("12 kW"), undefined);
  assert.equal(numberOf(""), undefined);
});

test("a relationship keeps its route from Magic layout, moved onto the sheet; without one it gets a plain line", () => {
  const routed = buildSpaceModel({
    openProjectId: 1,
    projects: [project(1, "instance")],
    viewsByProject: new Map([[1, [view(10, 1)]]]),
    flowsByView: new Map([
      [
        10,
        {
          nodes: [node("a", 0, 0), node("b", 400, 300)],
          edges: [
            {
              id: "e",
              source: "a",
              target: "b",
              data: {
                label: "feeds",
                multiplicity: "1..*",
                sourceAnchor: { side: "right", offset: 0.5 },
                targetAnchor: { side: "left", offset: 0.5 },
                route: { points: [{ x: 184, y: 59.5 }, { x: 290, y: 59.5 }, { x: 290, y: 359.5 }, { x: 400, y: 359.5 }] },
              },
            },
            { id: "plain", source: "b", target: "a", sourceHandle: "top", targetHandle: "bottom", data: { edgeType: "composition" } },
          ],
        },
      ],
    ]),
  });
  const sheet = routed.sheets[0];
  const a = sheet.elements[0];
  const [first, second] = sheet.relationships;
  assert.equal(first.points.length, 4);
  assert.equal(first.routed, true);
  assert.ok(Math.abs(first.points[0].x - (a.x + a.width)) < 1 && Math.abs(first.points[0].y - (a.y + a.height / 2)) < 1);
  assert.equal(first.label, "feeds · [1..*]");
  assert.ok(first.labelAt);
  assert.equal(second.points.length, 2);
  assert.equal(second.sourceMarker, "composition");
});

test("a card is as large as the editor draws it", () => {
  assert.deepEqual(cardSize({ label: "Pump" }), { width: 184, height: 119 });
  assert.deepEqual(cardSize({ label: "A much longer name for an element" }), { width: 304, height: 122 });
  assert.deepEqual(cardSize({ label: "Pump", _nodeStyle: { width: 260, height: 180 } }), { width: 260, height: 180 });
});

test("calculated values are read from the elements export", () => {
  const csv = [
    '"view_id","element_id","name","attributes"',
    '"1","n1","Pump, main","[{""name"":""power"",""value"":""30"",""unit"":""kW"",""type"":""related""}]"',
    '"2","n1","Pump, main","[{""name"":""power"",""value"":""ignored: the first row of an element counts""}]"',
    '"1","n2","Two',
    'lines","not json"',
  ].join("\r\n");
  assert.deepEqual(parseCsv('a,"b ""c""",d\n"1\n2",,3'), [["a", 'b "c"', "d"], ["1\n2", "", "3"]]);
  const values = calculatedFromCsv(csv);
  assert.deepEqual(values.get("n1"), [{ name: "power", value: "30", unit: "kW", type: "related" }]);
  assert.equal(values.has("n2"), false);
  assert.equal(calculatedFromCsv("no,such,columns\n1,2,3").size, 0);
});
