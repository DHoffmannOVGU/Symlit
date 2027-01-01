import { attribute, ExampleDiagram, libraryFile, notationSymbol, symbolIconName, type LibraryDef, type SheetDef, type TypeDef } from "./common";

/*
 * Library metamodel "Fault tree": an unwanted event is traced through gates
 * (AND, OR, 2 of 3) down to basic events, after the fault tree analysis of
 * IEC 61025. Works out each probability, what every event contributes to the
 * top event, and which single failures cause it. The
 * gates are calculated one by one, which is exact as long as no basic event
 * reaches a gate by two ways; a rule says where that is not so. Beside the
 * probabilities, a basic event can be marked as occurred: every fault it
 * triggers through the gates is then tagged, up to the top event.
 * Drawn in the usual notation: the gate's symbol, a circle for a basic event
 * and a diamond for an undeveloped one, each under a box with its name.
 * Examples: a safety instrumented function with a published result, and a
 * pump stop with 2-of-3 voting.
 */

/* The distinctive shapes of fault tree gates and events. */
const OR_SHAPE = '<path d="M32 4v7M12 56c1-21 7-36 20-45 13 9 19 24 20 45-11-8-29-8-40 0z"/>';
const SYMBOLS = [
  notationSymbol("ftandgate", "AND gate", '<path d="M32 4v8M12 56V32a20 20 0 0 1 40 0v24zM32 56v6"/>'),
  notationSymbol("ftorgate", "OR gate", `${OR_SHAPE}<path d="M32 50v12"/>`),
  notationSymbol(
    "ftvotinggate",
    "2 of 3 gate",
    `${OR_SHAPE}<path d="M32 50v12"/><path stroke-width="2" d="M21 31c0-5 7-5 7-1 0 3-7 6-7 10h7M34 27l-3 15M37 29h6l-4 5c6 0 5 7 0 7-2 0-3-1-3-2"/>`,
  ),
  notationSymbol("ftbasicevent", "Basic event", '<path d="M32 4v6"/><circle cx="32" cy="35" r="25"/>'),
  notationSymbol("ftundeveloped", "Undeveloped event", '<path d="M32 4v6M32 10l27 25-27 25L5 35z"/>'),
];
const NOTATION = { shape: "symbol-under-name", showTypeLabel: false } as const;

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
  `max([contribution] * if(type = "AND gate", 1, if(type = "2 of 3 gate", ` +
  "([input sum] - own [probability]) - (([input sum] - own [probability]) ^ 2 - ([input squares] - own [probability] ^ 2)), " +
  `(1 - [probability]) / (1 - own [probability])) * own [probability] / [probability]) of ${PARENTS})`;

const SINGLE = `count(of ${PARENTS} where type = "OR gate" and [single failure] = "yes") > 0`;

/* What if: how many inputs must have occurred for the gate to follow. */
const TRIGGERED =
  `if(count(of ${INPUTS} where [occurred] = "yes") >= if(type = "AND gate", max(count(of ${INPUTS}), 1), if(type = "2 of 3 gate", 2, 1)), "yes", "no")`;

const TYPES: TypeDef[] = [
  {
    name: "Fault tree event",
    abstract: true,
    nodeType: "eventdef",
    kind: "Event",
    icon: "Radio",
    color: "#64748b",
    description: "Anything that can go wrong in the tree. Use one of its two kinds: a fault, or a basic event.",
    position: { x: 450, y: 0 },
    attributes: [],
  },
  {
    name: "Fault",
    abstract: true,
    nodeType: "eventdef",
    kind: "Event",
    icon: "TriangleAlert",
    color: "#dc2626",
    description: "The top event, or a fault on the way to it. Use one of its three gates, which say how its inputs cause it.",
    position: { x: 100, y: 300 },
    attributes: [
      attribute("occurred", "related", "Whether the events that are marked as occurred trigger it, through its gate", { formula: TRIGGERED }),
      attribute("allowed probability", "number", "The most it may be, for example from a risk assessment; it can stay empty"),
      attribute("probability", "related", "From the probabilities of its inputs, which must be independent of each other", {
        formula: `if(type = "AND gate", ${AND}, if(type = "2 of 3 gate", ${TWO_OF_THREE}, ${OR}))`,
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
  ...[
    { name: "AND gate", symbol: "ftandgate", description: "A fault that happens when all of its inputs do.", x: -220 },
    { name: "OR gate", symbol: "ftorgate", description: "A fault that happens when any of its inputs does.", x: 100 },
    { name: "2 of 3 gate", symbol: "ftvotinggate", description: "A fault that happens when at least two of its three inputs do, as with three sensors that vote.", x: 420 },
  ].map(
    (gate): TypeDef => ({
      name: gate.name,
      nodeType: "eventdef",
      kind: "Event",
      icon: symbolIconName(gate.symbol),
      color: "#dc2626",
      description: gate.description,
      position: { x: gate.x, y: 560 },
      attributes: [],
      style: NOTATION,
    }),
  ),
  {
    name: "Basic event",
    nodeType: "concerndef",
    kind: "Concern",
    icon: symbolIconName("ftbasicevent"),
    style: NOTATION,
    color: "#d97706",
    description: "A failure that is not taken apart further. Its probability is given, or worked out from a failure rate.",
    position: { x: 800, y: 300 },
    attributes: [
      attribute("occurred", "list", "What if: choose yes to see which faults it triggers; the probabilities stay as they are", { value: "no", options: ["no", "yes"] }),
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
    name: "Undeveloped event",
    nodeType: "concerndef",
    kind: "Concern",
    icon: symbolIconName("ftundeveloped"),
    style: NOTATION,
    color: "#d97706",
    description: "A failure that could be taken apart further but is not, because it matters little or too little is known. Calculated like a basic event.",
    position: { x: 800, y: 560 },
    attributes: [],
  },
  {
    name: "Component",
    nodeType: "partdef",
    kind: "Object",
    icon: "Boxes",
    color: "#0891b2",
    description: "The part of the system whose failure a basic event is.",
    position: { x: 1160, y: 300 },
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
          { header: "Gate", value: "type" },
          { header: "Inputs", value: 'list([name] of "has input")' },
          { header: "Occurred", value: "[occurred]" },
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
    "What has to go wrong for an unwanted event to happen: faults joined by AND, OR and 2-of-3 gates down to basic events, as in a fault tree analysis (IEC 61025). Calculates every probability from given values or failure rates, what each event contributes to the top event, and which single failures are enough to cause it. Mark events as occurred to see what they trigger.",
  metamodel: {
    name: "Fault tree",
    description:
      "Metamodel for a fault tree analysis: a top event, the faults that lead to it through gates, the basic events at the bottom and the components they belong to. The inputs of a gate count as independent: a cause that several share is a basic event of its own. Each basic event belongs in one place of a tree.",
    types: TYPES,
    relations: [
      { label: "Fault is a Fault tree event", source: "Fault", target: "Fault tree event", edgeType: "generalization", sourceHandle: "top", targetHandle: "left" },
      { label: "Basic event is a Fault tree event", source: "Basic event", target: "Fault tree event", edgeType: "generalization", sourceHandle: "top", targetHandle: "right" },
      ...["AND gate", "OR gate", "2 of 3 gate"].map((gate) => ({
        label: `${gate} is a Fault`,
        source: gate,
        target: "Fault",
        edgeType: "generalization" as const,
        sourceHandle: "top",
        targetHandle: "bottom",
      })),
      { label: "Undeveloped event is a Basic event", source: "Undeveloped event", target: "Basic event", edgeType: "generalization", sourceHandle: "top", targetHandle: "bottom" },
      { label: "has input", source: "Fault", target: "Fault tree event", sourceHandle: "right", targetHandle: "bottom", notation: { target: "none", hideName: true } },
      { label: "can fail by", source: "Component", target: "Basic event", sourceHandle: "left", targetHandle: "right", notation: { line: "dashed", target: "none" } },
    ],
    symbols: SYMBOLS,
    sheets: SHEETS,
    rules: [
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
        type: "2 of 3 gate",
        expression: 'count(of "has input") != 3',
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
        outcome: { kind: "tag", label: "Alone enough", color: "#d97706" },
      },
      {
        id: "rule_ft_occurred",
        name: "An event that has occurred, or is triggered",
        type: "Fault tree event",
        expression: '[occurred] = "yes"',
        outcome: { kind: "tag", label: "Occurred", color: "#dc2626" },
      },
    ],
  },
  example: {
    name: "Safety shutdown · Fault tree",
    description:
      "Two fault trees: a safety function with two detection paths and two valves, with the numbers of a published example, and a pump stop with 2-of-3 voting that is more probable to fail than allowed. In the pump stop, two stuck level switches are marked as occurred, which triggers the top event. Open Sheets for what to improve first.",
  },
};

interface EventDef {
  name: string;
  component: string;
  undeveloped?: true;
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
const levelSwitch = (letter: string, occurred = "no"): EventDef => ({
  name: `Level switch ${letter} stuck`,
  component: `Level switch ${letter}`,
  values: { ...proofTested("0.000002", "8760"), occurred },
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
    { name: "High level not detected", gate: "2 of 3", inputs: [levelSwitch("A", "yes"), levelSwitch("B", "yes"), levelSwitch("C")] },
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
    { name: "Contactor welded", component: "Contactor", undeveloped: true, values: { "probability from": "given", "given probability": "0.0001" } },
  ],
};

const COLUMN = 310;
const ROW = 210;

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
      const event = diagram.element(input.undeveloped ? "Undeveloped event" : "Basic event", input.name, input.values, { x, y: depth * ROW });
      const component = diagram.element("Component", input.component, {}, { x, y: componentRow * ROW });
      diagram.link("can fail by", component, event, {}, ["top", "bottom"]);
      return event;
    }
    const children = input.inputs.map((child) => draw(child, depth + 1));
    const x = (children[0].position.x + children[children.length - 1].position.x) / 2;
    const fault = diagram.element(`${input.gate} gate`, input.name, { "allowed probability": input.allowed ?? "" }, { x, y: depth * ROW });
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
