import assert from "node:assert/strict";
import test from "node:test";
import { parseFormula, printFormula, type ConditionNode, type ConditionOperator, type FormulaNode, type RelatedSelector } from "./formula";
import { parseRuleCondition, printRuleCondition, type RuleCondition, type RuleOperand } from "./rule-text";
import {
  expressionGives,
  printExpression,
  readCondition,
  readFormula,
  type Expr,
  type PathFunction,
  type ReferenceExpr,
  type TruthWord,
} from "./expression";
import { DERIVED_FORMULAS, RELATED_FORMULAS, RULE_CONDITIONS } from "./expression.fixture";

// --- Where an expression is written -----------------------------------------

type Place = "derived" | "related" | "rule";

const CORPUS: Array<[Place, string]> = [
  ...DERIVED_FORMULAS.map((text): [Place, string] => ["derived", text]),
  ...RELATED_FORMULAS.map((text): [Place, string] => ["related", text]),
  ...RULE_CONDITIONS.map((text): [Place, string] => ["rule", text]),
];

/** The one reader, for a place. */
function read(place: Place, text: string): Expr {
  if (place !== "rule") return readFormula(text, { related: place === "related" });
  const condition = readCondition(text);
  assert.ok(condition, `no condition: ${text}`);
  return condition;
}

const message = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  return "";
};

/** A tree without where its parts stand in the text. */
const shape = (tree: Expr | null): unknown =>
  JSON.parse(JSON.stringify(tree, (key, value) => (key === "start" || key === "end" ? undefined : value)));

// --- Today's three readers, in the one tree's terms ---------------------------

const referenceOf = (scope: "focus" | "own", from: { name: string; start?: number; end?: number }): ReferenceExpr => ({
  kind: "reference",
  scope,
  name: from.name,
  start: from.start,
  end: from.end,
});
/** Today's conditions hold a negative number as one value; a formula reads it as a minus in front of a number. */
const numberOf = (value: number): Expr => (value < 0 ? { kind: "negate", operand: { kind: "number", value: -value } } : { kind: "number", value });
const stepOf = (selector: RelatedSelector, where: ConditionNode | null) => ({ selector, where: where ? fromCondition(where) : null });

/** What follows `where` and `has`, and the condition of `if(…)`. */
function fromCondition(node: ConditionNode): Expr {
  if (node.kind !== "compare") return { kind: node.kind, left: fromCondition(node.left), right: fromCondition(node.right) };
  const left: Expr = node.field.kind === "attribute" ? referenceOf("focus", node.field) : { kind: "field", scope: "focus", field: node.field.kind };
  let right: Expr | null = null;
  if (!["exists", "missing", "is-true", "is-false"].includes(node.operator)) {
    if (node.own) right = referenceOf("own", node.own);
    else if (node.valueStart !== undefined) right = { kind: "text", value: node.value, start: node.valueStart, end: node.valueEnd };
    else if (["yes", "no", "true", "false"].includes(node.value)) right = { kind: "truth", value: node.value as TruthWord };
    else right = numberOf(Number(node.value));
  }
  return { kind: "compare", operator: node.operator, left, right };
}

/** A formula's value. */
function fromFormula(node: FormulaNode): Expr {
  switch (node.kind) {
    case "number":
      return { kind: "number", value: node.value };
    case "text":
      return { kind: "text", value: node.value };
    case "reference":
      return referenceOf("focus", node);
    case "negate":
      return { kind: "negate", operand: fromFormula(node.operand) };
    case "binary":
      return { kind: "binary", operator: node.operator, left: fromFormula(node.left), right: fromFormula(node.right) };
    case "call":
      return { kind: "call", name: node.name, args: node.args.map(fromFormula) };
    case "if":
      return { kind: "if", condition: fromCondition(node.condition), then: fromFormula(node.then), otherwise: fromFormula(node.otherwise) };
    case "chosen":
      return { kind: "call", name: "count", args: [referenceOf("focus", node)] };
    case "bound":
      return { kind: "call", name: node.which, args: [referenceOf("focus", node)] };
    case "aggregate": {
      const path = [stepOf(node.selector, node.where)];
      if (!node.route) return { kind: "aggregate", fn: node.fn as PathFunction, value: node.value ? fromFormula(node.value) : null, path };
      return {
        kind: "share",
        value: fromFormula(node.value!),
        operator: node.route.operator,
        limit: node.route.own ? referenceOf("own", node.route.own) : numberOf(node.route.limit),
        path,
        by: node.route.by ? referenceOf("focus", node.route.by) : null,
      };
    }
  }
}

function fromOperand(operand: RuleOperand): Expr {
  switch (operand.kind) {
    case "field":
      return { kind: "field", scope: "focus", field: operand.field };
    case "text":
      return { kind: "text", value: operand.value, start: operand.start, end: operand.end };
    case "truth":
      return { kind: "truth", value: operand.value as TruthWord };
    case "value":
      return fromFormula(operand.node);
  }
}

/** A model rule's condition. */
function fromRule(node: RuleCondition): Expr {
  switch (node.kind) {
    case "and":
    case "or":
      return { kind: node.kind, left: fromRule(node.left), right: fromRule(node.right) };
    case "not":
      return { kind: "not", operand: fromRule(node.operand) };
    case "compare":
      return { kind: "compare", operator: node.operator, left: fromOperand(node.left), right: node.right ? fromOperand(node.right) : null };
    case "related":
      return { kind: "quantified", quantifier: node.quantifier, path: [stepOf(node.selector, node.where)], has: node.has ? fromCondition(node.has) : null };
  }
}

/** Today's reader for a place: its tree in the one tree's terms, and the text today's printer gives. */
function today(place: Place, text: string): { tree: Expr; print: string } {
  if (place === "rule") {
    const condition = parseRuleCondition(text);
    assert.ok(condition, `no condition: ${text}`);
    return { tree: fromRule(condition), print: printRuleCondition(condition) };
  }
  const formula = parseFormula(text, { aggregates: place === "related" });
  return { tree: fromFormula(formula), print: printFormula(formula) };
}

/**
 * Where a tree of the one reader differs from today's, as a list; empty when
 * they are the same. Where a part stands in the text counts wherever today's
 * tree says it (today's formulas do not say it for a text in quotes).
 */
function differences(actual: unknown, expected: unknown, path = "tree"): string[] {
  const unlike = () => [`${path}: ${JSON.stringify(actual)} instead of ${JSON.stringify(expected)}`];
  if (expected === null || typeof expected !== "object") return Object.is(actual, expected) ? [] : unlike();
  if (actual === null || typeof actual !== "object") return unlike();
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return unlike();
    return expected.flatMap((item, index) => differences(actual[index], item, `${path}[${index}]`));
  }
  const want = expected as Record<string, unknown>;
  const have = actual as Record<string, unknown>;
  return [...new Set([...Object.keys(want), ...Object.keys(have)])].flatMap((key) => {
    if (want[key] !== undefined) return differences(have[key], want[key], `${path}.${key}`);
    return have[key] === undefined || key === "start" || key === "end" ? [] : [`${path}.${key}: only the one reader has it`];
  });
}

// --- The formulas and rules models hold -----------------------------------------

test("the corpus holds the formulas and rules of the example models, each once", () => {
  assert.equal(DERIVED_FORMULAS.length, 306);
  assert.equal(RELATED_FORMULAS.length, 462);
  assert.equal(RULE_CONDITIONS.length, 236);
  for (const texts of [DERIVED_FORMULAS, RELATED_FORMULAS, RULE_CONDITIONS]) assert.equal(new Set(texts).size, texts.length);
});

test("every formula and rule of the example models reads as today's three readers read it", () => {
  for (const [place, text] of CORPUS) {
    assert.deepEqual(differences(read(place, text), today(place, text).tree), [], `${place}: ${text}`);
  }
});

test("every formula and rule of the example models prints as today's printers print it", () => {
  // Today's printer takes the quotes off a text after where that reads as a
  // number or as yes/no ("5", "true"); a where compares with the text either
  // way. The one tree keeps what was written.
  const quotesKept = new Map([['count(of "connects" where [conjugated] = "true")', 'count(of "connects" where [conjugated] = true)']]);
  for (const [place, text] of CORPUS) {
    const print = printExpression(read(place, text));
    const before = today(place, text).print;
    if (quotesKept.has(text)) {
      assert.equal(before, quotesKept.get(text));
      assert.equal(print, text);
    } else {
      assert.equal(print, before, `${place}: ${text}`);
    }
  }
});

test("a formula or rule of the example models prints as it is written, and its print reads back the same", () => {
  // Written with parentheses, spacing or a short form that printing does not keep.
  const printedAnew = new Map([
    [
      "([higher is better] is true and [measured] < [target]) or ([higher is better] is false and [measured] > [target])",
      "[higher is better] is true and [measured] < [target] or [higher is better] is false and [measured] > [target]",
    ],
    ['[tier] = "Tier 2" and not ([certifications] = "ISO 14001")', '[tier] = "Tier 2" and not [certifications] = "ISO 14001"'],
    [
      "sqrt([v inf]^2 + 2 * [mu moon] / [r periapsis]) - sqrt([mu moon] / [r periapsis])",
      "sqrt([v inf] ^ 2 + 2 * [mu moon] / [r periapsis]) - sqrt([mu moon] / [r periapsis])",
    ],
    ["round(pi * ([diameter] / 2) ^ 2, 2)", "round(pi() * ([diameter] / 2) ^ 2, 2)"],
  ]);
  let anew = 0;
  for (const [place, text] of CORPUS) {
    const tree = read(place, text);
    const print = printExpression(tree);
    if (printedAnew.has(text)) anew += 1;
    assert.equal(print, printedAnew.get(text) ?? text, `${place}: ${text}`);
    assert.deepEqual(shape(read(place, print)), shape(tree), `${place}: ${text}`);
  }
  assert.equal(anew, printedAnew.size);
});

test("a name in a formula or rule is found again in its text", () => {
  // Renaming an attribute or a relationship rewrites the text from these places.
  let names = 0;
  const visit = (text: string, node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach((item) => visit(text, item));
    const part = node as { kind?: string; name?: string; value?: string; relationship?: string | null; start?: number; end?: number };
    const stands = (written: string) => {
      assert.equal(text.slice(part.start, part.end), written, text);
      names += 1;
    };
    if (part.kind === "reference") stands(`[${part.name}]`);
    else if (part.kind === "text") stands(`"${part.value}"`);
    else if (typeof part.relationship === "string") stands(`"${part.relationship}"`);
    Object.values(node).forEach((child) => visit(text, child));
  };
  for (const [place, text] of CORPUS) visit(text, read(place, text));
  assert.equal(names, 2482);
});

// --- One language in every place ---------------------------------------------------

const focus = (name: string): Expr => ({ kind: "reference", scope: "focus", name });
const own = (name: string): Expr => ({ kind: "reference", scope: "own", name });
const number = (value: number): Expr => ({ kind: "number", value });
const quoted = (value: string): Expr => ({ kind: "text", value });
const compare = (left: Expr, operator: ConditionOperator, right: Expr | null = null): Expr => ({ kind: "compare", operator, left, right });
const binary = (left: Expr, operator: "+" | "-" | "*" | "/" | "^", right: Expr): Expr => ({ kind: "binary", operator, left, right });
const joined = (kind: "and" | "or", left: Expr, right: Expr): Expr => ({ kind, left, right });
const not = (operand: Expr): Expr => ({ kind: "not", operand });
const outgoing = (relationship: string): RelatedSelector => ({ direction: "outgoing", relationship });

test("the same condition reads the same in a rule, in if(…), after where and after has", () => {
  const text = '[mass] + own [margin] >= [limit] * 2 and not name = own name or [released] and description contains "pump"';
  const expected = joined(
    "or",
    joined(
      "and",
      compare(binary(focus("mass"), "+", own("margin")), "greater-than-or-equal", binary(focus("limit"), "*", number(2))),
      not(compare({ kind: "field", scope: "focus", field: "name" }, "equals", { kind: "field", scope: "own", field: "name" })),
    ),
    joined("and", focus("released"), compare({ kind: "field", scope: "focus", field: "description" }, "contains", quoted("pump"))),
  );
  assert.deepEqual(shape(readCondition(text)), expected);

  const inIf = readFormula(`if(${text}, 1, 0)`);
  assert.deepEqual(shape(inIf.kind === "if" ? inIf.condition : null), expected);

  const afterWhere = readFormula(`count(of "consists of" where ${text})`, { related: true });
  assert.deepEqual(shape(afterWhere.kind === "aggregate" ? afterWhere.path[0].where : null), expected);

  // A phrase has no parentheses of its own, so several conditions for it go in parentheses.
  const phrase = readCondition(`any of "consists of" where (${text}) has (${text})`);
  assert.deepEqual(shape(phrase?.kind === "quantified" ? phrase.path[0].where : null), expected);
  assert.deepEqual(shape(phrase?.kind === "quantified" ? phrase.has : null), expected);
});

test("what one place read and another refused reads in every place", () => {
  const refusedToday: Array<[Place, string]> = [
    // #216: two attributes are compared the same way in if(…) and in a rule.
    ["derived", "if([measured] >= [target], 1, 0)"],
    ["rule", "[measured] >= own [target]"],
    // #181: where and has calculate, and own may stand on either side.
    ["rule", 'any of "carries" has [capacity] * [count] < own [range] / 2'],
    ["related", 'count(of "stops at" where [level] - own [base level] > 3)'],
    ["related", 'sum([grist mass] of incoming "includes step" where own [kind] = "lautering")'],
    // #271: a related element's name against this element's.
    ["related", 'count(of "same as" where name = own name)'],
    // #272: a yes/no attribute alone is a condition.
    ["derived", "if([refrigerated], 4, 20)"],
    ["rule", "[refrigerated] and [temperature] < 8"],
    // #287: own in what an aggregate adds up, also inside if(…).
    ["related", 'sum(1 - (1 - [population] / own [population]) ^ own [car load] of "stops at" where [level] > 0)'],
    ["related", '[floors] - sum((([level] - own [base level]) / own [floors]) ^ own [car load] of "stops at" where [level] < own [top level])'],
    // #183: a condition calculates.
    ["derived", "if(round([mass]) > 2, 1, 0)"],
    ["related", 'if(count(of "made by" where [country] = "China") > 0, [production CO2], 0)'],
    // not, wherever a condition stands.
    ["derived", 'if(not [shape] = "ring", 1, 2)'],
    ["related", 'count(of "consists of" where not [status] = "released")'],
    // An aggregate inside an aggregate: the second step is taken on each related element.
    ["related", 'sum(count(of "contains") of "consists of")'],
    ["related", 'share(sum(sum([duration] of "has step")) <= 240 along "followed by")'],
    // An element's name is a value like any other.
    ["related", 'list(name of "at berth")'],
    // The bounds of a range, in a rule and after where.
    ["rule", "lowest([consumption]) >= 400"],
    ["related", 'count(of "has" where highest([consumption]) > 750)'],
  ];
  for (const [place, text] of refusedToday) {
    assert.notEqual(message(() => today(place, text)), "", `today reads ${place}: ${text}`);
    const tree = read(place, text);
    assert.deepEqual(shape(read(place, printExpression(tree))), shape(tree), `${place}: ${text}`);
  }
});

// --- What the words mean -------------------------------------------------------------

test("and binds tighter than or, not tighter than and, and a calculation tighter than a comparison", () => {
  const is = (name: string, value: number) => compare(focus(name), "equals", number(value));
  assert.deepEqual(shape(readCondition("[a] = 1 or [b] = 2 and [c] = 3")), joined("or", is("a", 1), joined("and", is("b", 2), is("c", 3))));
  assert.deepEqual(shape(readCondition("([a] = 1 or [b] = 2) and [c] = 3")), joined("and", joined("or", is("a", 1), is("b", 2)), is("c", 3)));
  assert.deepEqual(shape(readCondition("not [a] = 1 and [b] = 2")), joined("and", not(is("a", 1)), is("b", 2)));
  assert.deepEqual(shape(readCondition("not ([a] = 1 and [b] = 2)")), not(joined("and", is("a", 1), is("b", 2))));
  assert.deepEqual(
    shape(readCondition("[a] + 1 > [b] * 2")),
    compare(binary(focus("a"), "+", number(1)), "greater-than", binary(focus("b"), "*", number(2))),
  );
  // As in mathematics: -2 ^ 2 is -(2 ^ 2), and 2 ^ 3 ^ 2 is 2 ^ (3 ^ 2).
  assert.deepEqual(shape(readFormula("-2 ^ 2")), { kind: "negate", operand: binary(number(2), "^", number(2)) });
  assert.deepEqual(shape(readFormula("2 ^ 3 ^ 2")), binary(number(2), "^", binary(number(3), "^", number(2))));
  assert.deepEqual(shape(readFormula("[a] - [b] - [c]")), binary(binary(focus("a"), "-", focus("b")), "-", focus("c")));
});

test("a comparison compares two values, or checks one", () => {
  assert.deepEqual(shape(readCondition("[mass] is set")), compare(focus("mass"), "exists"));
  assert.deepEqual(shape(readCondition("[mass] is not set")), compare(focus("mass"), "missing"));
  assert.deepEqual(shape(readCondition("[released] is true")), compare(focus("released"), "is-true"));
  assert.deepEqual(shape(readCondition("[released] is false")), compare(focus("released"), "is-false"));
  assert.deepEqual(shape(readCondition("[released] = yes")), compare(focus("released"), "equals", { kind: "truth", value: "yes" }));
  assert.deepEqual(shape(readCondition('type != "Battery"')), compare({ kind: "field", scope: "focus", field: "type" }, "not-equals", quoted("Battery")));
  assert.deepEqual(shape(readCondition("[price] <= own [budget]")), compare(focus("price"), "less-than-or-equal", own("budget")));
  assert.deepEqual(shape(readCondition("[mass] > -5")), compare(focus("mass"), "greater-than", { kind: "negate", operand: number(5) }));
  // Words read without regard to capitals; names keep theirs.
  assert.deepEqual(shape(readCondition("[Mass] IS NOT SET")), compare(focus("Mass"), "missing"));
});

test("own reads the element a formula or rule belongs to, from anywhere", () => {
  assert.deepEqual(shape(readFormula("own [mass] * 2")), binary(own("mass"), "*", number(2)));
  assert.deepEqual(shape(readFormula('if(own type = "Pump", 1, 2)')), {
    kind: "if",
    condition: compare({ kind: "field", scope: "own", field: "type" }, "equals", quoted("Pump")),
    then: number(1),
    otherwise: number(2),
  });
  assert.deepEqual(shape(readFormula('sum([share] * own [total] of "splits into")', { related: true })), {
    kind: "aggregate",
    fn: "sum",
    value: binary(focus("share"), "*", own("total")),
    path: [{ selector: outgoing("splits into"), where: null }],
  });
});

test("an aggregate takes a value over the related elements a path reaches", () => {
  assert.deepEqual(shape(readFormula('sum([mass] * [quantity] of "consists of" where [status] = "released" and not [virtual])', { related: true })), {
    kind: "aggregate",
    fn: "sum",
    value: binary(focus("mass"), "*", focus("quantity")),
    path: [{ selector: outgoing("consists of"), where: joined("and", compare(focus("status"), "equals", quoted("released")), not(focus("virtual"))) }],
  });
  assert.deepEqual(shape(readFormula("count(of all incoming)", { related: true })), {
    kind: "aggregate",
    fn: "count",
    value: null,
    path: [{ selector: { direction: "incoming", relationship: null }, where: null }],
  });
  assert.deepEqual(shape(readFormula('average([duration] of incoming "feeds")', { related: true })), {
    kind: "aggregate",
    fn: "avg",
    value: focus("duration"),
    path: [{ selector: { direction: "incoming", relationship: "feeds" }, where: null }],
  });
  // On one attribute these are functions of the element itself.
  assert.deepEqual(shape(readFormula("count([zones])")), { kind: "call", name: "count", args: [focus("zones")] });
  assert.deepEqual(shape(readFormula("highest([consumption]) - lowest([consumption])")), {
    kind: "binary",
    operator: "-",
    left: { kind: "call", name: "highest", args: [focus("consumption")] },
    right: { kind: "call", name: "lowest", args: [focus("consumption")] },
  });
});

test("share compares each route's total with a value of the formula's element", () => {
  assert.deepEqual(shape(readFormula('share(sum([duration]) <= own [budget] * 60 along incoming "followed by" by [share])', { related: true })), {
    kind: "share",
    value: focus("duration"),
    operator: "less-than-or-equal",
    limit: binary(own("budget"), "*", number(60)),
    path: [{ selector: { direction: "incoming", relationship: "followed by" }, where: null }],
    by: focus("share"),
  });
  assert.deepEqual(shape(readFormula('share(sum([duration] + [wait]) > 240 along "followed by")', { related: true })), {
    kind: "share",
    value: binary(focus("duration"), "+", focus("wait")),
    operator: "greater-than",
    limit: number(240),
    path: [{ selector: outgoing("followed by"), where: null }],
    by: null,
  });
});

test("a phrase over related elements ends at the next and / or", () => {
  const battery = compare({ kind: "field", scope: "focus", field: "type" }, "equals", quoted("Battery"));
  const small = compare(focus("capacity"), "less-than", number(100));
  const heavy = compare(focus("mass"), "greater-than", number(5));
  assert.deepEqual(
    shape(readCondition('any of "consists of" where type = "Battery" has [capacity] < 100 and [mass] > 5')),
    joined("and", { kind: "quantified", quantifier: "any", path: [{ selector: outgoing("consists of"), where: battery }], has: small }, heavy),
  );
  assert.deepEqual(shape(readCondition('all of incoming "feeds" have ([capacity] < 100 or [mass] > 5)')), {
    kind: "quantified",
    quantifier: "all",
    path: [{ selector: { direction: "incoming", relationship: "feeds" }, where: null }],
    has: joined("or", small, heavy),
  });
  assert.deepEqual(shape(readCondition("none of all")), {
    kind: "quantified",
    quantifier: "none",
    path: [{ selector: { direction: "both", relationship: null }, where: null }],
    has: null,
  });
  const quantifierOf = (text: string) => {
    const phrase = readCondition(text);
    return phrase?.kind === "quantified" ? phrase.quantifier : null;
  };
  assert.deepEqual(
    ["any", "some", "all", "every", "none", "no"].map((word) => quantifierOf(`${word} of "consists of"`)),
    ["any", "any", "all", "all", "none", "none"],
  );
  // A phrase is a condition like any other: in if(…), and after where.
  const inIf = readFormula('if(none of "consists of", 0, sum([mass] of "consists of"))', { related: true });
  assert.equal(inIf.kind === "if" && inIf.condition.kind, "quantified");
  const afterWhere = readFormula('count(of "consists of" where any of "made by" has [country] = "China")', { related: true });
  assert.equal(afterWhere.kind === "aggregate" && afterWhere.path[0].where?.kind, "quantified");
});

// --- What a place needs -----------------------------------------------------------------

test("a formula gives a value, a condition yes or no", () => {
  const formula = (text: string) => message(() => readFormula(text, { related: true }));
  const condition = (text: string) => message(() => readCondition(text));

  assert.match(formula("[mass] > 5"), /">" compares values only in a condition: after where, or in if\(…\)\. For example if\(/);
  assert.match(formula("[mass] is set"), /A condition stands only in a condition: after where, or in if\(…\)/);
  assert.match(formula('any of "consists of" has [mass] > 5'), /A condition stands only in a condition/);
  assert.match(formula("yes"), /A formula gives a number, a text or a date, not yes or no/);
  assert.match(formula("if([mass] > 5, yes, no)"), /not yes or no\. For a text, write it in quotes/);
  assert.match(formula("if([mass] > 5, [a] > 1, 0)"), /if gives one of its two values, and a condition is not a value/);
  assert.match(formula("ifempty([mass] > 5, 0)"), /">" compares values only in a condition/);
  assert.match(formula("ifempty([mass] is set, 0)"), /A condition stands only in a condition/);

  for (const text of ["[mass] + 5", "5", '"released"', "name", "if([mass] > 5, 1, 0)", 'sum([mass] of "consists of")', "yes", "not 5", "[a] > 1 and 2"]) {
    assert.match(condition(text), /A condition compares \(for example \[mass\] > 5\) or checks \(for example \[mass\] is set\)/, text);
  }
  // An attribute alone is a condition: it may hold yes or no (#272).
  assert.deepEqual(shape(readCondition("[released]")), focus("released"));
  assert.deepEqual(shape(readCondition("not own [released]")), not(own("released")));

  assert.throws(() => readFormula(""), /Formula is required/);
  assert.throws(() => readFormula("   "), /Formula is required/);
  assert.equal(readCondition(""), null);
  assert.equal(readCondition("  "), null);
});

test("a calculation takes numbers and dates, a comparison any value", () => {
  const formula = (text: string) => message(() => readFormula(text, { related: true }));

  // A text is what a formula gives or what a comparison compares with (#168).
  assert.equal(formula('if([hardness] < 8.4, "soft", "hard")'), "");
  assert.equal(formula('ifempty([grade], "unknown")'), "");
  assert.equal(formula('if(ifempty([grade], "none") = "none", 0, 1)'), "");
  assert.match(formula('"soft" * 2'), /Text in quotes cannot be calculated with: "soft"/);
  assert.match(formula('if([hardness] < 8, "soft", 2) * 3'), /Text in quotes cannot be calculated with: "soft"/);
  assert.match(formula('round(ifempty([grade], "unknown"))'), /Text in quotes cannot be calculated with: "unknown"/);
  assert.match(formula('sum("a" of "consists of")'), /Text in quotes cannot be calculated with/);
  // A date in quotes calculates as a date (#175).
  assert.equal(formula('("2026-12-13" - [launch date]) / 365.25'), "");
  assert.equal(formula('if([due] < "2026-12-13", 1, 0)'), "");

  assert.match(formula("([mass] > 5) + 2"), /Yes or no cannot be calculated with\. To turn a condition into a number, write if\(…, 1, 0\)/);
  assert.match(formula('sum([mass] > 5 of "consists of")'), /Yes or no cannot be calculated with/);
  assert.match(formula("round(yes)"), /Yes or no cannot be calculated with/);

  assert.match(formula("name * 2"), /An element's name is a text and cannot be calculated with/);
  assert.match(formula('sum(type of "consists of")'), /An element's type is a text and cannot be calculated with/);
  assert.equal(formula('only(type of "consists of")'), "");
  assert.equal(formula('if(description contains "spare", name, "")'), "");

  assert.match(message(() => readCondition("([a] > 1) = yes")), /A condition is yes or no by itself and cannot be compared again/);
  assert.match(message(() => readCondition('any of "consists of" = yes')), /"any of …" is a condition of its own and cannot be compared/);
});

test("values of related elements are read where a place allows it", () => {
  const texts = [
    'sum([mass] of "consists of")',
    'count(of "consists of")',
    'share(sum([duration]) <= 240 along "followed by")',
    'if(any of "consists of" has [mass] > 5, 1, 0)',
    'if(count(of "consists of") > 0, 1, 0)',
  ];
  for (const text of texts) {
    // A Derived Formula sees only its own element.
    assert.match(message(() => readFormula(text)), /need an attribute of the type Related Formula/, text);
    assert.equal(message(() => readFormula(text, { related: true })), "", text);
  }
  // A condition reads them unless told otherwise.
  assert.equal(message(() => readCondition('count(of "consists of") > 2')), "");
  assert.match(message(() => readCondition('count(of "consists of") > 2', { related: false })), /Related Formula/);
  assert.match(message(() => readCondition('none of "consists of"', { related: false })), /Related Formula/);
});

// --- Mistakes ---------------------------------------------------------------------------

test("a mistake in a formula says what is wrong", () => {
  const formula = (text: string) => message(() => readFormula(text, { related: true }));

  assert.match(formula("mean([a], [b])"), /Unknown function "mean"\. Functions: min, max, .*Attributes go in square brackets/);
  assert.match(formula("power(2, 3)"), /Unknown function "power"/);
  assert.match(formula("mass * 2"), /"mass": attributes go in square brackets \(\[mass\]\), texts in quotes \("mass"\)/);
  assert.match(formula("min()"), /min takes min\(/);
  assert.match(formula("round(1, 2, 3)"), /round takes round\(/);
  assert.match(formula("pi(1)"), /pi takes pi/);
  assert.match(formula("sqrt"), /"sqrt" needs its values in parentheses: sqrt\(/);
  assert.match(formula("sum"), /"sum" needs its values in parentheses: sum\(/);

  assert.match(formula("[mass] * "), /Formula is incomplete: something is missing after "\*"/);
  assert.match(formula("2 ^"), /incomplete/);
  assert.match(formula('count(of "x" where [a] = )'), /something is missing after "="/);
  assert.match(formula("* 2"), /Something is missing before "\*"/);
  assert.match(formula("[a] [b]"), /Formula is incomplete/);
  assert.match(formula("(1 + 2"), /Mismatched parentheses/);
  assert.match(formula("1 + 2)"), /Mismatched parentheses/);
  assert.match(formula("1, 2"), /A comma only separates the values of a function/);

  assert.match(formula("if([a] > 1, 2)"), /if takes a condition and two values/);
  assert.match(formula("if()"), /if takes a condition and two values/);
  assert.match(formula("if([a] > 1, 2, 3, 4)"), /if takes a condition and two values/);
  assert.match(formula("own 5"), /After own comes an attribute in square brackets, name, type or description/);

  assert.match(formula('sum(of "consists of")'), /sum needs a value before "of"/);
  assert.match(formula("sum([mass] of consists)"), /After "of" comes a relationship's name in quotes/);
  assert.match(formula('sum([mass] of "consists of", 2)'), /An aggregate takes one value/);
  assert.match(formula("only([mass])"), /only over related elements reads only\(\[attribute\] of "relationship"\)/);
  assert.match(formula('[mass] of "consists of"'), /"of" belongs inside an aggregate such as sum\(/);
  assert.match(formula("count([x] + 1)"), /count reads count\(of "relationship"\), or count\(\[attribute\]\)/);
  assert.match(formula("lowest(5)"), /lowest\(\[attribute\]\) reads the lowest value of a Number's range/);

  // Two steps: one aggregate inside the other, where that gives the same as one aggregate over both steps.
  assert.match(
    formula('sum([bonus] of "made by" of "contains")'),
    /one relationship only, not "of … of …"\. For two steps, write one aggregate inside the other: sum\(sum\(\[bonus\] of "made by"\) of "contains"\)\..*Related Formula/,
  );
  assert.match(formula('count(of "made by" of "contains")'), /sum\(count\(of "made by"\) of "contains"\)/);
  assert.match(formula('avg([bonus] of "made by" of "contains")'), /not "of … of …"\. Give the elements in between a Related Formula that takes the first step, and avg that here/);

  assert.match(formula('share([duration] <= 240 along "followed by")'), /share reads share\(sum\(/);
  assert.match(formula('share(sum([duration]) along "followed by")'), /share compares a route's total with =, !=, <, >, <= or >=/);
  assert.match(formula('share(sum([duration]) <= along "followed by")'), /share compares a route's total with a number or own/);
  assert.match(formula('share(sum([duration]) <= "long" along "followed by")'), /share compares a route's total with a number or own/);
  assert.match(formula("share(sum([duration]) <= 240 along all)"), /A route follows one relationship/);
  assert.match(formula('share(sum([duration]) <= 240 along "followed by" by 5)'), /After by comes the attribute/);
});

test("a mistake in a condition says what is wrong", () => {
  const condition = (text: string) => message(() => readCondition(text));

  assert.match(condition("[mass] >"), /The condition is incomplete: something is missing after ">"/);
  assert.match(condition("mass > 5"), /"mass": attributes go in square brackets \(\[mass\]\), texts in quotes \("mass"\)/);
  assert.match(condition("[status] = released"), /texts in quotes \("released"\)/);
  assert.match(condition("[mass] is big"), /Write "is set", "is not set", "is true" or "is false"/);
  assert.match(condition("[mass] is not true"), /Write "is set", "is not set", "is true" or "is false"/);
  assert.match(condition("([a] = 1 or [b] = 2"), /Mismatched parentheses/);
  assert.match(condition("[a] = 1 [b] = 2"), /Unexpected "\[b\]": combine conditions with and \/ or/);
  assert.match(condition("1 < [a] < 5"), /Unexpected "<": combine conditions with and \/ or/);
  assert.match(condition("[mass] 5"), /Unexpected "5": compare with =, !=, <, >, <=, >=, contains, or write is set \/ is true/);
  assert.match(condition("and [a] = 1"), /Something is missing before "and"/);
  assert.match(condition("[a] = 1 and"), /something is missing after "and"/);
  assert.match(condition("> 5"), /Something is missing before ">"/);
  assert.match(condition("[a] > 1 has [b] > 2"), /"has" belongs to a phrase over related elements/);
  assert.match(condition('any of "r" has [a] > 1 where [b] > 2'), /"where" belongs to a phrase over related elements/);
  assert.match(condition("any of consists"), /After "of" comes a relationship's name in quotes/);
});

// --- Printing -----------------------------------------------------------------------------

test("an expression prints so that it reads back as the same structure", () => {
  // Written form, and the form it prints as when that is another.
  const texts: Array<[Place, string, string?]> = [
    ["rule", "[a]=1 OR ([b]=2 AND [c]=3)", "[a] = 1 or [b] = 2 and [c] = 3"],
    ["rule", "([a] = 1 or [b] = 2) and [c] = 3"],
    ["rule", "not ([a] = 1 or [b] = 2)"],
    ["rule", "not not [a] = 1"],
    ["rule", 'any of "r" where ([a] = 1 and [b] = 2) has not [c] is set'],
    ["rule", 'every of "r" has [x] > 1', 'all of "r" have [x] > 1'],
    ["rule", 'no of all outgoing where name contains "spare"', 'none of all outgoing where name contains "spare"'],
    // A phrase inside a phrase keeps its parentheses: the has is the outer one's.
    ["rule", 'any of "r" where (any of "s") has [x] > 1'],
    ["rule", 'any of "r" where not (none of "s") has [x] > 1'],
    ["rule", 'any of "r" where any of "s" has [x] > 1', 'any of "r" where (any of "s" has [x] > 1)'],
    ["rule", "[released] and not [scrapped]"],
    ["rule", "OWN NAME = Name", "own name = name"],
    // What was written in quotes stays in quotes.
    ["rule", '[code] = "5"'],
    ["rule", '[flag] = "yes"'],
    ["rule", "[flag] = YES", "[flag] = yes"],
    ["rule", '[note] = “say "hi"”'],
    ["rule", "[share] > 0.50", "[share] > 0.5"],
    ["rule", "([mass] + [extra]) * 2 >= 10"],
    ["rule", "[mass] > -5"],
    ["derived", "(-2) ^ 2"],
    ["derived", "-2 ^ 2"],
    ["derived", "2 ^ -1"],
    ["derived", "[a] - ([b] - [c])"],
    ["derived", "[a] / ([b] * [c])"],
    ["derived", "([a] ^ [b]) ^ [c]"],
    ["derived", "([a] + [b]) * [c]"],
    ["derived", "([a] * [b]) + [c]", "[a] * [b] + [c]"],
    ["derived", "pi * 2", "pi() * 2"],
    ["derived", 'if( [a]>=own [b] , "over" , "ok" )', 'if([a] >= own [b], "over", "ok")'],
    ["derived", "if([a] > 1 or [b] > 2 and not [c] is set, 1, 0)"],
    ["derived", "if(([a] > 1 or [b] > 2) and [c], 1, 0)"],
    ["derived", "count([zones]) + lowest([x]) + highest([x])"],
    ["related", 'average([x] of "r")', 'avg([x] of "r")'],
    ["related", 'sum( [m]*[q] of incoming "r" where [s]="x" )', 'sum([m] * [q] of incoming "r" where [s] = "x")'],
    ["related", 'count(of all where [a] = 1 or [b] = 2 and [c] = 3)'],
    ["related", 'count(of all incoming where ([a] = 1 or [b] = 2) and name = own name)'],
    ["related", 'sum(if([level] > own [base level], [mass] * 2, 0) of "stops at" where not [closed])'],
    ["related", 'sum(count(of "contains") of "consists of")'],
    ["related", 'share(sum([duration] + 1) <= own [budget] * 60 along incoming "followed by" by [share])'],
    ["related", 'if(any of "r" where [a] has [b] > 1, 1, 0)'],
  ];
  for (const [place, text, printed = text] of texts) {
    const tree = read(place, text);
    assert.equal(printExpression(tree), printed, text);
    assert.deepEqual(shape(read(place, printed)), shape(tree), text);
  }
  // A chain of and (or of or) is one chain however it was grouped: it reads back grouped from the left.
  assert.equal(printExpression(read("rule", "[a] = 1 and ([b] = 2 and [c] = 3)")), "[a] = 1 and [b] = 2 and [c] = 3");
  assert.equal(printExpression(read("rule", "[a] = 1 or ([b] = 2 or [c] = 3)")), "[a] = 1 or [b] = 2 or [c] = 3");
});

test("what an expression gives: yes or no, a value, or either for an attribute", () => {
  const gives = (text: string) => {
    const condition = readCondition(text);
    assert.ok(condition);
    return expressionGives(condition);
  };
  assert.equal(gives("[mass] > 5"), "truth");
  assert.equal(gives("[a] and not [b]"), "truth");
  assert.equal(gives('none of "consists of"'), "truth");
  assert.equal(gives("[released]"), "either");
  assert.equal(expressionGives(readFormula("[mass] * 2")), "value");
  assert.equal(expressionGives(readFormula('if([mass] > 5, "heavy", "light")')), "value");
  assert.equal(expressionGives(readFormula('sum([mass] of "consists of")', { related: true })), "value");
});
