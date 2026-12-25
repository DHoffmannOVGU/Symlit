import { useCallback, useMemo, useRef } from "react";

/**
 * The rows whose text holds the filter's, and `keep`, called with a row's id when something is
 * typed in it: such a row stays until the filter changes. Renaming "Pump" with the filter "pump"
 * on would otherwise take the row, and the field being typed in, away at the first letter.
 *
 * `textOf` must keep its identity (a function outside the component).
 */
export function useFilteredRows<Row extends { id: string }>(rows: Row[], filter: string, textOf: (row: Row) => string) {
  const wanted = filter.trim().toLowerCase();
  const typedIn = useRef({ wanted, ids: new Set<string>() });
  const keep = useCallback((id: string) => {
    typedIn.current.ids.add(id);
  }, []);
  const filtered = useMemo(() => {
    if (typedIn.current.wanted !== wanted) typedIn.current = { wanted, ids: new Set() };
    if (!wanted) return rows;
    const { ids } = typedIn.current;
    return rows.filter((row) => ids.has(row.id) || textOf(row).toLowerCase().includes(wanted));
  }, [rows, textOf, wanted]);
  return { rows: filtered, keep };
}
