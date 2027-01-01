import { findUnit } from "@shared/units";
import { formatMultiselectValue } from "@shared/attribute-values";
import type { GraphAttribute } from "@shared/related-formula";
import type { NodeAttribute } from "@/components/flow/types";
import { convertedQuantity, NOT_A_NUMBER, readNumber, readQuantity } from "./number-text";

/*
 * Rows copied from a spreadsheet as new elements (#489): what each column is,
 * and what its cells give. Nothing is guessed: a cell that cannot be read is
 * named, and its value stays empty.
 */

export const MAX_PASTED_ROWS = 1000;

/** What a column fills: the name, the description, an attribute of the type (by id), a new attribute, or nothing. */
export type PastedColumn =
  | { kind: "name" | "description" | "none" }
  | { kind: "attribute"; id: string }
  | { kind: "new"; name: string; unit: string; type: "number" | "string" };

/** The cells of a pasted text: tabs between columns, and quotes round a cell that has a tab, a quote or a line break in it. */
export function readCells(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    rows[rows.length - 1].push(cell.trim());
    cell = "";
  };
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else quoted = false;
    } else if (char === '"' && cell === "" && closesCell(text, at)) quoted = true;
    else if (char === "\t") endCell();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[at + 1] === "\n") at += 1;
      endCell();
      rows.push([]);
    } else cell += char;
  }
  endCell();
  const width = Math.max(...rows.map((row) => row.length));
  return rows.filter((row) => row.some((value) => value !== "")).map((row) => [...row, ...Array<string>(width - row.length).fill("")]);
}

/** Whether the quote at `start` has its other end at the end of a cell: 24" is no quoted cell, nor is "A" pump. */
function closesCell(text: string, start: number): boolean {
  for (let at = start + 1; at < text.length; at += 1) {
    if (text[at] !== '"') continue;
    if (text[at + 1] === '"') at += 1;
    else return at + 1 === text.length || /[\t\r\n]/.test(text[at + 1]);
  }
  return false;
}

const key = (text: string) => text.trim().toLowerCase();
const NAME_WORDS = new Set(["name", "element", "title", "bezeichnung", "benennung"]);
const DESCRIPTION_WORDS = new Set(["description", "beschreibung"]);

/** "mass [kg]", "mass (kg)" and "mass in kg" as the name and the unit; any other heading is a name. */
export function readHeading(heading: string): { name: string; unit: string } {
  const [, name, bracketed, spoken] = /^(.*\S)\s*(?:[[(]\s*([^\])]+?)\s*[\])]|\s+in\s+(\S+))$/i.exec(heading.trim()) ?? [];
  const unit = findUnit(bracketed ?? spoken ?? "")?.unit.symbol;
  return name && unit ? { name, unit } : { name: heading.trim(), unit: "" };
}

/**
 * Attributes a cell can give a value: not the calculated ones or tables. One with a value for each entry of a list
 * comes unfolded, as one for each entry ("content for Protein", #665); still folded, its list is gone.
 */
export const fillable = (attributes: NodeAttribute[]) =>
  attributes.filter((attribute) => !attribute.per && ["string", "number", "boolean", "date", "list", "multiselect"].includes(attribute.type));

/** The attribute a heading names, with or without a unit; an entry of a list also by itself, when only one attribute has it. */
function attributeNamed(attributes: NodeAttribute[], heading: string): NodeAttribute | undefined {
  const candidates = fillable(attributes);
  const names = [key(heading), key(readHeading(heading).name)];
  for (const wanted of names) {
    const named = candidates.find(({ name }) => key(name) === wanted);
    if (named) return named;
  }
  for (const wanted of names) {
    const entries = candidates.filter((attribute) => key((attribute as GraphAttribute).of?.entry.name ?? "") === wanted);
    if (wanted !== "" && entries.length === 1) return entries[0];
  }
  return undefined;
}

/** Whether the first row says what the columns are: it names the name, or an attribute, and holds no number. */
export function hasHeadings(cells: string[][], attributes: NodeAttribute[]): boolean {
  const [first, ...rest] = cells;
  if (!first || rest.length === 0 || first.some((cell) => /\d/.test(cell) && readNumber(cell).problem === undefined)) return false;
  if (first.some((cell, index) => (index === 0 && NAME_WORDS.has(key(cell))) || (index > 0 && !!attributeNamed(attributes, cell)))) return true;
  // Words over a column of numbers.
  return first.some((cell, index) => cell !== "" && rest.every((row) => row[index] !== "" && readNumber(row[index]).problem === undefined));
}

const newColumn = (heading: string, values: string[]): PastedColumn => {
  const { name, unit } = readHeading(heading);
  const given = values.filter(Boolean);
  const numeric = given.length > 0 && given.every((value) => readNumber(value).problem !== NOT_A_NUMBER);
  return { kind: "new", name, unit: numeric ? unit : "", type: numeric ? "number" : "string" };
};

/**
 * What each column is taken for at first: by its heading, else the name and
 * then the type's attributes in their order. A heading the type does not know
 * is a new attribute only where elements have no type to say what they have.
 */
export function guessColumns(cells: string[][], headings: boolean, attributes: NodeAttribute[], typed: boolean): PastedColumn[] {
  const width = cells[0]?.length ?? 0;
  const values = headings ? cells.slice(1) : cells;
  if (!headings) {
    const order = fillable(attributes);
    return Array.from({ length: width }, (_, index): PastedColumn => {
      if (index === 0) return { kind: "name" };
      return order[index - 1] ? { kind: "attribute", id: order[index - 1].id } : { kind: "none" };
    });
  }
  const nameAt = Math.max(0, cells[0].findIndex((heading) => NAME_WORDS.has(key(heading))));
  const used = new Set<string>();
  return cells[0].map((heading, index): PastedColumn => {
    if (index === nameAt) return { kind: "name" };
    const attribute = attributeNamed(attributes, heading);
    if (attribute && !used.has(attribute.id)) {
      used.add(attribute.id);
      return { kind: "attribute", id: attribute.id };
    }
    if (DESCRIPTION_WORDS.has(key(heading))) return { kind: "description" };
    return !typed && heading !== "" && !attribute ? newColumn(heading, values.map((row) => row[index])) : { kind: "none" };
  });
}

/** The new attribute a column can become, whatever it was taken for; null when it has no heading. */
export const newColumnOf = (cells: string[][], headings: boolean, index: number): PastedColumn | null =>
  headings && cells[0][index] ? newColumn(cells[0][index], cells.slice(1).map((row) => row[index])) : null;

type Reading = { value: string; problem?: undefined } | { value?: undefined; problem: string };

const YES = /^(yes|y|true|ja|j|x|1|✓)$/i;
const NO = /^(no|n|false|nein|0|-|–)$/i;

/** 2026-03-01, or 1.3.2026 as in Germany; 3/1/2026 is a day in March to some and in January to others. */
function readDay(text: string): Reading {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text))) return { value: text };
  const [, day, month, year] = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text) ?? [];
  const iso = day ? `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` : "";
  // A day that is not there, such as 31.2., turns into another one.
  if (iso && !Number.isNaN(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso)) return { value: iso };
  return { problem: "Not a date: write it as 2026-03-01." };
}

/** What a cell gives an attribute; `columnUnit` is the unit in the column's heading. */
export function readCell(attribute: Pick<NodeAttribute, "type" | "options" | "unit">, text: string, columnUnit = ""): Reading {
  if (text === "") return { value: "" };
  const options = attribute.options ?? [];
  const optionOf = (written: string) => options.find((option) => key(option) === key(written));
  switch (attribute.type) {
    case "number": {
      const own = attribute.unit?.trim() ?? "";
      const quantity = readQuantity(text) ?? (columnUnit ? { value: readNumber(text).text ?? "", unit: columnUnit } : null);
      if (!quantity || quantity.value === "" || !own || quantity.unit === own) {
        if (quantity && quantity.value !== "" && !own && quantity.unit) return { problem: `Has the unit ${quantity.unit}, and the attribute has none.` };
        const { text: number, problem } = readNumber(quantity?.value || text);
        return problem === undefined ? { value: number! } : { problem };
      }
      const converted = convertedQuantity(quantity, own);
      return converted === null ? { problem: `${quantity.unit} does not convert to ${own}.` } : { value: converted };
    }
    case "boolean":
      return YES.test(text) ? { value: "true" } : NO.test(text) ? { value: "false" } : { problem: "Neither yes nor no." };
    case "date":
      return readDay(text);
    case "list": {
      const option = optionOf(text);
      return option === undefined ? { problem: "Not one of the options." } : { value: option };
    }
    case "multiselect": {
      // An option can have a comma in it.
      const whole = optionOf(text);
      const chosen = whole !== undefined ? [whole] : text.split(/[,;\n]/).filter((part) => part.trim()).map(optionOf);
      return chosen.includes(undefined) ? { problem: "Not all of them are options." } : { value: formatMultiselectValue(chosen as string[], options) };
    }
    default:
      return { value: text };
  }
}

export interface PastedElement {
  name: string;
  description: string;
  /** Values for the type's attributes, by their id; for an entry of a list, by that of the unfolded attribute. */
  values: Record<string, string>;
  /** Attributes the element gets of its own, in the columns' order. */
  own: Array<{ name: string; unit: string; type: "number" | "string"; value: string }>;
}

export interface PastedRows {
  elements: PastedElement[];
  /** Cells that cannot be read, with the row's number as pasted. */
  problems: Array<{ row: number; column: number; message: string }>;
  /** Rows without a name, which are left out. */
  nameless: number;
}

/** The elements the pasted cells give, with each column taken as `columns` says. */
export function readRows(cells: string[][], headings: boolean, columns: PastedColumn[], attributes: NodeAttribute[]): PastedRows {
  const byId = new Map(attributes.map((attribute) => [attribute.id, attribute]));
  const result: PastedRows = { elements: [], problems: [], nameless: 0 };
  cells.forEach((row, index) => {
    if (headings && index === 0) return;
    const element: PastedElement = { name: "", description: "", values: {}, own: [] };
    const problems: PastedRows["problems"] = [];
    columns.forEach((column, at) => {
      const text = row[at] ?? "";
      if (column.kind === "name" || column.kind === "description") element[column.kind] = text;
      if (column.kind !== "attribute" && column.kind !== "new") return;
      const attribute = column.kind === "new" ? column : byId.get(column.id);
      if (!attribute) return;
      const unit = headings && column.kind === "attribute" ? readHeading(cells[0][at]).unit : "";
      const read = readCell(attribute, text, unit);
      if (read.problem !== undefined) problems.push({ row: index, column: at, message: read.problem });
      if (column.kind === "new") element.own.push({ name: column.name, unit: column.unit, type: column.type, value: read.value ?? "" });
      // An empty cell leaves what the type starts with; one that cannot be read must not look like a value.
      else if (text !== "") element.values[column.id] = read.value ?? "";
    });
    if (element.name === "") {
      result.nameless += 1;
      return;
    }
    result.elements.push(element);
    result.problems.push(...problems);
  });
  return result;
}
