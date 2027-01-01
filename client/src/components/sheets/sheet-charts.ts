import type { SheetTable } from "@shared/sheets";

/*
 * The charts above a sheet (#281): its ticked columns over the rows, in the
 * rows' order. What does not share an axis has a chart of its own: a column of
 * another level, whose cells cover other rows, or of another unit.
 */

/** Curves have eight colours; a ninth begins another chart. */
const MAX_IN_CHART = 8;

export interface SheetSeries {
  header: string;
  kind: "line" | "bars";
  /** One for each place on the axis; null where the cell is empty or no number. */
  values: Array<number | null>;
}

export interface SheetChart {
  unit: string;
  /** What each place on the axis is called: the level's first column that is not drawn, else its number. */
  places: string[];
  /** The first place under each new row of the levels above, with their names; empty when there is none above. */
  parts: Array<{ from: number; name: string }>;
  series: SheetSeries[];
  /** Why it stands apart from the other charts, where that is not plain from their units (#671). */
  note?: string;
}

export function chartsOfSheet(table: SheetTable): SheetChart[] {
  const charts: Array<SheetChart & { level: number }> = [];
  const axes = new Map<number, Pick<SheetChart, "places" | "parts"> & { rows: number[] }>();
  table.columns.forEach((column, index) => {
    if (!column.chart) return;
    let axis = axes.get(column.level);
    if (!axis) axes.set(column.level, (axis = axisOf(table, column.level, index)));
    const values = axis.rows.map((row) => table.rows[row][index]?.number ?? null);
    if (values.every((value) => value === null)) return;
    const unit = column.unit ?? "";
    // Two numbers without a unit need not be of one kind.
    let chart = unit ? charts.find((other) => other.level === column.level && other.unit === unit && other.series.length < MAX_IN_CHART) : undefined;
    if (!chart) charts.push((chart = { level: column.level, unit, places: axis.places, parts: axis.parts, series: [] }));
    chart.series.push({ header: column.header, kind: column.chart, values });
  });
  return charts.map(({ level, ...chart }) => {
    const note = whyApart(table, level, chart, charts);
    return { ...chart, ...(note ? { note } : {}) };
  });
}

/** What keeps a chart's columns out of another one, and how they get into it. */
function whyApart(table: SheetTable, level: number, { unit, series }: SheetChart, charts: Array<SheetChart & { level: number }>): string | undefined {
  if (charts.length < 2) return undefined;
  if (!unit) return "In a chart of its own: only columns with the same unit share one, and these values have none.";
  const below = charts.find((other) => other.level > level && other.unit === unit);
  if (!below) return undefined;
  const [it, belongs] = series.length === 1 ? ["it", "belongs"] : ["them", "belong"];
  return `${series.map(({ header }) => header).join(", ")} ${belongs} to ${table.levels[level]}. To draw ${it} across the chart of ${below.series[0].header}, give ${table.levels[below.level]} a column with above and the attribute, such as above [limit].`;
}

/** The ticked columns without a single number to draw. */
export const undrawnColumns = (table: SheetTable): string[] =>
  table.columns.filter((column, index) => column.chart && table.rows.every((row) => row[index]?.number === undefined)).map(({ header }) => header);

/** The rows at which a level's cells begin, what they are called, and where the levels above change. */
function axisOf(table: SheetTable, level: number, drawn: number) {
  const rows = table.rows.flatMap((row, index) => (row[drawn]?.elementId ? [index] : []));
  const namedBy = (of: number) => table.columns.findIndex((column) => column.level === of && !column.chart);
  const label = namedBy(level);
  const above = Array.from({ length: level }, (_, index) => namedBy(index)).filter((index) => index >= 0);
  const parts: SheetChart["parts"] = [];
  const names = above.map(() => "");
  let next = 0;
  let begins = false;
  table.rows.forEach((row, index) => {
    above.forEach((column, at) => {
      const cell = row[column];
      if (!cell) return;
      names[at] = cell.text;
      begins = true;
    });
    if (rows[next] !== index) return;
    if (begins) parts.push({ from: next, name: names.filter(Boolean).join(", ") });
    begins = false;
    next += 1;
  });
  return { rows, places: rows.map((row, index) => table.rows[row][label]?.text || String(index + 1)), parts };
}
