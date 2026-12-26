import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

/*
 * Writes server/templates/process-fmea.json: a Process FMEA metamodel (process
 * step, failure mode, effect, cause, control, action, with severity,
 * occurrence, detection and the RPN calculated) with its "Process FMEA" sheet,
 * and a small model of a cover assembly.
 *
 *   npx tsx script/templates/process-fmea.ts
 */

const MM = 1;
const MODEL = 2;

const idOf = (prefix: string, key: string) => {
  const hex = createHash("sha1").update(`process-fmea:${key}`).digest("hex");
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

interface TypeDef {
  name: string;
  nodeType: string;
  kind: string;
  icon: string;
  color: string;
  description: string;
  position: { x: number; y: number };
  attributes: Attribute[];
}

/*
 * Action Priority after the AIAG & VDA FMEA handbook (2019), Process FMEA:
 * the first row that matches severity, occurrence and detection gives H, M
 * or L. Rows are read from the top, so the last row of a block catches what
 * the rows above it leave.
 */
const AP_TABLE = [
  "S ; O ; D ; AP",
  "9..10 ; 6..10 ; * ; H",
  "9..10 ; 4..5 ; 2..10 ; H",
  "9..10 ; 4..5 ; 1 ; M",
  "9..10 ; 2..3 ; 7..10 ; H",
  "9..10 ; 2..3 ; 5..6 ; M",
  "9..10 ; * ; * ; L",
  "7..8 ; 8..10 ; * ; H",
  "7..8 ; 6..7 ; 2..10 ; H",
  "7..8 ; 6..7 ; 1 ; M",
  "7..8 ; 4..5 ; 7..10 ; H",
  "7..8 ; 4..5 ; * ; M",
  "7..8 ; 2..3 ; 5..10 ; M",
  "7..8 ; * ; * ; L",
  "4..6 ; 8..10 ; 5..10 ; H",
  "4..6 ; 8..10 ; * ; M",
  "4..6 ; 6..7 ; 2..10 ; M",
  "4..6 ; 4..5 ; 7..10 ; M",
  "4..6 ; * ; * ; L",
  "2..3 ; 8..10 ; 5..10 ; M",
  "* ; * ; * ; L",
].join("\n");

const TYPES: TypeDef[] = [
  {
    name: "Process step",
    nodeType: "actiondef",
    kind: "Behavior",
    icon: "Activity",
    color: "#d97706",
    description: "A step of the process that is analysed.",
    position: { x: 0, y: 160 },
    attributes: [],
  },
  {
    name: "Failure mode",
    nodeType: "concerndef",
    kind: "Concern",
    icon: "Shield",
    color: "#dc2626",
    description: "A way in which a process step can fail to do what it should.",
    position: { x: 380, y: 160 },
    attributes: [
      attribute("severity", "related", "The severity of its worst effect", { formula: 'max([severity] of "leads to")' }),
    ],
  },
  {
    name: "Effect",
    nodeType: "eventdef",
    kind: "Event",
    icon: "Radio",
    color: "#7c3aed",
    description: "What the failure means for the next step, the product or the customer.",
    position: { x: 380, y: -80 },
    attributes: [attribute("severity", "number", "How serious the effect is, from 1 (no effect) to 10 (hazardous)")],
  },
  {
    name: "Cause",
    nodeType: "eventdef",
    kind: "Event",
    icon: "Radio",
    color: "#0891b2",
    description: "Why the failure mode occurs. A cause belongs to one failure mode.",
    position: { x: 760, y: 160 },
    attributes: [
      attribute("occurrence", "number", "How often the cause occurs, from 1 (almost never) to 10 (almost always)"),
      attribute("severity", "related", "The severity of the failure mode it causes", { formula: 'max([severity] of incoming "caused by")' }),
      attribute("controls", "related", "How many controls detect it", { formula: 'count(of "detected by")' }),
      attribute("detection", "related", "The best of its controls; 10 while nothing detects it", {
        formula: 'if([controls] = 0, 10, min([detection] of "detected by"))',
      }),
      attribute("RPN", "related", "Risk priority number: severity × occurrence × detection", {
        formula: "[severity] * [occurrence] * [detection]",
      }),
      attribute("AP table", "table", "Action priority by severity, occurrence and detection (AIAG & VDA 2019, Process FMEA)", { value: AP_TABLE }),
      attribute("AP", "related", "Action priority: H (high), M (medium) or L (low), looked up in the AP table", {
        formula: "lookup([AP table], [severity], [occurrence], [detection])",
      }),
    ],
  },
  {
    name: "Control",
    nodeType: "measuredef",
    kind: "Measure",
    icon: "Gauge",
    color: "#16a34a",
    description: "What detects the cause or the failure before the part moves on.",
    position: { x: 1140, y: 40 },
    attributes: [attribute("detection", "number", "How likely the control misses it, from 1 (certain to detect) to 10 (cannot detect)")],
  },
  {
    name: "Recommended action",
    nodeType: "requirementdef",
    kind: "Need",
    icon: "ClipboardCheck",
    color: "#2563eb",
    // Not "Action": a type of that name is shown under the built-in kind's new name, Behavior.
    description: "What is to be done to lower the risk.",
    position: { x: 1140, y: 280 },
    attributes: [
      attribute("responsible", "text", "Who carries the action out"),
      attribute("due", "date", "When it is to be done"),
      attribute("status", "list", "How far it is", { value: "open", options: ["open", "in progress", "done"] }),
    ],
  },
];

const typeId = (name: string) => idOf("node", `type:${name}`);
const typeOf = (name: string) => TYPES.find((type) => type.name === name)!;

const RELATIONS: Array<{ label: string; source: string; target: string; sourceHandle: string; targetHandle: string }> = [
  { label: "can fail as", source: "Process step", target: "Failure mode", sourceHandle: "right", targetHandle: "left" },
  { label: "leads to", source: "Failure mode", target: "Effect", sourceHandle: "top", targetHandle: "bottom" },
  { label: "caused by", source: "Failure mode", target: "Cause", sourceHandle: "right", targetHandle: "left" },
  { label: "detected by", source: "Cause", target: "Control", sourceHandle: "right", targetHandle: "left" },
  { label: "mitigated by", source: "Cause", target: "Recommended action", sourceHandle: "right", targetHandle: "left" },
];

const SHEET = {
  id: "processfmea",
  name: "Process FMEA",
  description: "One row per cause and action; severity comes from the worst effect, detection from the best control.",
  levels: [
    { type: "Process step", columns: [{ header: "Process step", value: "name" }] },
    {
      type: "Failure mode",
      relationship: "can fail as",
      direction: "outgoing",
      columns: [
        { header: "Failure mode", value: "name" },
        { header: "Effects", value: 'list([name] of "leads to")' },
        { header: "S", value: "[severity]" },
      ],
    },
    {
      type: "Cause",
      relationship: "caused by",
      direction: "outgoing",
      columns: [
        { header: "Cause", value: "name" },
        { header: "O", value: "[occurrence]" },
        { header: "Controls", value: 'list([name] of "detected by")' },
        { header: "D", value: "[detection]" },
        // With the severity of this row's failure mode: a cause of several has its own RPN under each (#342).
        { header: "RPN", value: "above [severity] * [occurrence] * [detection]" },
        { header: "AP", value: "lookup([AP table], above [severity], [occurrence], [detection])" },
      ],
    },
    {
      type: "Recommended action",
      relationship: "mitigated by",
      direction: "outgoing",
      columns: [
        { header: "Action", value: "name" },
        { header: "Responsible", value: "[responsible]" },
        { header: "Due", value: "[due]" },
        { header: "Status", value: "[status]" },
      ],
    },
  ],
};

// ---- The model: a cover assembly ----

interface CauseDef {
  name: string;
  occurrence: number;
  controls?: Array<[name: string, detection: number]>;
  actions?: Array<[name: string, responsible: string, due: string, status: string]>;
}
interface FailureDef {
  name: string;
  effects: Array<[name: string, severity: number]>;
  causes: CauseDef[];
}
interface StepDef {
  name: string;
  description: string;
  failures: FailureDef[];
}

const STEPS: StepDef[] = [
  {
    name: "10 Place gasket",
    description: "The gasket is placed into the groove of the housing by hand.",
    failures: [
      {
        name: "Gasket missing",
        effects: [["Housing leaks", 8]],
        causes: [
          { name: "Gasket not picked from feeder", occurrence: 3, controls: [["Camera presence check", 2]] },
          { name: "Feeder empty", occurrence: 2, controls: [["Feeder level sensor", 3]] },
        ],
      },
      {
        name: "Gasket twisted",
        effects: [
          ["Housing leaks", 8],
          ["Rework after leak test", 4],
        ],
        causes: [
          {
            name: "Placed by hand without a fixture",
            occurrence: 5,
            controls: [["Leak test in step 30", 4]],
            actions: [["Introduce a placement fixture", "Process engineering", "2027-02-26", "in progress"]],
          },
        ],
      },
    ],
  },
  {
    name: "20 Screw cover",
    description: "Four screws fasten the cover, tightened by a controlled spindle.",
    failures: [
      {
        name: "Torque too low",
        effects: [["Cover loosens in the field", 9]],
        causes: [
          { name: "Worn bit", occurrence: 4, controls: [["Torque monitoring", 3]] },
          {
            name: "Wrong screwing program",
            occurrence: 2,
            controls: [
              ["Torque monitoring", 3],
              ["Program interlock by variant code", 2],
            ],
          },
        ],
      },
      {
        name: "Screw missing",
        effects: [["Housing leaks", 8]],
        causes: [{ name: "Screw feeder jammed", occurrence: 3, controls: [["Screw count by the spindle", 2]] }],
      },
      {
        name: "Thread stripped",
        effects: [["Housing scrapped", 6]],
        causes: [
          {
            name: "Screw starts cross-threaded",
            occurrence: 4,
            actions: [
              ["Monitor the angle at thread start", "Process engineering", "2027-03-31", "open"],
              ["Add a lead-in chamfer to the screw boss", "Design", "2027-06-30", "open"],
            ],
          },
        ],
      },
    ],
  },
  {
    name: "30 Leak test",
    description: "Every unit is pressurised and the pressure drop is measured.",
    failures: [
      {
        name: "Leaking unit passes",
        effects: [["Leaking unit reaches the customer", 10]],
        causes: [
          { name: "Test pressure drifts low", occurrence: 2, controls: [["Daily check with a master part", 5]] },
          {
            name: "Seal of the test fixture worn",
            occurrence: 3,
            controls: [["Daily check with a master part", 5]],
            actions: [["Replace the fixture seal every 5000 cycles", "Maintenance", "2027-01-29", "done"]],
          },
        ],
      },
      { name: "Good unit rejected", effects: [["Unnecessary rework", 3]], causes: [] },
    ],
  },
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

function element(typeName: string, name: string, values: Record<string, string>, position: { x: number; y: number }, description = ""): FileNode {
  const type = typeOf(typeName);
  return {
    // An element of the same type and name is the same element: an effect or a control is shared.
    id: idOf("node", `element:${typeName}:${name}`),
    projectId: MODEL,
    type: "part",
    data: {
      icon: type.icon,
      type: type.name,
      color: type.color,
      label: name,
      typeId: `mm:${MM}:${typeId(type.name)}`,
      ...(description ? { description } : {}),
      inheritStyle: true,
      attributes: type.attributes.map((definition) => ({
        ...definition,
        value: values[definition.name] ?? definition.value,
      })),
    },
    position,
    parentId: null,
  };
}

const COLUMN = { step: 0, failure: 360, effect: 720, cause: 720, control: 1080, action: 1080 };
const ROW = 170;

function diagramOf(step: StepDef) {
  const nodes = new Map<string, FileNode>();
  const edges: FileEdge[] = [];
  const place = (node: FileNode) => {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
    return nodes.get(node.id)!;
  };
  const link = (label: string, source: FileNode, target: FileNode) => {
    const relation = RELATIONS.find((candidate) => candidate.label === label)!;
    edges.push({
      id: idOf("edge", `${label}:${source.id}:${target.id}`),
      source: source.id,
      target: target.id,
      edgeType: "association",
      sourceHandle: "right",
      targetHandle: "left",
      data: { edgeType: "association", label, relationId: `mm:${MM}:${idOf("edge", `relation:${relation.label}`)}` },
    });
  };
  let row = 0;
  const stepNode = place(element("Process step", step.name, {}, { x: COLUMN.step, y: 0 }, step.description));
  for (const failure of step.failures) {
    const top = row;
    const failureNode = place(element("Failure mode", failure.name, {}, { x: COLUMN.failure, y: top * ROW }));
    link("can fail as", stepNode, failureNode);
    for (const [name, severity] of failure.effects) {
      const before = nodes.size;
      const effect = place(element("Effect", name, { severity: String(severity) }, { x: COLUMN.effect, y: row * ROW }));
      if (nodes.size > before) row += 1;
      link("leads to", failureNode, effect);
    }
    for (const cause of failure.causes) {
      const causeNode = place(element("Cause", cause.name, { occurrence: String(cause.occurrence) }, { x: COLUMN.cause, y: row * ROW }));
      link("caused by", failureNode, causeNode);
      let side = row;
      for (const [name, detection] of cause.controls ?? []) {
        const before = nodes.size;
        const control = place(element("Control", name, { detection: String(detection) }, { x: COLUMN.control, y: side * ROW }));
        if (nodes.size > before) side += 1;
        link("detected by", causeNode, control);
      }
      for (const [name, responsible, due, status] of cause.actions ?? []) {
        const action = place(element("Recommended action", name, { responsible, due, status }, { x: COLUMN.action, y: side * ROW }));
        side += 1;
        link("mitigated by", causeNode, action);
      }
      row = Math.max(row + 1, side);
    }
    row = Math.max(row, top + 1);
  }
  stepNode.position.y = Math.max(0, ((row - 1) * ROW) / 2);
  return { nodes: Array.from(nodes.values()), edges };
}

// A rule in a metamodel names its type as node:<element>, and holds in every diagram made from it (#498).
const targetOf = (name: string) => `node:${typeId(name)}`;
const RULES = [
  {
    id: "rule_fmea_high_rpn",
    name: "High RPN",
    enabled: true,
    targetType: targetOf("Cause"),
    expression: "[RPN] >= 100",
    outcome: { kind: "tag", label: "High RPN", color: "#dc2626" },
  },
  {
    id: "rule_fmea_action_needed",
    name: "A high RPN needs an action",
    enabled: true,
    targetType: targetOf("Cause"),
    expression: '[RPN] >= 100 and none of "mitigated by"',
    outcome: { kind: "issue", severity: "warning", message: "The RPN is 100 or more and no action is planned." },
  },
  {
    id: "rule_fmea_cause_missing",
    name: "Every failure mode has a cause",
    enabled: true,
    targetType: targetOf("Failure mode"),
    expression: 'none of "caused by"',
    outcome: { kind: "issue", severity: "warning", message: "No cause has been analysed yet." },
  },
  {
    id: "rule_fmea_effect_missing",
    name: "Every failure mode has an effect",
    enabled: true,
    targetType: targetOf("Failure mode"),
    expression: 'none of "leads to"',
    outcome: { kind: "issue", severity: "warning", message: "No effect is named, so there is no severity." },
  },
];

const file = {
  template: {
    id: "process-fmea",
    name: "Process FMEA",
    description:
      "A Process FMEA metamodel (process step, failure mode, effect, cause, control, action) that calculates severity, detection and the RPN, with its FMEA sheet for Excel, and a cover assembly analysed with it.",
    listed: true,
  },
  export: { version: 1, kind: "instance-model" },
  project: {
    id: MODEL,
    name: "Cover assembly · Process FMEA",
    description: "Process FMEA of a cover assembly: placing the gasket, screwing the cover, leak test. Open Sheets for the FMEA form.",
    projectType: "instance",
    referencedMetamodels: [MM],
    metamodelSetup: null,
  },
  views: STEPS.map((step, index) => ({
    id: 10 + index,
    projectId: MODEL,
    name: step.name,
    description: step.description,
    viewType: "view",
    modelRules: [],
    ...diagramOf(step),
  })),
  patterns: [],
  referencedMetamodels: [
    {
      project: {
        id: MM,
        name: "Process FMEA types",
        description:
          "Metamodel for a Process FMEA: what can fail in a process step, what it leads to, why it happens, what detects it and what is done about it. Severity, detection and the RPN are calculated.",
        projectType: "metamodel",
        referencedMetamodels: [],
        metamodelSetup: null,
        sheets: [SHEET],
      },
      views: [
        {
          id: 1,
          projectId: MM,
          name: "Types",
          description: "The types of a Process FMEA and how they relate.",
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
            id: idOf("edge", `relation:${relation.label}`),
            source: typeId(relation.source),
            target: typeId(relation.target),
            edgeType: "association",
            sourceHandle: relation.sourceHandle,
            targetHandle: relation.targetHandle,
            data: { edgeType: "association", label: relation.label },
          })),
        },
      ],
      patterns: [],
    },
  ],
};

const target = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../server/templates/process-fmea.json");
writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`);
console.log(`Wrote ${target}`);
