import { eq, inArray, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { nodes, projects } from "@shared/schema";
import type { db } from "../db";

/**
 * Bytes one read may fetch. The embedded database (PGlite) breaks on a query
 * whose answer exceeds 16 MB: it fails, and so does every query after it until
 * the server restarts (#529). Together with the row that passes the limit and
 * the columns beside `data`, a step stays well below that.
 */
const READ_BYTES = 8 * 1024 * 1024;
/** Rows per step: each names its key as a parameter, and a statement takes 65535. */
const READ_ROWS = 5000;

/** How long a jsonb column is in an answer. */
export const jsonBytes = (column: AnyColumn) => sql<number>`coalesce(octet_length(${column}::text), 0)`.mapWith(Number);

/**
 * Reads rows whose number and size nothing limits (a whole project) in steps.
 * `sizes` are the keys of the rows with the length of their jsonb; `read`
 * fetches the rows of some keys, or all of them for `undefined`, which is what
 * a project of ordinary size gets. The rows come in the order of `sizes`, step
 * by step. Pass both a transaction when the rows must fit together.
 */
export async function readInSteps<Key, Row>(
  sizes: Array<{ key: Key; bytes: number }>,
  read: (keys: Key[] | undefined) => PromiseLike<Row[]>,
  limits: { bytes: number; rows: number } = { bytes: READ_BYTES, rows: READ_ROWS },
): Promise<Row[]> {
  if (sizes.length === 0) return [];
  if (sizes.reduce((sum, { bytes }) => sum + bytes, 0) <= limits.bytes) return read(undefined);
  const steps: Key[][] = [];
  let bytes = 0;
  for (const row of sizes) {
    const step = steps.at(-1);
    if (step && step.length < limits.rows && bytes + row.bytes <= limits.bytes) {
      step.push(row.key);
      bytes += row.bytes;
    } else {
      steps.push([row.key]);
      bytes = row.bytes;
    }
  }
  const rows: Row[] = [];
  for (const step of steps) for (const row of await read(step)) rows.push(row);
  return rows;
}

/** The elements that fit a condition, which may also name their project. */
export async function readNodes(reader: Pick<typeof db, "select">, which: SQL) {
  const sizes = await reader
    .select({ key: nodes.id, bytes: jsonBytes(nodes.data) })
    .from(nodes)
    .innerJoin(projects, eq(nodes.projectId, projects.id))
    .where(which);
  const rows = await readInSteps(sizes, (ids) =>
    reader
      .select({ node: nodes })
      .from(nodes)
      .innerJoin(projects, eq(nodes.projectId, projects.id))
      .where(ids ? inArray(nodes.id, ids) : which),
  );
  return rows.map(({ node }) => node);
}
