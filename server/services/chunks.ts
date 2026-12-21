/** Rows per statement: PostgreSQL takes at most 65535 parameters per statement. */
const INSERT_CHUNK = 1000;

/** Rows split into lists that one insert (or `IN (...)`) each can take. */
export const chunks = <T>(rows: T[]): T[][] => {
  const result: T[][] = [];
  for (let index = 0; index < rows.length; index += INSERT_CHUNK) result.push(rows.slice(index, index + INSERT_CHUNK));
  return result;
};
