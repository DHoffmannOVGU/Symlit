import assert from "node:assert/strict";
import test from "node:test";
import { typeParentMap } from "@shared/metamodel-inheritance";
import { validateInstanceModel } from "@shared/model-validation";

const metamodel = {
  typeNodes: [
    { id: "component", label: "Component" },
    { id: "sensor", label: "Sensor" },
    { id: "device", label: "Device" },
  ],
  relationEdges: [
    {
      sourceTypeId: "component",
      targetTypeId: "sensor",
      edgeType: "association",
      label: "observes",
    },
  ],
  parentMap: new Map<string, Set<string>>([
    ["sensor", new Set(["device"])],
  ]),
};

test("accepts relationships inherited from a parent type", () => {
  const issues = validateInstanceModel(
    {
      nodes: [
        { id: "c", type: "part", data: { label: "Controller", typeId: "component" } },
        { id: "s", type: "part", data: { label: "Thermometer", typeId: "sensor" } },
      ],
      edges: [
        {
          id: "observes",
          source: "c",
          target: "s",
          edgeType: "association",
          data: { label: " observes " },
        },
      ],
    },
    metamodel,
  );

  assert.deepEqual(issues, []);
});

test("reports missing instance types and unknown type references", () => {
  const gone = "It was deleted, or its metamodel is no longer used: choose another type in the element's editor.";
  const issues = validateInstanceModel(
    {
      nodes: [
        { id: "untyped", type: "part", data: { label: "Untyped" } },
        {
          id: "stale",
          type: "part",
          data: { label: "Stale", typeId: "removed-type" },
        },
        {
          id: "named",
          type: "part",
          data: { label: "New Tank 1", typeId: "mm:3:node_cc3e6128", type: "Tank" },
        },
      ],
      edges: [],
    },
    metamodel,
  );

  assert.deepEqual(
    issues.map(({ id, message }) => ({ id, message })),
    [
      { id: "untyped", message: 'Element "Untyped" has no type selected.' },
      {
        id: "stale",
        message: `Element "Stale" references missing type "removed-type". ${gone}`,
      },
      // By the name it had, not its id (#491).
      { id: "named", message: `Element "New Tank 1" references missing type "Tank". ${gone}` },
    ],
  );
});

test("reports missing endpoints, unsupported relations, and invalid labels", () => {
  const issues = validateInstanceModel(
    {
      nodes: [
        { id: "c", type: "part", data: { label: "Controller", typeId: "component" } },
        { id: "s", type: "part", data: { label: "Thermometer", typeId: "sensor" } },
      ],
      edges: [
        {
          id: "missing-target",
          source: "c",
          target: "gone",
          edgeType: "association",
          data: { label: "observes" },
        },
        {
          id: "wrong-kind",
          source: "c",
          target: "s",
          edgeType: "composition",
          data: { label: "observes" },
        },
        {
          id: "wrong-label",
          source: "c",
          target: "s",
          edgeType: "association",
          data: { label: "controls" },
        },
      ],
    },
    metamodel,
  );

  assert.deepEqual(
    issues.map(({ id, message }) => ({ id, message })),
    [
      {
        id: "missing-target",
        message: 'Relationship "missing-target" references a missing element: target "gone".',
      },
      {
        id: "wrong-kind",
        message: 'Relationship "observes" is not allowed for Component → Sensor.',
      },
      {
        id: "wrong-label",
        message: 'Relationship "controls" has an invalid label. Allowed: observes.',
      },
    ],
  );
});

test("builds a usable parent map from type nodes", () => {
  const parentMap = typeParentMap([], [
    { id: "sensor", data: { typeId: "device" } },
    { id: "device", data: { typeId: "component" } },
    { id: "component", data: { typeId: "component" } },
  ]);

  assert.deepEqual(parentMap.get("sensor"), new Set(["device"]));
  assert.deepEqual(parentMap.get("device"), new Set(["component"]));
  assert.equal(parentMap.has("component"), false);
});
test("a relationship that records its metamodel relationship passes with the label it had before a rename", () => {
  // "observes" was renamed to "watches" in the metamodel.
  const renamed = {
    ...metamodel,
    relationEdges: [{ ...metamodel.relationEdges[0], id: "mm:3:7:observes-edge", label: "watches" }],
  };
  const model = (data: { label: string; relationId?: string }, edgeType = "association") => ({
    nodes: [
      { id: "c", type: "part", data: { label: "Controller", typeId: "component" } },
      { id: "s", type: "part", data: { label: "Thermometer", typeId: "sensor" } },
    ],
    edges: [{ id: "e", source: "c", target: "s", edgeType, data }],
  });
  // Drawn before the rename, recording which relationship it is: valid.
  assert.deepEqual(validateInstanceModel(model({ label: "observes", relationId: "observes-edge" }), renamed), []);
  // Without the record, the old label no longer fits.
  assert.match(validateInstanceModel(model({ label: "observes" }), renamed)[0].message, /invalid label. Allowed: watches/);
  // A record of another relationship does not make it valid.
  assert.equal(validateInstanceModel(model({ label: "observes", relationId: "other-edge" }), renamed).length, 1);
  // The kind and the types are still checked.
  assert.match(
    validateInstanceModel(model({ label: "observes", relationId: "observes-edge" }, "composition"), renamed)[0].message,
    /not allowed/,
  );
});

// Multiplicity: the Kathrein et al. (2019) cake example, cut down. Product -> Process
// "PP' relation" is "2..* : 1..2": a process has 2 or more products, a product 1 or 2 processes.
const ppMetamodel = {
  typeNodes: [
    { id: "aspect", label: "PPR Aspect" },
    { id: "product", label: "Product" },
    { id: "process", label: "Process" },
  ],
  relationEdges: [
    {
      id: "pp",
      sourceTypeId: "product",
      targetTypeId: "process",
      edgeType: "association",
      label: "PP' relation",
      multiplicity: "2..* : 1..2",
    },
  ],
  parentMap: new Map<string, Set<string>>(),
};

const part = (id: string, typeId: string) => ({ id, type: "part", data: { label: id, typeId } });
const pp = (id: string, source: string, target: string) => ({
  id,
  source,
  target,
  edgeType: "association",
  data: { label: "PP' relation", relationId: "pp" },
});

test("reports elements with too few or too many relationships for their multiplicity", () => {
  const issues = validateInstanceModel(
    {
      nodes: [
        part("base", "product"),
        part("final", "product"),
        part("extra", "product"),
        part("rotating", "process"),
        part("glossing", "process"),
        part("baking", "process"),
      ],
      edges: [
        pp("a", "base", "rotating"),
        pp("b", "base", "glossing"),
        pp("c", "base", "baking"),
        pp("d", "final", "glossing"),
        pp("e", "final", "baking"),
      ],
    },
    ppMetamodel,
  );

  assert.deepEqual(
    issues.map((issue) => [issue.id, issue.message]),
    [
      ["base", `Element "base" has 3 "PP' relation" to Process, allows at most 2 (multiplicity 1..2).`],
      ["extra", `Element "extra" has 0 "PP' relation" to Process, needs at least 1 (multiplicity 1..2).`],
      ["rotating", `Element "rotating" has 1 "PP' relation" from Product, needs at least 2 (multiplicity 2..*).`],
    ],
  );
  assert.deepEqual(issues[2].relatedNodeIds, ["base"]);
});

test("counts relationships defined on a supertype for elements of its subtypes", () => {
  const issues = validateInstanceModel(
    {
      nodes: [part("p", "product"), part("q", "process")],
      edges: [],
    },
    {
      typeNodes: ppMetamodel.typeNodes,
      relationEdges: [
        { id: "rel", sourceTypeId: "aspect", targetTypeId: "aspect", edgeType: "association", label: "relates", multiplicity: "1..*" },
      ],
      parentMap: new Map([
        ["product", new Set(["aspect"])],
        ["process", new Set(["aspect"])],
      ]),
    },
  );

  assert.deepEqual(
    issues.map((issue) => issue.id),
    ["p", "q"],
  );
  assert.match(issues[0].message, /has 0 "relates" to PPR Aspect, needs at least 1/);
});

test("leaves unconstrained and unreadable multiplicities unchecked", () => {
  for (const multiplicity of ["0..*", "*", "0..* : 0..*", "several", "2..1"]) {
    const issues = validateInstanceModel(
      { nodes: [part("p", "product"), part("q", "process")], edges: [] },
      { ...ppMetamodel, relationEdges: [{ ...ppMetamodel.relationEdges[0], multiplicity }] },
    );
    assert.deepEqual(issues, [], multiplicity);
  }
});

test("reports elements of an abstract type", () => {
  const issues = validateInstanceModel(
    {
      nodes: [
        { id: "d", type: "part", data: { label: "Some device", typeId: "device" } },
        { id: "s", type: "part", data: { label: "Thermometer", typeId: "sensor" } },
      ],
      edges: [],
    },
    { ...metamodel, typeNodes: metamodel.typeNodes.map((type) => (type.id === "device" ? { ...type, abstract: true } : type)) },
  );

  assert.deepEqual(issues.map((issue) => issue.id), ["d"]);
  assert.match(issues[0].message, /abstract type "Device"/);
});

test("multiplicities count the relationships of all the model's diagrams, each once (#61)", () => {
  // The diagram shows "extra" and "final" but none of their relationships; another diagram does.
  const diagram = { nodes: [part("extra", "product"), part("final", "product"), part("glossing", "process")], edges: [] };
  const whole = {
    nodes: [
      part("extra", "product"),
      part("final", "product"),
      part("glossing", "process"),
      part("baking", "process"),
    ],
    edges: [
      pp("d", "final", "glossing"),
      pp("e", "final", "baking"),
      pp("f", "extra", "glossing"),
      // The same relationship drawn again in a third diagram counts once.
      pp("f-copy", "extra", "glossing"),
    ],
  };
  // Per diagram, every element was short of relationships.
  assert.equal(validateInstanceModel(diagram, ppMetamodel).length, 3);
  // Over the whole model they have them: glossing has 2 products, the copy of "f" counting once.
  assert.deepEqual(validateInstanceModel(diagram, ppMetamodel, whole), []);
  // Without "d", glossing is short; it is reported once, naming the one product it has.
  const short = validateInstanceModel(diagram, ppMetamodel, { ...whole, edges: whole.edges.filter((edge) => edge.id !== "d") });
  assert.deepEqual(
    short.map((issue) => [issue.id, issue.message]),
    [["glossing", `Element "glossing" has 1 "PP' relation" from Product, needs at least 2 (multiplicity 2..*).`]],
  );
  assert.deepEqual(short[0].relatedNodeIds, ["extra"]);
  // Only elements of the open diagram are reported: "baking" (1 product) is not shown here.
  assert.ok(!short.some((issue) => issue.id === "baking"));
});

test("reports list, multiselect and date values the attribute cannot hold (#150)", () => {
  const typed = {
    ...metamodel,
    typeNodes: [
      ...metamodel.typeNodes,
      { id: "station", label: "Station", attributes: [{ id: "t-zones", name: "zones", type: "multiselect", options: ["1", "2", "3", "4"] }] },
    ],
  };
  const station = (id: string, attributes: Array<Record<string, unknown>>) => ({
    id,
    type: "part",
    data: { label: id, typeId: "station", attributes },
  });
  const grade = (value: string) => ({ id: "grade", name: "grade", type: "list", value, options: ["underground", "elevated", "at grade"] });
  // The element's zones have no options of their own: the type's count.
  const zones = (value: string) => ({ id: "zones", name: "zones", type: "multiselect", value, inheritedFrom: { attrId: "t-zones" } });
  const opened = (value: string) => ({ id: "opened", name: "opened", type: "date", value });
  const messages = (attributes: Array<Record<string, unknown>>) =>
    validateInstanceModel({ nodes: [station("Probe", attributes)], edges: [] }, typed).map((issue) => issue.message);

  assert.deepEqual(messages([grade("elevated"), zones('["1","2"]'), opened("2019-09-29"), grade("")]), []);
  assert.deepEqual(messages([grade("subway"), zones('["2","5"]'), opened("2030-13-45")]), [
    'Element "Probe": "grade" holds "subway", which is not one of its options (underground, elevated, at grade). Rules and formulas cannot use it: choose from the options, or add it as an option to the type.',
    'Element "Probe": "zones" holds "5", which is not one of its options (1, 2, 3, 4). Rules and formulas cannot use it: choose from the options, or add it as an option to the type.',
    'Element "Probe": "opened" holds "2030-13-45", which is not a valid date (write it as YYYY-MM-DD). Rules and formulas cannot use it: enter a valid date.',
  ]);
  // February has no 30th.
  assert.equal(messages([zones(""), opened("2022-02-30")]).length, 1);
});

test("a relationship drawn the wrong way round is told the direction there is (#500)", () => {
  const line = (source: string, target: string) => ({
    nodes: [
      { id: "a", type: "part", data: { label: "A", typeId: source } },
      { id: "b", type: "part", data: { label: "B", typeId: target } },
    ],
    edges: [{ id: "e", source: "a", target: "b", edgeType: "association", data: {} }],
  });
  assert.equal(
    validateInstanceModel(line("sensor", "component"), metamodel)[0].message,
    'Relationship "unnamed" is not allowed for Sensor → Component. The metamodel has "observes" the other way round, Component → Sensor: reverse it.',
  );
});

test("without a metamodel, any relationship between built-in types is fine (#487)", () => {
  const model = (source: string, target: string) => ({
    nodes: [
      { id: "a", type: "part", data: { label: "Bike", typeId: source } },
      { id: "b", type: "part", data: { label: "Frame", typeId: target } },
    ],
    edges: [{ id: "e", source: "a", target: "b", edgeType: "composition", data: { label: "consists of" } }],
  });
  const builtIn = {
    typeNodes: [{ id: "__default_part__", label: "Object" }, { id: "__default_action__", label: "Process" }],
    relationEdges: [],
    parentMap: new Map<string, Set<string>>(),
  };
  assert.deepEqual(validateInstanceModel(model("__default_part__", "__default_action__"), builtIn), []);
  // A metamodel's own types still take only the relationships it has.
  assert.match(validateInstanceModel(model("component", "device"), metamodel)[0].message, /is not allowed for Component → Device/);
});

test("an interface that lacks a connection is named as open, with the part that has it (#217)", () => {
  const metamodel = {
    typeNodes: [{ id: "charger", label: "Charger", nodeType: "partdef" }, { id: "port", label: "Network port", nodeType: "interfacedef" }, { id: "switch", label: "LAN switch", nodeType: "interfacedef" }],
    relationEdges: [
      { id: "has", sourceTypeId: "charger", targetTypeId: "port", edgeType: "composition", label: "has", multiplicity: "1" },
      { id: "controls", sourceTypeId: "switch", targetTypeId: "port", edgeType: "association", label: "controls", multiplicity: "1 : 0..24" },
    ],
    parentMap: new Map<string, Set<string>>(),
  };
  const issues = validateInstanceModel(
    {
      nodes: [part("Charger 2", "charger"), part("Network port", "port")],
      edges: [{ id: "h", source: "Charger 2", target: "Network port", edgeType: "composition", data: { label: "has", relationId: "has" } }],
    },
    metamodel,
  );
  assert.deepEqual(issues.map((issue) => issue.message), ['Interface "Network port" of Charger 2 is open: it needs exactly 1 "controls" from LAN switch and has 0 (multiplicity 1).']);
});
