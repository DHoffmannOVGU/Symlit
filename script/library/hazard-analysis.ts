import { attribute, ExampleDiagram, libraryFile, type LibraryDef, type SheetDef, type TypeDef } from "./common";

/*
 * Library metamodel "Hazard analysis": what a function of a vehicle can do
 * wrong, which hazard that is, in which situations it harms somebody, and the
 * safety goal that follows, after the hazard analysis and risk assessment of
 * ISO 26262 (part 3). Severity, exposure and controllability give the ASIL,
 * looked up in the standard's table as it is published in DOT HS 812 557
 * (NHTSA, public domain), table 15; the thresholds of time for E2 and E4 are
 * from the same report. A goal takes the highest ASIL of what it prevents.
 * That a situation must not be split until its exposure, and with it the
 * ASIL, drops: M. Kemmann, dissertation, TU Kaiserslautern, section 2.1.2.
 * The method is a table and has no notation of its own, so the elements are
 * plain cards, tagged with their ASIL, and the form is a sheet.
 * Examples: an unmanned protective vehicle with published ratings, and a
 * parking brake with ratings made up for the example.
 */

/*
 * In numbers, because lookup() takes no text as a key. Read from the top: what
 * no row names needs no ASIL, and is managed by ordinary
 * quality management (QM).
 */
const ASIL_TABLE = [
  "S ; E ; C ; ASIL",
  "3 ; 4 ; 3 ; D",
  "3 ; 4 ; 2 ; C",
  "3 ; 3 ; 3 ; C",
  "2 ; 4 ; 3 ; C",
  "3 ; 4 ; 1 ; B",
  "3 ; 3 ; 2 ; B",
  "3 ; 2 ; 3 ; B",
  "2 ; 4 ; 2 ; B",
  "2 ; 3 ; 3 ; B",
  "1 ; 4 ; 3 ; B",
  "3 ; 3 ; 1 ; A",
  "3 ; 2 ; 2 ; A",
  "3 ; 1 ; 3 ; A",
  "2 ; 4 ; 1 ; A",
  "2 ; 3 ; 2 ; A",
  "2 ; 2 ; 3 ; A",
  "1 ; 4 ; 2 ; A",
  "1 ; 3 ; 3 ; A",
  "* ; * ; * ; QM",
].join("\n");

const GUIDE_WORDS = ["loss of function", "more than intended", "less than intended", "intermittent", "wrong direction", "not requested", "stuck"];

const levelOf = (asil: string) => `if(${asil} = "D", 4, if(${asil} = "C", 3, if(${asil} = "B", 2, if(${asil} = "A", 1, 0))))`;
const ASIL_OF_LEVEL = 'if([ASIL level] = 4, "D", if([ASIL level] = 3, "C", if([ASIL level] = 2, "B", if([ASIL level] = 1, "A", "QM"))))';

/** A rating such as S3 as its number; empty as long as it is not chosen. */
const numberOf = (rating: string, letter: string, highest: number): string =>
  highest < 0 ? `[${rating}]` : `if([${rating}] = "${letter}${highest}", ${highest}, ${numberOf(rating, letter, highest - 1)})`;

/**
 * The highest ASIL of what these related elements have. It is "open" while one
 * of them is, so that a rating nobody has made yet never looks like a low one.
 */
const highestAsil = (related: string, of: string, none = '"open"') => [
  attribute("ASIL", "related", `The highest ASIL of ${of}; open while one of them is not rated`, {
    formula: `if(count(of ${related}) = 0, ${none}, if(count(of ${related} where [ASIL] = "open") > 0, "open", ${ASIL_OF_LEVEL}))`,
  }),
  attribute("ASIL level", "related", "The ASIL as a number, to find the highest: QM and open are 0, D is 4", { formula: `ifempty(max([ASIL level] of ${related}), 0)` }),
];

/* A hazardous event has an ASIL when all three ratings are there, of one hazard in one situation. */
const IS_RATED =
  '[severity] is set and [controllability] is set and count(of "occurs in") = 1 and count(of "occurs in" where [exposure] is set) = 1 and count(of incoming "gives rise to") = 1';

/* The events of the same hazard that are at least as bad in severity and controllability. */
const AS_BAD = '[ASIL] != "open" and [severity level] >= own [severity level] and [controllability level] >= own [controllability level]';

const TYPES: TypeDef[] = [
  {
    name: "Function",
    nodeType: "actiondef",
    kind: "Behavior",
    icon: "Activity",
    color: "#475569",
    description: "Something the analysed system does for the vehicle or its driver.",
    position: { x: 0, y: 260 },
    attributes: highestAsil('"can fail as"', "its malfunctions"),
  },
  {
    name: "Malfunction",
    nodeType: "concerndef",
    kind: "Concern",
    icon: "Unplug",
    color: "#d97706",
    description: "A way in which the function does not do what it should, whatever the cause. The guide words help to find them all.",
    position: { x: 380, y: 260 },
    attributes: [
      attribute("guide word", "list", "Which question it answers: what if the function did this?", { options: GUIDE_WORDS }),
      attribute("no hazard because", "text", "Why it harms nobody, where it leads to no hazard"),
      ...highestAsil('"leads to"', "the hazards it leads to", 'if([no hazard because] is set, "QM", "open")'),
    ],
  },
  {
    name: "Hazard",
    nodeType: "concerndef",
    kind: "Concern",
    icon: "TriangleAlert",
    color: "#ea580c",
    description: "What the malfunction means for the whole vehicle, as somebody in or beside it would notice it. Several malfunctions can lead to the same hazard.",
    position: { x: 760, y: 260 },
    attributes: highestAsil('"gives rise to"', "its hazardous events"),
  },
  {
    name: "Situation",
    nodeType: "eventdef",
    kind: "Event",
    icon: "Route",
    color: "#0891b2",
    description: "The operational situation: where the vehicle is and what it is doing when the hazard appears. Only as detailed as the harm depends on it.",
    position: { x: 1152, y: 520 },
    attributes: [
      attribute("exposure", "list", "How often the vehicle is in it: E0 as good as never, E1 very rarely, E2 rarely, E3 now and then, E4 often", { options: ["E0", "E1", "E2", "E3", "E4"] }),
      attribute("share of time", "number", "Share of the operating time, where the exposure is rated by duration: about 1 % is E2, more than 10 % is E4; it can stay empty", { unit: "%" }),
      attribute("exposure level", "derived", "The exposure as a number", { formula: numberOf("exposure", "E", 4) }),
      attribute("reason for E", "text", "Why this exposure"),
    ],
  },
  {
    name: "Rated item",
    abstract: true,
    nodeType: "eventdef",
    kind: "Event",
    icon: "Gauge",
    color: "#64748b",
    description: "What is tagged with its ASIL in a diagram. Use one of its two kinds: a hazardous event, or a safety goal.",
    position: { x: 1330, y: -20 },
    attributes: [],
  },
  {
    name: "Hazardous event",
    nodeType: "eventdef",
    kind: "Event",
    icon: "Siren",
    color: "#dc2626",
    description: "A hazard in one operational situation, and who it harms. Rated as if no safety mechanism of the system helped.",
    position: { x: 1140, y: 260 },
    attributes: [
      attribute("severity", "list", "How badly people are hurt: S0 not at all, S1 lightly to moderately, S2 severely, S3 so that they may die", { options: ["S0", "S1", "S2", "S3"] }),
      attribute("exposure", "related", "From its operational situation", { formula: 'only([exposure] of "occurs in")' }),
      attribute("controllability", "list", "Whether drivers and others can avoid the harm: C0 in general, C1 simply, C2 normally, C3 hardly or not", { options: ["C0", "C1", "C2", "C3"] }),
      attribute("reason", "text", "Why this severity and this controllability"),
      attribute("ASIL table", "table", "ASIL by severity, exposure and controllability (ISO 26262-3, as in DOT HS 812 557, table 15)", { value: ASIL_TABLE }),
      attribute("ASIL", "related", "Automotive safety integrity level: A (lowest) to D (highest), or QM where quality management is enough, also for S0, E0 and C0; open while a rating is missing", {
        formula: `if(${IS_RATED}, lookup([ASIL table], [severity level], [exposure level], [controllability level]), "open")`,
      }),
      attribute("ASIL level", "related", "The ASIL as a number, to find the highest: QM and open are 0, D is 4", { formula: levelOf("[ASIL]") }),
      attribute("hazard", "related", "The hazard it belongs to", { formula: 'only([name] of incoming "gives rise to")' }),
      attribute("severity level", "derived", "The severity as a number", { formula: numberOf("severity", "S", 3) }),
      attribute("exposure level", "related", "The exposure as a number", { formula: 'only([exposure level] of "occurs in")' }),
      attribute("controllability level", "derived", "The controllability as a number", { formula: numberOf("controllability", "C", 3) }),
      attribute("share of time", "related", "Of its operational situation, 0 where none is given", { unit: "%", formula: 'sum([share of time] of "occurs in" where [share of time] is set)' }),
      attribute("share together", "related", "Share of the time of all situations in which its hazard does at least this harm, each situation once; too high where they overlap", {
        unit: "%",
        formula:
          `if([ASIL] = "open", 0, sum(sum([share of time] / sum(count(of incoming "occurs in" where [hazard] = own [hazard] and ${AS_BAD}) of "occurs in") ` +
          `of "gives rise to" where ${AS_BAD} and [share of time] > 0) of incoming "gives rise to"))`,
      }),
      attribute("exposure together", "related", "The exposure those situations have together, as a number; never lower than its own", {
        formula: 'if([ASIL] = "open", 0, max([exposure level], if([share together] > 10, 4, if([share together] > 1, 3, 0))))',
      }),
      attribute("ASIL together", "related", "The ASIL if those situations were one", {
        formula: 'if([ASIL] = "open", "open", lookup([ASIL table], [severity level], [exposure together], [controllability level]))',
      }),
    ],
  },
  {
    name: "Safety goal",
    nodeType: "requirementdef",
    kind: "Need",
    icon: "ShieldCheck",
    color: "#16a34a",
    description: "What the system must ensure so that the hazardous events do not happen: an aim for the whole vehicle, not a technical solution.",
    position: { x: 1520, y: 260 },
    attributes: [
      ...highestAsil('incoming "prevented by"', "the hazardous events it prevents"),
      attribute("safe state", "text", "The state without unreasonable risk that the system goes to when something fails"),
      attribute("fault tolerant time", "number", "How long the malfunction may last before the hazardous event can happen; it can stay empty", { unit: "ms" }),
    ],
  },
];

const SHEETS: SheetDef[] = [
  {
    id: "haraform",
    name: "Hazard analysis",
    description: "The form of the analysis: one row per hazardous event, with its rating and its safety goal.",
    levels: [
      { type: "Function", columns: [{ header: "Function", value: "name" }] },
      { type: "Malfunction", relationship: "can fail as", direction: "outgoing", columns: [{ header: "Malfunction", value: "name" }] },
      { type: "Hazard", relationship: "leads to", direction: "outgoing", columns: [{ header: "Hazard", value: "name" }] },
      {
        type: "Hazardous event",
        relationship: "gives rise to",
        direction: "outgoing",
        columns: [
          { header: "Situation", value: 'list([name] of "occurs in")' },
          { header: "Hazardous event", value: "name" },
          { header: "S", value: "[severity]" },
          { header: "E", value: "[exposure]" },
          { header: "C", value: "[controllability]" },
          { header: "ASIL", value: "[ASIL]" },
          { header: "Reason", value: "[reason]" },
          { header: "Safety goal", value: 'list([name] of "prevented by")' },
        ],
      },
    ],
  },
  {
    id: "safetygoals",
    name: "Safety goals",
    description: "Every safety goal, the highest ASIL first: what the development goes on with.",
    levels: [
      {
        type: "Safety goal",
        sortBy: "[ASIL level]",
        descending: true,
        columns: [
          { header: "Safety goal", value: "name" },
          { header: "ASIL", value: "[ASIL]" },
          { header: "Safe state", value: "[safe state]" },
          { header: "Fault tolerant time ms", value: "[fault tolerant time]" },
          { header: "Hazards", value: 'list([hazard] of incoming "prevented by")' },
          { header: "Hazardous events", value: 'count(of incoming "prevented by")' },
        ],
      },
    ],
  },
  {
    id: "guidewords",
    name: "Guide words",
    description: "Every function against every guide word. An empty cell is a question nobody has answered yet.",
    levels: [
      {
        type: "Function",
        columns: [
          { header: "Function", value: "name" },
          ...GUIDE_WORDS.map((word) => ({
            header: word[0].toUpperCase() + word.slice(1),
            value: `list([name] of "can fail as" where [guide word] = "${word}")`,
          })),
        ],
      },
    ],
  },
];

const ASIL_TAGS: Array<[asil: string, color: string]> = [
  ["D", "#b91c1c"],
  ["C", "#ea580c"],
  ["B", "#d97706"],
  ["A", "#ca8a04"],
  ["QM", "#64748b"],
];

export const HAZARD_ANALYSIS: LibraryDef = {
  id: "library-hazard-analysis",
  name: "Hazard analysis",
  version: 1,
  description:
    "Which malfunctions of a vehicle's system can hurt people, how serious each case is and what must be ensured: the hazard analysis and risk assessment (HARA) of ISO 26262. The ASIL follows from severity, exposure and controllability, and each safety goal takes the highest one. Take it first, to find out what must not happen; then a Fault tree for how it could happen all the same. For faults in production take Process FMEA.",
  metamodel: {
    name: "Hazard analysis",
    description:
      "Metamodel for a hazard analysis and risk assessment: functions, their malfunctions, the hazards these lead to, the hazardous events in each operational situation with severity, exposure and controllability, and the safety goals. The ASILs are calculated. For road vehicles; other fields rate risk by other tables.",
    types: TYPES,
    relations: [
      { label: "can fail as", source: "Function", target: "Malfunction" },
      { label: "leads to", source: "Malfunction", target: "Hazard" },
      { label: "gives rise to", source: "Hazard", target: "Hazardous event" },
      { label: "occurs in", source: "Hazardous event", target: "Situation", sourceHandle: "bottom", targetHandle: "top", notation: { line: "dashed" } },
      { label: "prevented by", source: "Hazardous event", target: "Safety goal" },
      { label: "Hazardous event is a Rated item", source: "Hazardous event", target: "Rated item", edgeType: "generalization", sourceHandle: "top", targetHandle: "left" },
      { label: "Safety goal is a Rated item", source: "Safety goal", target: "Rated item", edgeType: "generalization", sourceHandle: "top", targetHandle: "right" },
    ],
    sheets: SHEETS,
    rules: [
      {
        id: "rule_ha_one_each",
        name: "A hazardous event is one hazard in one situation",
        type: "Hazardous event",
        expression: 'count(of "occurs in") != 1 or count(of incoming "gives rise to") != 1',
        outcome: { kind: "issue", severity: "error", message: "It needs exactly one hazard and one situation; its ASIL is not right. Make one hazardous event for each combination." },
      },
      {
        id: "rule_ha_rated",
        name: "Every hazardous event is rated",
        type: "Hazardous event",
        expression: '[severity] is not set or [controllability] is not set or any of "occurs in" has [exposure] is not set',
        outcome: { kind: "issue", severity: "warning", message: "Severity, exposure or controllability is missing, so it has no ASIL." },
      },
      {
        id: "rule_ha_goal",
        name: "Every ASIL has a safety goal",
        type: "Hazardous event",
        expression: '[ASIL level] > 0 and none of "prevented by"',
        outcome: { kind: "issue", severity: "error", message: "It has an ASIL, but no safety goal prevents it." },
      },
      {
        id: "rule_ha_split",
        name: "Situations are not split until the ASIL drops",
        type: "Hazardous event",
        expression: `${levelOf("[ASIL together]")} > [ASIL level]`,
        outcome: {
          kind: "issue",
          severity: "warning",
          message: "Its hazard does the same harm in other situations too, and together they last long enough for a higher ASIL. Join them, unless they overlap or differ in what matters.",
        },
      },
      {
        id: "rule_ha_reason",
        name: "A rating without an ASIL has a reason",
        type: "Hazardous event",
        expression: '[ASIL] = "QM" and [reason] is not set',
        outcome: { kind: "issue", severity: "warning", message: "It is rated QM, so no safety goal is needed; say why it is that harmless." },
      },
      {
        id: "rule_ha_exposure",
        name: "The exposure fits the share of time",
        type: "Situation",
        expression: '([share of time] > 10 and [exposure] != "E4") or ([share of time] > 1 and ([exposure] = "E0" or [exposure] = "E1" or [exposure] = "E2"))',
        outcome: { kind: "issue", severity: "warning", message: "It lasts longer than its exposure says: more than 1 % of the time is at least E3, more than 10 % is E4." },
      },
      {
        id: "rule_ha_malfunction",
        name: "Every malfunction leads to a hazard, or says why not",
        type: "Malfunction",
        expression: 'none of "leads to" and [no hazard because] is not set',
        outcome: { kind: "issue", severity: "warning", message: "It leads to no hazard yet, and nothing says why it is harmless." },
      },
      {
        id: "rule_ha_hazard",
        name: "Every hazard is looked at in a situation",
        type: "Hazard",
        expression: 'none of "gives rise to"',
        outcome: { kind: "issue", severity: "warning", message: "No hazardous event says in which situation it harms somebody." },
      },
      {
        id: "rule_ha_goal_used",
        name: "Every safety goal prevents something",
        type: "Safety goal",
        expression: 'none of incoming "prevented by"',
        outcome: { kind: "issue", severity: "warning", message: "No hazardous event needs this safety goal, so it has no ASIL." },
      },
      ...ASIL_TAGS.map(([asil, color]) => ({
        id: `rule_ha_tag_${asil.toLowerCase()}`,
        name: asil === "QM" ? "No ASIL: quality management" : `ASIL ${asil}`,
        type: "Rated item",
        expression: `[ASIL] = "${asil}"`,
        outcome: { kind: "tag", label: asil === "QM" ? "QM" : `ASIL ${asil}`, color },
      })),
    ],
  },
  example: {
    name: "Protective vehicle and parking brake · Hazard analysis",
    description:
      "Two hazard analyses. An unmanned vehicle that follows road works on the hard shoulder, in two of its modes, with the ratings of a published analysis; and an electric parking brake whose ratings are made up. In the parking brake one hazardous event has no safety goal, and a situation is split in two, which hides an ASIL D. Open Sheets for the form.",
  },
};

interface SituationDef {
  name: string;
  exposure: string;
  share?: string;
  reason: string;
}
interface EventDef {
  name: string;
  hazard: string;
  situation: string;
  severity: string;
  controllability: string;
  reason: string;
  goal?: string;
}
interface AnalysisDef {
  /** Function, malfunction, guide word, hazard. */
  failures: Array<[fn: string, malfunction: string, guideWord: string, hazard: string]>;
  situations: SituationDef[];
  events: EventDef[];
  goals: Record<string, { safeState?: string; time?: string }>;
  /** The goals and situations beside the events, from top to bottom, so that the lines do not cross. */
  beside: string[];
}

/*
 * Ratings and safety goals from T. Stolte et al., Hazard Analysis and Risk
 * Assessment for an Automated Unmanned Protective Vehicle (arXiv:1704.06140),
 * table II, rows 1 to 5; the wording is ours, and so are some of the reasons.
 */
const MANUAL: AnalysisDef = {
  failures: [
    ["Change the operating mode", "Changes mode unasked", "not requested", "Vehicle slows down unexpectedly"],
    ["Drive", "Accelerates unasked", "not requested", "Vehicle speeds up unexpectedly"],
    ["Brake", "Anti-lock braking acts unasked", "not requested", "Vehicle brakes fully without warning"],
    ["Brake", "Brakes without anti-lock", "loss of function", "Wheels lock and the vehicle cannot be steered"],
    ["Steer", "Steers unasked", "not requested", "Vehicle swerves"],
  ],
  situations: [
    { name: "Driven in a convoy", exposure: "E4", reason: "On every trip to the road works" },
    { name: "Driven beside other traffic", exposure: "E4", reason: "On every trip to the road works" },
  ],
  events: [
    { name: "Vehicle behind runs into the slowing vehicle", hazard: "Vehicle slows down unexpectedly", situation: "Driven in a convoy", severity: "S2", controllability: "C2", reason: "Keeping too little distance is common on motorways", goal: "No unintended change of mode" },
    { name: "Runs into the vehicle ahead", hazard: "Vehicle speeds up unexpectedly", situation: "Driven in a convoy", severity: "S3", controllability: "C0", reason: "So heavy that the driver has time to brake", goal: "No unintended acceleration" },
    { name: "Vehicle behind runs into the stopping vehicle", hazard: "Vehicle brakes fully without warning", situation: "Driven in a convoy", severity: "S2", controllability: "C3", reason: "Nobody behind expects full braking", goal: "No unintended anti-lock braking" },
    { name: "Slides out of its lane into others", hazard: "Wheels lock and the vehicle cannot be steered", situation: "Driven beside other traffic", severity: "S3", controllability: "C3", reason: "With locked wheels the driver cannot keep the lane", goal: "Anti-lock braking is ensured" },
    { name: "Swerves into others", hazard: "Vehicle swerves", situation: "Driven beside other traffic", severity: "S3", controllability: "C3", reason: "A full steering angle cannot be caught", goal: "No unintended steering" },
  ],
  goals: {
    "No unintended change of mode": {},
    "No unintended acceleration": {},
    "No unintended anti-lock braking": {},
    "Anti-lock braking is ensured": {},
    "No unintended steering": {},
  },
  beside: [
    "No unintended change of mode",
    "No unintended acceleration",
    "Driven in a convoy",
    "No unintended anti-lock braking",
    "Anti-lock braking is ensured",
    "Driven beside other traffic",
    "No unintended steering",
  ],
};

/* Same source, rows 10, 10a, 18 and 19. */
const SAFE_HALT: AnalysisDef = {
  failures: [
    ["Change the operating mode", "Leaves Safe Halt unasked", "not requested", "Unmanned vehicle rolls off"],
    ["Brake to a standstill", "Does not stop the vehicle", "loss of function", "Vehicle goes on although it should stand"],
  ],
  situations: [
    { name: "Cars pass in the right lane", exposure: "E4", reason: "On every use" },
    { name: "Trucks pass in the right lane", exposure: "E4", reason: "On every use" },
    { name: "Somebody at a vehicle on the hard shoulder", exposure: "E2", reason: "Breakdowns beside road works are rare" },
  ],
  events: [
    { name: "Car hits the vehicle that rolls into its lane", hazard: "Unmanned vehicle rolls off", situation: "Cars pass in the right lane", severity: "S3", controllability: "C1", reason: "It rolls slowly, a car can simply avoid it", goal: "No unintended change of mode" },
    { name: "Truck touches the vehicle that rolls into its lane", hazard: "Unmanned vehicle rolls off", situation: "Trucks pass in the right lane", severity: "S2", controllability: "C2", reason: "A truck avoids it less easily than a car", goal: "No unintended change of mode" },
    { name: "Truck touches the vehicle that goes on into its lane", hazard: "Vehicle goes on although it should stand", situation: "Trucks pass in the right lane", severity: "S2", controllability: "C2", reason: "A truck avoids it less easily than a car", goal: "It brakes to a standstill" },
    { name: "Somebody is caught between two vehicles", hazard: "Vehicle goes on although it should stand", situation: "Somebody at a vehicle on the hard shoulder", severity: "S2", controllability: "C1", reason: "It drives so slowly that they can step aside", goal: "It brakes to a standstill" },
  ],
  goals: { "No unintended change of mode": {}, "It brakes to a standstill": {} },
  beside: ["Cars pass in the right lane", "No unintended change of mode", "Trucks pass in the right lane", "It brakes to a standstill", "Somebody at a vehicle on the hard shoulder"],
};

/** Ratings made up for the example. */
const PARKING_BRAKE: AnalysisDef = {
  failures: [
    ["Hold the parked vehicle", "Lets go by itself", "loss of function", "Parked vehicle rolls away"],
    ["Hold the parked vehicle", "Holds too weakly", "less than intended", "Parked vehicle rolls away"],
    ["Hold the parked vehicle", "Acts while driving", "not requested", "Rear wheels brake while driving"],
    ["Release to drive off", "Does not release", "stuck", "Vehicle cannot drive off"],
  ],
  situations: [
    { name: "Parked on a dry slope", exposure: "E3", share: "7", reason: "7 % of the operating time" },
    { name: "Parked on a wet slope", exposure: "E3", share: "4", reason: "4 % of the operating time" },
    { name: "Driving on a country road", exposure: "E4", share: "20", reason: "20 % of the operating time" },
    { name: "Waiting on a level crossing", exposure: "E1", reason: "Less than once a year for most drivers" },
  ],
  events: [
    { name: "Hits somebody below on a dry slope", hazard: "Parked vehicle rolls away", situation: "Parked on a dry slope", severity: "S3", controllability: "C3", reason: "Nobody is in the vehicle to stop it", goal: "The parked vehicle stays where it is" },
    { name: "Hits somebody below on a wet slope", hazard: "Parked vehicle rolls away", situation: "Parked on a wet slope", severity: "S3", controllability: "C3", reason: "Nobody is in the vehicle to stop it", goal: "The parked vehicle stays where it is" },
    { name: "Skids off the road", hazard: "Rear wheels brake while driving", situation: "Driving on a country road", severity: "S3", controllability: "C3", reason: "Locked rear wheels make it skid at once", goal: "The parking brake does not act while driving" },
    { name: "Vehicle behind runs into it", hazard: "Rear wheels brake while driving", situation: "Driving on a country road", severity: "S2", controllability: "C2", reason: "Those behind normally keep enough distance" },
    { name: "Train hits the vehicle", hazard: "Vehicle cannot drive off", situation: "Waiting on a level crossing", severity: "S3", controllability: "C3", reason: "The train cannot stop in time", goal: "The parking brake can always be released" },
  ],
  goals: {
    "The parked vehicle stays where it is": { safeState: "Brake applied and locked without power", time: "500" },
    "The parking brake does not act while driving": { safeState: "Brake released, driver warned", time: "100" },
    "The parking brake can always be released": { safeState: "Brake released by hand" },
  },
  beside: [
    "Parked on a dry slope",
    "The parked vehicle stays where it is",
    "Parked on a wet slope",
    "The parking brake does not act while driving",
    "Driving on a country road",
    "The parking brake can always be released",
    "Waiting on a level crossing",
  ],
};

const COLUMN = 400;
/** From one to the next in the last column, where the goals and situations stand. */
const BESIDE = 170;

/** Drawn from left to right, as the form is read. */
function analysisDiagram({ failures, situations, events, goals, beside }: AnalysisDef) {
  const diagram = new ExampleDiagram(HAZARD_ANALYSIS);
  const ROW = ((beside.length - 1) * BESIDE) / (events.length - 1);
  const placeBeside = (name: string) => {
    if (!beside.includes(name)) throw new Error(`${name} has no place beside the hazardous events`);
    return { x: 4 * COLUMN + 60, y: beside.indexOf(name) * BESIDE };
  };
  /** In the middle of what it is joined to. */
  const middle = (rows: number[]) => (Math.min(...rows) + Math.max(...rows)) / 2;
  const eventRows = (keep: (event: EventDef) => boolean) => events.flatMap((event, row) => (keep(event) ? [row] : []));

  const failureRows = failures.map(([, , , hazard]) => {
    const same = failures.filter((failure) => failure[3] === hazard);
    return { hazard, same };
  });
  const rowOfHazard = (hazard: string) => middle(eventRows((event) => event.hazard === hazard));
  const rowOfFailure = failures.map((failure, index) => {
    const { hazard, same } = failureRows[index];
    return rowOfHazard(hazard) + (same.indexOf(failure) - (same.length - 1) / 2);
  });
  failures.forEach(([fn, malfunction, guideWord, hazard], index) => {
    const rows = rowOfFailure.filter((_, other) => failures[other][0] === fn);
    const fnNode = diagram.element("Function", fn, {}, { x: 0, y: middle(rows) * ROW });
    const malfunctionNode = diagram.element("Malfunction", malfunction, { "guide word": guideWord }, { x: COLUMN, y: rowOfFailure[index] * ROW });
    diagram.link("can fail as", fnNode, malfunctionNode);
    diagram.link("leads to", malfunctionNode, diagram.element("Hazard", hazard, {}, { x: 2 * COLUMN, y: rowOfHazard(hazard) * ROW }));
  });
  events.forEach((event, row) => {
    const eventNode = diagram.element(
      "Hazardous event",
      event.name,
      { severity: event.severity, controllability: event.controllability, reason: event.reason },
      { x: 3 * COLUMN, y: row * ROW },
    );
    diagram.link("gives rise to", diagram.element("Hazard", event.hazard, {}, { x: 0, y: 0 }), eventNode);
    const situation = situations.find(({ name }) => name === event.situation)!;
    const situationNode = diagram.element(
      "Situation",
      situation.name,
      { exposure: situation.exposure, "share of time": situation.share ?? "", "reason for E": situation.reason },
      placeBeside(situation.name),
    );
    diagram.link("occurs in", eventNode, situationNode);
    if (!event.goal) return;
    const goal = goals[event.goal];
    const goalNode = diagram.element(
      "Safety goal",
      event.goal,
      { "safe state": goal.safeState ?? "", "fault tolerant time": goal.time ?? "" },
      placeBeside(event.goal),
    );
    diagram.link("prevented by", eventNode, goalNode);
  });
  return diagram;
}

const SOURCE = "Ratings and safety goals: T. Stolte et al., arXiv:1704.06140, table II; the wording and some of the reasons are ours.";

export function hazardAnalysisFile() {
  return libraryFile(HAZARD_ANALYSIS, [
    analysisDiagram(MANUAL).view(10, "Manual mode", `An unmanned protective vehicle while somebody drives it to the road works. ${SOURCE}`),
    analysisDiagram(SAFE_HALT).view(11, "Safe Halt", `The same vehicle standing on the hard shoulder with nobody in it. ${SOURCE}`),
    analysisDiagram(PARKING_BRAKE).view(12, "Parking brake", "An electric parking brake, with ratings made up for the example. One hazardous event lacks a safety goal, and the slope is split into dry and wet."),
  ]);
}
