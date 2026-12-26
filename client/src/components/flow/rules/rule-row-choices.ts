import type { ConditionOperator } from "@shared/formula";
import type { RuleBuilderComparison } from "@shared/rule-text";
import { MODEL_RULE_OPERATOR_LABELS } from "./model-rules";

/** An attribute a rule row can compare, as the rules panel lists it. */
export type AttributeChoice = { name: string; type: string; options: string[] };

const SET_OPERATORS: ConditionOperator[] = ["exists", "missing"];

/** The comparisons that make sense for a kind of value (an attribute's type, see NodeAttribute["type"]). */
export function operatorsFor(field: RuleBuilderComparison["field"], type: string | undefined): ConditionOperator[] {
  if (field === "type") return ["equals", "not-equals"];
  if (field === "name" || field === "description") return ["equals", "not-equals", "contains", ...SET_OPERATORS];
  switch (type) {
    case "number":
    case "derived":
    case "related":
    case "stock":
      return ["equals", "not-equals", "less-than", "less-than-or-equal", "greater-than", "greater-than-or-equal", ...SET_OPERATORS];
    case "boolean":
      return ["is-true", "is-false", ...SET_OPERATORS];
    case "list":
    case "check":
      return ["equals", "not-equals", ...SET_OPERATORS];
    case "multiselect":
      return ["equals", "not-equals", "contains", ...SET_OPERATORS];
    default:
      return Object.keys(MODEL_RULE_OPERATOR_LABELS) as ConditionOperator[];
  }
}

/** Values offered while typing a row's value: a Choice's or Multiselect's options, yes/no for a Yes/No. */
export function valueSuggestionsFor(attribute: AttributeChoice | undefined): string[] {
  if (attribute?.type === "list" || attribute?.type === "multiselect") return attribute.options;
  if (attribute?.type === "boolean") return ["yes", "no"];
  if (attribute?.type === "check") return ["passed", "failed", "undecided"];
  return [];
}
