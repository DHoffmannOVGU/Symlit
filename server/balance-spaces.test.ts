import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp } from "./app";
import type { DatabaseHandle } from "./db";
import { createTestDatabase } from "./testing/test-db";

let database: DatabaseHandle;
let baseUrl: string;
let closeServer: () => Promise<void>;

before(async () => {
  database = await createTestDatabase();
  const { httpServer } = await createApp(
    { env: "test", port: 0, host: "127.0.0.1", database: { driver: "pglite", dataDir: null }, seedDemo: false, localUserName: "Test Engineer", allowedHosts: [], features: { ai: false } },
    { requestLogging: false },
  );
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve) => httpServer.close(() => resolve()));
});

after(async () => {
  await closeServer();
  await database.close();
});

async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${await response.clone().text()}`);
  // The answers are read as they are; their shapes are what the test is about.
  return response.json() as Promise<any>;
}

const node = (id: string, label: string, attributes: object[]) => ({
  id,
  type: "class",
  position: { x: 0, y: 0 },
  data: { label, attributes: attributes.map((attribute, index) => ({ id: `${id}-${index}`, visibility: "public", value: "", ...attribute })) },
});
const edge = (id: string, source: string, target: string) => ({ id, source, target, type: "custom", data: { label: "flows to", edgeType: "association" } });

/** A tank that fills from empty at 6 m³/h and drains by half of what it holds an hour, over 4 h. */
const tankFile = {
  export: { version: 1, kind: "instance-model" },
  project: {
    id: 1,
    name: "Tank",
    description: "",
    projectType: "instance",
    referencedMetamodels: [],
    metamodelSetup: null,
    balanceSpaces: [
      {
        id: "tankspace",
        name: "Tank",
        members: ["tank"],
        quantities: [{ attribute: "flow", conserved: true, held: "water" }],
        time: { span: 4, step: 1, unit: "h" },
        curves: [{ element: "tank", attribute: "water" }],
      },
    ],
  },
  views: [
    {
      id: 1,
      name: "Tank",
      description: "",
      modelRules: [],
      nodes: [
        node("feed", "Feed", [{ name: "flow", type: "number", value: "6", unit: "m³/h" }]),
        node("tank", "Tank", [
          { name: "water", type: "stock", unit: "m³", formula: 'starts at 0 changes by sum([flow] of incoming "flows to") - 0.5 * [water] per h', range: { min: "0", max: "10" } },
        ]),
        node("drain", "Drain", [{ name: "flow", type: "related", unit: "m³/h", formula: '0.5 * sum([water] of incoming "flows to")' }]),
      ],
      edges: [edge("in", "feed", "tank"), edge("out", "tank", "drain")],
    },
  ],
  patterns: [],
  referencedMetamodels: [],
};

const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-4, `${actual} is not ${expected}`);
const held = (hours: number) => 12 * (1 - Math.exp(-hours / 2));

test("a space over time: imported with its curves, balanced, validated, and carried by the project file", async () => {
  const { project } = await call("POST", "/api/projects/import", tankFile);
  const [balance] = await call("GET", `/api/projects/${project.id}/balance-spaces`);

  // The curve follows the element to the id it has now.
  const [curve] = balance.curves;
  assert.equal(curve.element, "Tank");
  const at = (hours: number) => curve.points.find((point: { time: number }) => Math.abs(point.time - hours) < 1e-9).value;
  for (const hours of [0, 1, 2, 3, 4]) near(at(hours), held(hours));

  const [quantity] = balance.quantities;
  near(quantity.over.in, 24);
  near(quantity.over.in - quantity.over.out, held(4));

  // At 4 h it holds 10.4 m³, more than its range allows; what flows in and out balances with what is held.
  const issues = (await call("POST", `/api/projects/${project.id}/validate`, {})).issues.map(({ message }: { message: string }) => message);
  assert.ok(issues.some((message: string) => /^"water": At 4 h, 10\.376 m³ is above its range 0 – 10 m³/.test(message)), issues.join("\n"));
  assert.ok(!issues.some((message: string) => /does not balance/.test(message)), issues.join("\n"));

  const file = await call("POST", `/api/projects/${project.id}/export`, { format: "json" });
  assert.deepEqual(file.project.balanceSpaces[0].time, { span: 4, step: 1, unit: "h" });
  const again = await call("POST", "/api/projects/import", file);
  const [copy] = await call("GET", `/api/projects/${again.project.id}/balance-spaces`);
  near(copy.curves[0].points.at(-1).value, held(4));
});
