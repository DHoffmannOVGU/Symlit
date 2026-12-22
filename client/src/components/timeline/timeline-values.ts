import { isCalculatedAttribute, type GraphAttribute } from "@shared/related-formula";
import { unfoldAttributes, type ValueList } from "@shared/value-lists";

/** An attribute of an element as it was at a point of the timeline, for reading only (#200). */
export interface EarlierValue {
  id: string;
  name: string;
  value: string;
  unit: string;
  /** Calculated by a Derived or Related Formula, not entered. */
  calculated: boolean;
}

/** An element as it was at a point of the timeline. */
export interface EarlierElement {
  id: string;
  name: string;
  type: string;
  description: string;
  values: EarlierValue[];
}

type NodeLike = { id: string; type?: string | null; data?: unknown };

const text = (value: unknown) => (value == null ? "" : String(value));

/**
 * The elements of an earlier diagram with their values: entered values as
 * stored then, calculated ones as the server worked them out for that point
 * (`calculated`: element id → attribute id → value). Ports and other
 * elements without a name or attributes are left out.
 */
export function earlierElements(nodes: NodeLike[], calculated: Record<string, Record<string, string>> = {}, lists: ValueList[] = []): EarlierElement[] {
  const elements: EarlierElement[] = [];
  for (const node of nodes) {
    const data = (node.data ?? {}) as Record<string, unknown>;
    const attributes = Array.isArray(data.attributes) ? (data.attributes as Array<Record<string, unknown>>) : [];
    const name = text(data.label).trim();
    if (!name && attributes.length === 0) continue;
    elements.push({
      id: node.id,
      name,
      type: text(data.type).trim(),
      description: text(data.description).trim(),
      values: unfoldAttributes(attributes.filter((attribute) => typeof attribute.id === "string") as unknown as GraphAttribute[], lists)
        .map((attribute) => {
          const isCalculated = isCalculatedAttribute(attribute);
          const { id } = attribute;
          return {
            id,
            name: text(attribute.name).trim(),
            value: isCalculated ? (calculated[node.id]?.[id] ?? "") : text(attribute.value).trim(),
            unit: text(attribute.unit).trim(),
            calculated: isCalculated,
          };
        }),
    });
  }
  return elements.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
}

/** The attribute names for a table's columns, in the order they first appear. */
export function valueColumns(elements: EarlierElement[]): string[] {
  const seen = new Map<string, string>();
  for (const element of elements) {
    for (const value of element.values) {
      const key = value.name.toLowerCase();
      if (value.name && !seen.has(key)) seen.set(key, value.name);
    }
  }
  return Array.from(seen.values());
}

/** An element's value in a column (by attribute name), with its unit. */
export function cellOf(element: EarlierElement, column: string): string {
  const value = element.values.find((candidate) => candidate.name.toLowerCase() === column.toLowerCase());
  if (!value || value.value === "") return "";
  return value.unit ? `${value.value} ${value.unit}` : value.value;
}
