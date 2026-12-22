import { useCallback, useMemo, useRef, useState } from "react";
import { nextSort, sortRows, type TableSort } from "./table-sort";

/**
 * Rows sorted by the column whose heading was clicked. The order is worked
 * out when the heading is clicked and when rows come or go, not while values
 * change, so that a row does not jump away while it is being typed in.
 */
export function useSortedRows<Row extends { id: string }>(rows: Row[], keyOf: (row: Row, column: string) => number | string) {
  const [sort, setSort] = useState<TableSort | null>(null);
  const toggleSort = useCallback((column: string) => setSort((current) => nextSort(current, column)), []);
  const latest = useRef({ rows, keyOf });
  latest.current = { rows, keyOf };
  const ids = rows.map((row) => row.id).join("\u0000");
  const place = useMemo(() => {
    if (!sort) return null;
    const { rows: current, keyOf: key } = latest.current;
    return new Map(sortRows(current, (row) => key(row, sort.column), sort.descending).map((row, index) => [row.id, index]));
    // `ids` stands for the rows there are; their values are read when it or the sorting changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, sort]);
  const sorted = useMemo(
    () => (place ? [...rows].sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0)) : rows),
    [place, rows],
  );
  return { rows: sorted, sort, toggleSort };
}
