import { ENDS_OUTSIDE, LINK_OUTSIDE, resolveAttributeReference } from "@shared/related-formula";
import { frameReferences, readFormula, readOptionsOf } from "@shared/expression";
import type { NodeAttribute } from "../types";
import { formatDerivedValue } from "../utils/attribute-formula";
import type { RelatedPreview } from "./RelatedCalculationProvider";

/** What the attribute editor shows of an attribute calculated over the model. */
export const previewState = (result: RelatedPreview) => ({
  references: [],
  explanations: result.explanations,
  calculatedUnit: result.units.unit,
  unitProblems: result.units.problems,
  ...(result.problem
    ? result.problem.pending || result.problem.inputs
      ? { pending: result.problem.message }
      : { error: result.problem.message }
    : { value: formatDerivedValue(result.value ?? Number.NaN) }),
});

/**
 * What is wrong with a formula where it is only defined (on a type, or on a
 * relationship between types) and calculated elsewhere; null when nothing
 * is. `ends`: it belongs to a relationship, and can read `source [x]`.
 */
export function definedFormulaError(attribute: NodeAttribute, attributes: NodeAttribute[], ends: boolean): string | null {
  try {
    for (const reference of frameReferences(readFormula(attribute.formula ?? "", readOptionsOf(attribute.type)))) {
      if (reference.scope === "link") throw new Error(LINK_OUTSIDE);
      if (reference.scope === "source" || reference.scope === "target") {
        if (!ends) throw new Error(ENDS_OUTSIDE);
      } else resolveAttributeReference(reference.name, attributes, attribute.id);
    }
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Invalid formula.";
  }
}
