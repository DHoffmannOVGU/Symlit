import { ENDS_OUTSIDE, LINK_OUTSIDE, listFormulaError, readsModel, resolveAttributeReference, type CalculationResult, type GraphAttribute } from "@shared/related-formula";
import { definedCheckError } from "@shared/requirement-check-issues";
import type { ValueList } from "@shared/value-lists";
import { frameReferences, readFormula, readOptionsOf } from "@shared/expression";
import type { NodeAttribute } from "../types";
import { formatDerivedValue } from "../utils/attribute-formula";
import type { EntryResult } from "../panels/node-attribute/EntryValues";
import type { RelatedPreview } from "./RelatedCalculationProvider";

const outcomeOf = (result: CalculationResult): EntryResult =>
  result.problem
    ? result.problem.pending || result.problem.inputs
      ? { pending: result.problem.message }
      : result.problem.outOfRange
        ? { cannotCalculate: result.problem.message }
        : { error: result.problem.message }
    : { value: formatDerivedValue(result.value ?? Number.NaN) };

/** What the attribute editor shows of an attribute calculated over the model. */
export const previewState = (result: RelatedPreview) => ({
  references: [],
  explanations: result.explanations,
  calculatedUnit: result.units.unit,
  unitProblems: result.units.problems,
  ...outcomeOf(result),
  ...(result.check ? { check: result.check } : {}),
  ...(result.entries ? { entries: Object.fromEntries(Object.entries(result.entries).map(([id, entry]) => [id, outcomeOf(entry)])) } : {}),
});

/**
 * What is wrong with a formula where it is only defined (on a type, or on a
 * relationship between types) and calculated elsewhere; null when nothing
 * is. `ends`: it belongs to a relationship, and can read `source [x]`.
 */
export function definedFormulaError(attribute: NodeAttribute, attributes: NodeAttribute[], ends: boolean, lists: ValueList[]): string | null {
  if (attribute.type === "check") return definedCheckError(attribute.formula ?? "", attributes);
  try {
    for (const reference of frameReferences(readFormula(attribute.formula ?? "", readOptionsOf(attribute.type)))) {
      if (reference.scope === "link") throw new Error(LINK_OUTSIDE);
      if (reference.scope === "source" || reference.scope === "target") {
        if (!ends) throw new Error(ENDS_OUTSIDE);
      } else resolveAttributeReference(reference.name, attributes, attribute.id);
    }
    return listFormulaError(attribute as GraphAttribute, attributes as GraphAttribute[], lists);
  } catch (error) {
    return error instanceof Error ? error.message : "Invalid formula.";
  }
}

/** What is said instead of a value where a formula is only defined: who calculates it, and for what. */
export function definedNote(attribute: NodeAttribute, lists: ValueList[], otherwise: string): string {
  const list = lists.find(({ id }) => id === attribute.per);
  if (list) return `Calculated for each entry of ${list.name}, by whatever is made from this.`;
  if (attribute.type === "check") return "Each element of this type decides it over the elements that satisfy it.";
  return attribute.type === "derived" && !readsModel(attribute) ? "Calculated by whatever is made from this, from its values for the entries of a list." : otherwise;
}
