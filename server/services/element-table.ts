import { isNumericKind } from "@shared/attribute-kinds";
import { displayAttributeValue } from "@shared/attribute-values";
import { writeXlsx } from "./xlsx";

/*
 * The elements of a model as a table people can use: a row for each element
 * and a column for each attribute (#606). Attributes of the same name and
 * unit share a column, whatever type they belong to; the same name in
 * another unit has a column of its own, so that no column mixes units.
 */

type Cell = string | number | null;

interface TableView {
  name: string;
  nodes: Array<{ id: string; data?: unknown }>;
}

interface StoredAttribute {
  name?: string;
  type?: string;
  unit?: string | null;
  value?: unknown;
}

const attributesOf = (data: unknown): StoredAttribute[] => {
  const attributes = (data as { attributes?: unknown } | null | undefined)?.attributes;
  return Array.isArray(attributes) ? (attributes as StoredAttribute[]) : [];
};

/** A value as the table on screen shows it, numbers as numbers. */
function cellOf(attribute: StoredAttribute): Cell {
  const text = displayAttributeValue(attribute).trim();
  if (text === "") return null;
  const number = isNumericKind(attribute.type) ? Number(text) : Number.NaN;
  return Number.isFinite(number) ? number : text;
}

/** More than this takes the server too much memory; Excel opens a table of that size slowly. */
const MAX_CELLS = 1_000_000;

/** The table would have more cells than can be written. */
export class TableTooLargeError extends Error {
  readonly status = 400;
}

export interface AttributeColumns {
  headings: string[];
  cells: (data: unknown) => Cell[];
}

/** The columns for the attributes of these elements, in the order they are met. `taken`: headings of other columns. */
export function attributeColumns(elements: Array<{ data?: unknown }>, taken: string[] = []): AttributeColumns {
  const keyOf = ({ name, unit }: StoredAttribute) => JSON.stringify([(name ?? "").trim().toLowerCase(), (unit ?? "").trim()]);
  const used = new Set(taken.map((heading) => heading.toLowerCase()));
  const headings = new Map<string, string>();
  /** How often a heading was wanted, so that the next one is not looked for from the start. */
  const wanted = new Map<string, number>();
  for (const { data } of elements) {
    for (const attribute of attributesOf(data)) {
      const name = (attribute.name ?? "").trim();
      const key = keyOf(attribute);
      if (!name || headings.has(key)) continue;
      const unit = (attribute.unit ?? "").trim();
      const plain = unit ? `${name} (${unit})` : name;
      let heading = plain;
      let count = wanted.get(plain.toLowerCase()) ?? 1;
      for (; used.has(heading.toLowerCase()); count += 1) heading = `${plain} (attribute${count > 1 ? ` ${count}` : ""})`;
      wanted.set(plain.toLowerCase(), count);
      used.add(heading.toLowerCase());
      headings.set(key, heading);
    }
  }
  if (elements.length * headings.size > MAX_CELLS) {
    throw new TableTooLargeError(`A table of ${elements.length} elements and ${headings.size} different attributes is too large. Export fewer diagrams at once, or the project as JSON.`);
  }
  const keys = Array.from(headings.keys());
  return {
    headings: Array.from(headings.values()),
    cells: (data) => {
      const values = new Map<string, Cell>();
      for (const attribute of attributesOf(data)) {
        const key = keyOf(attribute);
        if ((values.get(key) ?? null) === null) values.set(key, cellOf(attribute));
      }
      return keys.map((key) => values.get(key) ?? null);
    },
  };
}

const BASE_FILL = "E2E8F0";
const ATTRIBUTE_FILL = "DBEAFE";

/** The elements as an Excel workbook: each once, with the diagrams it is in. */
export function elementsXlsx(views: TableView[], projectName: string): Buffer {
  const elements = new Map<string, { data: Record<string, unknown>; diagrams: string[] }>();
  for (const view of views) {
    for (const node of view.nodes) {
      const known = elements.get(node.id);
      if (known) known.diagrams.push(view.name);
      else elements.set(node.id, { data: (node.data ?? {}) as Record<string, unknown>, diagrams: [view.name] });
    }
  }
  const listed = Array.from(elements.values());
  const text = (value: unknown): Cell => (typeof value === "string" && value.trim() !== "" ? value : null);
  const base = ["Name", "Type", "Description", "Diagram"];
  const columns = attributeColumns(listed, base);
  const rows = listed.map(({ data, diagrams }): Cell[] => [
    text(data.label),
    text(data.type),
    text(data.description),
    diagrams.join(", "),
    ...columns.cells(data),
  ]);
  const lengthOf = (cell: Cell) => String(cell ?? "").split("\n").reduce((most, line) => Math.max(most, line.length), 0);
  return writeXlsx({
    sheetName: projectName,
    title: projectName,
    creator: "Symlit",
    borderColor: "94A3B8",
    headings: [...base, ...columns.headings].map((heading, index) => ({
      text: heading,
      fill: index < base.length ? BASE_FILL : ATTRIBUTE_FILL,
      width: Math.min(48, Math.max(6, rows.reduce((most, row) => Math.max(most, lengthOf(row[index])), heading.length) + 2)),
    })),
    rows,
    merges: [],
  });
}
