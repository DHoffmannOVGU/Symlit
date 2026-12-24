/*
 * What a check on a requirement has to do (#299, #343), as Given / When / Then; requirement-check.test.ts
 * plays every case. A requirement holds one check, read on the elements it is "satisfied by", unless it
 * says that it follows another relationship. Expected is what a person would expect, with the reason
 * where one could argue.
 *
 * Values: 5 a number, [5, "kg"] with a unit, "" empty, true/false Yes/No, "=…" a formula, else a text.
 */
import type { CheckRelationship } from "./requirement-check";

export type Value = number | boolean | string | [number | string, string];
export type Outcome = "passed" | "failed" | "undecided" | "unallocated" | "mistake" | "units";
export interface Then {
  /** The requirement as a whole. */
  outcome: Outcome;
  /** The elements named as breaking it, as not decidable, and as not concerned. */
  failing?: string[];
  undecided?: string[];
  leftOut?: string[];
  /** What the requirement's status reads. */
  status?: string;
}
export interface Case {
  id: string;
  group: string;
  title: string;
  check: string;
  requirement?: Record<string, Value>;
  elements: Record<string, Record<string, Value>>;
  /** Default: every element satisfies the requirement, once. */
  satisfiedBy?: string[];
  /** The relationship the check follows, when it says so. */
  follows?: CheckRelationship;
  /** Attributes on the "satisfied by" lines, by element. */
  onLine?: Record<string, Record<string, Value>>;
  /** Other relationships: source, name, target. */
  also?: [string, string, string][];
  verifications?: Array<"open" | "passed" | "failed">;
  span?: number;
  then: Then;
  /** Why this is what a user expects, where one could argue. */
  because?: string;
}

const many = "One requirement, several elements";
const belong = "Which elements belong to the requirement";
const lacks = "Not every element has the value";
const together = "The limit is for all of them together";
const limits = "Where the limit comes from";
const kinds = "Kinds of values";
const status = "Status and verifications";
const wrong = "Mistakes and gaps";

export const CASES: Case[] = [
  // --- one, many, none
  { id: "M01", group: many, title: "one element keeps the limit", check: "[spacing] <= 500", elements: { Tube: { spacing: 322 } }, then: { outcome: "passed" } },
  { id: "M02", group: many, title: "one element breaks it and is named", check: "[spacing] <= 500", elements: { Tube: { spacing: 565 } }, then: { outcome: "failed", failing: ["Tube"] } },
  { id: "M03", group: many, title: "exactly on the limit is within it", check: "[spacing] <= 500", elements: { Tube: { spacing: 500 } }, then: { outcome: "passed" } },
  { id: "M04", group: many, title: "three elements all keep it", check: "[spacing] <= 500", elements: { East: { spacing: 322 }, West: { spacing: 325 }, Link: { spacing: 90 } }, then: { outcome: "passed" } },
  { id: "M05", group: many, title: "one of three breaks it: failed, and only that one is named", check: "[spacing] <= 500", elements: { East: { spacing: 322 }, West: { spacing: 565 }, Link: { spacing: 90 } }, then: { outcome: "failed", failing: ["West"] } },
  { id: "M06", group: many, title: "two of three break it: both are named", check: "[spacing] <= 500", elements: { East: { spacing: 600 }, West: { spacing: 565 }, Link: { spacing: 90 } }, then: { outcome: "failed", failing: ["East", "West"] } },
  { id: "M07", group: many, title: "no element satisfies it yet: not passed", check: "[spacing] <= 500", elements: {}, then: { outcome: "unallocated", status: "not allocated" } },
  { id: "M08", group: many, title: "an element that breaks the limit but is not joined to the requirement does not matter", check: "[spacing] <= 500", elements: { East: { spacing: 322 }, Shaft: { spacing: 900 } }, satisfiedBy: ["East"], then: { outcome: "passed" } },
  { id: "M09", group: many, title: "the same line drawn in two diagrams names the element once", check: "[spacing] <= 500", elements: { East: { spacing: 565 } }, satisfiedBy: ["East", "East"], then: { outcome: "failed", failing: ["East"] } },
  { id: "M10", group: many, title: "elements of different types that share the attribute are all read", check: "[noise] <= 70", elements: { Pump: { noise: 65 }, Fan: { noise: 74 } }, then: { outcome: "failed", failing: ["Fan"] } },
  { id: "M11", group: many, title: "one is enough: at least one of two brakes stops the bike", check: 'any of "satisfied by" has [deceleration] >= 5', elements: { Front: { deceleration: 6 }, Rear: { deceleration: 3 } }, then: { outcome: "passed" } },
  { id: "M12", group: many, title: "one is enough, but none does", check: 'any of "satisfied by" has [deceleration] >= 5', elements: { Front: { deceleration: 4 }, Rear: { deceleration: 3 } }, then: { outcome: "failed" } },
  { id: "M13", group: many, title: "redundancy: at least two satisfy it", check: 'count(of "satisfied by") >= 2', elements: { "Pump A": {}, "Pump B": {} }, then: { outcome: "passed" } },
  { id: "M14", group: many, title: "redundancy is missing: only one", check: 'count(of "satisfied by") >= 2', elements: { "Pump A": {} }, then: { outcome: "failed" } },

  // --- which elements belong to it
  { id: "B01", group: belong, title: "the line is drawn the other way: element, satisfies, requirement", check: "[spacing] <= 500", elements: { East: { spacing: 565 } }, satisfiedBy: [], also: [["East", "satisfies", "R"]], then: { outcome: "failed", failing: ["East"] }, because: "SysML draws it this way, and own metamodels do too. Read only as \"satisfied by\", the requirement looks unallocated." },
  { id: "B02", group: belong, title: "the relationship has another name", check: "[spacing] <= 500", follows: { relationship: "applies to", direction: "outgoing" }, elements: { East: { spacing: 565 } }, satisfiedBy: [], also: [["R", "applies to", "East"]], then: { outcome: "failed", failing: ["East"] }, because: "Names are the person's own, so the requirement's type has to say which relationship its check follows." },
  { id: "B03", group: belong, title: "joined to a whole, but the value is on its part: said, not guessed", check: "[runtime] >= 6", elements: { Light: { mass: 90 }, Battery: { runtime: 7 } }, satisfiedBy: ["Light"], also: [["Light", "consists of", "Battery"]], then: { outcome: "mistake" }, because: "The person joins the battery, or gives the light a runtime of its own." },
  { id: "B04", group: belong, title: "a test that verifies the requirement is not read as an element", check: "[spacing] <= 500", elements: { East: { spacing: 322 }, Test: { spacing: 900 } }, satisfiedBy: ["East"], also: [["R", "verified by", "Test"]], then: { outcome: "passed" } },

  // --- not every element has it
  { id: "L01", group: lacks, title: "a part without the attribute contributes otherwise: it is left out and listed", check: "[runtime] >= 6", elements: { Battery: { runtime: 7 }, Housing: { mass: 40 } }, then: { outcome: "passed", leftOut: ["Housing"] }, because: "The housing carries the battery; it has no runtime of its own." },
  { id: "L02", group: lacks, title: "the part that has it breaks the limit, the other has none", check: "[runtime] >= 6", elements: { Battery: { runtime: 5 }, Housing: { mass: 40 } }, then: { outcome: "failed", failing: ["Battery"], leftOut: ["Housing"] } },
  { id: "L03", group: lacks, title: "no element has the attribute: a mistake, not passed", check: "[runtime] >= 6", elements: { Housing: { mass: 40 }, Lens: { mass: 5 } }, then: { outcome: "mistake" }, because: "Probably misspelt or joined to the wrong elements." },
  { id: "L04", group: lacks, title: "it has the attribute, but no value yet: not decided", check: "[runtime] >= 6", elements: { Battery: { runtime: "" } }, then: { outcome: "undecided", undecided: ["Battery"] } },
  { id: "L05", group: lacks, title: "one keeps it, one has no value yet: not decided, so not passed", check: "[runtime] >= 6", elements: { "Battery A": { runtime: 7 }, "Battery B": { runtime: "" } }, then: { outcome: "undecided", undecided: ["Battery B"] } },
  { id: "L06", group: lacks, title: "one breaks it, one has no value yet: failed already", check: "[runtime] >= 6", elements: { "Battery A": { runtime: 5 }, "Battery B": { runtime: "" } }, then: { outcome: "failed", failing: ["Battery A"], undecided: ["Battery B"] } },
  { id: "L07", group: lacks, title: "a calculated value that cannot be calculated: not decided", check: "[runtime] >= 6", elements: { Battery: { energy: 30, power: 0, runtime: "=[energy] / [power]" } }, then: { outcome: "undecided", undecided: ["Battery"] } },
  { id: "L08", group: lacks, title: "asking whether a value is there is a check too", check: "[certificate] is set", elements: { Motor: { certificate: "TÜV 123" }, Charger: { certificate: "" } }, then: { outcome: "failed", failing: ["Charger"] } },
  { id: "L09", group: lacks, title: "two parts of the check are about different elements", check: "[runtime] >= 6 and [weight] <= 120", elements: { Battery: { runtime: 7 }, Housing: { weight: 100 } }, then: { outcome: "passed" }, because: "Each element has the part of the check that concerns it, and keeps it." },
  { id: "L10", group: lacks, title: "two parts of the check, one broken by the element it concerns", check: "[runtime] >= 6 and [weight] <= 120", elements: { Battery: { runtime: 7 }, Housing: { weight: 130 } }, then: { outcome: "failed", failing: ["Housing"] } },
  { id: "L11", group: lacks, title: "either of two values will do, and the element has only one of them", check: "[total] <= 13 or [removal] >= 80", elements: { Plant: { removal: 85 } }, then: { outcome: "passed" } },
  { id: "L12", group: lacks, title: "asking whether a value is there, where the element has no such attribute", check: "[certificate] is set", elements: { Motor: { certificate: "TÜV 123" }, Charger: { mass: 2 } }, then: { outcome: "failed", failing: ["Charger"] }, because: "Here a missing attribute is just what the check is after." },

  // --- together
  { id: "T01", group: together, title: "three parts weigh less than 120 together", check: 'sum([mass] of "satisfied by") <= 120', elements: { LED: { mass: 20 }, Battery: { mass: 50 }, Housing: { mass: 40 } }, then: { outcome: "passed" } },
  { id: "T02", group: together, title: "each is below the limit, together they are above", check: 'sum([mass] of "satisfied by") <= 120', elements: { LED: { mass: 40 }, Battery: { mass: 50 }, Housing: { mass: 45 } }, then: { outcome: "failed" } },
  { id: "T03", group: together, title: "together, and one has no value yet: not decided", check: 'sum([mass] of "satisfied by") <= 120', elements: { LED: { mass: 40 }, Battery: { mass: "" } }, then: { outcome: "undecided" } },
  { id: "T04", group: together, title: "written without sum, it is read on each: the trap", check: "[mass] <= 120", elements: { LED: { mass: 40 }, Battery: { mass: 50 }, Housing: { mass: 45 } }, then: { outcome: "passed" }, because: "Right as written, though the person may have meant the total. The editor has to say \"each\" beside the check." },
  { id: "T05", group: together, title: "a limit for each and one for all in one check", check: '[mass] <= 60 and sum([mass] of "satisfied by") <= 120', elements: { LED: { mass: 20 }, Battery: { mass: 50 } }, then: { outcome: "passed" } },
  { id: "T06", group: together, title: "the total of what is inside the element that satisfies it", check: 'sum([mass] of "consists of") <= 120', elements: { Light: {}, Battery: { mass: 50 }, Housing: { mass: 90 } }, satisfiedBy: ["Light"], also: [["Light", "consists of", "Battery"], ["Light", "consists of", "Housing"]], then: { outcome: "failed", failing: ["Light"] } },
  { id: "T07", group: together, title: "how far apart they may be", check: 'max([level] of "satisfied by") - min([level] of "satisfied by") <= 5', elements: { Left: { level: 10 }, Right: { level: 18 } }, then: { outcome: "failed" } },
  { id: "T08", group: together, title: "together, and one part has no mass at all: it is left out and listed", check: 'sum([mass] of "satisfied by") <= 120', elements: { Battery: { mass: 50 }, Software: { version: "1.2" } }, then: { outcome: "passed", leftOut: ["Software"] } },
  { id: "T09", group: together, title: "each or all: each at most 60, or 120 together", check: '[mass] <= 60 or sum([mass] of "satisfied by") <= 120', elements: { LED: { mass: 50 }, Battery: { mass: 50 }, Housing: { mass: 50 } }, then: { outcome: "passed" } },
  { id: "T10", group: together, title: "each compared with all: no part is more than half of the total", check: '[mass] <= 0.5 * sum([mass] of "satisfied by")', elements: { LED: { mass: 40 }, Battery: { mass: 50 }, Housing: { mass: 30 } }, then: { outcome: "passed" } },
  { id: "T11", group: together, title: "the same with the total as a value of the requirement", check: "[mass] <= 0.5 * own [total]", requirement: { total: '=sum([mass] of "satisfied by")' }, elements: { LED: { mass: 40 }, Battery: { mass: 70 }, Housing: { mass: 20 } }, then: { outcome: "failed", failing: ["Battery"] } },

  // --- the limit
  { id: "G01", group: limits, title: "the limit is a value of the requirement", check: "[spacing] <= own [limit]", requirement: { limit: 500 }, elements: { East: { spacing: 322 }, West: { spacing: 565 } }, then: { outcome: "failed", failing: ["West"] } },
  { id: "G02", group: limits, title: "the requirement's limit is still empty: not decided", check: "[spacing] <= own [limit]", requirement: { limit: "" }, elements: { East: { spacing: 322 } }, then: { outcome: "undecided", undecided: ["East"] } },
  { id: "G03", group: limits, title: "the requirement and the element both have the attribute", check: "[mass] <= own [mass]", requirement: { mass: 120 }, elements: { Light: { mass: 110 } }, then: { outcome: "passed" } },
  { id: "G04", group: limits, title: "a different limit on each line", check: "[length] <= link [limit]", elements: { "Old lock": { length: 290 }, "New lock": { length: 360 } }, onLine: { "Old lock": { limit: 294 }, "New lock": { limit: 366 } }, then: { outcome: "passed" } },
  { id: "G05", group: limits, title: "a different limit on each line, one broken", check: "[length] <= link [limit]", elements: { "Old lock": { length: 300 }, "New lock": { length: 360 } }, onLine: { "Old lock": { limit: 294 }, "New lock": { limit: 366 } }, then: { outcome: "failed", failing: ["Old lock"] } },
  { id: "G06", group: limits, title: "a limit from below and one from above", check: "[width] >= 2 and [width] <= 3", elements: { A: { width: 2.5 }, B: { width: 3.5 } }, then: { outcome: "failed", failing: ["B"] } },
  { id: "G07", group: limits, title: "one of two ways to meet it", check: "[total] <= 13 or [removal] >= 80", elements: { "Plant A": { total: 15, removal: 85 }, "Plant B": { total: 12, removal: 60 } }, then: { outcome: "passed" } },
  { id: "G08", group: limits, title: "one of two ways, and only that value is known", check: "[total] <= 13 or [removal] >= 80", elements: { Plant: { total: 12, removal: "" } }, then: { outcome: "passed" } },
  { id: "G09", group: limits, title: "a condition on when it applies", check: 'not [stage] = "final" or [spacing] <= 500', elements: { East: { stage: "final", spacing: 322 }, Pilot: { stage: "draft", spacing: 900 } }, then: { outcome: "passed" } },
  { id: "G10", group: limits, title: "limit in g, value in kg: the units are reported", check: "[mass] <= own [limit]", requirement: { limit: [120, "g"] }, elements: { Light: { mass: [0.5, "kg"] } }, then: { outcome: "units" }, because: "0.5 <= 120 holds for the bare numbers, though 500 g is too much." },
  { id: "G11", group: limits, title: "a unit written in the check", check: "[spacing] <= 500 m", elements: { East: { spacing: [322, "m"] } }, then: { outcome: "passed" }, because: "This is how the limit stands in the standard." },
  { id: "G12", group: limits, title: "a bare limit, and the elements use different units", check: "[mass] <= 120", elements: { LED: { mass: [90, "g"] }, Battery: { mass: [0.5, "kg"] } }, then: { outcome: "units" }, because: "Both numbers are below 120, but 0.5 kg is 500 g. This only happens with several elements." },

  // --- kinds of values
  { id: "K01", group: kinds, title: "a calculated value", check: "[runtime] >= 6", elements: { Battery: { energy: 35, power: 5, runtime: "=[energy] / [power]" } }, then: { outcome: "passed" } },
  { id: "K02", group: kinds, title: "Yes or No", check: "[waterproof]", elements: { Housing: { waterproof: true }, Plug: { waterproof: false } }, then: { outcome: "failed", failing: ["Plug"] } },
  { id: "K03", group: kinds, title: "one text out of several", check: '[class] = "IP67" or [class] = "IP68"', elements: { Housing: { class: "IP67" }, Plug: { class: "IP54" } }, then: { outcome: "failed", failing: ["Plug"] } },
  { id: "K04", group: kinds, title: "a date", check: '[delivery] <= "2027-03-31"', elements: { Motor: { delivery: "2027-02-01" }, Frame: { delivery: "2027-05-01" } }, then: { outcome: "failed", failing: ["Frame"] } },
  { id: "K05", group: kinds, title: "a text where a number is needed: not decided, with the reason", check: "[runtime] >= 6", elements: { Battery: { runtime: "about seven" } }, then: { outcome: "undecided", undecided: ["Battery"] } },
  { id: "K06", group: kinds, title: "never above the limit while time passes", check: "max([level] over time) <= 40", elements: { Tank: { level: "~starts at 0 changes by 5 per h" } }, span: 10, then: { outcome: "failed", failing: ["Tank"] } },
  { id: "K07", group: kinds, title: "above the limit on the way, fine at the end, written plainly", check: "[level] <= 40", elements: { Tank: { level: "~starts at 50 changes by 0 - 5 per h" } }, span: 10, then: { outcome: "failed", failing: ["Tank"] }, because: "Validate checks rules and ranges over the whole span; a requirement should not be laxer." },

  // --- status
  { id: "S01", group: status, title: "the check passes and nothing else verifies it: verified", check: "[spacing] <= 500", elements: { East: { spacing: 322 } }, then: { outcome: "passed", status: "verified" } },
  { id: "S02", group: status, title: "a typed 'passed' does not outweigh a check that fails (#343)", check: "[spacing] <= 500", elements: { East: { spacing: 565 } }, verifications: ["passed"], then: { outcome: "failed", failing: ["East"], status: "failed" } },
  { id: "S03", group: status, title: "the check passes, a test is still open", check: "[spacing] <= 500", elements: { East: { spacing: 322 } }, verifications: ["open"], then: { outcome: "passed", status: "in verification" } },
  { id: "S04", group: status, title: "the check passes, a test failed", check: "[spacing] <= 500", elements: { East: { spacing: 322 } }, verifications: ["failed"], then: { outcome: "passed", status: "failed" } },
  { id: "S05", group: status, title: "the check cannot be decided, a test passed: not verified yet", check: "[spacing] <= 500", elements: { East: { spacing: "" } }, verifications: ["passed"], then: { outcome: "undecided", undecided: ["East"], status: "in verification" } },
  { id: "S06", group: status, title: "no check: the status is as today", check: "", elements: { East: { spacing: 565 } }, verifications: ["passed"], then: { outcome: "passed", status: "verified" } },
  { id: "S07", group: status, title: "no check and no test: not verified", check: "", elements: { East: { spacing: 565 } }, then: { outcome: "passed", status: "not verified" } },

  // --- mistakes
  { id: "E01", group: wrong, title: "a name no element has, because it is misspelt", check: "[spacng] <= 500", elements: { East: { spacing: 565 } }, then: { outcome: "mistake" } },
  { id: "E02", group: wrong, title: "a check that cannot be read", check: "[spacing] <=", elements: { East: { spacing: 565 } }, then: { outcome: "mistake" } },
  { id: "E03", group: wrong, title: "a calculation instead of a check", check: "[spacing] * 2", elements: { East: { spacing: 565 } }, then: { outcome: "mistake" } },
  { id: "E04", group: wrong, title: "a requirement's value read without own", check: "[spacing] <= [limit]", requirement: { limit: 500 }, elements: { East: { spacing: 322 } }, then: { outcome: "mistake" }, because: "[limit] is looked for on the element. The message should offer own [limit]." },
  { id: "E05", group: wrong, title: "a misspelt name beside a right one is not hidden", check: "[spacing] <= 500 and [widht] >= 2", elements: { East: { spacing: 322, width: 1 } }, then: { outcome: "mistake" } },
];
