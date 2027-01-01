import type { NodeAttribute } from "../types";
import { isPerEntry, unfoldAttributes, withValue } from "@shared/value-lists";
import { useValueLists } from "@/components/lists/ValueLists";
import { useOfferedAttributes } from "../hooks/useOfferedAttributes";
import { describeLookupTable } from "@shared/lookup-table";
import { MultiselectValue } from "../panels/node-attribute/MultiselectValue";
import { recalculateDerivedAttributes } from "../utils/attribute-formula";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useElementSelection } from "../state/useElementSelection";
import { useCanvasTableRows } from "./useCanvasTableRows";
import { sameTableRowProps } from "./table-row-equality";
import { sortKeyOf, type TableSort } from "./table-sort";
import { columnTotal, totalNotes } from "./table-totals";
import { useSortedRows } from "./useSortedRows";
import type { AddElementOptions } from "../hooks/useAddElement";
import { useAddRows } from "../hooks/useAddRows";
import { PasteRowsDialog } from "./PasteRowsDialog";
import { useToast } from "@/hooks/use-toast";
import type { PastedElement } from "@/lib/pasted-rows";
import { attributesForElementOfType } from "@/lib/type-attributes";
import { DateInput } from "../panels/node-attribute/DateInput";
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ElementIcon } from "@/components/symbols/ElementIcon";
import { useViews } from "@/hooks/use-views";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { ArrowDown as ArrowDownIcon, ArrowDownRight as ArrowDownRightIcon, ArrowUp as ArrowUpIcon, Boxes as BoxesIcon, CircleHelp as CircleHelpIcon, Diamond as DiamondIcon, Equal as EqualIcon, GitBranchPlus as GitBranchPlusIcon, Link2 as Link2Icon, Plus as PlusIcon, Share2 as Share2Icon, TableProperties as TablePropertiesIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { newModelHref } from "@/lib/project-starts";
import type { ProjectType } from "@shared/schema";
import { getConfiguredMagicNodeTypes, magicNodeTypeCatalog, magicRelationTypeCatalog } from "@shared/metamodel-setup";
import { invalidAttributeValue, parseMultiselectValue } from "@shared/attribute-values";
import { elementInk, elementTint, withAlpha } from "@/lib/element-colors";
import { isCalculatedAttribute, type GraphAttribute } from "@shared/related-formula";
import { canHaveRange, cleanRange, inUnit, rangeForUnit, rangeProblem, rangeText } from "@shared/attribute-range";

export type NodeTableRow = {
  id: string;
  name: string;
  type: string;
  typeId: string;
  icon: string;
  color?: string;
  description: string;
  isReadOnly: boolean;
  parentId: string;
  attributes: NodeAttribute[];
  /** Attributes the element does not have yet and its type defines (#582), or without a type others of its kind have (#657), empty: typing a value adds one. */
  offered: NodeAttribute[];
  /** The tags model rules give the element. */
  tags: Array<{ label: string; color?: string }>;
};

export type EdgeTableRow = {
  id: string;
  name: string;
  type: string;
  /** The metamodel says what it can be: its kind is shown, not chosen. */
  kindFixed: boolean;
  source: string;
  target: string;
  sourceName: string;
  targetName: string;
  description: string;
  parentId: string;
};

export interface CanvasTableModeProps {
  projectType: ProjectType;
  displayMode: "graph" | "table";
  onDisplayModeChange: (mode: "graph" | "table") => void;
  onOpenHelp: () => void;
  /** What the model has beside this diagram, in words; empty when that is nothing (#539). */
  elsewhere: string;
  nodeTableRows: NodeTableRow[];
  /** How many interfaces are folded into their element. */
  foldedInterfaces: number;
  withFolded: boolean;
  onWithFoldedChange: (shown: boolean) => void;
  /** Attribute names that get a column each. */
  attributeColumns: string[];
  /** How many elements lack a column's attribute that is offered to them, by its name in lower case. */
  offeredCounts: Map<string, number>;
  /**
   * Called when a field is focused (a dropdown of options opened): its changes from then on,
   * until another field is focused, are one undo step.
   */
  onBeginEdit: () => void;
  /** `unit`: a number typed with its unit gives the attribute that unit (#570). */
  onAttributeValueChange: (nodeId: string, attributeId: string, value: string, unit?: string) => void;
  /** Gives the attribute of this column to every element it is offered to. */
  onAddColumnToAll: (name: string) => void;
  filteredNodeTableRows: NodeTableRow[];
  /** Those of them the filter finds: the others only stay because something was typed in them. */
  matchingNodeTableRows: NodeTableRow[];
  unmatchedNodes: ReadonlySet<string>;
  /** Called with the row's id when something is typed in one of its fields (not chosen from a list). */
  onTypeInNode: (id: string) => void;
  nodeTableFilter: string;
  onNodeTableFilterChange: (value: string) => void;
  edgeTableRows: EdgeTableRow[];
  filteredEdgeTableRows: EdgeTableRow[];
  unmatchedEdges: ReadonlySet<string>;
  onTypeInEdge: (id: string) => void;
  edgeTableFilter: string;
  onEdgeTableFilterChange: (value: string) => void;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  instanceNodeTypeOptions: Array<{ value: string; label: string }>;
  metamodelNodeTypeOptions: Array<{ value: string; label: string }>;
  /** The types a new row can have; none in a model without a metamodel. */
  newRowTypes: Array<{ value: string; label: string }>;
  /** Adds an element of that type (undefined: of none) and gives its id. */
  onAddRow: (type: string | undefined) => string;
  /** Asks for rows from a spreadsheet, which become elements (#489). */
  onPasteRows?: (type: string | undefined) => void;
  /** Leads from a metamodel to a new model of it. */
  onNewModel: () => void;
  onSelectNode: (id: string) => void;
  onSelectEdge: (id: string) => void;
  onOpenNodePanel: (id: string) => void;
  onOpenEdgePanel: (id: string) => void;
  onInlineNodeFieldChange: (
    id: string,
    field: "name" | "type" | "description",
    value: string,
  ) => void;
  onInlineEdgeFieldChange: (
    id: string,
    field: "name" | "type" | "description",
    value: string,
  ) => void;
}

/** Typing in any text field of a row; choosing from a list is one complete change, not typing. */
const onRowTyping = (typed: () => void) => (event: React.FormEvent) => {
  if (event.target instanceof HTMLInputElement) typed();
};

/** A row that only stays because something was typed in it: pale, but not while the cursor is in it. */
const UNMATCHED_ROW = "opacity-60 focus-within:opacity-100";
const UnmatchedNote = () => (
  <p className="pl-[52px] text-xs font-normal text-muted-foreground" data-testid="table-row-unmatched">
    Does not match the filter
  </p>
);

/** The row's attribute in the column of that name. */
const attributeInColumn = (row: NodeTableRow, name: string) => named(row.attributes, name);
const named = (attributes: NodeAttribute[], name: string) =>
  attributes.find((attr) => attr.name.trim().toLowerCase() === name.toLowerCase());

/** One attribute value in the elements table, editable in place where that makes sense. */
function AttributeCell({
  attribute,
  disabled,
  onBegin,
  onChange,
  offered,
  lacks,
}: {
  attribute: NodeAttribute | undefined;
  disabled: boolean;
  onBegin: () => void;
  onChange: (attributeId: string, value: string, unit?: string) => void;
  /** The element does not have the attribute yet, and a value typed here adds it. */
  offered: boolean;
  /** Why there is nothing to fill in where the attribute is not there. */
  lacks: string;
}) {
  // The element does not have this attribute.
  if (!attribute) {
    return (
      <TableCell className="text-muted-foreground/50" title={lacks}>
        –
      </TableCell>
    );
  }
  const unit =
    attribute.type === "number" || isCalculatedAttribute(attribute) ? attribute.unit?.trim() : "";
  const stop = (event: React.SyntheticEvent) => event.stopPropagation();
  const fieldClass =
    "h-8 border-transparent bg-transparent px-2 shadow-none focus-visible:border-slate-300 focus-visible:ring-1 focus-visible:ring-slate-300";
  let field: React.ReactNode;
  if (isPerEntry(attribute)) {
    // Its list is not there any more; with it, the attribute has a column for each entry (useCanvasTableRows).
    field = (
      <span className="px-2 text-sm text-muted-foreground" title="It has values for a list that is not there any more">
        –
      </span>
    );
  } else if (isCalculatedAttribute(attribute)) {
    // Calculated from other attributes, or from related elements: shown, not edited.
    field = (
      <span
        className="px-2 text-sm"
        title={attribute.type === "check" ? "Whether the elements that satisfy it keep its check" : attribute.type === "stock" ? "A stock, calculated in its balance space" : attribute.type === "related" ? "Calculated over related elements" : "Calculated by a formula"}
      >
        {attribute.value || "–"}
      </span>
    );
  } else if (attribute.type === "table") {
    // A table is edited in the element's attribute editor (#222).
    field = (
      <span className="px-2 text-sm text-muted-foreground" title="A table: edit it in the element's attributes">
        {describeLookupTable(String(attribute.value ?? ""))}
      </span>
    );
  } else if (attribute.type === "multiselect") {
    field = (
      <MultiselectValue
        options={attribute.options ?? []}
        value={attribute.value}
        disabled={disabled}
        onOpen={onBegin}
        onChange={(value) => onChange(attribute.id, value)}
        ariaLabel={attribute.name}
        className="border-transparent bg-transparent shadow-none"
      />
    );
  } else if (attribute.type === "boolean" || attribute.type === "list") {
    const options = attribute.type === "boolean" ? ["true", "false"] : (attribute.options ?? []);
    const stored = attribute.value == null ? "" : String(attribute.value);
    field = (
      <select
        value={attribute.value}
        disabled={disabled}
        onFocus={onBegin}
        onClick={stop}
        onKeyDown={stop}
        onChange={(event) => onChange(attribute.id, event.target.value)}
        className={cn(fieldClass, "rounded-md text-sm")}
        aria-label={attribute.name}
      >
        {/* The value as stored, even when it is none or not an option, rather than the first option (#150). */}
        {stored === "" ? <option value="">–</option> : null}
        {stored !== "" && !options.includes(stored) ? <option value={stored}>{stored} (not an option)</option> : null}
        {options.map((option) => (
          <option key={option} value={option}>
            {attribute.type === "boolean" ? (option === "true" ? "Yes" : "No") : option}
          </option>
        ))}
      </select>
    );
  } else if (attribute.type === "date") {
    field = (
      <DateInput
        value={attribute.value}
        disabled={disabled}
        onFocus={onBegin}
        onClick={stop}
        onKeyDown={stop}
        onChange={(event) => onChange(attribute.id, event.target.value)}
        className={cn(fieldClass, "min-w-[120px]")}
        aria-label={attribute.name}
      />
    );
  } else if (attribute.type === "number") {
    field = (
      <NumberInput
        value={attribute.value}
        disabled={disabled}
        onFocus={onBegin}
        onClick={stop}
        onKeyDown={stop}
        onValueChange={(value) => onChange(attribute.id, value)}
        unit={attribute.unit}
        // The entries of a list share one unit.
        onQuantityChange={(attribute as GraphAttribute).of ? undefined : (value, given) => onChange(attribute.id, value, given)}
        className={cn(fieldClass, "w-24")}
        aria-label={attribute.name}
      />
    );
  } else {
    field = (
      <Input
        type="text"
        value={attribute.value}
        disabled={disabled}
        onFocus={onBegin}
        onClick={stop}
        onKeyDown={stop}
        onChange={(event) => onChange(attribute.id, event.target.value)}
        className={cn(fieldClass, "min-w-[120px]")}
        aria-label={attribute.name}
      />
    );
  }
  // A value the attribute cannot hold (an option that does not exist, an impossible date): shown as it is stored.
  const invalid = invalidAttributeValue(attribute);
  // A Number's range, and whether its value lies outside it.
  // Its unit stands beside the value; only a range in another unit names its own (#621).
  const range = canHaveRange(attribute.type) ? rangeText(rangeForUnit(cleanRange(attribute.range), unit)) : "";
  const outOfRange = range ? rangeProblem(attribute) : null;
  return (
    <TableCell
      data-testid={`table-attribute-${attribute.name}`}
      title={offered ? `This element does not have "${attribute.name}" yet. A value here adds it; the button in the heading adds it to all.` : undefined}
    >
      <div className="flex items-center gap-1">
        {field}
        {unit ? <span className="whitespace-nowrap text-xs text-muted-foreground">{unit}</span> : null}
        {range ? (
          <span
            className={cn("whitespace-nowrap text-xs", outOfRange ? "text-amber-700" : "text-muted-foreground")}
            title={outOfRange ? `"${attribute.name}": ${outOfRange}.` : `Range: ${rangeText(attribute.range, unit)}`}
            data-testid={`table-range-${attribute.name}`}
          >
            {outOfRange ? "⚠ " : ""}({range})
          </span>
        ) : null}
        {invalid ? (
          <span
            className="whitespace-nowrap text-xs text-destructive"
            title={`"${attribute.name}" ${invalid}.`}
            data-testid={`table-invalid-value-${attribute.name}`}
          >
            ⚠{" "}
            {attribute.type === "date"
              ? `"${String(attribute.value).trim()}" is not a date`
              : attribute.type === "multiselect"
                ? `${parseMultiselectValue(attribute.value)
                    .filter((option) => !(attribute.options ?? []).includes(option))
                    .map((option) => `"${option}"`)
                    .join(", ")} not an option`
                : "not an option"}
          </span>
        ) : null}
      </div>
    </TableCell>
  );
}

/**
 * Enter and Space on a row select it. Only on the row itself: a key pressed on a button in it
 * comes by here too, and preventing its default would stop the button from being pressed.
 */
const onRowKey = (select: () => void) => (event: React.KeyboardEvent) => {
  if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  select();
};

/**
 * Enter goes to the same column of the next row, as in a spreadsheet, and Shift+Enter to the one before (#489).
 * Rows that have no field there are passed by. After the last row comes the button that adds one,
 * so that Enter alone never makes an element.
 */
const onCellEnter = (event: React.KeyboardEvent<HTMLElement>) => {
  if (event.key !== "Enter" || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  if (!(event.target instanceof HTMLInputElement)) return;
  const cell = event.target.closest("td");
  const row = cell?.closest("tr");
  if (!cell || !row) return;
  // Without this the key would press the button that gets the focus.
  event.preventDefault();
  const { rows } = row.parentElement as HTMLTableSectionElement;
  const step = event.shiftKey ? -1 : 1;
  for (let index = row.sectionRowIndex + step; index >= 0 && index < rows.length; index += step) {
    const field = rows[index].cells[cell.cellIndex]?.querySelector<HTMLInputElement>("input:not(:disabled)");
    if (!field) continue;
    field.focus();
    field.select();
    return;
  }
  if (!event.shiftKey) event.currentTarget.querySelector<HTMLButtonElement>("[data-add-row]")?.focus();
};

/** Under the elements: the type of a new one, and the button that adds it. */
function AddRow({
  noun,
  rows,
  types,
  onAdd,
  onPaste,
}: {
  /** What a row is: a type in a metamodel, an element in a model. */
  noun: string;
  rows: NodeTableRow[];
  types: Array<{ value: string; label: string }>;
  onAdd: (type: string | undefined) => void;
  /** Asks for rows from a spreadsheet; only a model's elements come that way. */
  onPaste?: (type: string | undefined) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  // Until one is picked: the type of the last row that has one of these, so that a list goes on as it began.
  const known = (value: string | null | undefined) => types.find((type) => type.value === value)?.value;
  const typeOf = (row: NodeTableRow) => known(row.typeId) ?? known(row.type);
  const type = known(picked) ?? [...rows].reverse().map(typeOf).find((value) => value !== undefined) ?? types[0]?.value;
  return (
    <div className="flex items-center gap-2 border-t border-slate-200 px-3 py-2">
      <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5" data-add-row data-testid="button-table-add-element" onClick={() => onAdd(type)}>
        <PlusIcon className="h-4 w-4" /> Add {noun}
      </Button>
      {types.length > 0 ? (
        <select
          value={type}
          onChange={(event) => setPicked(event.target.value)}
          aria-label={noun === "type" ? "Kind of the new type" : "Type of the new element"}
          className="h-8 max-w-[260px] rounded-md border border-input bg-background px-2 text-sm"
          data-testid="select-table-add-type"
        >
          {types.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : null}
      {onPaste ? (
        <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => onPaste(type)} data-testid="button-table-paste-rows">
          Paste rows from a spreadsheet…
        </Button>
      ) : null}
    </div>
  );
}

type ElementRowProps = Pick<
  CanvasTableModeProps,
  | "projectType"
  | "attributeColumns"
  | "onBeginEdit"
  | "onAttributeValueChange"
  | "onTypeInNode"
  | "onSelectNode"
  | "onOpenNodePanel"
  | "onInlineNodeFieldChange"
> & {
  row: NodeTableRow;
  isSelected: boolean;
  /** The filter does not find the row: it stays only because something was typed in it. */
  unmatched: boolean;
  showTags: boolean;
  nodeTypeOptions: Array<{ value: string; label: string }>;
};

/**
 * One element's row. Memoised: typing in one cell re-renders that row, not the whole table
 * (every row has a type dropdown, and re-rendering all of them cost about 0.5 s per key with
 * 300 elements). Rows are rebuilt for every edit, so props are compared by what they hold.
 */
const ElementRow = memo(function ElementRow({
  row,
  isSelected,
  unmatched,
  showTags,
  projectType,
  nodeTypeOptions,
  attributeColumns,
  onBeginEdit,
  onAttributeValueChange,
  onTypeInNode,
  onSelectNode,
  onOpenNodePanel,
  onInlineNodeFieldChange,
}: ElementRowProps) {
  const isReadOnly = row.isReadOnly;
  const nodeTypeValue =
    projectType === "instance"
      ? row.typeId || "untyped"
      : row.type || "Object";
  return (
    <TableRow
      data-state={isSelected ? "selected" : undefined}
      data-testid="table-element-row"
      data-element-name={row.name}
      data-element-id={row.id}
      className={cn(
        "cursor-pointer",
        isSelected && "bg-sky-50 hover:bg-sky-50",
        unmatched && UNMATCHED_ROW,
      )}
      onClick={() => onSelectNode(row.id)}
      onKeyDown={onRowKey(() => onSelectNode(row.id))}
      tabIndex={0}
      onInput={onRowTyping(() => onTypeInNode(row.id))}
    >
      <TableCell className="font-medium">
        <div className="flex items-center gap-3">
          <div
            className="flex h-8 w-8 items-center justify-center rounded-md border"
            style={{
              color: row.color ? elementInk(row.color) : "hsl(var(--muted-foreground))",
              backgroundColor: row.color ? elementTint(row.color) : "hsl(var(--muted))",
              borderColor: row.color ? withAlpha(row.color, 0.24) : "hsl(var(--border))",
            }}
          >
            <ElementIcon name={row.icon} className="h-4 w-4" />
          </div>
          <Input
            value={row.name}
            onFocus={onBeginEdit}
            disabled={isReadOnly}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
            onChange={(event) =>
              onInlineNodeFieldChange(
                row.id,
                "name",
                event.target.value,
              )
            }
            className="h-8 border-transparent bg-transparent px-2 shadow-none focus-visible:border-slate-300 focus-visible:ring-1 focus-visible:ring-slate-300"
          />
        </div>
        {unmatched ? <UnmatchedNote /> : null}
      </TableCell>
      <TableCell>
        <Select
          value={nodeTypeValue}
          disabled={isReadOnly}
          onValueChange={(value) =>
            onInlineNodeFieldChange(row.id, "type", value)
          }
        >
          <SelectTrigger
            className="h-8 min-w-[120px] border-transparent bg-transparent px-2 shadow-none focus:ring-1 focus:ring-slate-300"
            onClick={(event) => event.stopPropagation()}
          >
            <SelectValue placeholder={projectType === "instance" ? "Type" : "Kind"} />
          </SelectTrigger>
          <SelectContent>
            {projectType === "instance" && (
              <SelectItem value="untyped">
                No type
              </SelectItem>
            )}
            {nodeTypeOptions.map((option) => (
              <SelectItem
                key={option.value}
                value={option.value}
              >
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell className="max-w-[380px]">
        <Input
          value={row.description}
          onFocus={onBeginEdit}
          disabled={isReadOnly}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onChange={(event) =>
            onInlineNodeFieldChange(
              row.id,
              "description",
              event.target.value,
            )
          }
          className="h-8 border-transparent bg-transparent px-2 shadow-none focus-visible:border-slate-300 focus-visible:ring-1 focus-visible:ring-slate-300"
        />
      </TableCell>
      {showTags ? (
        <TableCell data-testid="table-tags">
          <div className="flex flex-wrap gap-1">
            {row.tags.map((tag) => (
              <span
                key={tag.label}
                className="whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium"
                style={tag.color ? { borderColor: tag.color, color: tag.color } : undefined}
              >
                {tag.label}
              </span>
            ))}
          </div>
        </TableCell>
      ) : null}
      {attributeColumns.map((name) => (
        <AttributeCell
          key={name}
          attribute={attributeInColumn(row, name) ?? named(row.offered, name)}
          disabled={isReadOnly}
          onBegin={onBeginEdit}
          onChange={(attributeId, value, unit) => onAttributeValueChange(row.id, attributeId, value, unit)}
          offered={!attributeInColumn(row, name) && !!named(row.offered, name)}
          lacks={
            projectType === "metamodel"
              ? `The type ${row.name || "in this row"} has no "${name}". Every type has attributes of its own: Edit adds one.`
              : `${row.name || "This element"} has no "${name}", and neither has its type. Edit adds it to this element.`
          }
        />
      ))}
      <TableCell className="text-right">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 px-2"
          disabled={isReadOnly}
          onClick={(event) => {
            event.stopPropagation();
            onOpenNodePanel(row.id);
          }}
        >
          {isReadOnly ? "Read only" : "Edit"}
        </Button>
      </TableCell>
    </TableRow>
  );
}, sameTableRowProps);

type RelationshipRowProps = Pick<
  CanvasTableModeProps,
  "onBeginEdit" | "onTypeInEdge" | "onSelectEdge" | "onOpenEdgePanel" | "onInlineEdgeFieldChange"
> & {
  row: EdgeTableRow;
  isSelected: boolean;
  /** The filter does not find the row: it stays only because something was typed in it. */
  unmatched: boolean;
};

/** One relationship's row, memoised like {@link ElementRow}. */
const RelationshipRow = memo(function RelationshipRow({
  row,
  isSelected,
  unmatched,
  onBeginEdit,
  onTypeInEdge,
  onSelectEdge,
  onOpenEdgePanel,
  onInlineEdgeFieldChange,
}: RelationshipRowProps) {
  const EdgeIcon =
    row.type === "aggregation"
      ? DiamondIcon
      : row.type === "composition"
        ? BoxesIcon
        : row.type === "generalization" ||
            row.type === "realization"
          ? GitBranchPlusIcon
          : row.type === "dependency"
            ? ArrowDownRightIcon
            : row.type === "equivalence"
              ? EqualIcon
        : Link2Icon;
  return (
    <TableRow
      data-state={isSelected ? "selected" : undefined}
      className={cn(
        "cursor-pointer",
        isSelected && "bg-sky-50 hover:bg-sky-50",
        unmatched && UNMATCHED_ROW,
      )}
      onClick={() => onSelectEdge(row.id)}
      onKeyDown={onRowKey(() => onSelectEdge(row.id))}
      tabIndex={0}
      onInput={onRowTyping(() => onTypeInEdge(row.id))}
    >
      <TableCell className="font-medium">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-600">
            <EdgeIcon className="h-4 w-4" />
          </div>
          <Input
            value={row.name}
            placeholder="No label"
            aria-label="Label"
            onFocus={onBeginEdit}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
            onChange={(event) =>
              onInlineEdgeFieldChange(
                row.id,
                "name",
                event.target.value,
              )
            }
            className="h-8 border-transparent bg-transparent px-2 shadow-none focus-visible:border-slate-300 focus-visible:ring-1 focus-visible:ring-slate-300"
          />
        </div>
        {unmatched ? <UnmatchedNote /> : null}
      </TableCell>
      <TableCell className="whitespace-nowrap text-sm">{row.sourceName}</TableCell>
      <TableCell>
        {row.kindFixed ? (
          <span className="px-2 text-sm" data-testid="relationship-kind-fixed">
            {magicRelationTypeCatalog.find((relation) => relation.id === row.type)?.label ?? row.type}
          </span>
        ) : (
        <Select
          value={row.type || "association"}
          onValueChange={(value) =>
            onInlineEdgeFieldChange(row.id, "type", value)
          }
        >
          <SelectTrigger
            className="h-8 min-w-[120px] border-transparent bg-transparent px-2 shadow-none focus:ring-1 focus:ring-slate-300"
            onClick={(event) => event.stopPropagation()}
          >
            <SelectValue placeholder="Kind" />
          </SelectTrigger>
          <SelectContent>
            {magicRelationTypeCatalog.map((relation) => (
              <SelectItem key={relation.id} value={relation.id}>
                {relation.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap text-sm">{row.targetName}</TableCell>
      <TableCell className="max-w-[380px]">
        <Input
          value={row.description}
          onFocus={onBeginEdit}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onChange={(event) =>
            onInlineEdgeFieldChange(
              row.id,
              "description",
              event.target.value,
            )
          }
          className="h-8 border-transparent bg-transparent px-2 shadow-none focus-visible:border-slate-300 focus-visible:ring-1 focus-visible:ring-slate-300"
        />
      </TableCell>
      <TableCell className="text-right">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 px-2"
          onClick={(event) => {
            event.stopPropagation();
            onOpenEdgePanel(row.id);
          }}
        >
          Edit
        </Button>
      </TableCell>
    </TableRow>
  );
}, sameTableRowProps);

/** A column's heading: a click sorts by it, a second one the other way round, a third as before. */
function SortableHead({
  column,
  label,
  sort,
  onSort,
  className,
  testId,
  action,
}: {
  column: string;
  label: string;
  sort: TableSort | null;
  onSort: (column: string) => void;
  className?: string;
  testId?: string;
  /** Under the label, such as a button that fills the column. */
  action?: React.ReactNode;
}) {
  const sorted = sort?.column === column ? (sort.descending ? "descending" : "ascending") : undefined;
  return (
    <TableHead className={className} aria-sort={sorted} data-testid={testId}>
      <button
        type="button"
        className="group -mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 font-medium hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        onClick={() => onSort(column)}
        title={sorted === "ascending" ? "Sort descending" : sorted === "descending" ? "Back to the usual order" : "Sort ascending"}
      >
        {label}
        {sorted === "descending" ? (
          <ArrowDownIcon className="h-3.5 w-3.5" aria-hidden />
        ) : (
          <ArrowUpIcon className={cn("h-3.5 w-3.5", !sorted && "opacity-0 group-hover:opacity-40")} aria-hidden />
        )}
      </button>
      {action}
    </TableHead>
  );
}

/** Under the elements: the sum of each number column over the rows shown, so that the filter gives partial sums (#642). */
function TotalsRow({ rows, leavesOut, columns, before }: { rows: NodeTableRow[]; /** Whether rows are shown that are not among these. */ leavesOut: boolean; columns: string[]; /** How many columns stand before the attributes, the name's included. */ before: number }) {
  const totals = useMemo(() => columns.map((name) => ({ name, total: columnTotal(rows, name) })), [columns, rows]);
  if (totals.every(({ total }) => !total)) return null;
  return (
    <TableFooter>
      <TableRow className="hover:bg-transparent" data-testid="table-totals">
        <TableCell colSpan={before} className="text-muted-foreground" title="Each row counts once. A rule reads a total from an element for the whole: a Related Formula such as sum([cost] of “consists of”).">
          Sum of the {rows.length} rows {leavesOut ? "that match the filter" : "shown"}
        </TableCell>
        {totals.map(({ name, total }) => (
          <TableCell key={name} className="px-6 align-top" data-testid={`table-total-${name}`}>
            {!total ? null : total.sum === null ? (
              <span className="text-xs font-normal text-muted-foreground">
                No sum: {total.units.map((unit) => unit || "no unit").join(" and ")} do not add up
              </span>
            ) : (
              <>
                <span className="whitespace-nowrap">
                  {total.sum}
                  {total.unit ? ` ${total.unit}` : ""}
                </span>
                {totalNotes(total).map((note) => (
                  <span key={note} className="block text-xs font-normal text-muted-foreground">
                    {note}
                  </span>
                ))}
              </>
            )}
          </TableCell>
        ))}
        <TableCell />
      </TableRow>
    </TableFooter>
  );
}

const ATTRIBUTE_COLUMN = "attribute:";

/** What a row of the elements table is sorted by in a column. */
function elementSortKey(row: NodeTableRow, column: string): number | string {
  if (column === "type" || column === "description" || column === "name") return row[column].trim();
  if (column === "tags") return row.tags.map((tag) => tag.label).join(", ");
  const name = column.slice(ATTRIBUTE_COLUMN.length);
  return sortKeyOf(attributeInColumn(row, name));
}

const RELATIONSHIP_COLUMNS = { name: "name", source: "sourceName", type: "type", target: "targetName", description: "description" } as const;
const relationshipSortKey = (row: EdgeTableRow, column: string) => row[RELATIONSHIP_COLUMNS[column as keyof typeof RELATIONSHIP_COLUMNS]].trim();

export function CanvasTableMode({
  projectType,
  displayMode,
  onDisplayModeChange,
  onOpenHelp,
  elsewhere,
  nodeTableRows,
  foldedInterfaces,
  withFolded,
  onWithFoldedChange,
  attributeColumns,
  offeredCounts,
  onBeginEdit,
  onAttributeValueChange,
  onAddColumnToAll,
  filteredNodeTableRows,
  matchingNodeTableRows,
  unmatchedNodes,
  onTypeInNode,
  nodeTableFilter,
  onNodeTableFilterChange,
  edgeTableRows,
  filteredEdgeTableRows,
  unmatchedEdges,
  onTypeInEdge,
  edgeTableFilter,
  onEdgeTableFilterChange,
  selectedNodeId,
  selectedEdgeId,
  instanceNodeTypeOptions,
  metamodelNodeTypeOptions,
  newRowTypes,
  onAddRow,
  onPasteRows,
  onNewModel,
  onSelectNode,
  onSelectEdge,
  onOpenNodePanel,
  onOpenEdgePanel,
  onInlineNodeFieldChange,
  onInlineEdgeFieldChange,
}: CanvasTableModeProps) {
  // What a metamodel's table lists are types, not the things themselves (#608).
  const isMetamodel = projectType === "metamodel";
  const noun = isMetamodel ? "type" : "element";
  // A column for tags appears as soon as a rule tags something in this diagram.
  const showTags = nodeTableRows.some((row) => row.tags.length > 0);
  const elements = useSortedRows(filteredNodeTableRows, elementSortKey);
  const relationships = useSortedRows(filteredEdgeTableRows, relationshipSortKey);
  const elementHead = { sort: elements.sort, onSort: elements.toggleSort };
  const relationshipHead = { sort: relationships.sort, onSort: relationships.toggleSort };
  // A new row's name is ready to be typed over as soon as the row is there.
  const elementsTable = useRef<HTMLDivElement | null>(null);
  const added = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!added.current) return;
    const field = elementsTable.current?.querySelector<HTMLInputElement>(`[data-element-id="${CSS.escape(added.current)}"] input`);
    if (!field) return;
    added.current = null;
    field.focus();
    field.select();
  });
  const addRow = (type: string | undefined) => {
    const id = onAddRow(type);
    added.current = id;
    // It is shown whatever the filter says, like a row that is typed in.
    onTypeInNode(id);
  };
  return (
    <div className="h-full w-full overflow-y-auto p-4 md:p-6" data-testid="canvas-table-mode">
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="outline"
            size="sm"
            aria-label="Diagram"
            aria-pressed={displayMode === "graph"}
            data-testid="button-toolbar-graph"
            className={cn(
              "h-9 gap-1.5 px-2.5 text-xs",
              displayMode === "graph" &&
                "border-primary bg-primary/10 text-primary",
            )}
            onClick={() => onDisplayModeChange("graph")}
          >
            <Share2Icon className="h-4 w-4" />
            Diagram
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-label="Table"
            aria-pressed={displayMode === "table"}
            data-testid="button-toolbar-table"
            className={cn(
              "h-9 gap-1.5 px-2.5 text-xs",
              displayMode === "table" &&
                "border-primary bg-primary/10 text-primary",
            )}
            onClick={() => onDisplayModeChange("table")}
          >
            <TablePropertiesIcon className="h-4 w-4" />
            Table
          </Button>
          <Button variant="outline" size="icon" className="h-9 w-9" title="Help and shortcuts" aria-label="Help and shortcuts" onClick={onOpenHelp} data-testid="button-toolbar-help">
            <CircleHelpIcon className="h-4 w-4" />
          </Button>
        </div>
        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">{isMetamodel ? "Types" : "Elements"}</CardTitle>
            {isMetamodel ? (
              <p className="text-sm text-muted-foreground" data-testid="table-types-hint">
                Kinds of things, such as Instrument, with the attributes each has. The things themselves, such as the grand piano in
                room 3, go into a model.{" "}
                <button type="button" className="text-primary hover:underline" onClick={onNewModel} data-testid="button-table-new-model">
                  New model from this metamodel
                </button>
              </p>
            ) : null}
            <CardDescription>
              {matchingNodeTableRows.length} of {nodeTableRows.length} {noun}
              {nodeTableRows.length === 1 ? "" : "s"}
              {elsewhere ? ` in this diagram, ${elsewhere}` : ""}
              {attributeColumns.length > 0
                ? isMetamodel
                  ? ". The values are what a new element of the type starts with; they can be edited in place."
                  : ". Attribute values can be edited in place."
                : ""}
              {nodeTableRows.length > 0 ? `${attributeColumns.length > 0 ? "" : "."} Enter goes to the next row.` : ""}
              {foldedInterfaces > 0 ? (
                <>
                  {" "}
                  {withFolded ? "" : `${foldedInterfaces} ${foldedInterfaces === 1 ? "interface is" : "interfaces are"} folded into ${foldedInterfaces === 1 ? "its element" : "their elements"}. `}
                  <button type="button" className="text-primary hover:underline" onClick={() => onWithFoldedChange(!withFolded)} data-testid="button-table-interfaces">
                    {withFolded ? "Leave out folded interfaces" : foldedInterfaces === 1 ? "Show it" : "Show them"}
                  </button>
                </>
              ) : null}
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="mb-3">
              <Input
                value={nodeTableFilter}
                onChange={(event) => onNodeTableFilterChange(event.target.value)}
                placeholder={`Filter by name, ${isMetamodel ? "kind" : "type"}, tag, description or attribute value`}
                data-testid="input-node-table-filter"
              />
            </div>
            <div ref={elementsTable} className="rounded-lg border border-slate-200 bg-card" onKeyDownCapture={onCellEnter}>
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50">
                    <SortableHead column="name" label="Name" className="min-w-[220px]" {...elementHead} />
                    <SortableHead column="type" label={isMetamodel ? "Kind" : "Type"} {...elementHead} />
                    <SortableHead column="description" label="Description" className="min-w-[160px]" {...elementHead} />
                    {showTags ? <SortableHead column="tags" label="Tags" className="min-w-[120px]" testId="table-tags-column" {...elementHead} /> : null}
                    {attributeColumns.map((name) => {
                      const lacking = offeredCounts.get(name.toLowerCase()) ?? 0;
                      return (
                      <SortableHead
                        key={name}
                        column={`${ATTRIBUTE_COLUMN}${name}`}
                        label={name}
                        className="min-w-[120px] whitespace-nowrap"
                        testId={`table-attribute-column-${name}`}
                        action={
                          lacking > 0 ? (
                            <button
                              type="button"
                              className="block text-xs font-normal text-primary hover:underline"
                              title={`${lacking === 1 ? "1 element does" : `${lacking} elements do`} not have "${name}" yet, though ${lacking === 1 ? "its" : "their"} type or others of the kind have it`}
                              onClick={() => onAddColumnToAll(name)}
                              data-testid={`table-add-to-all-${name}`}
                            >
                              Add to {lacking}
                            </button>
                          ) : null
                        }
                        {...elementHead}
                      />
                      );
                    })}
                    <TableHead className="w-[90px] text-right">
                      Edit
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredNodeTableRows.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={4 + (showTags ? 1 : 0) + attributeColumns.length}
                        className="text-center text-muted-foreground"
                      >
                        {nodeTableRows.length === 0
                          ? `No ${noun}s in this diagram.`
                          : `No ${noun}s match the filter.`}
                      </TableCell>
                    </TableRow>
                  ) : (
                    elements.rows.map((row) => (
                      <ElementRow
                        key={row.id}
                        row={row}
                        isSelected={selectedNodeId === row.id}
                        unmatched={unmatchedNodes.has(row.id)}
                        showTags={showTags}
                        projectType={projectType}
                        nodeTypeOptions={projectType === "instance" ? instanceNodeTypeOptions : metamodelNodeTypeOptions}
                        attributeColumns={attributeColumns}
                        onBeginEdit={onBeginEdit}
                        onAttributeValueChange={onAttributeValueChange}
                        onTypeInNode={onTypeInNode}
                        onSelectNode={onSelectNode}
                        onOpenNodePanel={onOpenNodePanel}
                        onInlineNodeFieldChange={onInlineNodeFieldChange}
                      />
                    ))
                  )}
                </TableBody>
                {isMetamodel ? null : <TotalsRow rows={matchingNodeTableRows} leavesOut={unmatchedNodes.size > 0} columns={attributeColumns} before={showTags ? 4 : 3} />}
              </Table>
              <AddRow noun={noun} rows={elements.rows} types={newRowTypes} onAdd={addRow} onPaste={onPasteRows} />
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Relationships</CardTitle>
            <CardDescription>
              {filteredEdgeTableRows.length - unmatchedEdges.size} of {edgeTableRows.length} relationship
              {edgeTableRows.length === 1 ? "" : "s"}
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="mb-3">
              <Input
                value={edgeTableFilter}
                onChange={(event) => onEdgeTableFilterChange(event.target.value)}
                placeholder="Filter by label, kind, description or connected element"
                data-testid="input-edge-table-filter"
              />
            </div>
            <div className="rounded-lg border border-slate-200 bg-card" onKeyDownCapture={onCellEnter}>
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50">
                    <SortableHead column="name" label="Label" className="min-w-[180px]" {...relationshipHead} />
                    <SortableHead column="source" label="From" {...relationshipHead} />
                    <SortableHead column="type" label="Kind" {...relationshipHead} />
                    <SortableHead column="target" label="To" {...relationshipHead} />
                    <SortableHead column="description" label="Description" className="min-w-[160px]" {...relationshipHead} />
                    <TableHead className="w-[90px] text-right">
                      Edit
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredEdgeTableRows.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="text-center text-muted-foreground"
                      >
                        {edgeTableRows.length === 0
                          ? "No relationships in this diagram."
                          : "No relationships match the current filter."}
                      </TableCell>
                    </TableRow>
                  ) : (
                    relationships.rows.map((row) => (
                      <RelationshipRow
                        key={row.id}
                        row={row}
                        isSelected={selectedEdgeId === row.id}
                        unmatched={unmatchedEdges.has(row.id)}
                        onBeginEdit={onBeginEdit}
                        onTypeInEdge={onTypeInEdge}
                        onSelectEdge={onSelectEdge}
                        onOpenEdgePanel={onOpenEdgePanel}
                        onInlineEdgeFieldChange={onInlineEdgeFieldChange}
                      />
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** Table mode wired to the open diagram: rows, filters and selection come from the diagram store. */
export function ConnectedCanvasTableMode(
  props: Pick<
    CanvasTableModeProps,
    | "displayMode"
    | "onDisplayModeChange"
    | "instanceNodeTypeOptions"
    | "metamodelNodeTypeOptions"
    | "onInlineNodeFieldChange"
    | "onInlineEdgeFieldChange"
  > & { onAddElement: (options?: AddElementOptions) => string },
) {
  const { onAddElement } = props;
  const { projectId, viewId, projectType, metamodelSetup, availablePartDefNodes, parentMap, isPatternView } = useDiagramModel();
  const { instanceNodeTypeOptions } = props;
  // What can be placed: in a metamodel the kinds, in a model the types that are not abstract.
  const newRowTypes = useMemo(() => {
    if (projectType !== "instance") {
      const kinds = new Set(getConfiguredMagicNodeTypes(metamodelSetup));
      return magicNodeTypeCatalog.filter((kind) => kinds.has(kind.id)).map((kind) => ({ value: kind.label, label: kind.label }));
    }
    const abstract = new Set(availablePartDefNodes.filter((type) => type.data?.abstract === true).map((type) => type.id));
    return instanceNodeTypeOptions.filter((option) => !abstract.has(option.value));
  }, [availablePartDefNodes, instanceNodeTypeOptions, metamodelSetup, projectType]);
  const addRow = (type: string | undefined) => {
    if (projectType !== "instance") return onAddElement({ nodeType: magicNodeTypeCatalog.find((kind) => kind.label === type)?.id });
    return onAddElement(type ? { typeId: type, typeLabel: newRowTypes.find((option) => option.value === type)?.label } : undefined);
  };
  const nodeTableFilter = useDiagramStore((state) => state.nodeTableFilter);
  const edgeTableFilter = useDiagramStore((state) => state.edgeTableFilter);
  const setNodeTableFilter = useDiagramStore((state) => state.setNodeTableFilter);
  const setEdgeTableFilter = useDiagramStore((state) => state.setEdgeTableFilter);
  const selectedNodeId = useDiagramStore((state) => state.selectedNodeId);
  const selectedEdgeId = useDiagramStore((state) => state.selectedEdgeId);
  const { selectNode, selectEdge, openNodePanel, openEdgePanel } = useElementSelection();
  const [withFolded, setWithFolded] = useState(false);
  const rows = useCanvasTableRows({ nodeTableFilter, edgeTableFilter, withFolded });
  const setNodes = useDiagramStore((state) => state.setNodes);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  // Rows re-render only when their props change, so the handlers they get must keep their
  // identity. The inline-edit handlers passed in are new after every edit (they close over the
  // elements): rows call the latest one through a stable wrapper.
  const inlineHandlers = useRef({ node: props.onInlineNodeFieldChange, edge: props.onInlineEdgeFieldChange });
  useLayoutEffect(() => {
    inlineHandlers.current = { node: props.onInlineNodeFieldChange, edge: props.onInlineEdgeFieldChange };
  });
  // One undo step per edit, not per keystroke: the state before a field's first change since
  // it was focused. Focusing alone adds no step.
  const editStarted = useRef(false);
  const beginEdit = useCallback(() => {
    editStarted.current = false;
  }, []);
  const snapshotOnFirstChange = useCallback(() => {
    if (editStarted.current) return;
    editStarted.current = true;
    takeSnapshot();
  }, [takeSnapshot]);
  const onInlineNodeFieldChange = useCallback<CanvasTableModeProps["onInlineNodeFieldChange"]>(
    (id, field, value) => {
      // A new type is one choice: the handler takes its own undo step.
      if (field !== "type") snapshotOnFirstChange();
      inlineHandlers.current.node(id, field, value);
    },
    [snapshotOnFirstChange],
  );
  const onInlineEdgeFieldChange = useCallback<CanvasTableModeProps["onInlineEdgeFieldChange"]>(
    (id, field, value) => {
      if (field !== "type") snapshotOnFirstChange();
      inlineHandlers.current.edge(id, field, value);
    },
    [snapshotOnFirstChange],
  );
  const lists = useValueLists();
  const { offeredTo, addToAll } = useOfferedAttributes();
  const changeAttributeValue = useCallback((nodeId: string, attributeId: string, value: string, unit?: string) => {
    snapshotOnFirstChange();
    setNodes((current) =>
      current.map((node) => {
        if (node.id !== nodeId) return node;
        const own = node.data.attributes ?? [];
        // A value for an attribute the element does not have yet brings it from its type, or from the others like it.
        const added = offeredTo(node).filter((attribute) => unfoldAttributes([attribute] as GraphAttribute[], lists).some(({ id }) => id === attributeId));
        return {
          ...node,
          data: {
            ...node.data,
            // Formulas that use this value give a new result at once:
            // the table, rules and exports read the stored result.
            attributes: recalculateDerivedAttributes(
              withValue([...own, ...added], attributeId, value).map((attribute) => (unit !== undefined && attribute.id === attributeId ? inUnit(attribute, unit) : attribute)),
            ),
          },
        };
      }),
    );
  }, [lists, offeredTo, setNodes, snapshotOnFirstChange]);
  const setHelpDialogOpen = useDiagramStore((state) => state.setHelpDialogOpen);
  const { ruleGraph } = useRelatedCalculation();
  const { data: views } = useViews(projectId);
  const inModel = ruleGraph?.elements.length ?? 0;
  const otherDiagrams = (views ?? []).filter((view) => view.id !== viewId).length;
  const kinds = projectType === "metamodel" ? "metamodel" : "model";
  const elsewhere =
    inModel > rows.nodeTableRows.length + (withFolded ? 0 : rows.foldedInterfaces)
      ? `${inModel} in the ${kinds}`
      : otherDiagrams > 0 && !isPatternView
        ? `one of ${otherDiagrams + 1} in the ${kinds}`
        : "";
  const addColumnToAll = (name: string) =>
    addToAll((attribute) => named(unfoldAttributes([attribute] as GraphAttribute[], lists) as NodeAttribute[], name) !== undefined);
  const addRows = useAddRows();
  const { toast } = useToast();
  /** The type chosen beside the button, while rows are asked for. */
  const [pasting, setPasting] = useState<{ type: string | undefined } | null>(null);
  const attributesOf = useCallback(
    (type: string | undefined) => (type ? attributesForElementOfType(type, availablePartDefNodes, parentMap) : []),
    [availablePartDefNodes, parentMap],
  );
  const addPasted = (pasted: PastedElement[], type: string | undefined) => {
    const ids = addRows(pasted, type ? { typeId: type, typeLabel: newRowTypes.find((option) => option.value === type)?.label ?? "" } : undefined);
    // They are shown whatever the filter says.
    setNodeTableFilter("");
    setPasting(null);
    toast({ title: `${ids.length} ${ids.length === 1 ? "element" : "elements"} added`, description: "Undo takes them back." });
  };
  return (
    <>
    <CanvasTableMode
      {...props}
      {...rows}
      withFolded={withFolded}
      onWithFoldedChange={setWithFolded}
      projectType={projectType}
      newRowTypes={newRowTypes}
      onAddRow={addRow}
      onPasteRows={projectType === "instance" ? (type) => setPasting({ type }) : undefined}
      onOpenHelp={() => setHelpDialogOpen(true)}
      elsewhere={elsewhere}
      onNewModel={() => dispatchDiagramEvent("diagram-leave-request", { href: newModelHref(projectId) })}
      nodeTableFilter={nodeTableFilter}
      onNodeTableFilterChange={setNodeTableFilter}
      edgeTableFilter={edgeTableFilter}
      onEdgeTableFilterChange={setEdgeTableFilter}
      selectedNodeId={selectedNodeId}
      selectedEdgeId={selectedEdgeId}
      onInlineNodeFieldChange={onInlineNodeFieldChange}
      onInlineEdgeFieldChange={onInlineEdgeFieldChange}
      onBeginEdit={beginEdit}
      onAttributeValueChange={changeAttributeValue}
      onAddColumnToAll={addColumnToAll}
      onSelectNode={selectNode}
      onSelectEdge={selectEdge}
      onOpenNodePanel={openNodePanel}
      onOpenEdgePanel={openEdgePanel}
    />
    {pasting ? (
      <PasteRowsDialog
        onClose={() => setPasting(null)}
        types={newRowTypes}
        initialType={pasting.type}
        attributesOf={attributesOf}
        names={rows.nodeTableRows.map((row) => row.name)}
        onAdd={addPasted}
      />
    ) : null}
    </>
  );
}
