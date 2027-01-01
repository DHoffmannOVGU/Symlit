import { attribute, ExampleDiagram, libraryFile, type LibraryDef, type SheetDef, type TypeDef } from "./common";

/*
 * Library metamodel "Fault tree": an unwanted event is traced through gates
 * (AND, OR, 2 of 3) down to basic events, after the fault tree analysis of
 * IEC 61025. Works out each probability, what every event contributes to the
 * top event, and which single failures cause it. The
 * gates are calculated one by one, which is exact as long as no basic event
 * reaches a gate by two ways; a rule says where that is not so.
 * Examples: a safety instrumented function with a published result, and a
 * pump stop with 2-of-3 voting.
 */

const INPUTS = '"has input"';
const PARENTS = 'incoming "has input"';

/* Small numbers are added up directly: 1 - exp(-x) would lose their digits. */
const AND = `if(min([probability] of ${INPUTS}) = 0, 0, exp(sum(ln([probability]) of ${INPUTS})))`;
const OR =
  `if(max([probability] of ${INPUTS}) = 1, 1, if(sum([probability] of ${INPUTS}) < 0.000001, ` +
  `sum([probability] of ${INPUTS}), 1 - exp(sum(ln(1 - [probability]) of ${INPUTS}))))`;
/* ab + ac + bc - 2abc, written with the sums of the powers so that the three may differ. */
const TWO_OF_THREE =
  `(sum([probability] of ${INPUTS}) ^ 2 - sum([probability] ^ 2 of ${INPUTS})) / 2 - ` +
  `(sum([probability] of ${INPUTS}) ^ 3 - 3 * sum([probability] of ${INPUTS}) * sum([probability] ^ 2 of ${INPUTS}) + 2 * sum([probability] ^ 3 of ${INPUTS})) / 3`;

/*
 * Criticality importance, handed down gate by gate: the gate's own, times how
 * strongly the gate follows this input, times this probability over the gate's.
 */
const CONTRIBUTION_OF_INPUT =
  `max([contribution] * if([gate] = "AND", 1, if([gate] = "OR", ` +
  "(1 - [probability]) / (1 - own [probability]), " +
  "([input sum] - own [probability]) - (([input sum] - own [probability]) ^ 2 - ([input squares] - own [probability] ^ 2))" +
  `) * own [probability] / [probability]) of ${PARENTS})`;

const SINGLE = `count(of ${PARENTS} where [gate] = "OR" and [single failure] = "yes") > 0`;

const TYPES: TypeDef[] = [
  {
    name: "Fault tree event",
    nodeType: "eventdef",
    kind: "Event",
    icon: "Radio",
    color: "#64748b",
    description: "Anything that can go wrong in the tree. Use one of its two kinds: a fault, or a basic event.",
    position: { x: 400, y: 0 },
    attributes: [],
  },
  {
    name: "Fault",
    nodeType: "eventdef",
    kind: "Event",
    icon: "TriangleAlert",
    color: "#dc2626",
    description: "The top event, or a fault on the way to it. Its gate says how its inputs cause it: all of them (AND), any of them (OR), or 2 of 3.",
    position: { x: 0, y: 300 },
    attributes: [
      attribute("gate", "list", "How the inputs cause it: AND all of them, OR any of them, 2 of 3 at least two of its three", {
        value: "OR",
        options: ["AND", "OR", "2 of 3"],
      }),
      attribute("allowed probability", "number", "The most it may be, for example from a risk assessment; it can stay empty"),
      attribute("probability", "related", "From the probabilities of its inputs, which must be independent of each other", {
        formula: `if([gate] = "AND", ${AND}, if([gate] = "OR", ${OR}, ${TWO_OF_THREE}))`,
      }),
      attribute("contribution", "related", "Share of the top event's probability that goes away if this never happens", {
        unit: "%",
        formula: `ifempty(${CONTRIBUTION_OF_INPUT}, 100)`,
      }),
      attribute("single failure", "related", "Whether it causes the top event alone; yes for the top event itself", {
        formula: `if(count(of ${PARENTS}) = 0 or ${SINGLE}, "yes", "no")`,
      }),
      attribute("top event", "related", "The event at the top of its tree", {
        formula: `if(count(of ${PARENTS}) = 0, own name, only([top event] of ${PARENTS}))`,
      }),
      attribute("repeated events", "related", "How often a basic event below comes in by one more way; above 0 the probability is not right", {
        formula: `[ways in] - count(along ${INPUTS} where type = "Basic event")`,
      }),
      attribute("ways in", "related", "How many ways lead down to basic events", {
        formula: `sum([ways in] of ${INPUTS})`,
      }),
      attribute("input sum", "related", "The probabilities of its inputs added up, for the contribution under a 2 of 3 gate", {
        formula: `sum([probability] of ${INPUTS})`,
      }),
      attribute("input squares", "related", "Their squares added up, for the same", { formula: `sum([probability] ^ 2 of ${INPUTS})` }),
    ],
  },
  {
    name: "Basic event",
    nodeType: "concerndef",
    kind: "Concern",
    icon: "CircleDot",
    color: "#d97706",
    description: "A failure that is not taken apart further. Its probability is given, or worked out from a failure rate.",
    position: { x: 800, y: 300 },
    attributes: [
      attribute("probability from", "list", "Where its probability comes from: given; a failure rate over a mission time; over the time between proof tests, for a failure nobody notices; or over the repair time, for one that is noticed", {
        value: "given",
        options: ["given", "mission time", "proof tests", "repair"],
      }),
      attribute("given probability", "number", "For given: the probability itself, from 0 to 1"),
      attribute("failure rate", "number", "For the other three: failures per hour", { unit: "1/h" }),
      attribute("time", "number", "For mission time its length, for proof tests the time from one to the next", { unit: "h" }),
      attribute("repair time", "number", "For repair and proof tests: mean time to repair it once it is found", { unit: "h" }),
      attribute("probability", "derived", "Given, or worked out from the failure rate; for proof tests the mean over the time between two", {
        formula:
          'if([probability from] = "given", [given probability], if([probability from] = "mission time", ' +
          "if([failure rate] * [time] < 0.000001, [failure rate] * [time], 1 - exp(-[failure rate] * [time])), " +
          'if([probability from] = "proof tests", ' +
          "if([failure rate] * [time] < 0.0001, [failure rate] * [time] / 2, 1 - (1 - exp(-[failure rate] * [time])) / ([failure rate] * [time])) + [failure rate] * ifempty([repair time], 0), " +
          "[failure rate] * [repair time] / (1 + [failure rate] * [repair time]))))",
      }),
      attribute("contribution", "related", "Share of the top event's probability that goes away if this never happens", {
        unit: "%",
        formula: CONTRIBUTION_OF_INPUT,
      }),
      attribute("single failure", "related", "Whether it causes the top event alone", { formula: `if(${SINGLE}, "yes", "no")` }),
      attribute("top event", "related", "The event at the top of its tree", { formula: `only([top event] of ${PARENTS})` }),
      attribute("ways in", "derived", "Always 1: the faults above add up the ways that lead down to basic events", { formula: "1" }),
    ],
  },
  {
    name: "Component",
    nodeType: "partdef",
    kind: "Object",
    icon: "Boxes",
    color: "#0891b2",
    description: "The part of the system whose failure a basic event is.",
    position: { x: 800, y: 620 },
    attributes: [
      attribute("largest contribution", "related", "The contribution of its most important failure", {
        unit: "%",
        formula: 'max([contribution] of "can fail by")',
      }),
    ],
  },
];

const SHEETS: SheetDef[] = [
  {
    id: "basicevents",
    name: "What to improve first",
    description: "Every basic event, the one that contributes most to the top event first.",
    levels: [
      {
        type: "Basic event",
        sortBy: "[contribution]",
        descending: true,
        columns: [
          { header: "Basic event", value: "name" },
          { header: "Top event", value: "[top event]" },
          { header: "Component", value: 'list([name] of incoming "can fail by")' },
          { header: "Contribution %", value: "round([contribution], 2)", chart: "bars" },
          { header: "Alone enough", value: "[single failure]" },
          { header: "Probability", value: "[probability]" },
          { header: "From", value: "[probability from]" },
          { header: "Failure rate 1/h", value: "[failure rate]" },
          { header: "Time h", value: "[time]" },
        ],
      },
    ],
  },
  {
    id: "gates",
    name: "Gates",
    description: "Every fault with its gate, its probability and what leads to it.",
    levels: [
      {
        type: "Fault",
        sortBy: "[contribution]",
        descending: true,
        columns: [
          { header: "Fault", value: "name" },
          { header: "Top event", value: "[top event]" },
          { header: "Gate", value: "[gate]" },
          { header: "Inputs", value: 'list([name] of "has input")' },
          { header: "Probability", value: "[probability]" },
          { header: "Allowed", value: "[allowed probability]" },
          { header: "Contribution %", value: "round([contribution], 2)" },
        ],
      },
    ],
  },
];

export const FAULT_TREE: LibraryDef = {
  id: "library-fault-tree",
  name: "Fault tree",
  version: 1,
  description:
    "What has to go wrong for an unwanted event to happen: faults joined by AND, OR and 2-of-3 gates down to basic events, as in a fault tree analysis (IEC 61025). Calculates every probability from given values or failure rates, what each event contributes to the top event, and which single failures are enough to cause it.",
  metamodel: {
    name: "Fault tree",
    description:
      "Metamodel for a fault tree analysis: a top event, the faults that lead to it through gates, the basic events at the bottom and the components they belong to. The inputs of a gate count as independent: a cause that several share is a basic event of its own. Each basic event belongs in one place of a tree.",
    types: TYPES,
    relations: [
      { label: "Fault is a Fault tree event", source: "Fault", target: "Fault tree event", edgeType: "generalization", sourceHandle: "top", targetHandle: "left" },
      { label: "Basic event is a Fault tree event", source: "Basic event", target: "Fault tree event", edgeType: "generalization", sourceHandle: "top", targetHandle: "right" },
      { label: "has input", source: "Fault", target: "Fault tree event", sourceHandle: "right", targetHandle: "bottom" },
      { label: "can fail by", source: "Component", target: "Basic event", sourceHandle: "top", targetHandle: "bottom" },
    ],
    sheets: SHEETS,
    rules: [
      // A card shows no attribute values, and a fault tree cannot be read without its gates.
      ...["AND", "OR", "2 of 3"].map((gate) => ({
        id: `rule_ft_gate_${gate.toLowerCase().replaceAll(" ", "_")}`,
        name: `${gate} gate`,
        type: "Fault",
        expression: `[gate] = "${gate}"`,
        outcome: { kind: "tag", label: gate, color: "#475569" },
      })),
      {
        id: "rule_ft_repeated",
        name: "A basic event reaches a gate by one way only",
        type: "Fault",
        expression: '[repeated events] > 0 and none of "has input" has [repeated events] > 0',
        outcome: {
          kind: "issue",
          severity: "error",
          message: "A basic event reaches this gate by more than one way, so the probabilities from here up are not right. Rearrange the tree so that the event is in it once.",
        },
      },
      {
        id: "rule_ft_voting",
        name: "A 2 of 3 gate has three inputs",
        type: "Fault",
        expression: '[gate] = "2 of 3" and count(of "has input") != 3',
        outcome: { kind: "issue", severity: "error", message: "A 2 of 3 gate needs exactly three inputs; its probability is not right." },
      },
      {
        id: "rule_ft_inputs",
        name: "Every fault has inputs",
        type: "Fault",
        expression: 'none of "has input"',
        outcome: { kind: "issue", severity: "warning", message: "Nothing leads to this fault yet, so it has no probability." },
      },
      {
        id: "rule_ft_allowed",
        name: "No fault is more probable than allowed",
        type: "Fault",
        expression: "[allowed probability] is set and [probability] > [allowed probability]",
        outcome: { kind: "issue", severity: "error", message: "It is more probable than allowed." },
      },
      {
        id: "rule_ft_data",
        name: "Every basic event has the numbers for its probability",
        type: "Basic event",
        expression:
          '([probability from] = "given" and [given probability] is not set) or ([probability from] != "given" and [failure rate] is not set) or ' +
          '([probability from] = "repair" and [repair time] is not set) or (([probability from] = "mission time" or [probability from] = "proof tests") and [time] is not set)',
        outcome: { kind: "issue", severity: "warning", message: "A number that its probability is worked out from is missing." },
      },
      {
        id: "rule_ft_placed",
        name: "Every basic event is in the tree",
        type: "Basic event",
        expression: 'none of incoming "has input"',
        outcome: { kind: "issue", severity: "warning", message: "No fault has this basic event as an input." },
      },
      {
        id: "rule_ft_single",
        name: "A single failure that causes the top event",
        type: "Basic event",
        expression: '[single failure] = "yes"',
        outcome: { kind: "tag", label: "Alone enough", color: "#dc2626" },
      },
    ],
  },
  example: {
    name: "Safety shutdown · Fault tree",
    description:
      "Two fault trees: a safety function with two detection paths and two valves, with the numbers of a published example, and a pump stop with 2-of-3 voting that is more probable to fail than allowed. Open Sheets for what to improve first.",
  },
};

interface EventDef {
  name: string;
  component: string;
  values: Record<string, string>;
}
interface FaultDef {
  name: string;
  gate: string;
  allowed?: string;
  inputs: Array<FaultDef | EventDef>;
}

const isFault = (input: FaultDef | EventDef): input is FaultDef => "gate" in input;

const proofTested = (rate: string, time: string) => ({ "probability from": "proof tests", "failure rate": rate, time, "repair time": "8" });
const sensor = (number: number): EventDef => ({
  name: `Sensor S${number} does not respond`,
  component: `Sensor S${number}`,
  values: proofTested("0.00000005", "35040"),
});
const valve = (number: number): EventDef => ({
  name: `Valve V${number} does not close`,
  component: `Valve V${number}`,
  values: proofTested("0.0000015", "8760"),
});
const levelSwitch = (letter: string): EventDef => ({
  name: `Level switch ${letter} stuck`,
  component: `Level switch ${letter}`,
  values: proofTested("0.000002", "8760"),
});

/** Structure and numbers from H. Jahanian, Basic Computations in Fault Tree Analysis (arXiv:2507.05509), Fig. 1; the names of the faults are ours. */
const SHUTDOWN: FaultDef = {
  name: "Safety function does not act",
  gate: "OR",
  allowed: "0.0001",
  inputs: [
    {
      name: "Hazard not detected",
      gate: "AND",
      inputs: [
        {
          name: "Path through the logic solver fails",
          gate: "OR",
          inputs: [
            sensor(1),
            sensor(2),
            { name: "Logic solver L1 fails", component: "Logic solver L1", values: { "probability from": "given", "given probability": "0.00056" } },
          ],
        },
        {
          name: "Path through the relay fails",
          gate: "OR",
          inputs: [
            sensor(3),
            {
              name: "Relay R1 fails",
              component: "Relay R1",
              values: { "probability from": "repair", "failure rate": "0.00000006", "repair time": "8" },
            },
          ],
        },
      ],
    },
    { name: "Both valves stay open", gate: "AND", inputs: [valve(1), valve(2)] },
  ],
};

/** Numbers made up for the example. */
const PUMP_STOP: FaultDef = {
  name: "Pump does not stop at high level",
  gate: "OR",
  allowed: "0.001",
  inputs: [
    { name: "High level not detected", gate: "2 of 3", inputs: [levelSwitch("A"), levelSwitch("B"), levelSwitch("C")] },
    {
      name: "Controller fails",
      component: "Controller",
      values: { "probability from": "repair", "failure rate": "0.0000005", "repair time": "24" },
    },
    {
      name: "Cable to the contactor breaks",
      component: "Cable",
      values: { "probability from": "mission time", "failure rate": "0.00000001", time: "87600" },
    },
    { name: "Contactor welded", component: "Contactor", values: { "probability from": "given", "given probability": "0.0001" } },
  ],
};

const COLUMN = 300;
const ROW = 230;

/** Drawn from the top event down; the components stand below their basic events. */
function treeDiagram(top: FaultDef) {
  const diagram = new ExampleDiagram(FAULT_TREE);
  const depthOf = (fault: FaultDef): number => 1 + Math.max(0, ...fault.inputs.map((input) => (isFault(input) ? depthOf(input) : 1)));
  const componentRow = depthOf(top);
  let column = 0;
  const draw = (input: FaultDef | EventDef, depth: number) => {
    if (!isFault(input)) {
      const x = column * COLUMN;
      column += 1;
      const event = diagram.element("Basic event", input.name, input.values, { x, y: depth * ROW });
      const component = diagram.element("Component", input.component, {}, { x, y: componentRow * ROW });
      diagram.link("can fail by", component, event, {}, ["top", "bottom"]);
      return event;
    }
    const children = input.inputs.map((child) => draw(child, depth + 1));
    const x = (children[0].position.x + children[children.length - 1].position.x) / 2;
    const fault = diagram.element("Fault", input.name, { gate: input.gate, "allowed probability": input.allowed ?? "" }, { x, y: depth * ROW });
    for (const child of children) diagram.link("has input", fault, child, {}, ["bottom", "top"]);
    return fault;
  };
  draw(top, 0);
  return diagram;
}

export function faultTreeFile() {
  return libraryFile(FAULT_TREE, [
    treeDiagram(SHUTDOWN).view(
      10,
      "Safety shutdown",
      "A safety function with two detection paths and two valves. Structure and numbers: H. Jahanian, Basic Computations in Fault Tree Analysis, arXiv:2507.05509.",
    ),
    treeDiagram(PUMP_STOP).view(11, "Pump stop", "A pump that must stop at high level: three switches vote, but single failures behind them count more."),
  ]);
}
