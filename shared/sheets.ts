import { z } from "zod";
import type { KnownNames } from "./model-validation";
import { relationshipNameCheck, unknownRelationshipsIn } from "./unknown-relationships";
import { displayAttributeValue } from "./attribute-values";
import { forRow, readFormula, type Expr } from "./expression";
import { formatFormulaValue, isFormulaPending } from "./formula";
import { FormulaUnits } from "./formula-units";
import { Work } from "./calculation-work";
import { closestName, LOOKING_FOR_NAMES } from "./closest-name";
import { entryAttributeName, unfoldedNamed } from "./value-lists";
import { isCalculatedAttribute, isOfTargetType, RelatedCalculator, type GraphAttribute, type GraphElement, type RelatedElement, type RelatedGraph } from "./related-formula";

/*
 * Sheets: tables a metamodel defines for the models that use it, such as an
 * FMEA form. A row of a sheet is not an element but a path through the model:
 * the sheet has a *spine*, a chain of levels (Process step, Failure mode,
 * Cause), each reached from the one before over a relationship. There is one
 * row per end of the spine; the cells of the levels above are merged over the
 * rows below them.
 *
 * What lies beside the spine (the effects of a failure mode, the controls of
 * a cause) is not a level: a column of the level it hangs on shows it, as a
 * list or a total, written in the formula language
 * (`list([name] of "leads to")`, `max([severity] of "leads to")`). A column
 * that names an attribute the element does not have reads it from the
 * relationship that leads to the element along the spine. `above [severity]`
 * reads the nearest level above in the same row that has the attribute, so
 * that a cause under two hazards has a risk with each (#342).
 *
 * A project keeps its sheets in `projects.sheets`. A model shows its own and
 * those of the metamodels it builds on. Types and relationships are named by
 * name, as a project file names them.
 */

export const MAX_PROJECT_SHEETS = 30;
export const MAX_SHEET_LEVELS = 6;
export const MAX_LEVEL_COLUMNS = 20;
/** A sheet stops here and says so: a spine that branches widely multiplies. */
export const MAX_SHEET_ROWS = 5000;

export const sheetColumnSchema = z.object({
  header: z.string().trim().min(1, "A column needs a heading").max(60),
  /**
   * What the column shows of the level's element: `name`, `type`,
   * `description`, an attribute (`[severity]`), or a formula over its
   * attributes, related elements and the levels above in its row.
   */
  value: z.string().trim().min(1, "A column needs a value").max(400),
  /** Drawn above the table as well, as a line or as bars, over the rows in their order (#281). */
  chart: z.enum(["line", "bars"]).optional(),
});

export const sheetLevelSchema = z.object({
  /** The type of the level's elements, by name; elements of its subtypes count too. */
  type: z.string().trim().min(1, "A level needs a type").max(120),
  /** The relationship that leads here from the level before (not on the first level). */
  relationship: z.string().trim().max(120).optional(),
  /** `incoming` when the relationship points from this level back to the one before. */
  direction: z.enum(["outgoing", "incoming"]).optional(),
  /** What the level's elements are ordered by, written as a column's value; their name when left out. */
  sortBy: z.string().trim().max(400).optional(),
  /** The largest of `sortBy` first (#626). Without a value to order by it says nothing. */
  descending: z.boolean().optional(),
  columns: z.array(sheetColumnSchema).max(MAX_LEVEL_COLUMNS).default([]),
});

export const sheetSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]{4,24}$/, "A sheet id is 4 to 24 lower-case letters and digits"),
    name: z.string().trim().min(1, "A sheet needs a name").max(80),
    description: z.string().max(400).optional(),
    levels: z.array(sheetLevelSchema).min(1, "A sheet needs at least one level").max(MAX_SHEET_LEVELS),
  })
  .superRefine((sheet, context) => {
    sheet.levels.forEach((level, index) => {
      if (index > 0 && !level.relationship) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Level ${index + 1} (${level.type}) needs the relationship that leads to it`,
          path: ["levels", index, "relationship"],
        });
      }
    });
    if (!sheet.levels.some((level) => level.columns.length > 0)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "A sheet needs at least one column", path: ["levels"] });
    }
  });

export type SheetColumn = z.infer<typeof sheetColumnSchema>;
export type SheetLevel = z.infer<typeof sheetLevelSchema>;
export type Sheet = z.infer<typeof sheetSchema>;

export const projectSheetsSchema = z
  .array(sheetSchema)
  .max(MAX_PROJECT_SHEETS, `A project can have at most ${MAX_PROJECT_SHEETS} sheets`)
  .refine((sheets) => new Set(sheets.map((sheet) => sheet.id)).size === sheets.length, "Two sheets have the same id");

/** The sheets in `value` that are usable; anything else is dropped (for files and old data). */
export function readProjectSheets(value: unknown): Sheet[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const sheets: Sheet[] = [];
  for (const entry of value) {
    const parsed = sheetSchema.safeParse(entry);
    if (!parsed.success || seen.has(parsed.data.id) || sheets.length >= MAX_PROJECT_SHEETS) continue;
    seen.add(parsed.data.id);
    sheets.push(parsed.data);
  }
  return sheets;
}

/** A new sheet id: random, so sheets of different projects do not clash. */
export function newSheetId(): string {
  let id = "";
  while (id.length < 10) id += Math.random().toString(36).slice(2);
  return id.slice(0, 10);
}

export interface SheetTableColumn {
  header: string;
  /** The spine level the column belongs to, from 0. */
  level: number;
  /** How it is drawn above the table, and the unit of the attribute it shows. */
  chart?: SheetColumn["chart"];
  unit?: string;
}

export interface SheetCell {
  text: string;
  /** The value as a number, when it is one: a spreadsheet can calculate with it. */
  number?: number;
  /** How many rows the cell covers. */
  rowSpan: number;
  /** The element the cell is about. */
  elementId?: string;
}

/** Elements of a level's type that the sheet does not show, because nothing in it leads to them (#515). */
export interface SheetLeftOut {
  /** The spine level they would belong to, from 1: the first level shows every element of its type. */
  level: number;
  /** The relationship that would lead to them from the level before. */
  relationship: string;
  elements: Array<{ id: string; name: string }>;
}

/** A sheet filled in from a model. */
export interface SheetTable {
  id: string;
  name: string;
  description?: string;
  /** The spine's types, in order. */
  levels: string[];
  columns: SheetTableColumn[];
  /** One entry per column; null where a cell from a row above covers the place. */
  rows: Array<Array<SheetCell | null>>;
  /** What could not be shown as defined: an unknown type, a formula that does not read. */
  problems: string[];
  /** What the model has of the levels' types and the rows do not show, one entry per level. */
  leftOut: SheetLeftOut[];
  /** The diagrams that show each element of the sheet, by its id: a cell leads to its element there (#493). */
  shownIn?: Record<string, number[]>;
}

export const sheetTableSchema: z.ZodType<SheetTable> = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  levels: z.array(z.string()),
  columns: z.array(z.object({ header: z.string(), level: z.number(), chart: sheetColumnSchema.shape.chart, unit: z.string().optional() })),
  rows: z.array(
    z.array(
      z
        .object({ text: z.string(), number: z.number().optional(), rowSpan: z.number(), elementId: z.string().optional() })
        .nullable(),
    ),
  ),
  problems: z.array(z.string()),
  leftOut: z.array(
    z.object({ level: z.number(), relationship: z.string(), elements: z.array(z.object({ id: z.string(), name: z.string() })) }),
  ),
  shownIn: z.record(z.string(), z.array(z.number())).optional(),
});

/** A sheet a project can show, with the project that defines it. */
export const availableSheetSchema = sheetSchema.and(
  z.object({
    projectId: z.number(),
    projectName: z.string(),
    /** Defined by the project itself, not by a metamodel it builds on. */
    own: z.boolean(),
  }),
);
export type AvailableSheet = z.infer<typeof availableSheetSchema>;

const ELEMENT_FIELDS = ["name", "type", "description"] as const;
type ElementField = (typeof ELEMENT_FIELDS)[number];

type ColumnReader =
  | { field: ElementField }
  /** One attribute as it is: a text, a date or a chosen option as well as a number. */
  | { attribute: string }
  | { formula: Expr }
  | { error: string };

function columnReader(column: Pick<SheetColumn, "value">): ColumnReader {
  const text = column.value.trim();
  const field = text.replace(/^\[(.*)\]$/, "$1").trim().toLowerCase();
  if ((ELEMENT_FIELDS as readonly string[]).includes(field)) return { field: field as ElementField };
  const attribute = /^\[([^[\]]+)\]$/.exec(text);
  if (attribute) return { attribute: attribute[1].trim().toLowerCase() };
  try {
    return { formula: readFormula(text, { related: true, above: true }) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "The value does not read as a formula." };
  }
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const byName = (a: GraphElement, b: GraphElement) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id);

/**
 * A column that shows an attribute with a value for each entry of a list
 * (#473) as one for each: "Flow (H2)", "Flow (N2)". `holders` are what the
 * level reads its attributes from.
 */
function entryColumns(column: SheetColumn, holders: Array<{ attributes?: GraphAttribute[] }>): SheetColumn[] {
  const reader = columnReader(column);
  const from = "attribute" in reader ? unfoldedNamed(holders.flatMap((holder) => holder.attributes ?? []), reader.attribute) : undefined;
  if (!from) return [column];
  return from.list.entries.map((entry) => ({ ...column, header: `${column.header} (${entry.name})`, value: `[${entryAttributeName(from.name, entry)}]` }));
}

/**
 * Fills a sheet in from a model's graph (every element of the project and the
 * relationships of all its diagrams). `known`: the relationship and
 * attribute names its metamodels define, which may have no use in the model yet.
 */
export function buildSheetTable(defined: Sheet, graph: RelatedGraph, known: KnownNames = {}): SheetTable {
  const calculator = new RelatedCalculator(graph);
  const problems: string[] = [];
  const problem = (message: string) => {
    if (!problems.includes(message)) problems.push(message);
  };

  const isOf = (element: GraphElement, type: string) => isOfTargetType(element, type, graph.typeParents, graph.typeNames);
  const sheet: Sheet = {
    ...defined,
    levels: defined.levels.map((level) => {
      const holders = [...graph.elements.filter((element) => isOf(element, level.type)), ...graph.relationships];
      return { ...level, columns: level.columns.flatMap((column) => entryColumns(column, holders)) };
    }),
  };

  const columns: SheetTableColumn[] = [];
  const readers: ColumnReader[] = [];
  sheet.levels.forEach((level, index) => {
    for (const column of level.columns) {
      columns.push({ header: column.header, level: index, ...(column.chart ? { chart: column.chart } : {}) });
      const reader = columnReader(column);
      if ("error" in reader) problem(`Column "${column.header}": ${reader.error}`);
      readers.push(reader);
    }
  });

  for (const level of sheet.levels) {
    if (!graph.elements.some((element) => isOf(element, level.type))) {
      const known = Array.from(graph.typeNames?.values() ?? []).some(
        (name) => name.trim().toLowerCase() === level.type.trim().toLowerCase(),
      );
      if (!known) problem(`The model has no elements of the type "${level.type}".`);
    }
  }

  const lower = (name: string | undefined) => (name ?? "").trim().toLowerCase();
  const definedAttributes = new Set(Array.from(known.attributeNames ?? [], lower));
  const unknownRelationship = relationshipNameCheck(graph, known.relationNames);
  const lookingForNames = new Work(LOOKING_FOR_NAMES);
  const definedRelations = new Set(Array.from(known.relationNames ?? [], lower));
  sheet.levels.forEach((level, index) => {
    const elements = graph.elements.filter((element) => isOf(element, level.type));
    const above = index > 0 ? graph.elements.filter((element) => isOf(element, sheet.levels[index - 1].type)) : [];
    const reach = (direction: "outgoing" | "incoming" | "both") =>
      above.flatMap((element) =>
        calculator.related(element.id, { relationship: level.relationship ?? null, direction }).filter((candidate) => isOf(candidate, level.type)),
      );

    // A level that finds nothing looks like "none yet": say when it is the relationship that leads nowhere (#341).
    if (index > 0 && elements.length > 0 && above.length > 0 && reach(level.direction ?? "outgoing").length === 0) {
      const name = level.relationship ?? "";
      const otherWay = new Set(reach(level.direction === "incoming" ? "outgoing" : "incoming").map((element) => element.id)).size;
      const place = `Level ${index + 1} (${level.type}) finds nothing over "${name}"`;
      if (otherWay > 0) {
        const [from, to] = level.direction === "incoming" ? [sheet.levels[index - 1].type, level.type] : [level.type, sheet.levels[index - 1].type];
        problem(
          `${place}: it goes from ${from} to ${to}. Set the level's direction to ${level.direction === "incoming" ? "outgoing" : "incoming"} to find ${otherWay} ${otherWay === 1 ? "element" : "elements"}.`,
        );
      } else if (
        !name.trim().startsWith("rel:") &&
        !definedRelations.has(lower(name)) &&
        !graph.relationships.some((relationship) => lower(relationship.name) === lower(name))
      ) {
        const names = [...Array.from(known.relationNames ?? []), ...graph.relationships.map((relationship) => relationship.name)];
        const suggestion = closestName(name, names.filter((candidate): candidate is string => !!candidate), lookingForNames);
        problem(`${place}: no relationship has that name${suggestion ? ` (did you mean "${suggestion}"?)` : ""}.`);
      }
    }

    // A column that names an attribute nothing has stays empty on every row.
    if (elements.length === 0) return;
    const has = new Map<string, string>();
    for (const holder of [...elements, ...reach("both").flatMap((element) => (element.via ? [element.via] : []))]) {
      for (const attribute of holder.attributes) has.set(lower(attribute.name), attribute.name.trim());
    }
    for (const column of level.columns) {
      const reader = columnReader(column);
      // A relationship nothing has leaves it empty as well (#622).
      if ("formula" in reader) for (const unknown of unknownRelationshipsIn(reader.formula, unknownRelationship)) problem(`Column "${column.header}": ${unknown}.`);
      if (!("attribute" in reader) || has.has(reader.attribute) || definedAttributes.has(reader.attribute)) continue;
      const suggestion = closestName(reader.attribute, has.values(), lookingForNames);
      problem(`Column "${column.header}": no ${level.type} has an attribute ${column.value.trim()}${suggestion ? ` (did you mean [${suggestion}]?)` : ""}.`);
    }
  });

  /** One line per column, however many elements it fails for. */
  const failed = new Map<number, { element: GraphElement; message: string; count: number }>();
  const columnProblem = (columnIndex: number, element: GraphElement, message: string) => {
    const entry = failed.get(columnIndex);
    if (entry) entry.count += 1;
    else failed.set(columnIndex, { element, message, count: 1 });
  };

  /** The attribute a column names: the element's own, or else the one of the relationship that leads to it along the spine. */
  const attributeNamed = (element: GraphElement, name: string) => {
    const named = (candidate: { name?: string }) => candidate.name?.trim().toLowerCase() === name;
    const own = element.attributes.find(named);
    const via = own ? undefined : (element as RelatedElement).via;
    return { own, via, attribute: own ?? via?.attributes.find(named) };
  };

  /** What a reader shows of an element under the levels `above` in its row, the nearest first; `onProblem` hears why a formula gave nothing. */
  const read = (element: GraphElement, above: RelatedElement[], reader: ColumnReader, onProblem: (message: string) => void): Omit<SheetCell, "rowSpan"> => {
    if ("error" in reader) return { text: "", elementId: element.id };
    if ("field" in reader) {
      const text = reader.field === "name" ? element.name : reader.field === "type" ? element.type : (element.description ?? "");
      return { text, elementId: element.id };
    }
    if ("attribute" in reader) {
      // An element without the attribute (a subtype's, or one added later) leaves the cell empty.
      const { own, via, attribute } = attributeNamed(element, reader.attribute);
      if (!attribute) return { text: "", elementId: element.id };
      const text = displayAttributeValue({ type: attribute.type, value: calculator.currentValue(via ?? element, attribute) });
      if (text === "" && own && isCalculatedAttribute(attribute)) {
        // A formula of the type that gives nothing says why, unless a value is simply not entered yet.
        const { problem: cause } = calculator.explain(element.id, attribute.id);
        if (cause && !cause.pending) onProblem(cause.message);
      }
      const number = attribute.type === "number" || isCalculatedAttribute(attribute) ? Number(text) : Number.NaN;
      return { text, elementId: element.id, ...(text.trim() !== "" && Number.isFinite(number) ? { number } : {}) };
    }
    try {
      const value = calculator.evaluateFor(element, forRow(reader.formula, above));
      const text = formatFormulaValue(value);
      return { text, elementId: element.id, ...(typeof value === "number" && Number.isFinite(value) ? { number: value } : {}) };
    } catch (error) {
      // A value that is not there yet leaves the cell empty; anything else is the definition's.
      if (!isFormulaPending(error)) {
        onProblem(error instanceof Error ? error.message : "not calculated");
      }
      return { text: "", elementId: element.id };
    }
  };

  /** How a level's elements are ordered: by its `sortBy`, numbers before texts, then by name. */
  const sorters = sheet.levels.map((level, index) => {
    if (!level.sortBy) return null;
    const reader = columnReader({ value: level.sortBy });
    if ("error" in reader) problem(`Level ${index + 1} is sorted by a value that does not read: ${reader.error}`);
    const from = "attribute" in reader ? unfoldedNamed(graph.elements.filter((element) => isOf(element, level.type)).flatMap((element) => element.attributes), reader.attribute) : undefined;
    if (from) problem(`Level ${index + 1} is sorted by [${from.name}], which has a value for each of ${from.list.name}: say which, as in [${from.name}] for "${from.list.entries[0]?.name}".`);
    return "error" in reader ? null : reader;
  });
  /** `path`: the levels above the elements that are ordered, which they are read under. */
  const orderOf = (level: number, path: GraphElement[] = []) => {
    const above = [...path].reverse();
    const reader = sorters[level];
    if (!reader) return byName;
    const turn = sheet.levels[level].descending ? -1 : 1;
    const keys = new Map<string, Omit<SheetCell, "rowSpan">>();
    const keyOf = (element: GraphElement) => {
      let key = keys.get(element.id);
      if (!key) {
        key = read(element, above, reader, () => undefined);
        keys.set(element.id, key);
      }
      return key;
    };
    return (a: GraphElement, b: GraphElement) => {
      const [left, right] = [keyOf(a), keyOf(b)];
      if (left.number !== undefined && right.number !== undefined && left.number !== right.number) return turn * (left.number - right.number);
      // An element without the value comes last.
      if ((left.text === "") !== (right.text === "")) return left.text === "" ? 1 : -1;
      return turn * collator.compare(left.text, right.text) || byName(a, b);
    };
  };

  /** The paths along the spine: one per row, null from where the spine ends early. */
  const paths: Array<Array<GraphElement | null>> = [];
  let cutOff = false;
  const walk = (path: GraphElement[]) => {
    if (cutOff) return;
    const next = sheet.levels[path.length];
    const children = next
      ? calculator
          .related(path[path.length - 1].id, { relationship: next.relationship ?? null, direction: next.direction ?? "outgoing" })
          // An element met again further down its own path would go round for ever.
          .filter((element) => isOf(element, next.type) && !path.some((above) => above.id === element.id))
          .sort(orderOf(path.length, path))
      : [];
    if (children.length === 0) {
      if (paths.length >= MAX_SHEET_ROWS) {
        cutOff = true;
        return;
      }
      paths.push(sheet.levels.map((_, index) => path[index] ?? null));
      return;
    }
    for (const child of children) walk([...path, child]);
  };
  const roots = graph.elements.filter((element) => isOf(element, sheet.levels[0].type)).sort(orderOf(0));
  for (const root of roots) walk([root]);
  if (cutOff) problem(`The sheet is cut off after ${MAX_SHEET_ROWS} rows.`);

  // Rows start at the first level, so an element further down that nothing leads to has none:
  // say so, or the sheet passes for the whole list. A sheet that is cut off already says it is not.
  const leftOut: SheetLeftOut[] = [];
  if (!cutOff) {
    const shown = new Set(paths.flatMap((path) => path.flatMap((element) => (element ? [element.id] : []))));
    sheet.levels.forEach((level, index) => {
      if (index === 0) return;
      const missing = graph.elements.filter((element) => isOf(element, level.type) && !shown.has(element.id)).sort(orderOf(index));
      if (missing.length === 0) return;
      leftOut.push({ level: index, relationship: level.relationship ?? "", elements: missing.map(({ id, name }) => ({ id, name })) });
      // Two levels of one type name an element once.
      for (const element of missing) shown.add(element.id);
    });
  }

  const cellOf = (element: GraphElement, above: RelatedElement[], columnIndex: number) =>
    read(element, above, readers[columnIndex], (message) => columnProblem(columnIndex, element, message));

  /** The elements above a level in a row, the nearest first. */
  const aboveIn = (path: Array<GraphElement | null>, level: number) => path.slice(0, level).reverse().filter((element) => element !== null);

  const rows: SheetTable["rows"] = paths.map(() => columns.map(() => null));
  /** Whether rows `a` and `b` show the same element at a level, reached the same way. */
  const samePath = (a: number, b: number, level: number) => {
    for (let index = 0; index <= level; index += 1) {
      if (!paths[a][index] || paths[a][index]!.id !== paths[b][index]?.id) return false;
    }
    return true;
  };
  columns.forEach((column, columnIndex) => {
    let row = 0;
    while (row < paths.length) {
      const path = paths[row];
      const element = path[column.level];
      let span = 1;
      while (element && row + span < paths.length && samePath(row, row + span, column.level)) span += 1;
      rows[row][columnIndex] = element ? { ...cellOf(element, aboveIn(path, column.level), columnIndex), rowSpan: span } : { text: "", rowSpan: 1 };
      row += span;
    }
  });

  // A chart has one scale: it says the unit, and is not drawn over numbers that do not compare.
  // A formula's unit is the one it works out, so that `above [limit]` shares the chart of what it limits (#671).
  const units = new FormulaUnits(calculator);
  columns.forEach((column, columnIndex) => {
    const reader = readers[columnIndex];
    if (!column.chart || "field" in reader || "error" in reader) return;
    const found = new Set<string>();
    /** The units as entered, where a missing one is another unit; where a formula's cannot be told, it is not. */
    const entered = new Set<string>();
    rows.forEach((row, rowIndex) => {
      const path = paths[rowIndex];
      const element = path[column.level];
      if (!element || row[columnIndex]?.number === undefined) return;
      if ("formula" in reader) {
        found.add(units.cellUnitText(element, forRow(reader.formula, aboveIn(path, column.level))));
        return;
      }
      const { via, attribute } = attributeNamed(element, reader.attribute);
      entered.add(attribute?.unit?.trim() ?? "");
      found.add(attribute ? units.attributeUnitText(via ?? element, attribute) : "");
    });
    const different = entered.size > 1 ? Array.from(entered) : Array.from(found).filter(Boolean);
    if (found.size === 1) column.unit = Array.from(found)[0] || undefined;
    if (different.length > 1) {
      delete column.chart;
      problem(`Column "${column.header}" has no chart: its values are in different units (${different.map((unit) => unit || "none").join(", ")}).`);
    }
  });

  failed.forEach(({ element, message, count }, columnIndex) => {
    const others = count > 1 ? ` (and ${count - 1} more)` : "";
    problem(`Column "${columns[columnIndex].header}" for ${element.name || "an unnamed element"}${others}: ${message}`);
  });

  return {
    id: sheet.id,
    name: sheet.name,
    ...(sheet.description ? { description: sheet.description } : {}),
    levels: sheet.levels.map((level) => level.type),
    columns,
    rows,
    problems,
    leftOut,
  };
}

/** What a sheet leaves out at a level, as a sentence that the elements' names follow. */
export function leftOutText(table: Pick<SheetTable, "levels">, { level, relationship, elements }: SheetLeftOut): string {
  const count = elements.length === 1 ? "1 element" : `${elements.length} elements`;
  const them = elements.length === 1 ? "it" : "them";
  return `Not in this sheet: ${count} of the type "${table.levels[level]}", because no "${table.levels[level - 1]}" in the sheet leads to ${them} over "${relationship}".`;
}

/** The table as plain rows, merged cells repeated: for CSV and for tests. */
export function sheetTableRows(table: SheetTable): string[][] {
  const above: string[] = table.columns.map(() => "");
  return table.rows.map((row) =>
    row.map((cell, index) => {
      if (cell) above[index] = cell.text;
      return above[index];
    }),
  );
}
