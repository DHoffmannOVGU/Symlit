import assert from "node:assert/strict";
import test from "node:test";
import { findFlowEdges, magicLayout, type LayoutEdgeInput, type LayoutNodeInput, type LayoutResult } from "./magic-layout";

const node = (id: string, extra: Partial<LayoutNodeInput> = {}): LayoutNodeInput => ({
  id,
  width: 184,
  height: 119,
  label: id,
  ...extra,
});
const edge = (source: string, target: string, extra: Partial<LayoutEdgeInput> = {}): LayoutEdgeInput => ({
  id: `${source}>${target}${extra.label ? `:${extra.label}` : ""}`,
  source,
  target,
  ...extra,
});

/** What every layout must keep: no element on another, right-angled lines that end on their elements. */
function assertClean(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[], result: LayoutResult) {
  const rects = nodes.map((item) => ({ ...item, ...result.positions.get(item.id)! }));
  for (const item of nodes) assert.ok(result.positions.has(item.id), `no position for ${item.id}`);
  rects.forEach((a, index) =>
    rects.slice(index + 1).forEach((b) => {
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
      assert.ok(apart, `${a.id} overlaps ${b.id}`);
    }),
  );
  const byId = new Map(rects.map((rect) => [rect.id, rect]));
  for (const item of edges) {
    const routed = result.edges.get(item.id);
    assert.ok(routed, `no route for ${item.id}`);
    const points = routed.route.points;
    for (let i = 1; i < points.length; i += 1) {
      assert.ok(
        points[i].x === points[i - 1].x || points[i].y === points[i - 1].y,
        `${item.id} has a slanted segment: ${JSON.stringify(points)}`,
      );
    }
    const onBorder = (point: { x: number; y: number }, id: string) => {
      const rect = byId.get(id)!;
      const inX = point.x >= rect.x - 1 && point.x <= rect.x + rect.width + 1;
      const inY = point.y >= rect.y - 1 && point.y <= rect.y + rect.height + 1;
      const onX = Math.abs(point.x - rect.x) <= 1 || Math.abs(point.x - rect.x - rect.width) <= 1;
      const onY = Math.abs(point.y - rect.y) <= 1 || Math.abs(point.y - rect.y - rect.height) <= 1;
      return (onX && inY) || (onY && inX);
    };
    assert.ok(onBorder(points[0], item.source), `${item.id} does not start on its source`);
    assert.ok(onBorder(points[points.length - 1], item.target), `${item.id} does not end on its target`);
    // No line through an element it does not belong to.
    for (let i = 1; i < points.length; i += 1) {
      const [x1, x2] = [Math.min(points[i - 1].x, points[i].x), Math.max(points[i - 1].x, points[i].x)];
      const [y1, y2] = [Math.min(points[i - 1].y, points[i].y), Math.max(points[i - 1].y, points[i].y)];
      for (const rect of rects) {
        if (rect.id === item.source || rect.id === item.target) continue;
        const through = x1 < rect.x + rect.width - 2 && x2 > rect.x + 2 && y1 < rect.y + rect.height - 2 && y2 > rect.y + 2;
        assert.ok(!through, `${item.id} runs through ${rect.id}`);
      }
    }
  }
}

test("a small structure: clean, and the relationship attaches to the sides that face each other", async () => {
  const nodes = [node("System"), node("Frame"), node("Motor"), node("Battery"), node("Supplier")];
  const edges = [
    edge("System", "Frame", { label: "consists of" }),
    edge("System", "Motor", { label: "consists of" }),
    edge("Motor", "Battery", { label: "powered by · [1]" }),
    edge("Supplier", "Motor", { label: "supplies" }),
    edge("Supplier", "Battery", { label: "supplies" }),
  ];
  const result = await magicLayout(nodes, edges);
  assertClean(nodes, edges, result);
  for (const item of edges) {
    const routed = result.edges.get(item.id)!;
    assert.ok(routed.route.label, `${item.id} has no place for its label`);
    assert.ok(routed.sourceOffset >= 0 && routed.sourceOffset <= 1);
  }
});

test("a given direction is kept, and a supertype sits before the types that specialise it", async () => {
  const nodes = [node("Asset"), node("Turbine"), node("Platform")];
  const edges = [edge("Turbine", "Asset", { reversed: true }), edge("Platform", "Asset", { reversed: true })];
  const down = await magicLayout(nodes, edges, { direction: "DOWN" });
  assert.equal(down.direction, "DOWN");
  assert.ok(down.positions.get("Asset")!.y < down.positions.get("Turbine")!.y);
  assert.equal(down.edges.get("Turbine>Asset")!.targetSide, "bottom");
  const right = await magicLayout(nodes, edges, { direction: "RIGHT" });
  assert.ok(right.positions.get("Asset")!.x < right.positions.get("Platform")!.x);
  assertClean(nodes, edges, right);
});

test("many like elements on the same elements become a grid with a bus (#49)", async () => {
  const turbines = Array.from({ length: 40 }, (_, index) => node(`WTG ${String(index + 1).padStart(3, "0")}`, { group: "turbine" }));
  const nodes = [node("Wind farm"), node("Substation"), node("Owner"), ...turbines];
  const edges = [
    edge("Owner", "Wind farm", { label: "owns" }),
    edge("Wind farm", "Substation", { label: "includes" }),
    ...turbines.flatMap((turbine) => [
      edge("Wind farm", turbine.id, { label: "consists of" }),
      edge("Substation", turbine.id, { label: "collects from" }),
    ]),
  ];
  const result = await magicLayout(nodes, edges);
  assert.deepEqual(result.grids, [40]);
  assertClean(nodes, edges, result);
  // Rows of equal height, in reading order.
  const first = result.positions.get("WTG 001")!;
  const second = result.positions.get("WTG 002")!;
  assert.equal(first.y, second.y);
  assert.ok(first.x < second.x);
  const rows = new Set(turbines.map((turbine) => result.positions.get(turbine.id)!.y));
  assert.ok(rows.size > 1 && rows.size < 20, `${rows.size} rows`);
  // The diagram is far from one long row of 40.
  const xs = turbines.map((turbine) => result.positions.get(turbine.id)!.x);
  assert.ok(Math.max(...xs) - Math.min(...xs) < 20 * 184);
});

test("a chain of elements on the same hubs keeps its order through the grid", async () => {
  const stops = Array.from({ length: 12 }, (_, index) => node(`Station ${index + 1}`, { group: "station" }));
  const tracks = Array.from({ length: 12 }, (_, index) => node(`Track ${index + 1}`, { group: "track", width: 260 }));
  const nodes = [node("Line"), node("Network"), ...stops, ...tracks];
  const edges = [
    edge("Network", "Line", { label: "has line" }),
    ...stops.map((stop) => edge("Network", stop.id, { label: "has station" })),
    ...stops.map((stop) => edge("Line", stop.id, { label: "serves" })),
    ...tracks.map((track) => edge("Line", track.id, { label: "runs over" })),
    // A ring: track n runs from station n to station n + 1, the last one back to the first.
    ...tracks.map((track, index) => edge(track.id, stops[index].id, { label: "starts at" })),
    ...tracks.map((track, index) => edge(track.id, stops[(index + 1) % 12].id, { label: "ends at" })),
  ];
  const result = await magicLayout(nodes, edges);
  assert.deepEqual(result.grids, [24]);
  // Neighbours in the chain are neighbours in the grid: most links are one short straight line.
  const straight = edges.filter((item) => item.label === "starts at" || item.label === "ends at").filter((item) => result.edges.get(item.id)!.route.points.length === 2);
  assert.ok(straight.length >= 20, `${straight.length} of 24 links are straight`);
  for (const item of nodes) assert.ok(result.positions.has(item.id));
});

test("elements that hang on one element alone are listed below it", async () => {
  const zones = ["Majors", "Minors", "Resus"];
  const nodes = [node("Department"), ...zones.flatMap((zone) => [node(zone), node(`${zone} nurses`), node(`${zone} doctors`)])];
  const edges = [
    ...zones.map((zone) => edge("Department", zone, { label: "consists of" })),
    ...zones.flatMap((zone) => [edge(`${zone} nurses`, zone, { label: "staffs" }), edge(`${zone} doctors`, zone, { label: "staffs" })]),
  ];
  const result = await magicLayout(nodes, edges, { direction: "DOWN" });
  assertClean(nodes, edges, result);
  for (const zone of zones) {
    const parent = result.positions.get(zone)!;
    for (const leaf of [`${zone} nurses`, `${zone} doctors`]) {
      const place = result.positions.get(leaf)!;
      assert.ok(place.y > parent.y + 119, `${leaf} is below ${zone}`);
      assert.ok(place.x > parent.x && place.x < parent.x + 184 + 120, `${leaf} is indented under ${zone}`);
      assert.equal(result.edges.get(`${leaf}>${zone}:staffs`)!.sourceSide, "left");
    }
  }
});

test("the layout starts at the given origin, and unknown ends are left out", async () => {
  const nodes = [node("A"), node("B")];
  const result = await magicLayout(nodes, [edge("A", "B"), edge("A", "Gone")], { origin: { x: 400, y: -200 } });
  assert.equal(Math.min(...nodes.map((item) => result.positions.get(item.id)!.x)), 400);
  assert.equal(Math.min(...nodes.map((item) => result.positions.get(item.id)!.y)), -200);
  assert.equal(result.edges.has("A>Gone"), false);
  assert.deepEqual(await magicLayout([], []).then((empty) => empty.positions.size), 0);
});

test("a flow runs left to right, with the parts it does not reach after it", async () => {
  // The flow mode demo: a passenger handed from one ride to the next, and a line serving a station.
  const nodes = [
    node("Ride M3", { active: true }),
    node("Passenger"),
    node("Ride M4", { active: true }),
    node("Line M3"),
    node("Osterport"),
  ];
  const edges = [
    edge("Ride M3", "Passenger", { label: "carries" }),
    edge("Passenger", "Ride M4", { label: "carries" }),
    edge("Line M3", "Osterport", { label: "serves" }),
  ];
  const result = await magicLayout(nodes, edges);
  assertClean(nodes, edges, result);
  assert.equal(result.flow, true);
  assert.equal(result.direction, "RIGHT");
  const at = (id: string) => result.positions.get(id)!;
  assert.ok(at("Ride M3").x < at("Passenger").x && at("Passenger").x < at("Ride M4").x);
  assert.equal(at("Ride M3").y, at("Ride M4").y);
  assert.ok(at("Line M3").y > at("Ride M3").y, "the part off the flow sits below it");
  for (const id of ["Ride M3>Passenger:carries", "Passenger>Ride M4:carries"]) {
    assert.equal(result.edges.get(id)!.sourceSide, "right");
    assert.equal(result.edges.get(id)!.targetSide, "left");
  }
});

test("flows: object flows count, shortcuts past steps and relationships off the flow do not", () => {
  const nodes = [
    node("Batch", { active: true }),
    node("Milling", { active: true }),
    node("Mashing", { active: true }),
    node("Boiling", { active: true }),
    node("Wort"),
    node("Mill"),
  ];
  const edges = [
    edge("Batch", "Milling"),
    edge("Batch", "Mashing"),
    edge("Batch", "Boiling"),
    edge("Milling", "Mashing"),
    edge("Mashing", "Wort"),
    edge("Wort", "Boiling"),
    edge("Milling", "Mill"),
  ];
  assert.deepEqual(
    Array.from(findFlowEdges(nodes, edges)).sort(),
    ["Batch>Milling", "Mashing>Wort", "Milling>Mashing", "Wort>Boiling"],
  );
});

test("a diagram without a flow still picks its direction", async () => {
  const nodes = [node("Ride", { active: true }), node("Line"), node("Station")];
  const edges = [edge("Ride", "Line"), edge("Line", "Station")];
  const result = await magicLayout(nodes, edges);
  assert.equal(result.flow, false);
});
