import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { fillable, guessColumns, hasHeadings, MAX_PASTED_ROWS, newColumnOf, readCells, readRows, type PastedColumn, type PastedElement } from "@/lib/pasted-rows";
import type { NodeAttribute } from "../types";

const ROWS_SHOWN = 8;
const PROBLEMS_SHOWN = 5;

interface PasteRowsDialogProps {
  onClose: () => void;
  /** The types a row can be of, and the one chosen beside the button. */
  types: Array<{ value: string; label: string }>;
  initialType: string | undefined;
  /** What an element of the type has. */
  attributesOf: (type: string | undefined) => NodeAttribute[];
  /** The names in the diagram, to say which are there already. */
  names: string[];
  onAdd: (rows: PastedElement[], type: string | undefined) => void;
}

const valueOf = (column: PastedColumn) => (column.kind === "attribute" ? `attribute:${column.id}` : column.kind);

/** Rows copied from a spreadsheet as new elements: what each column is, and what comes of it, before anything is added (#489). */
export function PasteRowsDialog({ onClose, types, initialType, attributesOf, names, onAdd }: PasteRowsDialogProps) {
  const [text, setText] = useState("");
  const [type, setType] = useState(initialType);
  /** What the person changed; until then, what the text looks like. */
  const [headingsChosen, setHeadingsChosen] = useState<boolean | null>(null);
  const [changed, setChanged] = useState<Record<number, PastedColumn>>({});

  const cells = useMemo(() => readCells(text), [text]);
  const attributes = useMemo(() => attributesOf(type), [attributesOf, type]);
  const headings = headingsChosen ?? hasHeadings(cells, attributes);
  const guessed = useMemo(() => guessColumns(cells, headings, attributes, attributes.length > 0), [attributes, cells, headings]);
  const columns = useMemo(() => guessed.map((column, index) => changed[index] ?? column), [changed, guessed]);
  const { elements, problems, nameless } = useMemo(() => readRows(cells, headings, columns, attributes), [attributes, cells, columns, headings]);

  const choose = (index: number, value: string) => {
    const column: PastedColumn = value.startsWith("attribute:")
      ? { kind: "attribute", id: value.slice("attribute:".length) }
      : value === "new"
        ? (newColumnOf(cells, headings, index) ?? { kind: "none" })
        : { kind: value as "name" | "description" | "none" };
    // Each is filled by one column: the one it was before gives it up.
    const taken = column.kind === "none" || column.kind === "new" ? [] : columns.flatMap((other, at) => (at !== index && valueOf(other) === value ? [at] : []));
    setChanged({ ...Object.fromEntries(columns.map((other, at) => [at, other])), ...Object.fromEntries(taken.map((at) => [at, { kind: "none" } as const])), [index]: column });
  };

  const values = headings ? cells.slice(1) : cells;
  const wrong = new Set(problems.map(({ row, column }) => `${row}:${column}`));
  const known = new Set(names.map((name) => name.trim().toLowerCase()));
  const there = elements.filter(({ name }) => known.has(name.toLowerCase())).length;
  const tooMany = values.length > MAX_PASTED_ROWS;
  const columnName = (index: number) => {
    const column = columns[index];
    if (column.kind === "attribute") return attributes.find(({ id }) => id === column.id)?.name ?? "";
    return column.kind === "new" ? column.name : `column ${index + 1}`;
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto" data-testid="paste-rows-dialog">
        <DialogHeader>
          <DialogTitle>Paste rows from a spreadsheet</DialogTitle>
          <DialogDescription>
            Copy the rows in Excel or another spreadsheet, with their headings if they have some, and paste them here. Each row becomes a new
            element; those that are here already are not changed.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          autoFocus
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setChanged({});
            setHeadingsChosen(null);
          }}
          rows={cells.length > 0 ? 3 : 7}
          className="font-mono text-xs"
          wrap="off"
          placeholder={"Name\tmass\nPump\t3.2\nTank\t40"}
          aria-label="Rows from a spreadsheet"
          data-testid="input-paste-rows"
        />
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          {types.length > 0 ? (
            <label className="flex items-center gap-2">
              Type
              <select
                value={type}
                onChange={(event) => {
                  setType(event.target.value);
                  setChanged({});
                }}
                className="h-8 max-w-[260px] rounded-md border border-input bg-background px-2 text-sm"
                data-testid="select-paste-type"
              >
                {types.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {cells.length > 1 ? (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={headings}
                onChange={(event) => {
                  setHeadingsChosen(event.target.checked);
                  setChanged({});
                }}
                data-testid="checkbox-paste-headings"
              />
              The first row has the headings
            </label>
          ) : null}
        </div>
        {cells.length > 0 ? (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm" data-testid="paste-rows-preview">
              <thead className="bg-muted/50">
                <tr>
                  {columns.map((column, index) => (
                    <th key={index} className="px-2 py-1.5 text-left font-normal">
                      {headings ? <span className="block max-w-[180px] truncate text-xs text-muted-foreground">{cells[0][index] || "\u00a0"}</span> : null}
                      <select
                        value={valueOf(column)}
                        onChange={(event) => choose(index, event.target.value)}
                        className={cn("h-8 max-w-[180px] rounded-md border border-input bg-background px-1 text-sm", column.kind === "none" && "text-muted-foreground")}
                        aria-label={`What column ${index + 1} is`}
                        data-testid={`select-paste-column-${index}`}
                      >
                        <option value="name">Name</option>
                        <option value="description">Description</option>
                        {fillable(attributes).map((attribute) => (
                          <option key={attribute.id} value={`attribute:${attribute.id}`}>
                            {attribute.name}
                            {attribute.unit ? ` (${attribute.unit})` : ""}
                          </option>
                        ))}
                        {headings && cells[0][index] ? <option value="new">New attribute</option> : null}
                        <option value="none">Leave out</option>
                      </select>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {values.slice(0, ROWS_SHOWN).map((row, index) => (
                  <tr key={index} className="border-t">
                    {row.map((cell, at) => (
                      <td
                        key={at}
                        className={cn(
                          "max-w-[220px] truncate px-2 py-1",
                          columns[at]?.kind === "none" && "text-muted-foreground line-through",
                          wrong.has(`${index + (headings ? 1 : 0)}:${at}`) && "bg-amber-100 text-amber-900",
                        )}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {values.length > ROWS_SHOWN ? <p className="border-t px-2 py-1 text-xs text-muted-foreground">and {values.length - ROWS_SHOWN} more</p> : null}
          </div>
        ) : null}
        {problems.length > 0 ? (
          <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status" data-testid="paste-rows-problems">
            <p>{problems.length === 1 ? "1 value cannot be read and stays empty:" : `${problems.length} values cannot be read and stay empty:`}</p>
            <ul className="list-disc pl-5">
              {problems.slice(0, PROBLEMS_SHOWN).map(({ row, column, message }) => (
                <li key={`${row}:${column}`}>
                  Row {row + 1}, {columnName(column)}, "{cells[row][column]}": {message}
                </li>
              ))}
            </ul>
            {problems.length > PROBLEMS_SHOWN ? <p>and {problems.length - PROBLEMS_SHOWN} more.</p> : null}
          </div>
        ) : null}
        {nameless > 0 || there > 0 || tooMany ? (
          <p className="text-sm text-muted-foreground" data-testid="paste-rows-notes">
            {tooMany ? `At most ${MAX_PASTED_ROWS} rows can be added at once. ` : ""}
            {nameless > 0 ? `${nameless === 1 ? "1 row has" : `${nameless} rows have`} no name and ${nameless === 1 ? "is" : "are"} left out. ` : ""}
            {there > 0 ? `${there === 1 ? "1 name is" : `${there} names are`} in this diagram already: a second element with it is added.` : ""}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={elements.length === 0 || tooMany} onClick={() => onAdd(elements, type)} data-testid="button-paste-rows-add">
            {elements.length === 0 ? "Add elements" : elements.length === 1 ? "Add 1 element" : `Add ${elements.length} elements`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
