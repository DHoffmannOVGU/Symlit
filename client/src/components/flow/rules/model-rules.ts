import type { Node } from "@xyflow/react";
import type { ModelRule, ModelRuleCondition } from "@shared/schema";
import { getModelRuleNodeTarget } from "@shared/model-rules";
import type { NodeData } from "../types";

// Evaluating rules is shared with the server's validate.
export {
  canonicalizeReferencedModelRule,
  diagramGraph,
  evaluateModelRuleResults,
  evaluateModelRules,
  getModelRuleNodeTarget,
  nodeMatchesTarget,
  supportsModelRules,
  type ModelRuleResult,
  type ModelRuleTargetOption,
  type ModelRuleViolation,
} from "@shared/model-rules";

export const getModelRuleTargetOptions = (nodes: Node[]) => {
  const builtInTypes = Array.from(
    new Map(
      nodes.flatMap((node) => {
        const data = node.data as NodeData | undefined;
        if (data?.typeId?.trim()) return [[data.typeId.trim(), data.type?.trim() || data.typeId.trim()] as [string, string]];
        if (data?.type?.trim()) return [[data.type.trim(), data.type.trim()] as [string, string]];
        return [];
      }),
    ).entries(),
  )
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const viewTypes = nodes
    .map((node) => {
      const data = node.data as NodeData | undefined;
      return {
        value: getModelRuleNodeTarget(node.id),
        label: data?.label?.trim() || "Unnamed type",
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  return { builtInTypes, viewTypes };
};

export const MODEL_RULE_CHECK_LABELS: Record<NonNullable<ModelRule["check"]>, string> = {
  "missing-name": "Name is missing",
  "missing-description": "Description is missing",
  "duplicate-name": "Name is duplicated",
  "no-connections": "Element has no relationships",
};

export const MODEL_RULE_OPERATOR_LABELS: Record<Extract<ModelRuleCondition, { kind: "comparison" }>["operator"], string> = {
  exists: "is set",
  missing: "is not set",
  equals: "equals",
  "not-equals": "does not equal",
  contains: "contains",
  "greater-than": "is greater than",
  "greater-than-or-equal": "is at least",
  "less-than": "is less than",
  "less-than-or-equal": "is at most",
  "is-true": "is true",
  "is-false": "is false",
};
