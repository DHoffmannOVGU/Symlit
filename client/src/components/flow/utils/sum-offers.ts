import { isCalculatedKind, isNumericKind } from "@shared/attribute-kinds";
import { graphRelationshipOf } from "@shared/related-formula";
import { relationshipQuantity } from "@shared/relationships";
import type { DiagramEdge, DiagramNode, NodeAttribute } from "../types";

/** A total an element can have over the elements it is related to. */
export interface SumOffer {
  /** The attribute added up, as one of the related elements has it. */
  attribute: NodeAttribute;
  formula: string;
  /** How many related elements have it. */
  count: number;
}

/** One related element that has the attribute, and the line that leads there. */
interface Found {
  element: string;
  attribute: NodeAttribute;
  outgoing: boolean;
  relationship: string;
  quantity: number;
}

const keyOf = (name: string | undefined) => name?.trim().toLowerCase() ?? "";

/** Names a formula can hold between brackets or quotes. */
const isWritable = (name: string) => !/["[\]]/.test(name);

/** A number still to be entered, or a formula still to be written: a total can take its place. */
export const isStillEmpty = (attribute: NodeAttribute) =>
  attribute.type === "number"
    ? !attribute.value?.trim() && !Object.values(attribute.values ?? {}).some((value) => value?.trim())
    : attribute.type === "related" && !attribute.formula?.trim();

function offerOver(found: Found[], direction: "" | "incoming" | "outgoing"): SumOffer | null {
  const count = new Set(found.map(({ element }) => element)).size;
  const [{ attribute, relationship }] = found.length > 0 ? found : [{ attribute: null, relationship: "" }];
  if (!attribute || count < 2) return null;
  const same = (of: (one: Found) => unknown) => new Set(found.map(of)).size === 1;
  // Kilograms and tonnes, or one value and one for each month, do not add up.
  if (!found.every((one) => isNumericKind(one.attribute.type)) || !same((one) => one.attribute.unit?.trim() ?? "") || !same((one) => one.attribute.per)) return null;
  // Four wheels drawn as one element with ×4: a plain sum would count one.
  if (found.some(({ quantity }) => quantity !== 1)) return null;
  const named = direction && relationship && isWritable(relationship) && same((one) => keyOf(one.relationship));
  const selector = named ? `${direction === "incoming" ? "incoming " : ""}"${relationship}"` : `all${direction ? ` ${direction}` : ""}`;
  return { attribute, formula: `sum([${attribute.name.trim()}] of ${selector})`, count };
}

/**
 * The totals that can be written for an element from what is drawn: a number
 * that two or more of its related elements have, in one unit (#496). Left out
 * is what the element has a value or a formula for already.
 *
 * The formula names the relationship when all lines to these elements have one
 * name. Lines drawn without a metamodel often have none, and are drawn in
 * either direction: then it takes all of them.
 */
export function sumOffers(elementId: string, own: NodeAttribute[], nodes: DiagramNode[], edges: DiagramEdge[], limit = 5): SumOffer[] {
  const elements = new Map(nodes.filter((node) => node.type === "part").map((node) => [node.id, node]));
  const formulas = own.flatMap(({ type, formula }) => (isCalculatedKind(type) && formula ? [formula.toLowerCase()] : []));
  const taken = new Set(own.filter((attribute) => !isStillEmpty(attribute)).map(({ name }) => keyOf(name)));
  const byName = new Map<string, Found[]>();
  for (const edge of edges) {
    if ((edge.source === elementId) === (edge.target === elementId)) continue;
    const outgoing = edge.source === elementId;
    const element = outgoing ? edge.target : edge.source;
    const { name } = graphRelationshipOf({ ...edge, edgeType: edge.type });
    for (const attribute of elements.get(element)?.data?.attributes ?? []) {
      const key = keyOf(attribute.name);
      if (!key || taken.has(key) || !isWritable(attribute.name)) continue;
      // A formula of the element reads it already.
      if (formulas.some((formula) => formula.includes(`[${key}]`) || formula.includes(attribute.id.toLowerCase()))) continue;
      const found = byName.get(key) ?? [];
      found.push({ element, attribute, outgoing, relationship: name.trim(), quantity: relationshipQuantity(edge.data) ?? 1 });
      byName.set(key, found);
    }
  }
  return Array.from(byName.values())
    .flatMap((found) => {
      const outgoing = found.filter((one) => one.outgoing);
      const incoming = found.filter((one) => !one.outgoing);
      // Drawn some one way and some the other. A calculated one is more likely a total that this one is part of.
      if (outgoing.length > 0 && incoming.length > 0 && found.every((one) => !one.relationship && one.attribute.type === "number")) {
        return offerOver(found, "") ?? [];
      }
      const offers = [offerOver(outgoing, "outgoing"), offerOver(incoming, "incoming")].filter((offer) => offer !== null);
      return offers.sort((a, b) => b.count - a.count).slice(0, 1);
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}
