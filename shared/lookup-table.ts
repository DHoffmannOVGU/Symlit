/**
 * Lookup tables (#222): the value of a Lookup table attribute and the two formula
 * functions that read one.
 *
 * A table is written as text, one row per line, its first line naming the
 * columns. Cells are separated by tabs (as a table pasted from a spreadsheet
 * is), by `;` or by `|`:
 *
 *   severity ; occurrence ; detection ; AP
 *   9..10    ; 6..10      ; *         ; H
 *   9..10    ; 4..5       ; 7..10     ; H
 *   *        ; *          ; *         ; L
 *
 * `lookup([table], a, b, …)` gives, from the first row whose first cells
 * match a, b, …, the cell of the next column. A cell matches a number equal
 * to it, a number in its range (`9..10`, `9-10`, `>= 7`, `< 3`), a text equal
 * to it (case aside), and `*` or an empty cell matches anything.
 *
 * `interpolate([table], x)` reads the first column as points and the second
 * as their values, and gives the value at x on the straight lines between
 * the points; outside the points it keeps the first or last value (a heating
 * curve stays flat beyond its ends). With two values, `interpolate([map], x,
 * y)` reads three columns, a grid over x and y such as a heat pump's COP over
 * source and sink temperatures, and interpolates in both.
 *
 * `step([table], x)` keeps a value until the next row: that of the last row
 * whose first cell is not above x. A schedule, a tariff, a version valid from
 * a date on. `step` and `lookup` change at the points of the table exactly,
 * also over time.
 *
 * A table can hold several values per row: a text in quotes at the end that
 * is a column's name says which, `step([day], time in h, "price")`.
 */

export interface LookupTable {
  columns: string[];
  rows: string[][];
}

/** The functions that take a Lookup table attribute as their first value. */
export const TABLE_FUNCTIONS = ["lookup", "interpolate", "step"] as const;
export const isTableFunction = (name: string) => (TABLE_FUNCTIONS as readonly string[]).includes(name.toLowerCase());

const SEPARATORS = ["\t", ";", "|"];

/** The separator a table's text uses: the first of tab, `;` and `|` in its first line. */
function separatorOf(header: string): string | null {
  return SEPARATORS.find((separator) => header.includes(separator)) ?? null;
}

const splitRow = (line: string, separator: string | null) =>
  (separator === null ? [line] : line.split(separator)).map((cell) => cell.trim());

/**
 * A table from its text: the columns of the first line and the rows below,
 * each as long as the header (cells missing at the end are empty). Lines
 * that are empty are skipped. Throws when there is no header.
 */
export function parseLookupTable(text: string): LookupTable {
  // Read again at every moment of a time span: the last ones are kept.
  const known = read.get(text);
  if (known) return known;
  const table = readTable(text);
  if (read.size >= 100) read.clear();
  read.set(text, table);
  return table;
}

const read = new Map<string, LookupTable>();
function readTable(text: string): LookupTable {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length === 0) throw new Error("The table is empty: its first line names the columns, the rows follow.");
  const separator = separatorOf(lines[0]);
  const columns = splitRow(lines[0], separator);
  const rows = lines.slice(1).map((line) => {
    const cells = splitRow(line, separator);
    while (cells.length < columns.length) cells.push("");
    return cells;
  });
  return { columns, rows };
}

/** The text of a table, cells separated by " ; " so that it reads as written. */
export function printLookupTable(table: LookupTable): string {
  return [table.columns, ...table.rows].map((row) => row.join(" ; ")).join("\n");
}

/** "3 columns, 12 rows": a table's size, as a summary of its value shows it. */
export function describeLookupTable(text: string): string {
  if (text.trim() === "") return "No rows yet";
  try {
    const { columns, rows } = parseLookupTable(text);
    const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
    return `${plural(columns.length, "column")}, ${plural(rows.length, "row")}`;
  } catch {
    return "No rows yet";
  }
}

const NUMBER = String.raw`[-+]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[-+]?\d+)?`;
const RANGE = new RegExp(String.raw`^(${NUMBER})\s*(?:\.\.|–|—|-|to)\s*(${NUMBER})$`, "i");
const COMPARISON = new RegExp(String.raw`^(>=|<=|≥|≤|>|<|=)\s*(${NUMBER})$`);

/** A number as written in a cell: a decimal point or comma. NaN when it is none. */
export function cellNumber(cell: string): number {
  const text = cell.trim();
  if (!new RegExp(`^${NUMBER}$`, "i").test(text)) return Number.NaN;
  return Number(text.replace(",", "."));
}

/** What a cell asks of a key: anything, a range, a comparison, a number, a text. */
type CellCondition =
  | { kind: "any" }
  | { kind: "range"; low: number; high: number }
  | { kind: "compare"; operator: string; limit: number }
  | { kind: "number"; value: number }
  | { kind: "text"; value: string };

function cellCondition(cell: string): CellCondition {
  const text = cell.trim();
  if (text === "" || text === "*") return { kind: "any" };
  const number = cellNumber(text);
  if (Number.isFinite(number)) return { kind: "number", value: number };
  const range = RANGE.exec(text);
  if (range) {
    const a = cellNumber(range[1]);
    const b = cellNumber(range[2]);
    return { kind: "range", low: Math.min(a, b), high: Math.max(a, b) };
  }
  const comparison = COMPARISON.exec(text);
  if (comparison) return { kind: "compare", operator: comparison[1], limit: cellNumber(comparison[2]) };
  return { kind: "text", value: text.toLocaleLowerCase() };
}

/** A key a formula looks up: a number (a date as its days) or a text. */
export type LookupKey = number | string;

function matches(condition: CellCondition, key: LookupKey): boolean {
  if (condition.kind === "any") return true;
  if (condition.kind === "text") return typeof key === "string" && key.trim().toLocaleLowerCase() === condition.value;
  const number = typeof key === "number" ? key : cellNumber(key);
  if (!Number.isFinite(number)) return false;
  switch (condition.kind) {
    case "number":
      return number === condition.value;
    case "range":
      return number >= condition.low && number <= condition.high;
    case "compare":
      switch (condition.operator) {
        case ">":
          return number > condition.limit;
        case ">=":
        case "≥":
          return number >= condition.limit;
        case "<":
          return number < condition.limit;
        case "<=":
        case "≤":
          return number <= condition.limit;
        default:
          return number === condition.limit;
      }
  }
}

const shownKey = (key: LookupKey) => (typeof key === "string" ? `"${key}"` : String(Number(key.toFixed(6))));

/** A cell as a formula gives it: a number when it is one, otherwise its text. */
function cellValue(cell: string): number | string {
  const number = cellNumber(cell);
  return Number.isFinite(number) ? number : cell;
}

/**
 * The values looked up, and the column to give: the next one, or the one a
 * text at the end names (never one of the columns looked up in).
 */
export function keysAndColumn(table: LookupTable, given: LookupKey[]): { keys: LookupKey[]; column: number } {
  const last = given[given.length - 1];
  if (given.length > 1 && typeof last === "string") {
    const column = table.columns.findIndex((name, index) => index >= given.length - 1 && name.toLocaleLowerCase() === last.trim().toLocaleLowerCase());
    if (column >= 0) return { keys: given.slice(0, -1), column };
  }
  return { keys: given, column: given.length };
}

/** The values of a key at which a table's result turns: the limits and numbers in that key's column, in order. */
export function turningPoints(table: LookupTable, key: number): number[] {
  const points = new Set<number>();
  for (const row of table.rows) {
    const condition = cellCondition(row[key] ?? "");
    if (condition.kind === "number") points.add(condition.value);
    if (condition.kind === "compare") points.add(condition.limit);
    if (condition.kind === "range") points.add(condition.low).add(condition.high);
  }
  return Array.from(points).sort((a, b) => a - b);
}

/** step: the value of the last row whose first cell is not above the key. Throws before the first row. */
export function stepInTable(table: LookupTable, key: number, column: number, name = "the table"): number | string {
  if (table.columns.length <= column) throw new Error(`step: ${name} needs a column of points and one of values; it has ${table.columns.length}.`);
  let from = -Infinity;
  let found: string | null = null;
  table.rows.forEach((row, index) => {
    const point = cellNumber(row[0]);
    if (!Number.isFinite(point)) {
      throw new Error(`step: row ${index + 1} of ${name} has "${row[0]}" under ${table.columns[0] || "column 1"}, which is not a number.`);
    }
    if (point <= key && point >= from) [from, found] = [point, row[column]];
  });
  if (found === null) throw new Error(`step: ${name} starts after ${shownKey(key)}. Add a row that says what holds before.`);
  return cellValue(found);
}

/**
 * lookup: the cell after the keys' columns in the first row whose cells
 * match the keys. Throws when the table has too few columns, or when no row
 * matches (a gap in the table, which is worth seeing).
 */
export function lookupInTable(table: LookupTable, given: LookupKey[], name = "the table"): number | string {
  const { keys, column } = keysAndColumn(table, given);
  if (keys.length === 0) throw new Error("lookup takes a table and the values to look up: lookup([AP table], [severity], [occurrence]).");
  if (table.columns.length < keys.length + 1) {
    throw new Error(
      `lookup: ${name} has ${table.columns.length} column${table.columns.length === 1 ? "" : "s"}, but ${keys.length} value${keys.length === 1 ? " is" : "s are"} looked up; it needs one column per value and one for the result.`,
    );
  }
  const conditions = table.rows.map((row) => row.slice(0, keys.length).map(cellCondition));
  const index = conditions.findIndex((row) => row.every((condition, column) => matches(condition, keys[column])));
  if (index === -1) {
    const what = keys.map((key, column) => `${table.columns[column] || `column ${column + 1}`} ${shownKey(key)}`).join(", ");
    throw new Error(`lookup: no row of ${name} matches ${what}. Add a row for it, or a last row of * for every other case.`);
  }
  return cellValue(table.rows[index][column]);
}

/** The rows' numbers in the columns interpolate reads; throws naming the first cell that is not a number. */
function numericRows(table: LookupTable, width: number, name: string, result: number): number[][] {
  if (table.columns.length < width) {
    throw new Error(
      `interpolate: ${name} needs ${width} columns, ${width === 2 ? "the points and their values" : "the two values looked up and the result"}; it has ${table.columns.length}.`,
    );
  }
  return table.rows.map((row, rowIndex) =>
    [...row.slice(0, width - 1), row[result]].map((cell, at) => {
      const column = at === width - 1 ? result : at;
      const number = cellNumber(cell);
      if (!Number.isFinite(number)) {
        throw new Error(`interpolate: row ${rowIndex + 1} of ${name} has "${cell}" under ${table.columns[column] || `column ${column + 1}`}, which is not a number.`);
      }
      return number;
    }),
  );
}

/** The value at `keys` on straight lines between the rows, keys first, value last; flat beyond the ends. */
function interpolateRows(rows: number[][], keys: number[]): number {
  const [key, ...rest] = keys;
  const points = Array.from(new Set(rows.map((row) => row[0]))).sort((a, b) => a - b);
  const at = (point: number) => {
    const here = rows.filter((row) => row[0] === point);
    return rest.length === 0 ? here[here.length - 1][1] : interpolateRows(here.map((row) => row.slice(1)), rest);
  };
  if (key <= points[0]) return at(points[0]);
  if (key >= points[points.length - 1]) return at(points[points.length - 1]);
  const upper = points.findIndex((point) => point >= key);
  const high = points[upper];
  if (high === key) return at(high);
  const low = points[upper - 1];
  const share = (key - low) / (high - low);
  return at(low) + (at(high) - at(low)) * share;
}

/**
 * interpolate: with one key, the first column's points and the second's
 * values; with two, a grid of the first two columns and the third's values.
 */
export function interpolateInTable(table: LookupTable, keys: number[], name = "the table", column = keys.length): number {
  if (keys.length < 1 || keys.length > 2) {
    throw new Error("interpolate takes a table and one or two values: interpolate([heating curve], [outdoor temperature]).");
  }
  const rows = numericRows(table, keys.length + 1, name, column);
  if (rows.length === 0) throw new Error(`interpolate: ${name} has no rows below its header.`);
  return interpolateRows(rows, keys);
}
