/*
 * Measures the server side of opening and saving a large model:
 *   npx tsx script/perf-large-model.ts [elements...]   (default: 500 2000)
 * Starts the app on an in-memory database, imports a generated project file
 * (shared/perf/large-model.ts) and times the requests the editor makes, plus
 * the calculation of formulas and rules over the whole model.
 */
import type { AddressInfo } from "node:net";
import { performance } from "node:perf_hooks";
import { createApp } from "../server/app";
import type { AppConfig } from "../server/config";
import { initDatabase } from "../server/db";
import { largeModelFile } from "../shared/perf/large-model";
import { graphFromFlows, RelatedCalculator } from "../shared/related-formula";
import { ruleConditionOf, ruleHolds } from "../shared/rule-evaluation";

const config: AppConfig = {
  env: "test",
  port: 0,
  host: "127.0.0.1",
  database: { driver: "pglite", dataDir: null },
  seedDemo: false,
  localUserName: "Perf",
  allowedHosts: [],
  features: { ai: false },
};

const sizes = process.argv.slice(2).map(Number).filter((n) => n > 0);

async function main() {
  const database = await initDatabase({ driver: "pglite", dataDir: null });
  const { httpServer } = await createApp(config, { requestLogging: false });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;

  const call = async (method: string, path: string, body?: unknown) => {
    const started = performance.now();
    const response = await fetch(`${base}${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    const ms = performance.now() - started;
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 300)}`);
    return { json: text ? JSON.parse(text) : undefined, ms, bytes: text.length };
  };
  const row = (label: string, ms: number, extra = "") =>
    console.log(`  ${label.padEnd(36)} ${ms.toFixed(0).padStart(7)} ms ${extra}`);

  for (const elements of sizes.length ? sizes : [500, 2000]) {
    const file = largeModelFile({ elements, areaDiagrams: 4 });
    const big = file.views![0];
    console.log(`\n${elements} elements, ${big.edges!.length} relationships`);

    const imported = await call("POST", "/api/projects/import", file);
    row("import project file", imported.ms);
    const projectId = imported.json.project.id;
    const viewId = imported.json.firstViewId;

    row("list projects", (await call("GET", "/api/projects")).ms);
    row("project", (await call("GET", `/api/projects/${projectId}`)).ms);
    row("views", (await call("GET", `/api/projects/${projectId}/views`)).ms);
    const flow = await call("GET", `/api/views/${viewId}/flow`);
    row("flow (Everything diagram)", flow.ms, `${(flow.bytes / 1024).toFixed(0)} KB`);
    const flow2 = await call("GET", `/api/views/${viewId}/flow`);
    row("flow again", flow2.ms);
    const graph = await call("GET", `/api/projects/${projectId}/graph`);
    row("project graph", graph.ms, `${(graph.bytes / 1024).toFixed(0)} KB`);
    row("validate", (await call("POST", `/api/views/${viewId}/validate`, {})).ms);

    // Save unchanged, then with one element moved.
    const { nodes, edges, revision } = flow.json;
    const synced = await call("POST", `/api/views/${viewId}/sync`, { nodes, edges, baseRevision: revision });
    row("save unchanged", synced.ms);
    const moved = (nodes as Array<{ position: { x: number; y: number } }>).map((node, index) =>
      index === 0 ? { ...node, position: { x: node.position.x + 10, y: node.position.y } } : node,
    );
    row("save one element moved", (await call("POST", `/api/views/${viewId}/sync`, { nodes: moved, edges, baseRevision: synced.json?.revision })).ms);

    // Calculation over the whole model, as the editor does it.
    let started = performance.now();
    const projectGraph = graphFromFlows([{ id: viewId, nodes, edges }]);
    const calculator = new RelatedCalculator(projectGraph);
    for (const element of projectGraph.elements) calculator.calculatedValues(element.id);
    row("calculate all formulas", performance.now() - started);
    started = performance.now();
    let hits = 0;
    for (const rule of big.modelRules ?? []) {
      const condition = ruleConditionOf(rule);
      for (const element of projectGraph.elements) {
        if (rule.targetType !== "all" && element.type !== rule.targetType) continue;
        if (ruleHolds(condition, element, calculator)) hits += 1;
      }
    }
    row("evaluate all rules", performance.now() - started, `${hits} results`);
  }

  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  await database.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
