import {
  RelatedCalculator,
  resolveAttributeReference,
  type GraphAttribute,
  type GraphElement,
  readsModel,
} from "@shared/related-formula";
import { formulaReferenceNames, readFormula } from "@shared/expression";
import { FormulaOutOfRangeError, formatFormulaValue, isFormulaOutOfRange, type FormulaValue } from "@shared/formula";
import { isPerEntry } from "@shared/value-lists";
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


/** What a reference by id shows when no attribute has that id. */
export const MISSING_ATTRIBUTE = "Missing attribute";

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
    // source [level], link [share]: of something else than this element, matched by name (#98).
    if (/\b(source|target|link)\s*$/i.test(formula.slice(0, start))) continue;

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
        name: isStoredAttributeReference(raw) ? MISSING_ATTRIBUTE : raw,
        start,
        end: start + full.length,
        missing: true,
      });
    }
  }

  return references;
};

/**
 * The Derived Formulas that read an attribute with a value for each entry of
 * a list (#473), directly or by way of another: which entries there are is
 * known with the model, so they are calculated there, as Related Formulas are.
 */
export const readsLists = (attributes: NodeAttribute[]): Set<string> => {
  const found = new Set<string>();
  if (!attributes.some(isPerEntry)) return found;
  const derived = attributes.filter((attribute) => attribute.type === "derived" && !readsModel(attribute));
  const reads = new Map(
    derived.map((attribute) => [
      attribute.id,
      extractFormulaReferences(attribute.formula ?? "", attributes, attribute.id).flatMap(({ id }) => id ?? []),
    ]),
  );
  const perEntry = new Set(attributes.filter(isPerEntry).map(({ id }) => id));
  for (let before = -1; before !== found.size; ) {
    before = found.size;
    for (const [id, inputs] of Array.from(reads)) if (inputs.some((input) => perEntry.has(input) || found.has(input))) found.add(id);
  }
  return found;
};

/**
 * The element alone, as the one calculator sees it: its attributes, with no
 * relationships. `changed` stands in for the attribute of the same id (a
 * formula being typed).
 */
const elementAlone = (attributes: NodeAttribute[], changed?: NodeAttribute): GraphElement => {
  const all = changed ? (attributes.some((entry) => entry.id === changed.id) ? attributes.map((entry) => (entry.id === changed.id ? changed : entry)) : [...attributes, changed]) : attributes;
  const withModel = readsLists(all);
  return { id: "self", name: "this element", type: "", attributes: all.map((attribute) => asValueOfModel(attribute, withModel)) as unknown as GraphAttribute[] };
};

/**
 * A Derived Formula's value and the attributes it reads. It is calculated by
 * the calculator everything else uses (#269), so the panel, the table,
 * Validate and exports agree. Throws what the calculator throws.
 */
export const evaluateDerivedAttribute = (attribute: NodeAttribute, attributes: NodeAttribute[]): EvaluatedAttributeResult => {
  const formula = attribute.formula?.trim();
  if (!formula) {
    throw new Error("Formula is required.");
  }
  // A mistake (a formula that does not read, an unknown attribute) is reported even when an input is still empty.
  const names = formulaReferenceNames(readFormula(formula)).map((name) => resolveReference(name, attributes, attribute.id).displayName);
  const calculator = new RelatedCalculator({ elements: [elementAlone(attributes, attribute)], relationships: [] });
  try {
    return { value: calculator.value("self", attribute.id), references: Array.from(new Set(names)) };
  } catch (error) {
    // Out of range in a value it reads, not here: say which value (#261).
    const source = isFormulaOutOfRange(error) ? error.source : undefined;
    const read = source && source.attributeId !== attribute.id ? attributes.find(({ id }) => id === source.attributeId) : undefined;
    if (read) throw new FormulaOutOfRangeError(`"${read.name}" cannot be calculated: ${(error as Error).message}`);
    throw error;
  }
};

/**
 * A Related Formula as a Derived Formula sees it: the value it was calculated
 * to (empty when it is not known here). The element alone has none of its
 * relationships, so calculating it again here would sum nothing and give 0,
 * and `if([capacity] > 0, …)` would take its else branch (#247).
 */
const asValueOfModel = (attribute: NodeAttribute, withModel: Set<string>): NodeAttribute => {
  if (!readsModel(attribute) && !withModel.has(attribute.id)) return attribute;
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
  if (!attributes.some((attribute) => attribute.type === "derived")) return attributes;
  const values = new RelatedCalculator({ elements: [elementAlone(attributes)], relationships: [] }).calculatedValues("self");
  const withModel = readsLists(attributes);
  let changed = false;
  const next = attributes.map((attribute) => {
    if (attribute.type !== "derived" || readsModel(attribute) || withModel.has(attribute.id)) return attribute;
    const value = values.get(attribute.id) ?? "";
    if (value === String(attribute.value ?? "")) return attribute;
    changed = true;
    return { ...attribute, value };
  });
  return changed ? next : attributes;
};
