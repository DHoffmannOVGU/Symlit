/**
 * The check on a requirement (#299): one condition on the requirement
 * (`[spacing] <= 500`), read on each element that satisfies it.
 *
 * A model rule belongs to a type and says what holds for all its elements; a
 * check belongs to one requirement and says what its own elements must keep.
 * `[x]` reads the element, `own [x]` the requirement, `link [x]` the
 * relationship between them. A part that names the relationship itself,
 * `sum([mass] of "satisfied by") <= 120`, is about all of them together.
 *
 * What is not known is never taken for broken, nor for kept:
 * - an element without the attribute is not what that part is about, and is
 *   left out and listed; when no element has it, the check is a mistake;
 * - an empty value, or one that cannot be calculated, leaves it undecided;
 * - values whose units do not fit are not compared.
 *
 * The attribute's value (`passed`, `failed`, `undecided`) can be read by the
 * requirement's other formulas and by rules, so a status follows it (#343).
 */
import { literalValue, readCondition, type Expr, type FieldExpr, type InstancesExpr, type PathExpr, type QuantifiedExpr, type ReferenceExpr } from "./expression";
import { quoteText, type RelatedSelector } from "./formula";
import { FormulaUnits } from "./formula-units";
import {
  CircularFormulaError,
  ELEMENT_FIELDS,
  ENDS_OUTSIDE,
  nameAsWritten,
  type GraphAttribute,
  type GraphElement,
  type RelatedCalculator,
  type RelatedElement,
} from "./related-formula";
import { closestName, lookingIn } from "./closest-name";

/** Which relationship leads from a requirement to the elements its check is read on. */
export interface CheckRelationship {
  relationship: string;
  direction: "outgoing" | "incoming";
}

/** Followed when a check does not say: what most metamodels, the library's and SysML's call it. */
const USUAL: CheckRelationship[] = [
  { relationship: "satisfied by", direction: "outgoing" },
  { relationship: "satisfies", direction: "incoming" },
];

/** The relationship a check says it follows; null when it leaves that to the usual names. */
export function givenRelationship(attribute: { checks?: unknown } | Record<string, unknown>): CheckRelationship | null {
  const { relationship, direction } = (attribute.checks ?? {}) as Partial<CheckRelationship>;
  if (typeof relationship !== "string" || !relationship.trim()) return null;
  return { relationship: relationship.trim(), direction: direction === "incoming" ? "incoming" : "outgoing" };
}

/** The relationship a requirement's check follows. */
export function followedBy(calculator: RelatedCalculator, requirementId: string, attribute: { checks?: unknown }): CheckRelationship {
  return givenRelationship(attribute) ?? USUAL.find((usual) => calculator.related(requirementId, usual).length > 0) ?? USUAL[0];
}

/** A followed relationship in words: "satisfied by", incoming "satisfies". */
export const relationshipText = ({ relationship, direction }: CheckRelationship) => `${direction === "incoming" ? "incoming " : ""}${quoteText(relationship)}`;

/** Reads a check's text. A number in it can have a unit: `[spacing] <= 500 m`. Null when it is empty; throws what is wrong. */
export const readCheck = (text: string): Expr | null => readCondition(text, { related: true, units: true });

/** Why a check's text cannot be read; null when it can. */
export function unreadableCheck(text: string | undefined): string | null {
  try {
    readCheck(text ?? "");
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

export type CheckState =
  | "passed"
  | "failed"
  | "undecided"
  /** Nothing satisfies the requirement yet. */
  | "unallocated"
  /** The check itself is wrong: it cannot be read, or reads what none of the elements has. */
  | "mistake"
  /** It compares values in units that do not fit. */
  | "units";

/** An element a check names, and why: the values that break it, or what cannot be decided. */
export interface CheckedElement {
  element: GraphElement;
  because: string[];
}

export interface CheckResult {
  state: CheckState;
  follows: CheckRelationship;
  /** The elements that satisfy the requirement, each once. */
  elements: GraphElement[];
  failing: CheckedElement[];
  undecided: CheckedElement[];
  /** The elements no part of the check is about, because they lack what it reads. */
  leftOut: GraphElement[];
  /** What is broken of all elements together. */
  together: string[];
  /** What cannot be decided of all elements together. */
  togetherUndecided: string[];
  /** What is wrong with the check, or its units. */
  problems: string[];
}

/** A check's value, as the requirement's status reads it. */
export const checkValue = (state: CheckState): "passed" | "failed" | "undecided" => (state === "passed" || state === "failed" ? state : "undecided");

/** What one part of the check gives for one element. */
interface Answer {
  /** Undefined: cannot be decided. */
  holds: boolean | undefined;
  /** Whether it is about the element at all. */
  concerned: boolean;
  /** Why it cannot be decided. */
  reasons: string[];
  /** The values it read, for when they break it. Asked for at once: they are those of the moment. */
  values: () => string[];
}

const answer = (holds: boolean | undefined, more: Partial<Answer> = {}): Answer => ({ holds, concerned: true, reasons: [], values: () => [], ...more });
const NOT_CONCERNED: Answer = answer(undefined, { concerned: false });

const isPath = (node: Expr): node is PathExpr => node.kind === "aggregate" || node.kind === "share" || node.kind === "quantified";

/** What an expression reads where it stands: not what its aggregates and phrases read of related elements. */
function readsOf(node: Expr) {
  const references: ReferenceExpr[] = [];
  const fields: Array<FieldExpr | InstancesExpr> = [];
  const paths: PathExpr[] = [];
  const visit = (part: unknown): void => {
    if (Array.isArray(part)) return part.forEach(visit);
    if (!part || typeof part !== "object") return;
    const expr = part as Expr;
    if (expr.kind === "reference") references.push(expr);
    else if (expr.kind === "field" || expr.kind === "instances") fields.push(expr);
    else if (isPath(expr)) paths.push(expr);
    else Object.values(expr).forEach(visit);
  };
  visit(node);
  return { references, fields, paths };
}

const conjuncts = (node: Expr): Expr[] => (node.kind === "and" ? [...conjuncts(node.left), ...conjuncts(node.right)] : [node]);
const nameOf = (element: GraphElement) => element.name.trim() || "an unnamed element";
/** The values of related elements an aggregate or phrase takes, and the condition that keeps some of them. */
const takenBy = (path: PathExpr): Expr | null => (path.kind === "quantified" ? path.has : path.value);
/** A repeated text only once. */
const once = (texts: string[]) => Array.from(new Set(texts));

const unitsOf = new WeakMap<RelatedCalculator, FormulaUnits>();
const unitsFor = (calculator: RelatedCalculator) => {
  const units = unitsOf.get(calculator) ?? new FormulaUnits(calculator);
  unitsOf.set(calculator, units);
  return units;
};

/** Plays one requirement's check. Throws only when the check is in a loop of formulas with itself. */
export function evaluateCheck(calculator: RelatedCalculator, requirement: GraphElement, attribute: GraphAttribute): CheckResult {
  const follows = followedBy(calculator, requirement.id, attribute);
  const related = calculator.related(requirement.id, follows);
  const elements = Array.from(new Map(related.map((element) => [element.id, element])).values());
  const result: CheckResult = { state: "passed", follows, elements, failing: [], undecided: [], leftOut: [], together: [], togetherUndecided: [], problems: [] };

  let check: Expr | null;
  try {
    check = readCheck(attribute.formula ?? "");
  } catch (error) {
    return { ...result, state: "mistake", problems: [(error as Error).message] };
  }
  if (!check) return { ...result, state: "undecided" };

  const isFollowed = ({ direction, relationship }: RelatedSelector) =>
    direction === follows.direction && relationship?.trim().toLowerCase() === follows.relationship.toLowerCase();
  const followed = (path: PathExpr) => isFollowed(path.path[0].selector);
  /** What a reference names, seen from an element that satisfies the requirement; null when the element (or its relationship) has none. */
  const named = (reference: ReferenceExpr, focus: RelatedElement) => calculator.named(reference, focus, requirement);
  /** The elements a path reaches: the requirement's own, when it names the relationship the check follows. */
  const reached = (path: PathExpr, focus: GraphElement) =>
    followed(path) ? related : focus === requirement ? [] : calculator.related(focus.id, path.path[0].selector);
  /** An error that leaves a part undecided, in words. A loop through the check itself is the calculator's to report. */
  const reasonOf = (error: unknown): string => {
    if (error instanceof CircularFormulaError && error.loop.some((place) => place.elementId === requirement.id && place.attributeId === attribute.id)) throw error;
    return (error as Error).message.replace(/\.$/, "");
  };

  // --- mistakes: names that none of the elements has ---------------------------

  const readsField = (path: PathExpr, reference: ReferenceExpr) =>
    path.kind === "aggregate" && (path.fn === "list" || path.fn === "only") && (ELEMENT_FIELDS as readonly string[]).includes(reference.name.trim().toLowerCase());

  /** What `node` reads that none of `foci` has; `within`: the path whose related elements they are. */
  const unknownNames = (node: Expr, foci: RelatedElement[], within?: PathExpr): string[] => {
    // Another way to keep the check makes up for one that reads what no element has, unless that looks misspelt.
    if (node.kind === "or") {
      const [left, right] = [unknownNames(node.left, foci, within), unknownNames(node.right, foci, within)];
      const all = [...left, ...right];
      return left.length > 0 && right.length > 0 ? all : all.filter((problem) => /Did you mean/.test(problem));
    }
    if (node.kind === "and") return [...unknownNames(node.left, foci, within), ...unknownNames(node.right, foci, within)];
    const { references, paths } = readsOf(node);
    const problems: string[] = [];
    for (const reference of references) {
      const name = reference.name.trim();
      if (reference.scope === "source" || reference.scope === "target") problems.push(ENDS_OUTSIDE);
      else if (reference.scope === "own") {
        if (named(reference, requirement)) continue;
        const close = closestName(name, requirement.attributes.map(nameAsWritten), lookingIn(calculator));
        problems.push(`the requirement has no attribute "${name}"${close ? `. Did you mean own [${close}]?` : ""}`);
      } else if (foci.length > 0 && !(within && readsField(within, reference)) && !foci.some((focus) => named(reference, focus))) {
        const whose = foci.length === 1 ? nameOf(foci[0]) : within && !followed(within) ? `none of the ${foci.length} related elements` : `none of the ${foci.length} elements that satisfy it`;
        if (reference.scope === "link") {
          problems.push(`${foci.length === 1 ? `the relationship to ${whose}` : "none of the relationships to them"} has ${foci.length === 1 ? "no" : "an"} attribute "${name}"`);
          continue;
        }
        const close = closestName(name, foci.flatMap((focus) => focus.attributes.map(nameAsWritten)), lookingIn(calculator));
        const ownOne = requirement.attributes.find((candidate) => nameAsWritten(candidate).trim().toLowerCase() === name.toLowerCase());
        const advice = close ? `. Did you mean [${close}]?` : ownOne ? `. Did you mean own [${nameAsWritten(ownOne)}], the requirement's?` : "";
        problems.push(`${whose} has ${foci.length === 1 ? "no" : "an"} attribute "${name}"${advice}`);
      }
    }
    for (const path of paths) {
      // The routes of a share start at each element; the calculation says what is missing there.
      if (path.kind === "share") continue;
      const those = followed(path) ? related : foci.flatMap((focus) => reached(path, focus));
      for (const part of [path.path[0].where, takenBy(path)]) if (part) problems.push(...unknownNames(part, those, path));
    }
    return once(problems);
  };

  // --- one part of the check, for one element -----------------------------------

  /** Whether a part reads each element for itself, and not only the requirement or all of them together. */
  const isPerElement = (node: Expr): boolean => {
    const { references, fields, paths } = readsOf(node);
    return (
      references.some((reference) => reference.scope !== "own") || fields.some((field) => field.scope === "focus") || paths.some((path) => !followed(path))
    );
  };

  const literalOf = (value: string | number): Expr => (typeof value === "number" ? { kind: "number", value } : { kind: "text", value });
  /** The expression with what is about all elements together in it put in as values, since from one of them it cannot be reached. */
  const withTogether = <T>(part: T): T => {
    if (Array.isArray(part)) return part.map(withTogether) as T;
    if (!part || typeof part !== "object") return part;
    const node = part as unknown as Expr;
    if (isPath(node)) {
      if (!followed(node)) return part;
      if (node.kind !== "quantified") return literalOf(calculator.plainValue(requirement, node)) as T;
      const { holds, reasons } = phrase(node, requirement);
      if (holds === undefined) throw new Error(reasons[0]);
      return { kind: "compare", operator: "equals", left: literalOf(1), right: literalOf(holds ? 1 : 0) } as T;
    }
    return Object.fromEntries(Object.entries(part).map(([key, value]) => [key, withTogether(value)])) as T;
  };

  /** A side of a comparison with its value, as in [spacing] = 565 m. */
  const valueText = (side: Expr, focus: GraphElement): string[] => {
    if (literalValue(side) !== null) return [];
    try {
      const text = calculator.withValue(side, withTogether(side), focus, requirement);
      // A total has the unit of what it adds up, as a value read on its own has.
      const unit = side.kind === "aggregate" && !text.endsWith("= nothing") ? unitsFor(calculator).unitTextOf(followed(side) ? requirement : focus, side) : "";
      return [unit ? `${text} ${unit}` : text];
    } catch {
      return [];
    }
  };

  function answerOf(node: Expr, focus: RelatedElement): Answer {
    switch (node.kind) {
      case "and":
      case "or": {
        const sides = [answerOf(node.left, focus), answerOf(node.right, focus)];
        const those = sides.filter((side) => side.concerned || side.holds !== undefined || side.reasons.length > 0);
        if (those.length === 0) return NOT_CONCERNED;
        const concerned = those.some((side) => side.concerned);
        const decides = node.kind === "or";
        const values = () => once(those.filter((side) => decides || side.holds === false).flatMap((side) => side.values()));
        if (those.some((side) => side.holds === decides)) return answer(decides, { concerned, values });
        const open = those.filter((side) => side.holds === undefined);
        if (open.length > 0) return answer(undefined, { concerned, reasons: once(open.flatMap((side) => side.reasons)) });
        return answer(!decides, { concerned, values });
      }
      case "not": {
        const inner = answerOf(node.operand, focus);
        return inner.holds === undefined ? inner : { ...inner, holds: !inner.holds };
      }
      case "quantified":
        return phrase(node, focus);
      default:
        return comparison(node, focus);
    }
  }

  /** any of "consists of" has …: as the language has it, but over the related elements it is about. */
  function phrase(node: QuantifiedExpr, focus: RelatedElement): Answer {
    const own = !followed(node);
    const candidates = reached(node, focus);
    if (candidates.length === 0 && node.quantifier === "all") return NOT_CONCERNED;
    const looked = candidates.flatMap((candidate) => {
      const kept = node.path[0].where ? answerOf(node.path[0].where, candidate) : answer(true);
      if (kept.holds === false || !kept.concerned) return [];
      const has = node.has ? answerOf(node.has, candidate) : answer(true);
      return has.concerned || has.holds !== undefined ? [{ candidate, kept, has }] : [];
    });
    if (looked.length === 0 && candidates.length > 0 && node.has && !node.path[0].where) return NOT_CONCERNED;
    const wanted = node.quantifier !== "all";
    const open = looked.filter(({ kept, has }) => kept.holds === undefined || has.holds === undefined);
    const deciding = looked.filter(({ kept, has }) => kept.holds === true && has.holds === wanted);
    const holds = deciding.length > 0 ? wanted : open.length > 0 ? undefined : looked.length > 0 ? !wanted : false;
    return answer(node.quantifier === "none" && holds !== undefined ? !holds : holds, {
      concerned: own,
      reasons: once(open.flatMap(({ kept, has }) => [...kept.reasons, ...has.reasons])),
      values: () => {
        // Of all and none, those that break it are the news; of any, all of them.
        const told = node.quantifier === "any" ? looked : deciding;
        return told.map(({ candidate, has }) => [nameOf(candidate), has.values().join(", ")].filter(Boolean).join(": "));
      },
    });
  }

  function comparison(node: Expr, focus: RelatedElement): Answer {
    const { references, paths } = readsOf(node);
    const perElement = isPerElement(node);
    const missing = references.filter((reference) => reference.scope !== "own" && !named(reference, focus));
    if (node.kind === "compare" && !node.right && (node.operator === "exists" || node.operator === "missing") && missing.includes(node.left as ReferenceExpr)) {
      // Whether a value is there can be said of an element without the attribute too.
      return answer(node.operator === "missing", { values: () => [`no ${printed(node.left)}`] });
    }
    if (missing.some((reference) => reference.scope === "focus")) return NOT_CONCERNED;
    if (missing.length > 0) return answer(undefined, { reasons: [`the relationship to ${nameOf(focus)} has no attribute "${missing[0].name.trim()}"`] });
    const about = paths.filter((path) => path.kind === "aggregate" && !followed(path) && takenBy(path) !== null);
    const lacksAll = (path: PathExpr) => {
      const { references: taken } = readsOf(takenBy(path)!);
      return !reached(path, focus).some((candidate) => taken.every((reference) => reference.scope === "own" || readsField(path, reference) || named(reference, candidate)));
    };
    // The total of what is inside an element says nothing of one with nothing (of the kind) inside.
    if (about.length > 0 && !references.some((reference) => reference.scope !== "own") && about.every(lacksAll)) return NOT_CONCERNED;
    try {
      // An empty value is not known yet, whatever it is compared with.
      const sides = node.kind === "compare" && node.right ? [node.left, node.right] : [];
      if (!sides.some((side) => literalValue(side) === "")) {
        for (const side of sides) {
          if (side.kind !== "reference") continue;
          const found = named(side, focus);
          if (found && calculator.isEmpty(found)) {
            return answer(undefined, { concerned: perElement, reasons: [`"${nameAsWritten(found.attribute)}" of ${nameOf(found.owner)} has no value yet`] });
          }
        }
      }
      const holds = calculator.meets(focus, withTogether(node), true, requirement);
      return answer(holds, {
        concerned: perElement,
        values: () => once((node.kind === "compare" ? [node.left, ...(node.right ? [node.right] : [])] : [node]).flatMap((side) => valueText(side, focus))),
      });
    } catch (error) {
      return answer(undefined, { concerned: perElement, reasons: [reasonOf(error)] });
    }
  }
  const printed = (node: Expr) => (node.kind === "reference" ? `"${node.name.trim()}"` : "value");

  // --- the check as a whole ------------------------------------------------------

  if (related.length === 0) {
    // What the check reads of the requirement itself can be wrong already.
    const problems = unknownNames(check, []);
    return problems.length > 0 ? { ...result, state: "mistake", problems } : { ...result, state: "unallocated" };
  }
  const problems = unknownNames(check, related);
  if (problems.length > 0) return { ...result, state: "mistake", problems };
  const unfit = unitsFor(calculator).checkProblems(requirement, related, check, isFollowed);
  if (unfit.length > 0) return { ...result, state: "units", problems: unfit };

  const failing = new Map<string, CheckedElement>();
  const undecided = new Map<string, CheckedElement>();
  const concerned = new Set<string>();
  const note = (into: Map<string, CheckedElement>, element: GraphElement, because: string[]) => {
    const known = into.get(element.id);
    if (known) known.because = once([...known.because, ...because]);
    else into.set(element.id, { element, because });
  };
  /** The elements a part about all of them takes: those a `where` leaves out are left out on purpose. */
  const noteTaken = (path: PathExpr) => {
    const taken = takenBy(path);
    for (const element of related) {
      if (!taken || path.path[0].where || readsOf(taken).references.every((reference) => reference.scope === "own" || readsField(path, reference) || named(reference, element))) {
        concerned.add(element.id);
      }
    }
  };
  const inWords = (texts: string[], entry: string | null, moment?: string) => {
    const where = [entry ? `for ${entry}` : "", moment ? moment.toLowerCase() : ""].filter(Boolean).join(", ");
    return where ? [`${texts.join(", ")} ${where}`.trim()] : texts;
  };

  for (const part of conjuncts(check)) {
    readsOf(part).paths.filter(followed).forEach(noteTaken);
    const perElement = isPerElement(part);
    for (const focus of perElement ? related : [requirement]) {
      for (const { entry, condition } of calculator.conditionsFor(focus, part, requirement)) {
        const play = (moment?: string): boolean => {
          const { holds, concerned: about, reasons, values } = answerOf(condition, focus);
          if (perElement && about) concerned.add(focus.id);
          if (holds === false && (about || !perElement)) {
            const texts = inWords(values(), entry, moment);
            if (perElement) note(failing, focus, texts);
            else result.together.push(...(texts.length > 0 ? texts : ["it does not hold"]));
          } else if (holds === undefined && reasons.length > 0 && !moment) {
            if (perElement) note(undecided, focus, inWords(reasons, entry));
            else result.togetherUndecided.push(...inWords(reasons, entry));
          }
          return holds === false;
        };
        // With a balance space's time span, every moment counts, as for rules and ranges.
        if (!play() && !calculator.inMoment()) calculator.overMoments([focus], () => answerOf(condition, focus), (_, moment) => play(moment));
      }
    }
  }
  result.failing = Array.from(failing.values());
  result.undecided = Array.from(undecided.values()).filter(({ element }) => !failing.has(element.id));
  result.leftOut = elements.filter((element) => !concerned.has(element.id));
  result.together = once(result.together);
  result.togetherUndecided = once(result.togetherUndecided);
  if (result.failing.length > 0 || result.together.length > 0) result.state = "failed";
  else if (result.undecided.length > 0 || result.togetherUndecided.length > 0) result.state = "undecided";
  else if (concerned.size === 0 && result.leftOut.length > 0) {
    result.state = "undecided";
    result.togetherUndecided = ["none of the elements that satisfy it has what it reads"];
  }
  return result;
}

