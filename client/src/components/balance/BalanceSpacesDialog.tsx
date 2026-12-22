import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { api } from "@shared/routes";
import {
  balanceSpaceSchema,
  formatBalanceNumber,
  newBalanceSpaceId,
  readBalanceSpaces,
  type BalanceSpace,
  type QuantityBalance,
  type SpaceBalance,
} from "@shared/balance-spaces";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Label } from "@/components/ui/label";
import { useProject } from "@/hooks/use-projects";
import { useToast } from "@/hooks/use-toast";
import { apiCall } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { TIME_UNITS, TIME_UNIT_KEYS, type TimeUnit } from "@shared/time-units";
import { BalanceCurves } from "./BalanceCurves";
import { balanceLine } from "./BalanceSpaceFrames";
import { diagramSelection } from "./balance-selection";

/*
 * Balance spaces (shared/balance-spaces.ts): which elements a space holds and
 * which quantities it balances, edited beside the balance they give. The
 * balance is added up from the model as saved.
 */

export interface BalanceSpacesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: number;
  canEdit: boolean;
  /** Saves the open diagram; given while it has changes that are not saved, which the balance does not count. */
  onSaveDiagram?: () => void;
  /** The space to show when the dialog opens (the frame that was clicked). */
  initialSpaceId?: string;
}

type Draft = { space: BalanceSpace; isNew: boolean };

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function BalanceSpacesDialog({ open, onOpenChange, projectId, canEdit, onSaveDiagram, initialSpaceId }: BalanceSpacesDialogProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: project } = useProject(projectId);
  const spaces = useMemo(() => readBalanceSpaces(project?.balanceSpaces), [project?.balanceSpaces]);
  const [selectedId, setSelectedId] = useState<string | null>(initialSpaceId ?? null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && initialSpaceId) setSelectedId(initialSpaceId);
  }, [initialSpaceId, open]);

  const selected = spaces.find((space) => space.id === selectedId) ?? spaces[0] ?? null;
  const shown = draft?.space ?? selected;
  const parsed = useMemo(() => (draft ? balanceSpaceSchema.safeParse(draft.space) : null), [draft]);

  // The model's elements, to choose the members from.
  const graphQuery = useQuery({
    queryKey: [api.projects.graph.path, projectId],
    queryFn: () => apiCall(api.projects.graph, { params: { id: projectId } }),
    enabled: open,
  });
  const elements = useMemo(
    () =>
      [...(graphQuery.data?.elements ?? [])].sort(
        (a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name, undefined, { numeric: true }),
      ),
    [graphQuery.data],
  );

  const toAddUp = useDebounced(parsed?.success ? parsed.data : draft ? null : shown, 300);
  const balanceQuery = useQuery({
    queryKey: [api.projects.balancesPreview.path, projectId, toAddUp],
    queryFn: async () =>
      (await apiCall(api.projects.balancesPreview, { params: { id: projectId }, body: [toAddUp!] })) as SpaceBalance[],
    enabled: open && !!toAddUp,
    // The model may have been changed since: a balance is added up afresh each time it is opened (#485).
    staleTime: 0,
    placeholderData: (previous) => previous,
  });
  const balance = toAddUp ? balanceQuery.data?.[0] : undefined;

  const saveSpaces = async (next: BalanceSpace[]) => {
    await apiCall(api.projects.update, { params: { id: projectId }, body: { balanceSpaces: next } });
    await queryClient.invalidateQueries({ queryKey: [api.projects.get.path, projectId] });
    await queryClient.invalidateQueries({ queryKey: [api.projects.balances.path] });
  };

  const save = async () => {
    if (!draft || !parsed?.success) return;
    setSaving(true);
    try {
      const space = parsed.data;
      await saveSpaces(draft.isNew ? [...spaces, space] : spaces.map((entry) => (entry.id === space.id ? space : entry)));
      setSelectedId(space.id);
      setDraft(null);
    } catch (error) {
      toast({ variant: "destructive", title: "The balance space was not saved", description: error instanceof Error ? error.message : undefined });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (space: BalanceSpace) => {
    if (!window.confirm(`Delete the balance space "${space.name}"? Its elements stay as they are.`)) return;
    try {
      await saveSpaces(spaces.filter((entry) => entry.id !== space.id));
      setSelectedId(null);
    } catch (error) {
      toast({ variant: "destructive", title: "The balance space was not deleted", description: error instanceof Error ? error.message : undefined });
    }
  };

  const startNew = () => {
    const marked = diagramSelection();
    setDraft({
      isNew: true,
      space: { id: newBalanceSpaceId(), name: "", members: marked, quantities: [] },
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : (setDraft(null), onOpenChange(false)))}>
      <DialogContent className="flex h-[85vh] max-w-6xl flex-col" data-testid="dialog-balance-spaces">
        <DialogHeader>
          <DialogTitle>Balance spaces</DialogTitle>
          <DialogDescription>
            A balance space draws a boundary around elements of the model and adds up what crosses it. A quantity that is
            conserved, such as mass, must come out as it goes in, and Validate says so when it does not. With a time span,
            the Stocks inside are followed over it.
          </DialogDescription>
        </DialogHeader>

        {onSaveDiagram ? (
          <div
            className="flex items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            role="status"
            data-testid="balance-unsaved"
          >
            The diagram has changes that are not saved. They are not in the balance yet, and new elements are not in the list.
            {canEdit ? (
              <Button size="sm" variant="outline" className="shrink-0" onClick={onSaveDiagram} data-testid="button-balance-save-diagram">
                Save the diagram
              </Button>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          {spaces.map((space) => (
            <Button
              key={space.id}
              size="sm"
              variant={selected?.id === space.id && !draft?.isNew ? "default" : "outline"}
              disabled={draft !== null}
              onClick={() => setSelectedId(space.id)}
              title={space.description}
              data-testid={`button-balance-space-${space.id}`}
            >
              {space.name}
            </Button>
          ))}
          {spaces.length === 0 && !draft ? (
            <span className="text-sm text-muted-foreground" data-testid="text-no-balance-spaces">
              No balance spaces yet. Mark elements in the diagram first and they are put inside the new space.
            </span>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            {canEdit && !draft ? (
              <Button size="sm" variant="outline" onClick={startNew} data-testid="button-balance-space-new">
                <Plus className="mr-1 h-4 w-4" /> New balance space
              </Button>
            ) : null}
            {canEdit && selected && !draft ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setDraft({ space: selected, isNew: false })} data-testid="button-balance-space-edit">
                  <Pencil className="mr-1 h-4 w-4" /> Edit
                </Button>
                <Button size="sm" variant="outline" onClick={() => remove(selected)} data-testid="button-balance-space-delete">
                  <Trash2 className="mr-1 h-4 w-4" /> Delete
                </Button>
              </>
            ) : null}
          </div>
        </div>

        <div className="flex min-h-0 flex-1 gap-3">
          {draft ? (
            <SpaceEditor
              draft={draft}
              onChange={(space) => setDraft({ ...draft, space })}
              elements={elements}
              candidates={balance?.candidates ?? []}
              error={parsed && !parsed.success ? parsed.error.issues[0].message : null}
              saving={saving}
              onSave={save}
              onCancel={() => setDraft(null)}
            />
          ) : null}
          <div className="min-w-0 flex-1 overflow-auto rounded-md border bg-background p-3">
            {balance ? (
              <BalanceView balance={balance} narrow={!!draft} unsaved={!!onSaveDiagram} />
            ) : (
              <p className="text-sm text-muted-foreground">
                {balanceQuery.isLoading
                  ? "Adding up…"
                  : draft
                    ? "Name the space and put elements inside: what crosses its edge shows here."
                    : balanceQuery.isError
                      ? "The balance could not be added up."
                      : "Choose a balance space."}
              </p>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface ElementChoice {
  id: string;
  name: string;
  type: string;
  attributes: Array<{ name?: string; type?: string }>;
}

const CURVE_KINDS = new Set(["number", "derived", "related", "stock"]);

/** At rest or over a time span, and what is shown of it. */
function TimeEditor({ space, onChange, elements }: { space: BalanceSpace; onChange: (space: BalanceSpace) => void; elements: ElementChoice[] }) {
  const { time } = space;
  const set = (change: Partial<NonNullable<BalanceSpace["time"]>>) => onChange({ ...space, time: { ...(time ?? { span: 24, step: 1, unit: "h" }), ...change } });
  // An empty field is 0 while it is typed in, which the check below the form explains.
  const numberField = (key: "span" | "step", label: string) => (
    <label className="flex items-center gap-1 text-sm">
      {label}
      <NumberInput
        className="h-8 w-20"
        value={time?.[key] || ""}
        onValueChange={(value) => set({ [key]: Number(value) || 0 })}
        data-testid={`input-balance-time-${key}`}
      />
    </label>
  );
  const [element, setElement] = useState("");
  const inside = new Set(space.members);
  const choices = elements.filter((candidate) => candidate.attributes.some((attribute) => CURVE_KINDS.has(attribute.type ?? "")));
  const attributes = (elements.find((candidate) => candidate.id === element)?.attributes ?? []).filter((attribute) => CURVE_KINDS.has(attribute.type ?? "") && attribute.name);
  const curves = space.curves ?? [];
  return (
    <div className="space-y-2">
      <Label>Time</Label>
      <div className="flex gap-3 text-sm">
        <label className="flex items-center gap-1" title="Its Stocks are where nothing changes any more">
          <input type="radio" checked={!time} onChange={() => onChange({ ...space, time: undefined })} data-testid="radio-balance-at-rest" />
          At rest
        </label>
        <label className="flex items-center gap-1" title="Its Stocks are followed from their start">
          <input type="radio" checked={!!time} onChange={() => set({})} data-testid="radio-balance-over-time" />
          Over a time span
        </label>
      </div>
      {time ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {numberField("span", "Span")}
            {numberField("step", "Shown every")}
            <select
              value={time.unit}
              onChange={(event) => set({ unit: event.target.value as TimeUnit })}
              className="h-8 rounded-md border bg-background px-2 text-sm"
              aria-label="Unit of time"
              data-testid="select-balance-time-unit"
            >
              {TIME_UNIT_KEYS.map((unit) => (
                <option key={unit} value={unit}>
                  {TIME_UNITS[unit].name}s
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">Curves{curves.length === 0 ? ": its Stocks, unless others are chosen" : ""}</span>
            <div className="flex flex-wrap gap-1">
              {curves.map((curve, index) => (
                <span key={index} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs">
                  {elements.find((candidate) => candidate.id === curve.element)?.name ?? "(gone)"}: {curve.attribute}
                  <button
                    type="button"
                    aria-label={`Remove the curve of ${curve.attribute}`}
                    onClick={() => onChange({ ...space, curves: curves.length === 1 ? undefined : curves.filter((_, at) => at !== index) })}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-1">
              <select
                value={element}
                onChange={(event) => setElement(event.target.value)}
                className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
                aria-label="Element of the curve"
                data-testid="select-balance-curve-element"
              >
                <option value="">Add a curve of…</option>
                {[...choices].sort((a, b) => Number(inside.has(b.id)) - Number(inside.has(a.id))).map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name || "(no name)"}
                  </option>
                ))}
              </select>
              {element ? (
                <select
                  value=""
                  onChange={(event) => onChange({ ...space, curves: [...curves, { element, attribute: event.target.value }] })}
                  className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
                  aria-label="Attribute of the curve"
                  data-testid="select-balance-curve-attribute"
                >
                  <option value="">Which value?</option>
                  {attributes.map((attribute, index) => (
                    <option key={index} value={attribute.name}>
                      {attribute.name}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function SpaceEditor({
  draft,
  onChange,
  elements,
  candidates,
  error,
  saving,
  onSave,
  onCancel,
}: {
  draft: Draft;
  onChange: (space: BalanceSpace) => void;
  elements: ElementChoice[];
  candidates: string[];
  error: string | null;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { space } = draft;
  const [filter, setFilter] = useState("");
  const inside = useMemo(() => new Set(space.members), [space.members]);
  const wanted = filter.trim().toLowerCase();
  const listed = elements.filter(
    (element) => wanted === "" || element.name.toLowerCase().includes(wanted) || element.type.toLowerCase().includes(wanted),
  );
  const toggle = (id: string) =>
    onChange({ ...space, members: inside.has(id) ? space.members.filter((member) => member !== id) : [...space.members, id] });
  const marked = diagramSelection().filter((id) => !inside.has(id));
  const unused = candidates.filter((name) => !space.quantities.some((quantity) => quantity.attribute.toLowerCase() === name.toLowerCase()));

  // What the elements inside may hold: stocks, and what is calculated from them.
  const heldNames = Array.from(
    new Set(
      elements
        .filter((element) => inside.has(element.id))
        .flatMap((element) => element.attributes.filter((attribute) => attribute.type === "stock" || attribute.type === "derived"))
        .sort((a, b) => Number(b.type === "stock") - Number(a.type === "stock"))
        .flatMap((attribute) => (attribute.name ? [attribute.name] : [])),
    ),
  );

  return (
    <div className="flex w-[400px] shrink-0 flex-col gap-3 overflow-auto rounded-md border bg-background p-3" data-testid="balance-space-editor">
      <div className="space-y-1">
        <Label htmlFor="balance-space-name">Name</Label>
        <Input
          id="balance-space-name"
          value={space.name}
          onChange={(event) => onChange({ ...space, name: event.target.value })}
          placeholder="Synthesis loop"
          data-testid="input-balance-space-name"
        />
      </div>

      <div className="space-y-1">
        <Label>Balances</Label>
        {space.quantities.map((quantity, index) => (
          <div key={index} className="flex flex-wrap items-center gap-2">
            <Input
              className="min-w-0 flex-1"
              value={quantity.attribute}
              list="balance-space-candidates"
              onChange={(event) =>
                onChange({
                  ...space,
                  quantities: space.quantities.map((entry, at) => (at === index ? { ...entry, attribute: event.target.value } : entry)),
                })
              }
              placeholder="Attribute, such as mass flow"
              data-testid={`input-balance-quantity-${index}`}
            />
            <label className="flex shrink-0 items-center gap-1 text-xs" title="What goes in must come out: mass, energy, atoms. Not a substance that reacts inside.">
              <input
                type="checkbox"
                checked={quantity.conserved}
                onChange={(event) =>
                  onChange({
                    ...space,
                    quantities: space.quantities.map((entry, at) => (at === index ? { ...entry, conserved: event.target.checked } : entry)),
                  })
                }
                data-testid={`checkbox-balance-conserved-${index}`}
              />
              conserved
            </label>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7 shrink-0"
              onClick={() => onChange({ ...space, quantities: space.quantities.filter((_, at) => at !== index) })}
              aria-label={`Remove ${quantity.attribute || "quantity"}`}
            >
              <X className="h-4 w-4" />
            </Button>
            {space.time ? (
              <Input
                className="h-8 basis-full text-sm"
                value={quantity.held ?? ""}
                list="balance-space-held"
                onChange={(event) =>
                  onChange({
                    ...space,
                    quantities: space.quantities.map((entry, at) => (at === index ? { ...entry, held: event.target.value || undefined } : entry)),
                  })
                }
                placeholder="How much an element holds of it, such as water volume"
                aria-label={`Attribute that says how much of ${quantity.attribute || "the quantity"} is held`}
                data-testid={`input-balance-held-${index}`}
              />
            ) : null}
          </div>
        ))}
        <datalist id="balance-space-held">
          {heldNames.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <datalist id="balance-space-candidates">
          {candidates.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            onClick={() => onChange({ ...space, quantities: [...space.quantities, { attribute: "", conserved: true }] })}
            data-testid="button-balance-quantity-add"
          >
            <Plus className="mr-1 h-4 w-4" /> Quantity
          </Button>
          {unused.slice(0, 6).map((name) => (
            <button
              key={name}
              type="button"
              className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground hover:border-sky-600 hover:text-foreground"
              onClick={() => onChange({ ...space, quantities: [...space.quantities, { attribute: name, conserved: true }] })}
              title="An attribute found at the edge of this space"
            >
              + {name}
            </button>
          ))}
        </div>
      </div>

      <TimeEditor space={space} onChange={onChange} elements={elements} />

      <div className="flex min-h-0 flex-1 flex-col gap-1">
        <div className="flex items-center justify-between">
          <Label>Inside ({space.members.length})</Label>
          {marked.length > 0 ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onChange({ ...space, members: [...space.members, ...marked] })}
              data-testid="button-balance-add-selection"
            >
              Add the {marked.length} marked in the diagram
            </Button>
          ) : null}
        </div>
        <Input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Find an element or a type" />
        <div className="min-h-[160px] flex-1 overflow-auto rounded-md border">
          {listed.map((element) => (
            <label key={element.id} className="flex cursor-pointer items-center gap-2 px-2 py-1 text-sm hover:bg-muted/60">
              <input
                type="checkbox"
                checked={inside.has(element.id)}
                onChange={() => toggle(element.id)}
                data-testid={`checkbox-balance-member-${element.id}`}
              />
              <span className="min-w-0 flex-1 truncate">{element.name || "(no name)"}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{element.type}</span>
            </label>
          ))}
          {listed.length === 0 ? <p className="p-2 text-sm text-muted-foreground">No element fits.</p> : null}
        </div>
      </div>

      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" onClick={onSave} disabled={saving || !!error} data-testid="button-balance-space-save">
          {draft.isNew ? "Add balance space" : "Save"}
        </Button>
      </div>
    </div>
  );
}

const STATE_TONE = {
  ok: "border-emerald-300 bg-emerald-50 text-emerald-900",
  off: "border-red-300 bg-red-50 text-red-900",
  open: "border-amber-300 bg-amber-50 text-amber-900",
  note: "border-slate-300 bg-slate-50 text-slate-900",
} as const;

function QuantityView({ quantity }: { quantity: QuantityBalance }) {
  const line = balanceLine(quantity);
  const unit = quantity.unit ? ` ${quantity.unit}` : "";
  const side = (direction: "in" | "out") => quantity.crossings.filter((crossing) => crossing.direction === direction);
  return (
    <section className="space-y-2" data-testid={`balance-quantity-${quantity.attribute}`}>
      <p className={cn("rounded-md border px-3 py-2 text-sm", STATE_TONE[line.state])} data-testid="balance-quantity-line">
        {line.text}
        {quantity.conserved ? "" : " (not marked as conserved)"}
      </p>
      {quantity.problems.slice(1).map((problem) => (
        <p key={problem} className="text-sm text-amber-800">
          {problem}
        </p>
      ))}
      {quantity.over ? <p className="text-xs text-muted-foreground">What crosses at the end of the time span:</p> : null}
      <div className="grid grid-cols-2 gap-3">
        {(["in", "out"] as const).map((direction) => (
          <table key={direction} className="w-full border-collapse self-start text-sm">
            <thead>
              <tr>
                <th className="border border-slate-300 bg-slate-100 px-2 py-1 text-left font-semibold text-slate-900">
                  {direction === "in" ? "Goes in" : "Comes out"}
                </th>
                <th className="border border-slate-300 bg-slate-100 px-2 py-1 text-right font-semibold text-slate-900">
                  {formatBalanceNumber(direction === "in" ? quantity.in : quantity.out)}
                  {unit}
                </th>
              </tr>
            </thead>
            <tbody>
              {side(direction).map((crossing, index) => (
                <tr key={index}>
                  <td className="border border-slate-200 px-2 py-1">
                    {direction === "in" ? `${crossing.outside} ${crossing.relationship} ${crossing.inside}` : `${crossing.inside} ${crossing.relationship} ${crossing.outside}`}
                  </td>
                  <td className="border border-slate-200 px-2 py-1 text-right tabular-nums">
                    {crossing.value === null ? "no value" : formatBalanceNumber(crossing.value)}
                  </td>
                </tr>
              ))}
              {side(direction).length === 0 ? (
                <tr>
                  <td colSpan={2} className="border border-slate-200 px-2 py-1 text-muted-foreground">
                    Nothing
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        ))}
      </div>
    </section>
  );
}

/** `unsaved`: an element that is missing may be one that is not saved yet. */
export function BalanceView({ balance, narrow = false, unsaved = false }: { balance: SpaceBalance; narrow?: boolean; unsaved?: boolean }) {
  return (
    <div className="space-y-4" data-testid="balance-view">
      <p className="text-sm text-muted-foreground">
        {balance.members.length} {balance.members.length === 1 ? "element" : "elements"} inside, {balance.crossings}{" "}
        {balance.crossings === 1 ? "relationship crosses" : "relationships cross"} the edge.
        {balance.missing > 0 ? ` ${balance.missing} that the space names ${balance.missing === 1 ? "is" : "are"} ${unsaved ? "not in the model as saved" : "no longer in the model"}.` : ""}
      </p>
      {balance.stockProblem ? (
        <p className={cn("rounded-md border px-3 py-2 text-sm", STATE_TONE.off)} data-testid="balance-stock-problem">
          Its Stocks have no values. {balance.stockProblem}
        </p>
      ) : null}
      {balance.time && balance.curves?.length ? <BalanceCurves curves={balance.curves} time={balance.time} narrow={narrow} /> : null}
      {balance.quantities.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing is balanced yet.
          {balance.candidates.length > 0 ? ` Attributes found at the edge: ${balance.candidates.slice(0, 8).join(", ")}.` : ""}
        </p>
      ) : null}
      {balance.quantities.map((quantity) => (
        <QuantityView key={quantity.attribute} quantity={quantity} />
      ))}
    </div>
  );
}
