import { attribute, ExampleDiagram, libraryFile, type LibraryDef, type TypeDef } from "./common";

/*
 * Library metamodel "Process FMEA": process step, failure mode, effect,
 * cause, control and recommended action, with severity, occurrence and
 * detection, and the RPN calculated. Example: a cover assembly.
 */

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
    attributes: [attribute("severity", "related", "The severity of its worst effect", { formula: 'max([severity] of "leads to")' })],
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
    // Not "Action": a type of that name is shown under the built-in kind's new name, Behavior.
    name: "Recommended action",
    nodeType: "requirementdef",
    kind: "Need",
    icon: "ClipboardCheck",
    color: "#2563eb",
    description: "What is to be done to lower the risk.",
    position: { x: 1140, y: 280 },
    attributes: [
      attribute("responsible", "text", "Who carries the action out"),
      attribute("due", "date", "When it is to be done"),
      attribute("status", "list", "How far it is", { value: "open", options: ["open", "in progress", "done"] }),
    ],
  },
];

export const PROCESS_FMEA: LibraryDef = {
  id: "library-process-fmea",
  name: "Process FMEA",
  version: 1,
  description:
    "What can fail in a process step, what it leads to, why it happens, what detects it and what is done about it. Severity, detection and the risk priority number (RPN) are calculated.",
  metamodel: {
    name: "Process FMEA",
    description:
      "Metamodel for a Process FMEA: process steps, their failure modes with effects and causes, the controls that detect the causes and the actions that lower the risk. Severity, detection and the RPN are calculated.",
    types: TYPES,
    relations: [
      { label: "can fail as", source: "Process step", target: "Failure mode" },
      { label: "leads to", source: "Failure mode", target: "Effect", sourceHandle: "top", targetHandle: "bottom" },
      { label: "caused by", source: "Failure mode", target: "Cause" },
      { label: "detected by", source: "Cause", target: "Control" },
      { label: "mitigated by", source: "Cause", target: "Recommended action" },
    ],
    rules: [
      {
        id: "rule_fmea_high_rpn",
        name: "High RPN",
        type: "Cause",
        expression: "[RPN] >= 100",
        outcome: { kind: "tag", label: "High RPN", color: "#dc2626" },
      },
      {
        id: "rule_fmea_action_needed",
        name: "A high RPN needs an action",
        type: "Cause",
        expression: '[RPN] >= 100 and none of "mitigated by"',
        outcome: { kind: "issue", severity: "warning", message: "The RPN is 100 or more and no action is planned." },
      },
      {
        id: "rule_fmea_cause_missing",
        name: "Every failure mode has a cause",
        type: "Failure mode",
        expression: 'none of "caused by"',
        outcome: { kind: "issue", severity: "warning", message: "No cause has been analysed yet." },
      },
      {
        id: "rule_fmea_effect_missing",
        name: "Every failure mode has an effect",
        type: "Failure mode",
        expression: 'none of "leads to"',
        outcome: { kind: "issue", severity: "warning", message: "No effect is named, so there is no severity." },
      },
    ],
  },
  example: {
    name: "Cover assembly · Process FMEA",
    description: "Process FMEA of a cover assembly: placing the gasket, screwing the cover, leak test.",
  },
};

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
      {
        name: "Good unit rejected",
        effects: [["Unnecessary rework", 3]],
        causes: [{ name: "Leak limit set too tight", occurrence: 2, controls: [["Review of rejected units", 3]] }],
      },
    ],
  },
];

const COLUMN = { step: 0, failure: 360, effect: 720, cause: 720, control: 1080, action: 1080 };
const ROW = 170;

/** One diagram per process step. */
function diagramOf(step: StepDef) {
  const diagram = new ExampleDiagram(PROCESS_FMEA);
  let row = 0;
  const stepNode = diagram.element("Process step", step.name, {}, { x: COLUMN.step, y: 0 }, step.description);
  for (const failure of step.failures) {
    const top = row;
    const failureNode = diagram.element("Failure mode", failure.name, {}, { x: COLUMN.failure, y: top * ROW });
    diagram.link("can fail as", stepNode, failureNode);
    for (const [name, severity] of failure.effects) {
      const before = diagram.nodes.size;
      const effect = diagram.element("Effect", name, { severity: String(severity) }, { x: COLUMN.effect, y: row * ROW });
      if (diagram.nodes.size > before) row += 1;
      diagram.link("leads to", failureNode, effect);
    }
    for (const cause of failure.causes) {
      const causeNode = diagram.element("Cause", cause.name, { occurrence: String(cause.occurrence) }, { x: COLUMN.cause, y: row * ROW });
      diagram.link("caused by", failureNode, causeNode);
      let side = row;
      for (const [name, detection] of cause.controls ?? []) {
        const before = diagram.nodes.size;
        const control = diagram.element("Control", name, { detection: String(detection) }, { x: COLUMN.control, y: side * ROW });
        if (diagram.nodes.size > before) side += 1;
        diagram.link("detected by", causeNode, control);
      }
      for (const [name, responsible, due, status] of cause.actions ?? []) {
        const action = diagram.element("Recommended action", name, { responsible, due, status }, { x: COLUMN.action, y: side * ROW });
        side += 1;
        diagram.link("mitigated by", causeNode, action);
      }
      row = Math.max(row + 1, side);
    }
    row = Math.max(row, top + 1);
  }
  stepNode.position.y = Math.max(0, ((row - 1) * ROW) / 2);
  return diagram;
}

export function processFmeaFile() {
  return libraryFile(
    PROCESS_FMEA,
    STEPS.map((step, index) => diagramOf(step).view(10 + index, step.name, step.description)),
  );
}
