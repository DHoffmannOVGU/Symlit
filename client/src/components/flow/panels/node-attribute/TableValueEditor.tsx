import { useMemo } from "react";
import { parseLookupTable } from "@shared/lookup-table";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";

interface TableValueEditorProps {
  value: string;
  label: string;
  index: number;
  onChange: (value: string) => void;
}

const PREVIEW_ROWS = 12;

const PLACEHOLDER = `severity ; occurrence ; detection ; AP
9..10 ; 6..10 ; * ; H
9..10 ; 4..5 ; 7..10 ; H
* ; * ; * ; L`;

/**
 * The value of a Lookup table attribute (#222): rows as text, pasted from a
 * spreadsheet or typed with `;` between the cells, and a preview of the
 * table as formulas read it.
 */
export function TableValueEditor({ value, label, index, onChange }: TableValueEditorProps) {
  const table = useMemo(() => {
    if (!value.trim()) return null;
    try {
      return parseLookupTable(value);
    } catch {
      return null;
    }
  }, [value]);

  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label className="text-xs" htmlFor={`attr-table-${index}`}>{label}</Label>
        <Textarea
          id={`attr-table-${index}`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={PLACEHOLDER}
          spellCheck={false}
          className="min-h-28 font-mono text-xs"
          rows={6}
          data-testid={`input-attr-value-${index}`}
        />
        <p className="text-[11px] text-muted-foreground">
          The first line names the columns, one row per line. Separate the cells with ; or paste them from a spreadsheet.
          A cell matches a number, a range such as 9..10 or &gt;= 7, a text, or * for anything.
          Read it in a formula with lookup([{"table"}], …), step([{"table"}], x) or interpolate([{"table"}], x).
        </p>
      </div>
      {table ? (
        <div className="max-h-56 overflow-auto rounded-md border" data-testid={`table-preview-${index}`}>
          <table className="w-full text-xs">
            <thead className="bg-muted/50">
              <tr>
                {table.columns.map((column, columnIndex) => (
                  <th key={columnIndex} className="px-2 py-1 text-left font-medium">
                    {column || `column ${columnIndex + 1}`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.slice(0, PREVIEW_ROWS).map((row, rowIndex) => (
                <tr key={rowIndex} className="border-t">
                  {row.slice(0, table.columns.length).map((cell, columnIndex) => (
                    <td key={columnIndex} className="px-2 py-0.5 font-mono">
                      {cell || "*"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {table.rows.length > PREVIEW_ROWS ? (
            <p className="border-t px-2 py-1 text-[11px] text-muted-foreground">
              and {table.rows.length - PREVIEW_ROWS} more rows
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
