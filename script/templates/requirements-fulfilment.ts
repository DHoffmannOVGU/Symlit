import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

/*
 * Writes server/templates/requirements-fulfilment.json: a requirements
 * metamodel (stakeholder, need, system requirement, system element,
 * verification) that works out for every requirement whether it is allocated
 * and verified, with three sheets (fulfilment by need, allocation by element,
 * the requirements themselves),
 * and the requirements of a cargo e-bike.
 *
 *   npx tsx script/templates/requirements-fulfilment.ts
 */

const MM = 1;
const MODEL = 2;

const idOf = (prefix: string, key: string) => {
  const hex = createHash("sha1").update(`requirements-fulfilment:${key}`).digest("hex");
  return `${prefix}_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

interface Attribute {
  id: string;
  name: string;
  type: string;
  unit: string;
  value: string;
  description: string;
  formula?: string;
  options?: string[];
}

const attribute = (name: string, type: string, description: string, extra: Partial<Attribute> = {}): Attribute => ({
  id: `attr-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
  name,
  type,
  unit: "",
  value: "",
  description,
  ...extra,
});

const TYPES = [
  {
    name: "Stakeholder",
    nodeType: "agentdef",
    kind: "Performer",
    icon: "UserRound",
    color: "#7c3aed",
    description: "Who wants something of the system.",
    position: { x: 0, y: 120 },
    attributes: [] as Attribute[],
  },
  {
    name: "Stakeholder need",
    nodeType: "requirementdef",
    kind: "Need",
    icon: "BadgeCheck",
    color: "#7c3aed",
    description: "What a stakeholder wants, in their words.",
    position: { x: 380, y: 120 },
    attributes: [
      attribute("requirements", "related", "How many system requirements refine it", { formula: 'count(of "refined by")' }),
      attribute("verified", "related", "How many of them are verified", { formula: 'count(of "refined by" where [status] = "verified")' }),
      attribute("fulfilment", "related", "Share of its requirements that are verified", {
        unit: "%",
        formula: "round([verified] / [requirements] * 100)",
      }),
    ],
  },
  {
    name: "System requirement",
    nodeType: "requirementdef",
    kind: "Need",
    icon: "ClipboardCheck",
    color: "#2563eb",
    description: "What the system shall do or be, so that it can be checked.",
    position: { x: 760, y: 120 },
    attributes: [
      attribute("id", "text", "Its number in the specification"),
      attribute("priority", "list", "How much it matters", { value: "must", options: ["must", "should", "could"] }),
      attribute("allocations", "related", "How many system elements satisfy it", { formula: 'count(of "satisfied by")' }),
      attribute("verifications", "related", "How many verifications check it", { formula: 'count(of "verified by")' }),
      attribute("passed", "related", "How many of them passed", { formula: 'count(of "verified by" where [result] = "passed")' }),
      attribute("failed", "related", "How many of them failed", { formula: 'count(of "verified by" where [result] = "failed")' }),
      // if() compares an attribute with a value, not two attributes: the difference gets its own attribute.
      attribute("outstanding", "related", "How many verifications have not passed", { formula: "[verifications] - [passed]" }),
      attribute("status", "related", "Where the requirement stands", {
        formula:
          'if([failed] > 0, "failed", if([allocations] = 0, "not allocated", if([verifications] = 0, "not verified", if([outstanding] = 0, "verified", "in verification"))))',
      }),
    ],
  },
  {
    name: "System element",
    nodeType: "partdef",
    kind: "Object",
    icon: "Boxes",
    color: "#0891b2",
    description: "A part of the system that requirements are allocated to.",
    position: { x: 1140, y: 0 },
    attributes: [] as Attribute[],
  },
  {
    name: "Verification",
    nodeType: "partdef",
    kind: "Object",
    icon: "Eye",
    color: "#16a34a",
    description: "A test, analysis, inspection or demonstration that shows a requirement is met.",
    position: { x: 1140, y: 260 },
    attributes: [
      attribute("method", "list", "How it is shown", { value: "test", options: ["test", "analysis", "inspection", "demonstration"] }),
      attribute("result", "list", "What came out", { value: "open", options: ["open", "passed", "failed"] }),
      attribute("measured", "text", "What was measured or found"),
    ],
  },
];

const typeId = (name: string) => idOf("node", `type:${name}`);
const typeOf = (name: string) => TYPES.find((type) => type.name === name)!;

/** What an element contributes to a requirement is said on the relationship: it differs per pairing. */
const CONTRIBUTION = attribute("contribution", "text", "What the element contributes to the requirement");

const RELATIONS = [
  { label: "states", source: "Stakeholder", target: "Stakeholder need", attributes: [] as Attribute[] },
  { label: "refined by", source: "Stakeholder need", target: "System requirement", attributes: [] as Attribute[] },
  { label: "satisfied by", source: "System requirement", target: "System element", attributes: [CONTRIBUTION] },
  { label: "verified by", source: "System requirement", target: "Verification", attributes: [] as Attribute[] },
];
const relationId = (label: string) => idOf("edge", `relation:${label}`);

const SHEETS = [
  {
    id: "fulfilment",
    name: "Requirements fulfilment",
    description: "Every stakeholder need with the requirements that refine it, what satisfies and verifies each, and where it stands.",
    levels: [
      {
        type: "Stakeholder need",
        columns: [
          { header: "Stakeholder need", value: "name" },
          { header: "Stated by", value: 'list([name] of incoming "states")' },
          { header: "Fulfilled %", value: "[fulfilment]" },
        ],
      },
      {
        type: "System requirement",
        relationship: "refined by",
        direction: "outgoing",
        sortBy: "[id]",
        columns: [
          { header: "ID", value: "[id]" },
          { header: "System requirement", value: "name" },
          { header: "Priority", value: "[priority]" },
          { header: "Satisfied by", value: 'list([name] of "satisfied by")' },
          { header: "Status", value: "[status]" },
        ],
      },
      {
        type: "Verification",
        relationship: "verified by",
        direction: "outgoing",
        columns: [
          { header: "Verification", value: "name" },
          { header: "Method", value: "[method]" },
          { header: "Result", value: "[result]" },
          { header: "Measured", value: "[measured]" },
        ],
      },
    ],
  },
  {
    id: "allocation",
    name: "Allocation by element",
    description: "Every system element with the requirements allocated to it and what it contributes to each.",
    levels: [
      { type: "System element", columns: [{ header: "System element", value: "name" }] },
      {
        type: "System requirement",
        relationship: "satisfied by",
        direction: "incoming",
        sortBy: "[id]",
        columns: [
          { header: "ID", value: "[id]" },
          { header: "System requirement", value: "name" },
          { header: "Contribution", value: "[contribution]" },
          { header: "Status", value: "[status]" },
        ],
      },
    ],
  },
  {
    // Starts at the requirement, so one that no need leads to and nothing satisfies has its row too (#553).
    id: "requirements",
    name: "Requirements",
    description: "Every system requirement with what satisfies it and where it stands, whether or not a stakeholder need leads to it.",
    levels: [
      {
        type: "System requirement",
        sortBy: "[id]",
        columns: [
          { header: "ID", value: "[id]" },
          { header: "System requirement", value: "name" },
          { header: "Priority", value: "[priority]" },
          { header: "Satisfied by", value: 'list([name] of "satisfied by")' },
          { header: "Status", value: "[status]" },
        ],
      },
    ],
  },
];

// ---- The model: a cargo e-bike ----

interface RequirementDef {
  id: string;
  name: string;
  priority: string;
  satisfiedBy: Array<[element: string, contribution: string]>;
  verifiedBy: Array<[name: string, method: string, result: string, measured: string]>;
}
interface NeedDef {
  name: string;
  stakeholder: string;
  requirements: RequirementDef[];
}

const NEEDS: NeedDef[] = [
  {
    name: "Carry two children safely",
    stakeholder: "Parent",
    requirements: [
      {
        id: "SR-01",
        name: "The cargo box carries a payload of at least 80 kg",
        priority: "must",
        satisfiedBy: [
          ["Frame", "Rated for 200 kg total weight"],
          ["Cargo box", "Two seats with belts, floor rated for 80 kg"],
        ],
        verifiedBy: [["Static load test", "test", "passed", "100 kg for 24 h, no deformation"]],
      },
      {
        id: "SR-02",
        name: "The loaded bike stops from 25 km/h within 5 m",
        priority: "must",
        satisfiedBy: [["Hydraulic disc brakes", "Four-piston callipers, 203 mm discs"]],
        verifiedBy: [
          ["Brake test, dry", "test", "passed", "4.3 m"],
          ["Brake test, wet", "test", "open", ""],
        ],
      },
    ],
  },
  {
    name: "Ride a whole day without charging",
    stakeholder: "Parent",
    requirements: [
      {
        id: "SR-03",
        name: "The range with full payload is at least 60 km",
        priority: "must",
        satisfiedBy: [
          ["Battery", "725 Wh"],
          ["Mid-drive motor", "Consumption of about 12 Wh/km loaded"],
        ],
        verifiedBy: [["Range test ride", "test", "failed", "52 km"]],
      },
      {
        id: "SR-04",
        name: "The battery charges from empty in 5 h or less",
        priority: "should",
        satisfiedBy: [["Charger", "4 A charging current"]],
        verifiedBy: [],
      },
    ],
  },
  {
    name: "Legal on public roads as a pedelec",
    stakeholder: "Regulator",
    requirements: [
      {
        id: "SR-05",
        name: "Motor assistance cuts off at 25 km/h",
        priority: "must",
        satisfiedBy: [["Motor controller", "Speed limit in firmware"]],
        verifiedBy: [["Cut-off speed test", "test", "passed", "25.0 km/h"]],
      },
      {
        id: "SR-06",
        name: "The continuous rated power is 250 W or less",
        priority: "must",
        satisfiedBy: [["Mid-drive motor", "250 W continuous rated power"]],
        verifiedBy: [["Review of the motor's type test certificate", "inspection", "passed", "250 W"]],
      },
      {
        id: "SR-07",
        name: "Front and rear lights are approved for road use",
        priority: "must",
        satisfiedBy: [],
        verifiedBy: [],
      },
    ],
  },
  {
    name: "Low cost of maintenance",
    stakeholder: "Fleet operator",
    requirements: [
      {
        id: "SR-08",
        name: "The drivetrain runs 2000 km between services",
        priority: "should",
        satisfiedBy: [["Belt drive", "Carbon belt instead of a chain"]],
        verifiedBy: [["Endurance run on the test rig", "test", "open", ""]],
      },
    ],
  },
  { name: "Park in a standard bike rack", stakeholder: "Fleet operator", requirements: [] },
];

interface FileNode {
  id: string;
  projectId: number;
  type: string;
  data: Record<string, unknown>;
  position: { x: number; y: number };
  parentId: null;
}
interface FileEdge {
  id: string;
  source: string;
  target: string;
  edgeType: string;
  sourceHandle: string;
  targetHandle: string;
  data: Record<string, unknown>;
}

function element(typeName: string, name: string, values: Record<string, string>, position: { x: number; y: number }): FileNode {
  const type = typeOf(typeName);
  return {
    // An element of the same type and name is the same element: a stakeholder or a system element is shared.
    id: idOf("node", `element:${typeName}:${name}`),
    projectId: MODEL,
    type: "part",
    data: {
      icon: type.icon,
      type: type.name,
      color: type.color,
      label: name,
      typeId: `mm:${MM}:${typeId(type.name)}`,
      inheritStyle: true,
      attributes: type.attributes.map((definition) => ({ ...definition, value: values[definition.name] ?? definition.value })),
    },
    position,
    parentId: null,
  };
}

const COLUMN = { stakeholder: 0, need: 340, requirement: 720, side: 1160 };
const ROW = 170;

/** One diagram per stakeholder need would be many small ones: needs are grouped by stakeholder. */
function diagramOf(needs: NeedDef[]) {
  const nodes = new Map<string, FileNode>();
  const edges: FileEdge[] = [];
  const place = (node: FileNode) => {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
    return nodes.get(node.id)!;
  };
  const link = (label: string, source: FileNode, target: FileNode, values: Record<string, string> = {}) => {
    const relation = RELATIONS.find((candidate) => candidate.label === label)!;
    edges.push({
      id: idOf("edge", `${label}:${source.id}:${target.id}`),
      source: source.id,
      target: target.id,
      edgeType: "association",
      sourceHandle: "right",
      targetHandle: "left",
      data: {
        edgeType: "association",
        label,
        relationId: `mm:${MM}:${relationId(label)}`,
        ...(relation.attributes.length > 0
          ? { attributes: relation.attributes.map((definition) => ({ ...definition, value: values[definition.name] ?? "" })) }
          : {}),
      },
    });
  };
  let row = 0;
  const first = row;
  const stakeholder = place(element("Stakeholder", needs[0].stakeholder, {}, { x: COLUMN.stakeholder, y: 0 }));
  for (const need of needs) {
    const top = row;
    const needNode = place(element("Stakeholder need", need.name, {}, { x: COLUMN.need, y: top * ROW }));
    link("states", stakeholder, needNode);
    for (const requirement of need.requirements) {
      const requirementNode = place(
        element("System requirement", requirement.name, { id: requirement.id, priority: requirement.priority }, { x: COLUMN.requirement, y: row * ROW }),
      );
      link("refined by", needNode, requirementNode);
      let side = row;
      for (const [name, contribution] of requirement.satisfiedBy) {
        const before = nodes.size;
        const target = place(element("System element", name, {}, { x: COLUMN.side, y: side * ROW }));
        if (nodes.size > before) side += 1;
        link("satisfied by", requirementNode, target, { contribution });
      }
      for (const [name, method, result, measured] of requirement.verifiedBy) {
        const target = place(element("Verification", name, { method, result, measured }, { x: COLUMN.side, y: side * ROW }));
        side += 1;
        link("verified by", requirementNode, target);
      }
      row = Math.max(row + 1, side);
    }
    row = Math.max(row, top + 1);
  }
  stakeholder.position.y = ((first + row - 1) * ROW) / 2;
  return { nodes: Array.from(nodes.values()), edges };
}

// A rule in a metamodel names its type as node:<element>, and holds in every diagram made from it (#498).
const targetOf = (name: string) => `node:${typeId(name)}`;
const RULES = [
  {
    id: "rule_req_failed",
    name: "A verification failed",
    enabled: true,
    targetType: targetOf("System requirement"),
    expression: '[status] = "failed"',
    outcome: { kind: "tag", label: "Failed", color: "#dc2626" },
  },
  {
    id: "rule_req_verified",
    name: "Verified",
    enabled: true,
    targetType: targetOf("System requirement"),
    expression: '[status] = "verified"',
    outcome: { kind: "tag", label: "Verified", color: "#16a34a" },
  },
  {
    id: "rule_req_not_allocated",
    name: "Every requirement is allocated",
    enabled: true,
    targetType: targetOf("System requirement"),
    expression: 'none of "satisfied by"',
    outcome: { kind: "issue", severity: "warning", message: "No system element satisfies this requirement yet." },
  },
  {
    id: "rule_req_must_verified",
    name: "A must requirement has a verification",
    enabled: true,
    targetType: targetOf("System requirement"),
    expression: '[priority] = "must" and none of "verified by"',
    outcome: { kind: "issue", severity: "warning", message: "A must requirement without a verification." },
  },
  {
    id: "rule_need_refined",
    name: "Every need is refined",
    enabled: true,
    targetType: targetOf("Stakeholder need"),
    expression: 'none of "refined by"',
    outcome: { kind: "issue", severity: "warning", message: "No system requirement refines this need yet." },
  },
];

const stakeholders = Array.from(new Set(NEEDS.map((need) => need.stakeholder)));

const file = {
  template: {
    id: "requirements-fulfilment",
    name: "Requirements fulfilment",
    description:
      "A requirements metamodel (stakeholder, need, system requirement, system element, verification) that works out where every requirement stands, with sheets for fulfilment by need and allocation by element, and the requirements of a cargo e-bike.",
    listed: true,
  },
  export: { version: 1, kind: "instance-model" },
  project: {
    id: MODEL,
    name: "Cargo e-bike · Requirements",
    description: "Stakeholder needs of a cargo e-bike, the system requirements that refine them, what satisfies and what verifies each. Open Sheets for the fulfilment view.",
    projectType: "instance",
    referencedMetamodels: [MM],
    metamodelSetup: null,
  },
  views: stakeholders.map((stakeholder, index) => ({
    id: 10 + index,
    projectId: MODEL,
    name: stakeholder,
    description: `What the ${stakeholder.toLowerCase()} needs, and how the bike meets it.`,
    viewType: "view",
    modelRules: [],
    ...diagramOf(NEEDS.filter((need) => need.stakeholder === stakeholder)),
  })),
  patterns: [],
  referencedMetamodels: [
    {
      project: {
        id: MM,
        name: "Requirement types",
        description:
          "Metamodel for requirements and their fulfilment: needs are refined by system requirements, which are satisfied by system elements and verified. Where a requirement stands is calculated.",
        projectType: "metamodel",
        referencedMetamodels: [],
        metamodelSetup: null,
        sheets: SHEETS,
      },
      views: [
        {
          id: 1,
          projectId: MM,
          name: "Types",
          description: "Requirements, what satisfies them and what verifies them.",
          viewType: "view",
          modelRules: RULES,
          nodes: TYPES.map((type) => ({
            id: typeId(type.name),
            projectId: MM,
            type: type.nodeType,
            data: {
              icon: type.icon,
              type: type.kind,
              color: type.color,
              label: type.name,
              description: type.description,
              ...(type.attributes.length > 0 ? { attributes: type.attributes } : {}),
            },
            position: type.position,
            parentId: null,
          })),
          edges: RELATIONS.map((relation) => ({
            id: relationId(relation.label),
            source: typeId(relation.source),
            target: typeId(relation.target),
            edgeType: "association",
            sourceHandle: "right",
            targetHandle: "left",
            data: {
              edgeType: "association",
              label: relation.label,
              ...(relation.attributes.length > 0 ? { attributes: relation.attributes } : {}),
            },
          })),
        },
      ],
      patterns: [],
    },
  ],
};

const target = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../server/templates/requirements-fulfilment.json");
writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`);
console.log(`Wrote ${target}`);
