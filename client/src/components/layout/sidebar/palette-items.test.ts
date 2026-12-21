import assert from "node:assert/strict";
import test from "node:test";
import type { FlowNode, Project, View } from "@shared/schema";
import { getCanonicalTypeId, getNodeMeta, uniquePaletteItems } from "./palette-items";

const project = (id: number) => ({ id, name: `Metamodel ${id}` }) as Project;
const view = (id: number, projectId: number) => ({ id, projectId, name: `Diagram ${id}` }) as View;
const node = (id: string, projectId: number, label: string, type = "partdef") =>
  ({ id, projectId, type, data: { label, type: "Object" }, createdAt: null }) as unknown as FlowNode;

const flows = (byView: Record<number, FlowNode[]>) =>
  new Map(Object.entries(byView).map(([viewId, nodes]) => [Number(viewId), { data: { nodes, edges: [] } }]));

test("an element shown in several diagrams is offered once, from the first diagram, with its count", () => {
  const mm = project(1);
  const entries = [
    { project: mm, view: view(10, 1) },
    { project: mm, view: view(11, 1) },
  ];
  const items = uniquePaletteItems(
    entries,
    flows({ 10: [node("pump", 1, "Pump"), node("valve", 1, "Valve")], 11: [node("pump", 1, "Pump"), node("tank", 1, "Tank")] }),
  );
  assert.deepEqual(
    items.map((item) => [item.meta.label, item.view.id, item.duplicateCount]),
    [
      ["Pump", 10, 2],
      ["Tank", 11, 1],
      ["Valve", 10, 1],
    ],
  );
});

test("the same id in two metamodels is two elements", () => {
  const items = uniquePaletteItems(
    [
      { project: project(1), view: view(10, 1) },
      { project: project(2), view: view(20, 2) },
    ],
    flows({ 10: [node("pump", 1, "Pump")], 20: [node("pump", 2, "Pump")] }),
  );
  assert.deepEqual(items.map((item) => getCanonicalTypeId(item.node)), ["mm:1:pump", "mm:2:pump"]);
});

test("keep leaves elements out, and a diagram not loaded yet offers nothing", () => {
  const items = uniquePaletteItems(
    [
      { project: project(1), view: view(10, 1) },
      { project: project(1), view: view(11, 1) },
    ],
    flows({ 10: [node("pump", 1, "Pump"), node("note", 1, "A note", "note")] }),
    (candidate) => candidate.type !== "note",
  );
  assert.deepEqual(items.map((item) => item.node.id), ["pump"]);
});

test("an element without a name is shown by its id, in its kind's style", () => {
  const meta = getNodeMeta({ id: "n1", type: "requirementdef", data: {} } as unknown as FlowNode);
  assert.equal(meta.label, "n1");
  assert.ok(meta.iconName && meta.color);
});

// The implementation this replaced (Sidebar.tsx before): sort each diagram's
// elements, keep the first of each id, sort again. The result must not differ.
function previous(entries: { project: Project; view: View }[], flowByViewId: ReturnType<typeof flows>) {
  const items = entries.flatMap(({ project, view }) =>
    ((flowByViewId.get(view.id)?.data?.nodes ?? []) as FlowNode[])
      .slice()
      .sort((a, b) => getNodeMeta(a).label.localeCompare(getNodeMeta(b).label))
      .map((node) => ({ project, view, node, meta: getNodeMeta(node) })),
  );
  const unique = new Map<string, (typeof items)[number] & { duplicateCount: number }>();
  for (const item of items) {
    const existing = unique.get(getCanonicalTypeId(item.node));
    if (existing) existing.duplicateCount += 1;
    else unique.set(getCanonicalTypeId(item.node), { ...item, duplicateCount: 1 });
  }
  return Array.from(unique.values()).sort((a, b) => a.meta.label.localeCompare(b.meta.label));
}

test("gives the same list as the implementation it replaced, ties in name included", () => {
  let seed = 7;
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  for (let round = 0; round < 200; round++) {
    const entries: { project: Project; view: View }[] = [];
    const byView: Record<number, FlowNode[]> = {};
    for (let p = 1; p <= 1 + random(3); p++) {
      for (let v = 0; v < 1 + random(3); v++) {
        const viewId = p * 100 + v;
        entries.push({ project: project(p), view: view(viewId, p) });
        const ids = new Set<string>();
        for (let n = 0; n < random(8); n++) ids.add(`e${random(10)}`);
        // Few names, so that ties are common.
        byView[viewId] = [...ids].map((id) => node(id, p, ["Pump", "pump", "Valve", "Tank"][random(4)]));
      }
    }
    const flowByViewId = flows(byView);
    const strip = (items: { view: View; node: FlowNode; duplicateCount: number }[]) =>
      items.map((item) => [item.view.id, getCanonicalTypeId(item.node), item.duplicateCount]);
    assert.deepEqual(strip(uniquePaletteItems(entries, flowByViewId)), strip(previous(entries, flowByViewId)));
  }
});
