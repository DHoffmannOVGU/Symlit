import { attribute, ExampleDiagram, libraryFile, type Attribute, type LibraryDef, type SheetDef, type TypeDef } from "./common";

/*
 * Library metamodel "Requirements": stakeholder, need, system requirement,
 * system element and verification. Works out for every requirement whether it
 * is allocated and verified. Example: the requirements of a cargo e-bike.
 */

const TYPES: TypeDef[] = [
  {
    name: "Stakeholder",
    nodeType: "agentdef",
    kind: "Performer",
    icon: "UserRound",
    color: "#7c3aed",
    description: "Who wants something of the system.",
    position: { x: 0, y: 120 },
    attributes: [],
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
      attribute("check", "check", "What each system element that satisfies it must keep, such as [mass] <= 25; it can stay empty", { formula: "" }),
      attribute("allocations", "related", "How many system elements satisfy it", { formula: 'count(of "satisfied by")' }),
      attribute("verifications", "related", "How many verifications check it", { formula: 'count(of "verified by")' }),
      attribute("passed", "related", "How many of them passed", { formula: 'count(of "verified by" where [result] = "passed")' }),
      attribute("failed", "related", "How many of them failed", { formula: 'count(of "verified by" where [result] = "failed")' }),
      attribute("outstanding", "related", "How many verifications have not passed", { formula: "[verifications] - [passed]" }),
      attribute("status", "related", "Where the requirement stands", {
        formula:
          'if([failed] > 0 or ifempty([check], "none") = "failed", "failed", if([allocations] = 0, "not allocated", if([verifications] = 0 and [check] is not set, "not verified", if([outstanding] = 0 and ifempty([check], "none") != "undecided", "verified", "in verification"))))',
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
    attributes: [],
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

const SHEETS: SheetDef[] = [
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

export const REQUIREMENTS: LibraryDef = {
  id: "library-requirements",
  name: "Requirements",
  version: 3,
  description:
    "Stakeholder needs refined into system requirements, allocated to system elements and verified. A requirement can hold a check, such as [mass] <= 25, that is read on the elements that satisfy it. Works out where every requirement stands and how far each need is fulfilled, with sheets by need, by system element and for the requirements alone.",
  metamodel: {
    name: "Requirements",
    description:
      "Requirements and their fulfilment: needs are refined by system requirements, which are satisfied by system elements and verified. Where a requirement stands is calculated.",
    types: TYPES,
    relations: [
      { label: "states", source: "Stakeholder", target: "Stakeholder need" },
      { label: "refined by", source: "Stakeholder need", target: "System requirement" },
      {
        label: "satisfied by",
        source: "System requirement",
        target: "System element",
        // What an element contributes differs per pairing, so it is said on the relationship.
        attributes: [attribute("contribution", "text", "What the element contributes to the requirement")],
      },
      { label: "verified by", source: "System requirement", target: "Verification", sourceHandle: "bottom", targetHandle: "left" },
    ],
    sheets: SHEETS,
    rules: [
      {
        id: "rule_req_failed",
        name: "A verification or the check failed",
        type: "System requirement",
        expression: '[status] = "failed"',
        outcome: { kind: "tag", label: "Failed", color: "#dc2626" },
      },
      {
        id: "rule_req_verified",
        name: "Verified",
        type: "System requirement",
        expression: '[status] = "verified"',
        outcome: { kind: "tag", label: "Verified", color: "#16a34a" },
      },
      {
        id: "rule_req_not_allocated",
        name: "Every requirement is allocated",
        type: "System requirement",
        expression: 'none of "satisfied by"',
        outcome: { kind: "issue", severity: "warning", message: "No system element satisfies this requirement yet." },
      },
      {
        id: "rule_req_must_verified",
        name: "A must requirement has a verification or a check",
        type: "System requirement",
        expression: '[priority] = "must" and none of "verified by" and [check] is not set',
        outcome: { kind: "issue", severity: "warning", message: "A must requirement without a verification or a check." },
      },
      {
        id: "rule_need_refined",
        name: "Every need is refined",
        type: "Stakeholder need",
        expression: 'none of "refined by"',
        outcome: { kind: "issue", severity: "warning", message: "No system requirement refines this need yet." },
      },
    ],
  },
  example: {
    name: "Cargo e-bike · Requirements",
    description: "Stakeholder needs of a cargo e-bike, the system requirements that refine them, and what satisfies and verifies each. Open Sheets for the fulfilment view.",
  },
};

interface RequirementDef {
  id: string;
  name: string;
  priority: string;
  check?: string;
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
        check: "[rated power] <= 250 W",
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

/** What the example knows of its system elements, for the checks to read: attributes of their own, which the metamodel leaves open. */
const KNOWN: Record<string, Attribute[]> = {
  "Mid-drive motor": [attribute("rated power", "number", "Continuous rated power", { value: "250", unit: "W" })],
};

const COLUMN = { stakeholder: 0, need: 340, requirement: 720, side: 1160 };
const ROW = 170;

/** One diagram per stakeholder. */
function diagramOf(needs: NeedDef[]) {
  const diagram = new ExampleDiagram(REQUIREMENTS);
  let row = 0;
  const stakeholder = diagram.element("Stakeholder", needs[0].stakeholder, {}, { x: COLUMN.stakeholder, y: 0 });
  for (const need of needs) {
    const top = row;
    const needNode = diagram.element("Stakeholder need", need.name, {}, { x: COLUMN.need, y: top * ROW });
    diagram.link("states", stakeholder, needNode);
    for (const requirement of need.requirements) {
      const requirementNode = diagram.element(
        "System requirement",
        requirement.name,
        { id: requirement.id, priority: requirement.priority },
        { x: COLUMN.requirement, y: row * ROW },
      );
      if (requirement.check) diagram.setFormula(requirementNode, "check", requirement.check);
      diagram.link("refined by", needNode, requirementNode);
      let side = row;
      for (const [name, contribution] of requirement.satisfiedBy) {
        const before = diagram.nodes.size;
        const target = diagram.element("System element", name, {}, { x: COLUMN.side, y: side * ROW });
        if (diagram.nodes.size > before) {
          side += 1;
          diagram.addAttributes(target, KNOWN[name] ?? []);
        }
        diagram.link("satisfied by", requirementNode, target, { contribution });
      }
      for (const [name, method, result, measured] of requirement.verifiedBy) {
        const target = diagram.element("Verification", name, { method, result, measured }, { x: COLUMN.side, y: side * ROW });
        side += 1;
        diagram.link("verified by", requirementNode, target);
      }
      row = Math.max(row + 1, side);
    }
    row = Math.max(row, top + 1);
  }
  stakeholder.position.y = ((row - 1) * ROW) / 2;
  return diagram;
}

export function requirementsFile() {
  const stakeholders = Array.from(new Set(NEEDS.map((need) => need.stakeholder)));
  return libraryFile(
    REQUIREMENTS,
    stakeholders.map((stakeholder, index) =>
      diagramOf(NEEDS.filter((need) => need.stakeholder === stakeholder)).view(
        10 + index,
        stakeholder,
        `What the ${stakeholder.toLowerCase()} needs, and how the bike meets it.`,
      ),
    ),
  );
}
