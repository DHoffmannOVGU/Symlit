import { parseMultiselectValue } from "@shared/attribute-values";
import { rangeBound } from "@shared/attribute-range";
import {
  RelatedCalculator,
  resolveAttributeReference,
  storedFormulaValue,
  type GraphAttribute,
  type GraphElement,
} from "@shared/related-formula";
import { formulaReferenceNames, readFormula } from "@shared/expression";
import { evaluateFormula, formatFormulaValue, type FormulaValue, FormulaOutOfRangeError, FormulaPendingError } from "@shared/formula";
import type { NodeAttribute } from "../types";

const ATTRIBUTE_REFERENCE_PREFIX = "attr:";

export interface FormulaReference {
  id?: string;
  name: string;
  start: number;
  end: number;
  missing?: boolean;
}

export interface EvaluatedAttributeResult {
  /** A number, a text (#168) or a date (#165). */
  value: FormulaValue;
  references: string[];
}

export { FormulaOutOfRangeError, FormulaPendingError, isFormulaOutOfRange, isFormulaPending } from "@shared/formula";

interface ResolvedReference {
  attribute: NodeAttribute;
  displayName: string;
}


const isStoredAttributeReference = (value: string) =>
  value.startsWith(ATTRIBUTE_REFERENCE_PREFIX);

const getStoredReferenceValue = (attributeId: string) =>
  `${ATTRIBUTE_REFERENCE_PREFIX}${attributeId}`;

export const formatStoredAttributeReference = (attributeId: string) =>
  `[${getStoredReferenceValue(attributeId)}]`;

/**
 * The attribute a Derived Formula's reference names, by stored id or by name,
 * as every formula resolves it (resolveAttributeReference), and the name to show.
 */
const resolveReference = (
  rawValue: string,
  attributes: NodeAttribute[],
  currentAttributeId?: string,
): ResolvedReference => {
  const attribute = resolveAttributeReference(rawValue, attributes, currentAttributeId);
  return { attribute, displayName: attribute.name || "Untitled" };
};

export const getStoredFormulaFromDisplay = (
  formula: string,
  attributes: NodeAttribute[],
  currentAttributeId?: string,
) => {
  const references = extractFormulaReferences(formula, attributes, currentAttributeId);
  let cursor = 0;
  let nextFormula = "";

  references.forEach((reference) => {
    nextFormula += formula.slice(cursor, reference.start);
    if (reference.id) {
      nextFormula += formatStoredAttributeReference(reference.id);
    } else {
      nextFormula += formula.slice(reference.start, reference.end);
    }
    cursor = reference.end;
  });

  nextFormula += formula.slice(cursor);
  return nextFormula;
};

export const getDisplayFormula = (
  formula: string,
  attributes: NodeAttribute[],
  currentAttributeId?: string,
) => {
  const references = extractFormulaReferences(formula, attributes, currentAttributeId);
  let cursor = 0;
  let nextFormula = "";

  references.forEach((reference) => {
    nextFormula += formula.slice(cursor, reference.start);
    nextFormula += `[${reference.name}]`;
    cursor = reference.end;
  });

  nextFormula += formula.slice(cursor);
  return nextFormula;
};

export const extractFormulaReferences = (
  formula: string,
  attributes: NodeAttribute[] = [],
  currentAttributeId?: string,
): FormulaReference[] => {
  const references: FormulaReference[] = [];
  const matcher = /\[([^\]]+)\]/g;

  let match: RegExpExecArray | null;
  while ((match = matcher.exec(formula)) !== null) {
    const full = match[0];
    const raw = match[1]?.trim();
    const start = match.index ?? -1;
    if (!raw || start < 0) continue;

    if (attributes.length === 0) {
      references.push({
        name: raw,
        start,
        end: start + full.length,
      });
      continue;
    }

    try {
      const resolved = resolveReference(raw, attributes, currentAttributeId);
      references.push({
        id: resolved.attribute.id,
        name: resolved.displayName,
        start,
        end: start + full.length,
      });
    } catch {
      references.push({
        name: isStoredAttributeReference(raw) ? "Missing attribute" : raw,
        start,
        end: start + full.length,
        missing: true,
      });
    }
  }

  return references;
};

export const evaluateDerivedAttribute = (
  attribute: NodeAttribute,
  attributes: NodeAttribute[],
  stack: string[] = [],
): EvaluatedAttributeResult => {
  const formula = attribute.formula?.trim();
  if (!formula) {
    throw new Error("Formula is required.");
  }

  if (stack.includes(attribute.id)) {
    throw new Error("Circular formula reference detected.");
  }

  const parsed = readFormula(formula);
  // Every reference is resolved before anything is calculated, so a mistake
  // (an unknown attribute) is reported even when another input is still empty.
  const resolved = new Map(
    formulaReferenceNames(parsed).map((name) => [name, resolveReference(name, attributes, attribute.id)] as const),
  );
  // What if(…) compares: the element's own attributes, compared as a Related
  // Formula's `where` compares them (#148).
  const self: GraphElement = {
    id: "self",
    name: "",
    type: "",
    attributes: attributes.map(withRelatedAsValue) as unknown as GraphAttribute[],
  };
  let calculator: RelatedCalculator | null = null;
  const value = evaluateFormula(parsed, {
    value: ({ name }) => {
      const { attribute: referenced, displayName } = resolved.get(name)!;
      let nextValue: FormulaValue;
      if (referenced.type === "derived") {
        try {
          nextValue = evaluateDerivedAttribute(referenced, attributes, [...stack, attribute.id]).value;
        } catch (error) {
          // Out of range in the value read, not here: say which value (#261).
          if (error instanceof FormulaOutOfRangeError && !error.message.startsWith('"')) {
            throw new FormulaOutOfRangeError(`"${displayName}" cannot be calculated: ${error.message}`);
          }
          throw error;
        }
      } else {
        const raw = String(referenced.value ?? "").trim();
        // An empty input is "not known yet", not zero.
        if (raw === "") {
          throw new FormulaPendingError(`"${displayName}" has no value yet.`);
        }
        // A date reads as a date (days in a calculation), so that the difference of two dates is a duration.
        nextValue = storedFormulaValue(raw, referenced.type);
      }
      if (typeof nextValue === "number" && !Number.isFinite(nextValue)) {
        throw new Error(`Attribute "${displayName}" is not numeric.`);
      }
      return nextValue;
    },
    holds: (condition) => (calculator ??= new RelatedCalculator({ elements: [self], relationships: [] })).meets(self, condition, true),
    chosen: ({ name }) => {
      const { attribute: counted, displayName } = resolved.get(name)!;
      if (counted.type !== "multiselect") {
        throw new Error(`count([${displayName}]) counts the options chosen in a multiselect attribute; "${displayName}" is not one.`);
      }
      return parseMultiselectValue(counted.value).length;
    },
    bound: ({ name }, which) => {
      const { attribute: ranged, displayName } = resolved.get(name)!;
      return rangeBound(ranged, which, displayName);
    },
  });

  return {
    value,
    references: Array.from(new Set(Array.from(resolved.values(), (entry) => entry.displayName))),
  };
};

/**
 * A Related Formula as a Derived Formula sees it: the value it was calculated
 * to (empty when it is not known here). The element alone has none of its
 * relationships, so calculating it again here would sum nothing and give 0,
 * and `if([capacity] > 0, …)` would take its else branch (#247).
 */
const withRelatedAsValue = (attribute: NodeAttribute): NodeAttribute => {
  if (attribute.type !== "related") return attribute;
  const value = String(attribute.value ?? "").trim();
  const numeric = value === "" || Number.isFinite(Number(value));
  return { ...attribute, type: numeric ? "number" : "string", formula: undefined, value };
};

/** A calculated value as it is shown and stored: a number without float noise, a text, a date. */
export const formatDerivedValue = (value: FormulaValue) => formatFormulaValue(value);

/**
 * The attributes with every calculated value brought up to date. A formula
 * that cannot give a number (an input is empty, or the formula is broken)
 * leaves its value empty. Returns the same array when nothing changed.
 *
 * The editor does this while it is open; everything that changes an input
 * elsewhere (the table, a new element from a type) has to call it, because
 * the table, model rules and exports read the stored value.
 */
export const recalculateDerivedAttributes = (attributes: NodeAttribute[]): NodeAttribute[] => {
  let changed = false;
  const next = attributes.map((attribute) => {
    if (attribute.type !== "derived") return attribute;
    let value = "";
    try {
      value = formatDerivedValue(evaluateDerivedAttribute(attribute, attributes).value);
    } catch {
      value = "";
    }
    if (value === String(attribute.value ?? "")) return attribute;
    changed = true;
    return { ...attribute, value };
  });
  return changed ? next : attributes;
};
