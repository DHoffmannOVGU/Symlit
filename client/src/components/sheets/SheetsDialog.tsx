import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChartNoAxesCombined, Download, Plus, X } from "lucide-react";
import { api, buildUrl } from "@shared/routes";
import { leftOutText, newSheetId, sheetSchema, type AvailableSheet, type Sheet, type SheetLevel, type SheetTable } from "@shared/sheets";
import { DefinitionDialog } from "@/components/editing/DefinitionDialog";
import { useDebounced } from "@/components/editing/useDebounced";
import { useDefinitionDraft } from "@/components/editing/useDefinitionDraft";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { apiCall } from "@/lib/api-client";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { SheetCharts } from "./SheetCharts";

/*
 * Sheets (shared/sheets.ts): the tables a project defines, such as an FMEA
 * form, filled in from the model. The definition is edited beside the table
 * it gives, so that a change shows at once.
 */

export interface SheetsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: number;
  projectType: "metamodel" | "instance";
  canEdit: boolean;
  /** Opens an element's editor, given the diagrams that show it. */
  onOpenElement: (elementId: string, viewIds: number[]) => void;
}

const keyOf = (sheet: Pick<AvailableSheet, "id" | "projectId">) => `${sheet.projectId}:${sheet.id}`;

const emptyLevel = (): SheetLevel => ({ type: "", relationship: "", direction: "outgoing", columns: [{ header: "", value: "name" }] });

/** The definition without what the list adds to it. */
const definitionOf = ({ id, name, description, levels }: AvailableSheet): Sheet => ({
  id,
  name,
  ...(description ? { description } : {}),
  levels,
});

export function SheetsDialog({ open, onOpenChange, projectId, projectType, canEdit, onOpenElement }: SheetsDialogProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const sheetsQuery = useQuery({
    queryKey: [api.projects.sheets.path, projectId],
    queryFn: () => apiCall(api.projects.sheets, { params: { id: projectId } }),
    enabled: open,
  });
  const sheets = useMemo(() => sheetsQuery.data ?? [], [sheetsQuery.data]);
  const saveSheets = async (definedBy: number, change: (current: Sheet[]) => Sheet[]) => {
    const current = sheets.filter((sheet) => sheet.projectId === definedBy).map(definitionOf);
    await apiCall(api.projects.update, { params: { id: definedBy }, body: { sheets: change(current) } });
    await queryClient.invalidateQueries({ queryKey: [api.projects.sheets.path] });
    await queryClient.invalidateQueries({ queryKey: [api.projects.sheetTable.path] });
    await queryClient.invalidateQueries({ queryKey: [api.projects.get.path, definedBy] });
  };

  const editing = useDefinitionDraft<Sheet>({
    noun: "sheet",
    schema: sheetSchema,
    store: async (sheet, { definedBy, isNew }) => {
      await saveSheets(definedBy, (current) => (isNew ? [...current, sheet] : current.map((entry) => (entry.id === sheet.id ? sheet : entry))));
      setSelectedKey(keyOf({ id: sheet.id, projectId: definedBy }));
    },
  });
  const { draft } = editing;
  const selected = sheets.find((sheet) => keyOf(sheet) === selectedKey) ?? sheets[0] ?? null;

  // What the model holds, for suggestions: its types and the names of its relationships.
  const graphQuery = useQuery({
    queryKey: [api.projects.graph.path, projectId],
    queryFn: () => apiCall(api.projects.graph, { params: { id: projectId } }),
    enabled: open && draft !== null,
  });
  const suggestions = useMemo(() => {
    const unique = (values: string[]) => Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))).sort();
    const elements = graphQuery.data?.elements ?? [];
    return {
      // In a metamodel the elements are the types.
      types: unique(elements.map((element) => (projectType === "metamodel" ? element.name : element.type))),
      relationships: unique((graphQuery.data?.relationships ?? []).map((relationship) => relationship.name)),
    };
  }, [graphQuery.data, projectType]);

  const savedQuery = useQuery({
    queryKey: [api.projects.sheetTable.path, projectId, selected ? keyOf(selected) : null],
    queryFn: async () => {
      const url = `${buildUrl(api.projects.sheetTable.path, { id: projectId, sheetId: selected!.id })}?from=${selected!.projectId}`;
      return (await (await apiRequest("GET", url)).json()) as SheetTable;
    },
    enabled: open && selected !== null && draft === null,
    // The model may have been saved since: a sheet is read afresh each time it is opened.
    staleTime: 0,
  });

  const previewInput = useDebounced(editing.complete, 400);
  const previewQuery = useQuery({
    queryKey: [api.projects.sheetPreview.path, projectId, previewInput],
    queryFn: () => apiCall(api.projects.sheetPreview, { params: { id: projectId }, body: previewInput! }),
    enabled: open && draft !== null && previewInput !== null,
    placeholderData: (previous) => previous,
  });

  const table = draft ? previewQuery.data : savedQuery.data;
  const loading = draft ? previewQuery.isLoading : savedQuery.isLoading;

  const download = async (sheet: AvailableSheet) => {
    try {
      const url = `${buildUrl(api.projects.sheetXlsx.path, { id: projectId, sheetId: sheet.id })}?from=${sheet.projectId}`;
      const response = await apiRequest("GET", url);
      const blob = await response.blob();
      const filename = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? `${sheet.name}.xlsx`;
      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (error) {
      toast({ variant: "destructive", title: "The sheet was not exported", description: error instanceof Error ? error.message : undefined });
    }
  };

  return (
    <DefinitionDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Sheets"
      description={`Tables such as an FMEA form, filled in from the model as saved, over all its diagrams.${
        projectType === "metamodel" ? " A sheet defined here is offered in every model that uses this metamodel." : " Values are changed in the element: click a cell to open it."
      }`}
      className="h-[90vh] w-[96vw] max-w-[96vw] p-4"
      testIdPrefix="sheet"
      canEdit={canEdit}
      editing={editing}
      items={sheets.map((sheet) => ({
        key: keyOf(sheet),
        id: sheet.id,
        name: sheet.name,
        hint: sheet.own ? sheet.description : `From ${sheet.projectName}${sheet.description ? `: ${sheet.description}` : ""}`,
      }))}
      selectedKey={selected ? keyOf(selected) : null}
      onSelect={setSelectedKey}
      onNew={() =>
        editing.start({ id: newSheetId(), name: "", levels: [{ type: "", columns: [{ header: "", value: "name" }] }] }, projectId, true)
      }
      onEdit={() => selected && editing.start(definitionOf(selected), selected.projectId, false)}
      onDelete={async () => {
        if (!selected) return;
        await saveSheets(selected.projectId, (current) => current.filter((entry) => entry.id !== selected.id));
        setSelectedKey(null);
      }}
      deleteNote={
        selected && !selected.own
          ? `It belongs to the metamodel “${selected.projectName}” and goes from every model that uses it. The elements stay as they are.`
          : "The model's elements stay as they are."
      }
      empty={
        sheetsQuery.isSuccess ? `No sheets yet.${projectType === "instance" ? " The metamodels of this model define none either." : ""}` : null
      }
      actions={
        selected ? (
          <Button size="sm" onClick={() => download(selected)} data-testid="button-sheet-download">
            <Download className="mr-1 h-4 w-4" /> Excel
          </Button>
        ) : null
      }
      form={
        draft ? (
          <SheetForm
            sheet={draft.value}
            onChange={editing.change}
            suggestions={suggestions}
            definedIn={sheets.find((sheet) => sheet.projectId === draft.definedBy && !sheet.own)?.projectName}
          />
        ) : null
      }
    >
      <div className="min-w-0 flex-1 overflow-auto rounded-md border bg-background">
        {table ? (
          <SheetTableView
            table={table}
            // While the definition is edited a click would leave it.
            onOpenElement={draft ? undefined : (elementId) => onOpenElement(elementId, table.shownIn?.[elementId] ?? [])}
          />
        ) : (
          <p className="p-4 text-sm text-muted-foreground">
            {loading
              ? "Filling in the sheet…"
              : draft
                ? "Name the sheet, give each level a type and add a column: the table shows here."
                : savedQuery.isError
                  ? "The sheet could not be filled in."
                  : "Choose a sheet."}
          </p>
        )}
      </div>
    </DefinitionDialog>
  );
}

const LEVEL_HEADER = ["bg-slate-200", "bg-slate-100"];

/** Text that Enter or a click opens, and that can still be selected and copied as a button's cannot. */
function OpensElement({ name, onOpen, children }: { name: string; onOpen: () => void; children: React.ReactNode }) {
  return (
    <span
      role="button"
      tabIndex={0}
      title={`Open ${name}`}
      className="cursor-pointer rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      onClick={(event) => {
        event.stopPropagation();
        if (!isSelectingText()) onOpen();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onOpen();
      }}
    >
      {children}
    </span>
  );
}

/** A click that ends a drag over text selects it, to copy it. */
const isSelectingText = () => window.getSelection()?.isCollapsed === false;

export function SheetTableView({ table, onOpenElement }: { table: SheetTable; onOpenElement?: (elementId: string) => void }) {
  /** What a click on something about this element does; nothing when no diagram shows it. */
  const opening = (elementId: string | undefined) =>
    onOpenElement && elementId && (table.shownIn?.[elementId]?.length ?? 0) > 0 ? () => onOpenElement(elementId) : undefined;
  /** The first column of each level leads to its element by keyboard, too. */
  const leads = table.columns.map((column, index) => index === 0 || table.columns[index - 1].level !== column.level);
  return (
    <div>
      {table.problems.length > 0 ? (
        <ul className="m-2 list-disc rounded-md border border-amber-300 bg-amber-50 py-2 pl-7 pr-3 text-sm text-amber-900" data-testid="sheet-problems">
          {table.problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      {table.leftOut.map((entry) => (
        <div
          key={entry.level}
          className="m-2 max-h-32 overflow-y-auto rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
          data-testid={`sheet-left-out-${entry.level}`}
        >
          <p>{leftOutText(table, entry)}</p>
          <ul className="list-disc pl-4">
            {entry.elements.map((element) => {
              const name = element.name || "an unnamed element";
              const open = opening(element.id);
              return <li key={element.id}>{open ? <OpensElement name={name} onOpen={open}>{name}</OpensElement> : name}</li>;
            })}
          </ul>
        </div>
      ))}
      <SheetCharts table={table} />
      <table className="w-full border-collapse text-sm" data-testid="sheet-table">
        <thead className="sticky top-0 z-10">
          <tr>
            {table.columns.map((column, index) => (
              <th
                key={`${column.header}-${index}`}
                className={cn("border border-slate-300 px-2 py-1.5 text-left font-semibold text-slate-900", LEVEL_HEADER[column.level % LEVEL_HEADER.length])}
                title={table.levels[column.level]}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, columnIndex) => {
                if (!cell) return null;
                const open = opening(cell.elementId);
                return (
                  <td
                    key={columnIndex}
                    onClick={open && (() => !isSelectingText() && open())}
                    rowSpan={cell.rowSpan}
                    // A date or a status stays on one line; a sentence wraps.
                    className={cn(
                      "border border-slate-300 px-2 py-1 align-top",
                      cell.number !== undefined && "text-right tabular-nums",
                      cell.text.length <= 14 && "whitespace-nowrap",
                      open && "cursor-pointer hover:bg-muted/60",
                    )}
                  >
                    {open && leads[columnIndex] && cell.text ? <OpensElement name={cell.text} onOpen={open}>{cell.text}</OpensElement> : cell.text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {table.rows.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground" data-testid="sheet-empty">
          Nothing to show yet: the model has no elements of the type “{table.levels[0]}”.
        </p>
      ) : null}
    </div>
  );
}

interface SheetFormProps {
  sheet: Sheet;
  onChange: (sheet: Sheet) => void;
  suggestions: { types: string[]; relationships: string[] };
  /** The metamodel the sheet belongs to, when it is not the open project's. */
  definedIn?: string;
}

function SheetForm({ sheet, onChange, suggestions, definedIn }: SheetFormProps) {
  const setLevel = (index: number, change: Partial<SheetLevel>) =>
    onChange({ ...sheet, levels: sheet.levels.map((level, at) => (at === index ? { ...level, ...change } : level)) });
  return (
    <>
      <datalist id="sheet-types">
        {suggestions.types.map((type) => (
          <option key={type} value={type} />
        ))}
      </datalist>
      <datalist id="sheet-relationships">
        {suggestions.relationships.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {definedIn ? <p className="text-xs text-muted-foreground">This sheet belongs to the metamodel “{definedIn}”: saving changes it for every model that uses it.</p> : null}
      <div className="grid gap-1">
        <Label htmlFor="sheet-name">Name</Label>
        <Input id="sheet-name" value={sheet.name} onChange={(event) => onChange({ ...sheet, name: event.target.value })} placeholder="Process FMEA" data-testid="input-sheet-name" />
      </div>
      <p className="text-xs text-muted-foreground">
        The levels are the spine: one row per element of the last level, with the levels above merged. A column shows <code>name</code>, an
        attribute such as <code>[severity]</code>, or a formula over related elements such as <code>list([name] of "leads to")</code>.
        Everything behind an element, over any number of steps, is <code>list([name] along all outgoing)</code>, and how many that
        are <code>count(along all outgoing)</code>; <code>along "leads to"</code> follows one relationship only.{" "}
        <code>above [severity]</code> reads the nearest level above in the same row that has the attribute. The chart button of a
        column draws its numbers above the table.
      </p>
      {sheet.levels.map((level, index) => (
        <div key={index} className="grid gap-2 rounded-md border bg-background p-2" data-testid={`sheet-level-${index}`}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Level {index + 1}</span>
            {sheet.levels.length > 1 ? (
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6"
                aria-label={`Remove level ${index + 1}`}
                onClick={() => onChange({ ...sheet, levels: sheet.levels.filter((_, at) => at !== index) })}
              >
                <X className="h-4 w-4" />
              </Button>
            ) : null}
          </div>
          {index > 0 ? (
            <div className="grid grid-cols-[auto_1fr] items-center gap-2">
              <select
                className="h-8 rounded-md border bg-background px-1 text-sm"
                value={level.direction ?? "outgoing"}
                aria-label="Direction"
                onChange={(event) => setLevel(index, { direction: event.target.value as "outgoing" | "incoming" })}
              >
                <option value="outgoing">reached by</option>
                <option value="incoming">reached against</option>
              </select>
              <Input
                className="h-8"
                list="sheet-relationships"
                value={level.relationship ?? ""}
                onChange={(event) => setLevel(index, { relationship: event.target.value })}
                placeholder="relationship, e.g. caused by"
                aria-label={`Relationship to level ${index + 1}`}
                data-testid={`input-sheet-relationship-${index}`}
              />
            </div>
          ) : null}
          <Input
            className="h-8"
            list="sheet-types"
            value={level.type}
            onChange={(event) => setLevel(index, { type: event.target.value })}
            placeholder="type, e.g. Failure mode"
            aria-label={`Type of level ${index + 1}`}
            data-testid={`input-sheet-type-${index}`}
          />
          <div className="flex items-center gap-1">
            <Input
              className="h-8 font-mono text-xs"
              value={level.sortBy ?? ""}
              onChange={(event) => setLevel(index, { sortBy: event.target.value || undefined })}
              placeholder="ordered by name; or e.g. [id]"
              aria-label={`Order of level ${index + 1}`}
              data-testid={`input-sheet-sort-${index}`}
            />
            {level.sortBy ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 shrink-0 px-2 text-xs"
                aria-pressed={!!level.descending}
                onClick={() => setLevel(index, { descending: level.descending ? undefined : true })}
                title="Turn the order round"
                data-testid={`button-sheet-sort-direction-${index}`}
              >
                {level.descending ? "Largest first" : "Smallest first"}
              </Button>
            ) : null}
          </div>
          {level.columns.map((column, at) => {
            const setColumn = (change: Partial<typeof column>) =>
              setLevel(index, { columns: level.columns.map((entry, position) => (position === at ? { ...entry, ...change } : entry)) });
            return (
              <div key={at} className="grid grid-cols-[1fr_1.4fr_auto_auto] items-center gap-1">
                <Input
                  className="h-8"
                  value={column.header}
                  onChange={(event) => setColumn({ header: event.target.value })}
                  placeholder="heading"
                  aria-label="Column heading"
                  data-testid={`input-sheet-header-${index}-${at}`}
                />
                <Input
                  className="h-8 font-mono text-xs"
                  value={column.value}
                  onChange={(event) => setColumn({ value: event.target.value })}
                  placeholder="name or [attribute]"
                  aria-label="Column value"
                  data-testid={`input-sheet-value-${index}-${at}`}
                />
                <Button
                  type="button"
                  size="icon"
                  variant={column.chart ? "secondary" : "ghost"}
                  className={cn("h-6 w-6", column.chart && "text-primary")}
                  aria-label={`Chart of ${column.header || "the column"}`}
                  aria-pressed={!!column.chart}
                  title={column.chart ? "Take the chart away" : "Draw it as a chart above the table, over the rows in their order"}
                  onClick={() => setColumn({ chart: column.chart ? undefined : "line" })}
                  data-testid={`button-sheet-chart-${index}-${at}`}
                >
                  <ChartNoAxesCombined className="h-4 w-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6"
                  aria-label="Remove column"
                  onClick={() => setLevel(index, { columns: level.columns.filter((_, position) => position !== at) })}
                >
                  <X className="h-4 w-4" />
                </Button>
                {column.chart ? (
                  <label className="col-span-4 flex items-center gap-2 text-xs text-muted-foreground">
                    Chart above the table, as
                    <select
                      className="h-7 rounded-md border bg-background px-1 text-xs text-foreground"
                      value={column.chart}
                      onChange={(event) => setColumn({ chart: event.target.value as "line" | "bars" })}
                      data-testid={`select-sheet-chart-${index}-${at}`}
                    >
                      <option value="line">a line</option>
                      <option value="bars">bars</option>
                    </select>
                  </label>
                ) : null}
              </div>
            );
          })}
          <Button
            size="sm"
            variant="ghost"
            className="h-7 justify-start px-1 text-xs"
            onClick={() => setLevel(index, { columns: [...level.columns, { header: "", value: "" }] })}
            data-testid={`button-sheet-add-column-${index}`}
          >
            <Plus className="mr-1 h-3 w-3" /> Column
          </Button>
        </div>
      ))}
      <Button size="sm" variant="outline" onClick={() => onChange({ ...sheet, levels: [...sheet.levels, emptyLevel()] })} data-testid="button-sheet-add-level">
        <Plus className="mr-1 h-4 w-4" /> Level
      </Button>
    </>
  );
}
