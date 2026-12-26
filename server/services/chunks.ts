/** Rows per statement: PostgreSQL takes at most 65535 parameters per statement. */
const INSERT_CHUNK = 1000;
/** Bytes per statement: the embedded database breaks on one of more than 16 MB (see shared/import-limits.ts). */
const CHUNK_BYTES = 4 * 1024 * 1024;

/** Rows split into lists that one insert (or `IN (...)`) each can take. */
export const chunks = <T>(rows: T[]): T[][] => {
  const result: T[][] = [];
  let chunk: T[] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = Buffer.byteLength(JSON.stringify(row) ?? "");
    if (chunk.length > 0 && (chunk.length === INSERT_CHUNK || bytes + size > CHUNK_BYTES)) {
      result.push(chunk);
      chunk = [];
      bytes = 0;
    }
    chunk.push(row);
    bytes += size;
  }
  if (chunk.length > 0) result.push(chunk);
  return result;
};
