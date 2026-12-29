import { isCalculatedKind } from "./attribute-kinds";
import type { GraphAttribute, GraphElement, RelatedGraph } from "./related-formula";

/** Whether two values say the same: plain objects, lists, maps and sets by what they hold. A field that is undefined counts as absent. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, index) => same(item, b[index]));
  if (a instanceof Map) return b instanceof Map && a.size === b.size && Array.from(a).every(([key, value]) => b.has(key) && same(value, b.get(key)));
  if (a instanceof Set) return b instanceof Set && a.size === b.size && Array.from(a).every((item) => b.has(item));
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  return sameFields(a as Record<string, unknown>, b as Record<string, unknown>, []);
}

function sameFields(a: Record<string, unknown>, b: Record<string, unknown>, leaveOut: readonly string[]): boolean {
  const holds = (side: Record<string, unknown>) => Object.keys(side).filter((key) => side[key] !== undefined && !leaveOut.includes(key));
  const keys = holds(a);
  return keys.length === holds(b).length && keys.every((key) => same(a[key], b[key]));
}

const RESULTS = ["value", "values"];

/** What a formula gave last time is stored with it, but nothing is calculated from that. */
const sameAttribute = (a: GraphAttribute, b: GraphAttribute) =>
  a === b || sameFields({ ...a }, { ...b }, isCalculatedKind(a.type) && a.type === b.type ? RESULTS : []);

const sameElement = (a: GraphElement, b: GraphElement) =>
  a === b ||
  (sameFields({ ...a }, { ...b }, ["attributes"]) &&
    (a.attributes === b.attributes ||
      (a.attributes.length === b.attributes.length && a.attributes.every((attribute, index) => sameAttribute(attribute, b.attributes[index])))));

/**
 * Whether everything calculated over one graph holds for the other too: they
 * differ at most in the results stored with their elements' formulas. Values
 * stored on relationships do count, because they tell two relationships
 * between the same elements apart (`relationshipKey`).
 */
export function sameCalculation(a: RelatedGraph, b: RelatedGraph): boolean {
  if (a === b) return true;
  return (
    a.elements.length === b.elements.length &&
    a.elements.every((element, index) => sameElement(element, b.elements[index])) &&
    sameFields({ ...a }, { ...b }, ["elements"])
  );
}
