import { useCallback, useMemo, useRef } from "react";

/**
 * The rows whose text holds the filter's, and `keep`, called with a row's id when something is
 * typed in it: such a row stays until the filter changes. Renaming "Pump" with the filter "pump"
 * on would otherwise take the row, and the field being typed in, away at the first letter.
 * `unmatched` are the ids of those that only stay for that: they are shown as such, and no count
 * or sum of what the filter found takes them in (#670).
 *
 * `textOf` must keep its identity (a function outside the component).
 */
export function useFilteredRows<Row extends { id: string }>(rows: Row[], filter: string, textOf: (row: Row) => string) {
  const wanted = filter.trim().toLowerCase();
  const typedIn = useRef({ wanted, ids: new Set<string>() });
  const keep = useCallback((id: string) => {
    typedIn.current.ids.add(id);
  }, []);
  const { filtered, matching, unmatched } = useMemo(() => {
    if (typedIn.current.wanted !== wanted) typedIn.current = { wanted, ids: new Set() };
    const unmatched = new Set<string>();
    if (!wanted) return { filtered: rows, matching: rows, unmatched };
    const { ids } = typedIn.current;
    const filtered = rows.filter((row) => {
      if (textOf(row).toLowerCase().includes(wanted)) return true;
      if (!ids.has(row.id)) return false;
      unmatched.add(row.id);
      return true;
    });
    return { filtered, matching: unmatched.size > 0 ? filtered.filter((row) => !unmatched.has(row.id)) : filtered, unmatched };
  }, [rows, textOf, wanted]);
  return { rows: filtered, matching, unmatched, keep };
}
