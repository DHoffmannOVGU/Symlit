/**
 * What-if (an experiment): a model's rules and calculated values worked out
 * again with other values for some of its entered numbers, without changing
 * the model. It is what the variants desk asks: "what if the rider weighed
 * 110 kg?", "where between 400 and 800 Wh does the range requirement start
 * to hold?".
 *
 * A check is one rule for one element it looks at. Where a rule's condition
 * is one comparison of two numbers (`[assisted range] < 60`), the check also
 * gives both sides, so that the distance to the limit can be shown.
 *
 * Nothing here knows about the calculator's insides: a scenario is the same
 * graph with other values, calculated by a calculator of its own.
 */
import { z } from "zod";
import { cleanRange } from "./attribute-range";
import type { ModelRule } from "./contracts";
import {
  isCalculatedAttribute,
  isOfTargetType,
  RelatedCalculator,
  resolveAttributeReference,
  type GraphAttribute,
  type GraphElement,
  type RelatedGraph,
} from "./related-formula";
import { ruleConditionOf, ruleHolds } from "./rule-evaluation";
import type { RuleCondition, RuleOperand } from "./rule-text";

/** Another value for an entered number of an element. */
export const whatIfOverrideSchema = z.object({
  elementId: z.string().min(1),
  attributeId: z.string().min(1),
  value: z.number().finite(),
});
export type WhatIfOverride = z.infer<typeof whatIfOverrideSchema>;

/** The rules that look at a set of elements: a diagram's own rules look at its elements, a metamodel's at all. */
export interface RuleScope {
  rules: ModelRule[];
  elementIds: string[];
}

/** How a check's two sides compare, as written in the rule. */
export type WhatIfOperator = "<" | "<=" | ">" | ">=";

/** One rule for one element. */
export interface WhatIfCheck {
  id: string;
  ruleId: string;
  ruleName: string;
  elementId: string;
  elementName: string;
  elementType: string;
  /** What the rule gives when its condition holds: an issue (something is wrong) or a tag (a classification). */
  outcome: "issue" | "tag";
  /** A tag's text. */
  label?: string;
  /** Set when the condition is one comparison by size: the rule holds when `left operator right`. */
  operator?: WhatIfOperator;
  /** The attribute on each side, where a side is one. */
  leftName?: string;
  rightName?: string;
  /** The unit both sides are in, where an attribute on either side has one. */
  unit?: string;
  /** The entered numbers (their keys) it was calculated from, as the model stands. */
  reads: string[];
}

/** An entered number that at least one check rests on. */
export interface WhatIfNumber {
  key: string;
  elementId: string;
  elementName: string;
  elementType: string;
  attributeId: string;
  name: string;
  unit?: string;
  value: number;
  /** Its range, where the model gives one (shared/attribute-range.ts). */
  min?: number;
  max?: number;
  /** How many checks rest on it. */
  checks: number;
}

/** A calculated number of the model. */
export interface WhatIfResult {
  key: string;
  elementId: string;
  elementName: string;
  attributeId: string;
  name: string;
  unit?: string;
}

/** What the desk shows before anything is moved. */
export interface WhatIfDesk {
  checks: WhatIfCheck[];
  numbers: WhatIfNumber[];
  results: WhatIfResult[];
}

/** A check in one scenario: whether the rule holds, and both sides where they are numbers. */
export interface CheckState {
  holds: boolean;
  left?: number;
  right?: number;
}

/** A scenario: every check in the order of `checkIds`, every calculated number in the order of `resultKeys` (null: none). */
export interface ScenarioState {
  checks: CheckState[];
  results: Array<number | null>;
}

/** One side of the design space: a number taken from `from` to `to` in `steps` values. */
export const whatIfAxisSchema = z.object({
  elementId: z.string().min(1),
  attributeId: z.string().min(1),
  from: z.number().finite(),
  to: z.number().finite(),
  steps: z.number().int().min(2).max(64),
});
export type WhatIfAxis = z.infer<typeof whatIfAxisSchema>;

/** What the desk asks: a handful of scenarios (the model, the sliders, the saved variants, each number at both ends). */
export const whatIfScenariosInputSchema = z.object({
  scenarios: z.array(z.array(whatIfOverrideSchema).max(500)).max(120),
});

/** What the design space map asks. */
export const whatIfGridInputSchema = z.object({
  base: z.array(whatIfOverrideSchema).max(500),
  x: whatIfAxisSchema,
  y: whatIfAxisSchema,
  checkIds: z.array(z.string()).max(60),
});

/**
 * Checks over two numbers at once. For each asked check, row by row (y outer,
 * x inner): `holds` as a text of 0 and 1, and `margin` (see marginOf; null
 * where the sides are not numbers).
 */
export interface WhatIfGrid {
  checkIds: string[];
  holds: string[];
  margins: Array<Array<number | null>>;
}

export const whatIfKey = (elementId: string, attributeId: string) => `${elementId}\t${attributeId}`;
export const checkId = (ruleId: string, elementId: string) => `${ruleId}\t${elementId}`;

const OPERATORS: Record<string, WhatIfOperator> = {
  "less-than": "<",
  "less-than-or-equal": "<=",
  "greater-than": ">",
  "greater-than-or-equal": ">=",
};

/**
 * How far a comparison is from holding, in the unit of its sides: positive
 * while the rule does not hold, 0 where it starts to, negative while it does.
 * For an issue, that is the room left before something is wrong.
 */
export function marginOf(operator: WhatIfOperator, left: number, right: number): number {
  return operator === "<" || operator === "<=" ? left - right : right - left;
}

const numberOf = (raw: unknown): number | null => {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const number = Number(raw.trim());
  return Number.isFinite(number) ? number : null;
};

/** An entered number: what a variant can give another value. */
const isEnteredNumber = (attribute: GraphAttribute) => attribute.type === "number" && numberOf(attribute.value) !== null;

/**
 * The graph with other values for some entered numbers. Elements that are
 * not touched are the same objects. An override of anything that is not an
 * entered Number (a text, a calculated value, an element that is gone) is
 * left out.
 */
export function graphWith(graph: RelatedGraph, overrides: readonly WhatIfOverride[]): RelatedGraph {
  const values = new Map<string, Map<string, number>>();
  for (const override of overrides) {
    if (!Number.isFinite(override.value)) continue;
    const ofElement = values.get(override.elementId) ?? new Map<string, number>();
    ofElement.set(override.attributeId, override.value);
    values.set(override.elementId, ofElement);
  }
  if (values.size === 0) return graph;
  return {
    ...graph,
    elements: graph.elements.map((element) => {
      const ofElement = values.get(element.id);
      if (!ofElement) return element;
      return {
        ...element,
        attributes: element.attributes.map((attribute) =>
          ofElement.has(attribute.id) && attribute.type === "number"
            ? { ...attribute, value: String(ofElement.get(attribute.id)) }
            : attribute,
        ),
      };
    }),
  };
}

/**
 * The graph with every entered number reporting when its value is read. A
 * check calculated over it, by a calculator of its own, names exactly the
 * numbers it was calculated from, through any number of formulas and
 * relationships, without the calculator knowing.
 */
function tracedGraph(graph: RelatedGraph, read: (key: string) => void): RelatedGraph {
  return {
    ...graph,
    elements: graph.elements.map((element) => ({
      ...element,
      attributes: element.attributes.map((attribute) => {
        if (!isEnteredNumber(attribute)) return attribute;
        const { value, ...rest } = attribute;
        const key = whatIfKey(element.id, attribute.id);
        return Object.defineProperty({ ...rest } as GraphAttribute, "value", {
          enumerable: true,
          get() {
            read(key);
            return value;
          },
        });
      }),
    })),
  };
}

interface CheckPlan {
  check: Omit<WhatIfCheck, "reads">;
  condition: RuleCondition | null;
  /** Both sides, when the condition is one comparison by size. */
  sides: { left: RuleOperand; right: RuleOperand; operator: WhatIfOperator } | null;
}

/** The attribute a side of a comparison is, when it is one attribute of the element. */
function attributeOfOperand(operand: RuleOperand, element: GraphElement): GraphAttribute | null {
  if (operand.kind !== "value" || operand.node.kind !== "reference") return null;
  try {
    return resolveAttributeReference(operand.node.name, element.attributes);
  } catch {
    return null;
  }
}

/** A side of a comparison as a number, or null (a text, a date, a value that cannot be calculated). */
function numberOfOperand(operand: RuleOperand, element: GraphElement, calculator: RelatedCalculator): number | null {
  if (operand.kind !== "value") return null;
  try {
    const value = calculator.evaluateFor(element, operand.node);
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * A model's checks and calculated numbers, to be worked out for any number
 * of scenarios. `graph` is the project's graph as rules and Related Formulas
 * see it (relationships linked to the metamodels').
 */
export class WhatIf {
  private readonly plans: CheckPlan[] = [];
  private readonly results: WhatIfResult[] = [];
  private readonly planById = new Map<string, CheckPlan>();

  constructor(
    private readonly graph: RelatedGraph,
    scopes: readonly RuleScope[],
  ) {
    const elements = new Map(graph.elements.map((element) => [element.id, element]));
    for (const scope of scopes) {
      for (const rule of scope.rules) {
        // The first rules (a fixed check, no outcome) are about names and connections, not numbers.
        if (!rule.enabled || rule.check || !rule.outcome) continue;
        let condition: RuleCondition | null;
        try {
          condition = ruleConditionOf(rule);
        } catch {
          continue;
        }
        for (const elementId of scope.elementIds) {
          const element = elements.get(elementId);
          const id = checkId(rule.id, elementId);
          if (!element || this.planById.has(id)) continue;
          if (!isOfTargetType(element, rule.targetType ?? "all", graph.typeParents, graph.typeNames)) continue;
          const sides =
            condition?.kind === "compare" && condition.right && OPERATORS[condition.operator]
              ? { left: condition.left, right: condition.right, operator: OPERATORS[condition.operator] }
              : null;
          const left = sides ? attributeOfOperand(sides.left, element) : null;
          const right = sides ? attributeOfOperand(sides.right, element) : null;
          const unit = left?.unit?.trim() || right?.unit?.trim();
          const plan: CheckPlan = {
            check: {
              id,
              ruleId: rule.id,
              ruleName: rule.name,
              elementId,
              elementName: element.name,
              elementType: element.type,
              outcome: rule.outcome.kind,
              ...(rule.outcome.kind === "tag" ? { label: rule.outcome.label } : {}),
              ...(sides ? { operator: sides.operator } : {}),
              ...(left ? { leftName: left.name } : {}),
              ...(right ? { rightName: right.name } : {}),
              ...(unit ? { unit } : {}),
            },
            condition,
            sides,
          };
          this.plans.push(plan);
          this.planById.set(id, plan);
        }
      }
    }
    const calculator = new RelatedCalculator(graph);
    for (const element of graph.elements) {
      for (const attribute of element.attributes) {
        if (!isCalculatedAttribute(attribute)) continue;
        let value: unknown;
        try {
          value = calculator.value(element.id, attribute.id);
        } catch {
          continue;
        }
        if (typeof value !== "number" || !Number.isFinite(value)) continue;
        this.results.push({
          key: whatIfKey(element.id, attribute.id),
          elementId: element.id,
          elementName: element.name,
          attributeId: attribute.id,
          name: attribute.name,
          ...(attribute.unit?.trim() ? { unit: attribute.unit.trim() } : {}),
        });
      }
    }
  }

  get checkIds(): string[] {
    return this.plans.map((plan) => plan.check.id);
  }

  get resultKeys(): string[] {
    return this.results.map((result) => result.key);
  }

  private stateOf(plan: CheckPlan, calculator: RelatedCalculator): CheckState {
    const element = calculator.element(plan.check.elementId);
    if (!element) return { holds: false };
    let holds = false;
    try {
      holds = ruleHolds(plan.condition, element, calculator);
    } catch {
      // A rule that cannot be worked out does not hold, as in the editor.
    }
    if (!plan.sides) return { holds };
    const left = numberOfOperand(plan.sides.left, element, calculator);
    const right = numberOfOperand(plan.sides.right, element, calculator);
    return left === null || right === null ? { holds } : { holds, left, right };
  }

  /** Every check and calculated number with these other values. */
  evaluate(overrides: readonly WhatIfOverride[]): ScenarioState {
    const calculator = new RelatedCalculator(graphWith(this.graph, overrides));
    return {
      checks: this.plans.map((plan) => this.stateOf(plan, calculator)),
      results: this.results.map((result) => {
        try {
          const value = calculator.value(result.elementId, result.attributeId);
          return typeof value === "number" && Number.isFinite(value) ? value : null;
        } catch {
          return null;
        }
      }),
    };
  }

  /**
   * The asked checks over two numbers at once, the other values as in
   * `base`: the design space as far as two numbers span it.
   */
  grid(base: readonly WhatIfOverride[], x: WhatIfAxis, y: WhatIfAxis, checkIds: readonly string[]): WhatIfGrid {
    const plans = checkIds.flatMap((id) => this.planById.get(id) ?? []);
    const at = (axis: WhatIfAxis, step: number) =>
      axis.steps <= 1 ? axis.from : axis.from + ((axis.to - axis.from) * step) / (axis.steps - 1);
    const rest = base.filter(
      (override) =>
        !(override.elementId === x.elementId && override.attributeId === x.attributeId) &&
        !(override.elementId === y.elementId && override.attributeId === y.attributeId),
    );
    const holds = plans.map(() => "");
    const margins: Array<Array<number | null>> = plans.map(() => []);
    for (let row = 0; row < y.steps; row++) {
      for (let column = 0; column < x.steps; column++) {
        const calculator = new RelatedCalculator(
          graphWith(this.graph, [
            ...rest,
            { elementId: x.elementId, attributeId: x.attributeId, value: at(x, column) },
            { elementId: y.elementId, attributeId: y.attributeId, value: at(y, row) },
          ]),
        );
        plans.forEach((plan, index) => {
          const state = this.stateOf(plan, calculator);
          holds[index] += state.holds ? "1" : "0";
          margins[index].push(
            plan.sides && state.left !== undefined && state.right !== undefined
              ? marginOf(plan.sides.operator, state.left, state.right)
              : null,
          );
        });
      }
    }
    return { checkIds: plans.map((plan) => plan.check.id), holds, margins };
  }

  /**
   * The checks with the entered numbers each rests on, those numbers, and
   * the calculated numbers. Each check is worked out once more over a graph
   * that reports what is read (see tracedGraph), by a calculator of its own:
   * a value another check has already calculated would otherwise be
   * remembered, and its inputs not be seen again.
   */
  desk(): WhatIfDesk {
    const reads = new Set<string>();
    const traced = tracedGraph(this.graph, (key) => reads.add(key));
    const counts = new Map<string, number>();
    const checks = this.plans.map((plan) => {
      reads.clear();
      this.stateOf(plan, new RelatedCalculator(traced));
      const own = Array.from(reads);
      for (const key of own) counts.set(key, (counts.get(key) ?? 0) + 1);
      return { ...plan.check, reads: own };
    });
    const numbers: WhatIfNumber[] = [];
    for (const element of this.graph.elements) {
      for (const attribute of element.attributes) {
        const key = whatIfKey(element.id, attribute.id);
        const value = numberOf(attribute.value);
        if (!counts.has(key) || value === null) continue;
        const range = cleanRange(attribute.range);
        numbers.push({
          key,
          elementId: element.id,
          elementName: element.name,
          elementType: element.type,
          attributeId: attribute.id,
          name: attribute.name,
          ...(attribute.unit?.trim() ? { unit: attribute.unit.trim() } : {}),
          value,
          ...(range?.min !== undefined ? { min: Number(range.min) } : {}),
          ...(range?.max !== undefined ? { max: Number(range.max) } : {}),
          checks: counts.get(key)!,
        });
      }
    }
    return { checks, numbers, results: this.results };
  }
}
