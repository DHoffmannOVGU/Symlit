import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Pencil, Plus, Trash2, X } from "lucide-react";
import { api, buildUrl } from "@shared/routes";
import { leftOutText, newSheetId, sheetSchema, type AvailableSheet, type Sheet, type SheetLevel, type SheetTable } from "@shared/sheets";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { apiCall } from "@/lib/api-client";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";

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
}

type Draft = { sheet: Sheet; definedBy: number; isNew: boolean };

const keyOf = (sheet: Pick<AvailableSheet, "id" | "projectId">) => `${sheet.projectId}:${sheet.id}`;

const emptyLevel = (): SheetLevel => ({ type: "", relationship: "", direction: "outgoing", columns: [{ header: "", value: "name" }] });

/** The definition without what the list adds to it. */
const definitionOf = ({ id, name, description, levels }: AvailableSheet): Sheet => ({
  id,
  name,
  ...(description ? { description } : {}),
  levels,
});

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function SheetsDialog({ open, onOpenChange, projectId, projectType, canEdit }: SheetsDialogProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  const sheetsQuery = useQuery({
    queryKey: [api.projects.sheets.path, projectId],
    queryFn: () => apiCall(api.projects.sheets, { params: { id: projectId } }),
    enabled: open,
  });
  const sheets = useMemo(() => sheetsQuery.data ?? [], [sheetsQuery.data]);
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

  const parsedDraft = useMemo(() => (draft ? sheetSchema.safeParse(draft.sheet) : null), [draft]);
  const previewInput = useDebounced(parsedDraft?.success ? parsedDraft.data : null, 400);
  const previewQuery = useQuery({
    queryKey: [api.projects.sheetPreview.path, projectId, previewInput],
    queryFn: () => apiCall(api.projects.sheetPreview, { params: { id: projectId }, body: previewInput! }),
    enabled: open && draft !== null && previewInput !== null,
    placeholderData: (previous) => previous,
  });

  const table = draft ? previewQuery.data : savedQuery.data;
  const loading = draft ? previewQuery.isLoading : savedQuery.isLoading;

  const saveSheets = async (definedBy: number, change: (current: Sheet[]) => Sheet[]) => {
    const current = sheets.filter((sheet) => sheet.projectId === definedBy).map(definitionOf);
    await apiCall(api.projects.update, { params: { id: definedBy }, body: { sheets: change(current) } });
    await queryClient.invalidateQueries({ queryKey: [api.projects.sheets.path] });
    await queryClient.invalidateQueries({ queryKey: [api.projects.sheetTable.path] });
    await queryClient.invalidateQueries({ queryKey: [api.projects.get.path, definedBy] });
  };

  const save = async () => {
    if (!draft || !parsedDraft?.success) return;
    setSaving(true);
    try {
      const sheet = parsedDraft.data;
      await saveSheets(draft.definedBy, (current) =>
        draft.isNew ? [...current, sheet] : current.map((entry) => (entry.id === sheet.id ? sheet : entry)),
      );
      setSelectedKey(keyOf({ id: sheet.id, projectId: draft.definedBy }));
      setDraft(null);
    } catch (error) {
      toast({ variant: "destructive", title: "The sheet was not saved", description: error instanceof Error ? error.message : undefined });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (sheet: AvailableSheet) => {
    if (!window.confirm(`Delete the sheet "${sheet.name}"? The model's elements stay as they are.`)) return;
    try {
      await saveSheets(sheet.projectId, (current) => current.filter((entry) => entry.id !== sheet.id));
      setSelectedKey(null);
    } catch (error) {
      toast({ variant: "destructive", title: "The sheet was not deleted", description: error instanceof Error ? error.message : undefined });
    }
  };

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

  const startNew = () =>
    setDraft({
      definedBy: projectId,
      isNew: true,
      sheet: { id: newSheetId(), name: "", levels: [{ type: "", columns: [{ header: "", value: "name" }] }] },
    });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setDraft(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="flex h-[90vh] w-[96vw] max-w-[96vw] flex-col gap-3 p-4" data-testid="dialog-sheets">
        <DialogHeader>
          <DialogTitle>Sheets</DialogTitle>
          <DialogDescription>
            Tables such as an FMEA form, filled in from the model as saved, over all its diagrams.
            {projectType === "metamodel" ? " A sheet defined here is offered in every model that uses this metamodel." : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          {sheets.map((sheet) => (
            <Button
              key={keyOf(sheet)}
              size="sm"
              variant={selected && keyOf(sheet) === keyOf(selected) && !draft?.isNew ? "default" : "outline"}
              disabled={draft !== null}
              onClick={() => setSelectedKey(keyOf(sheet))}
              title={sheet.own ? sheet.description : `From ${sheet.projectName}${sheet.description ? `: ${sheet.description}` : ""}`}
              data-testid={`button-sheet-${sheet.id}`}
            >
              {sheet.name}
            </Button>
          ))}
          {sheetsQuery.isSuccess && sheets.length === 0 && !draft ? (
            <span className="text-sm text-muted-foreground" data-testid="text-no-sheets">
              No sheets yet.{projectType === "instance" ? " The metamodels of this model define none either." : ""}
            </span>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            {canEdit && !draft ? (
              <Button size="sm" variant="outline" onClick={startNew} data-testid="button-sheet-new">
                <Plus className="mr-1 h-4 w-4" /> New sheet
              </Button>
            ) : null}
            {selected && !draft ? (
              <>
                {canEdit ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setDraft({ sheet: definitionOf(selected), definedBy: selected.projectId, isNew: false })}
                      data-testid="button-sheet-edit"
                    >
                      <Pencil className="mr-1 h-4 w-4" /> Edit
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => remove(selected)} data-testid="button-sheet-delete">
                      <Trash2 className="mr-1 h-4 w-4" /> Delete
                    </Button>
                  </>
                ) : null}
                <Button size="sm" onClick={() => download(selected)} data-testid="button-sheet-download">
                  <Download className="mr-1 h-4 w-4" /> Excel
                </Button>
              </>
            ) : null}
          </div>
        </div>

        <div className="flex min-h-0 flex-1 gap-3">
          {draft ? (
            <SheetEditor
              draft={draft}
              onChange={(sheet) => setDraft({ ...draft, sheet })}
              suggestions={suggestions}
              error={parsedDraft && !parsedDraft.success ? parsedDraft.error.issues[0].message : null}
              saving={saving}
              onSave={save}
              onCancel={() => setDraft(null)}
              definedIn={sheets.find((sheet) => sheet.projectId === draft.definedBy && !sheet.own)?.projectName}
            />
          ) : null}
          <div className="min-w-0 flex-1 overflow-auto rounded-md border bg-background">
            {table ? (
              <SheetTableView table={table} />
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
        </div>
      </DialogContent>
    </Dialog>
  );
}

const LEVEL_HEADER = ["bg-slate-200", "bg-slate-100"];

export function SheetTableView({ table }: { table: SheetTable }) {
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
            {entry.elements.map((element) => (
              <li key={element.id}>{element.name || "an unnamed element"}</li>
            ))}
          </ul>
        </div>
      ))}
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
              {row.map((cell, columnIndex) =>
                cell ? (
                  <td
                    key={columnIndex}
                    rowSpan={cell.rowSpan}
                    // A date or a status stays on one line; a sentence wraps.
                    className={cn(
                      "border border-slate-300 px-2 py-1 align-top",
                      cell.number !== undefined && "text-right tabular-nums",
                      cell.text.length <= 14 && "whitespace-nowrap",
                    )}
                  >
                    {cell.text}
                  </td>
                ) : null,
              )}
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

interface SheetEditorProps {
  draft: Draft;
  onChange: (sheet: Sheet) => void;
  suggestions: { types: string[]; relationships: string[] };
  error: string | null;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
  /** The metamodel the sheet belongs to, when it is not the open project's. */
  definedIn?: string;
}

function SheetEditor({ draft, onChange, suggestions, error, saving, onSave, onCancel, definedIn }: SheetEditorProps) {
  const { sheet } = draft;
  const setLevel = (index: number, change: Partial<SheetLevel>) =>
    onChange({ ...sheet, levels: sheet.levels.map((level, at) => (at === index ? { ...level, ...change } : level)) });
  return (
    <div className="flex w-[380px] shrink-0 flex-col gap-3 overflow-y-auto rounded-md border bg-muted/30 p-3" data-testid="sheet-editor">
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
          <Input
            className="h-8 font-mono text-xs"
            value={level.sortBy ?? ""}
            onChange={(event) => setLevel(index, { sortBy: event.target.value || undefined })}
            placeholder="ordered by name; or e.g. [id]"
            aria-label={`Order of level ${index + 1}`}
            data-testid={`input-sheet-sort-${index}`}
          />
          {level.columns.map((column, at) => {
            const setColumn = (change: Partial<typeof column>) =>
              setLevel(index, { columns: level.columns.map((entry, position) => (position === at ? { ...entry, ...change } : entry)) });
            return (
              <div key={at} className="grid grid-cols-[1fr_1.4fr_auto] items-center gap-1">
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
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6"
                  aria-label="Remove column"
                  onClick={() => setLevel(index, { columns: level.columns.filter((_, position) => position !== at) })}
                >
                  <X className="h-4 w-4" />
                </Button>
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
      {error ? (
        <p className="text-xs text-destructive" data-testid="sheet-editor-error">
          {error}
        </p>
      ) : null}
      <div className="mt-auto flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" onClick={onSave} disabled={saving || error !== null} data-testid="button-sheet-save">
          Save
        </Button>
      </div>
    </div>
  );
}
