import type { NodeAttribute } from "../types";
import { MultiselectValue } from "../panels/node-attribute/MultiselectValue";
import { recalculateDerivedAttributes } from "../utils/attribute-formula";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useElementSelection } from "../state/useElementSelection";
import { useCanvasTableRows } from "./useCanvasTableRows";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ElementIcon } from "@/components/symbols/ElementIcon";
import { ArrowDownRight as ArrowDownRightIcon, Boxes as BoxesIcon, Diamond as DiamondIcon, Equal as EqualIcon, GitBranchPlus as GitBranchPlusIcon, Link2 as Link2Icon, Share2 as Share2Icon, TableProperties as TablePropertiesIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ProjectType } from "@shared/schema";
import { magicRelationTypeCatalog } from "@shared/metamodel-setup";
import { invalidAttributeValue, parseMultiselectValue } from "@shared/attribute-values";
import { elementInk, elementTint, withAlpha } from "@/lib/element-colors";
import { canHaveRange, rangeProblem, rangeText } from "@shared/attribute-range";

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
  /** The tags model rules give the element. */
  tags: Array<{ label: string; color?: string }>;
};

export type EdgeTableRow = {
  id: string;
  name: string;
  type: string;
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
  nodeTableRows: NodeTableRow[];
  /** Attribute names that get a column each. */
  attributeColumns: string[];
  /** Called when a cell is focused, before its first change (one undo step per edit). */
  onBeginAttributeEdit: () => void;
  onAttributeValueChange: (nodeId: string, attributeId: string, value: string) => void;
  filteredNodeTableRows: NodeTableRow[];
  nodeTableFilter: string;
  onNodeTableFilterChange: (value: string) => void;
  edgeTableRows: EdgeTableRow[];
  filteredEdgeTableRows: EdgeTableRow[];
  edgeTableFilter: string;
  onEdgeTableFilterChange: (value: string) => void;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  instanceNodeTypeOptions: Array<{ value: string; label: string }>;
  metamodelNodeTypeOptions: Array<{ value: string; label: string }>;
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

/** One attribute value in the elements table, editable in place where that makes sense. */
function AttributeCell({
  attribute,
  disabled,
  onBegin,
  onChange,
}: {
  attribute: NodeAttribute | undefined;
  disabled: boolean;
  onBegin: () => void;
  onChange: (attributeId: string, value: string) => void;
}) {
  // The element does not have this attribute.
  if (!attribute) return <TableCell className="text-muted-foreground/50">–</TableCell>;
  const unit =
    attribute.type === "number" || attribute.type === "derived" || attribute.type === "related" ? attribute.unit?.trim() : "";
  const stop = (event: React.SyntheticEvent) => event.stopPropagation();
  const fieldClass =
    "h-8 border-transparent bg-transparent px-2 shadow-none focus-visible:border-slate-300 focus-visible:ring-1 focus-visible:ring-slate-300";
  let field: React.ReactNode;
  if (attribute.type === "derived" || attribute.type === "related") {
    // Calculated from other attributes, or from related elements: shown, not edited.
    field = (
      <span
        className="px-2 text-sm"
        title={attribute.type === "related" ? "Calculated over related elements" : "Calculated by a formula"}
      >
        {attribute.value || "–"}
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
  } else {
    field = (
      <Input
        type={attribute.type === "number" ? "number" : attribute.type === "date" ? "date" : "text"}
        value={attribute.value}
        disabled={disabled}
        onFocus={onBegin}
        onClick={stop}
        onKeyDown={stop}
        onChange={(event) => onChange(attribute.id, event.target.value)}
        className={cn(fieldClass, attribute.type === "number" ? "w-24" : "min-w-[120px]")}
        aria-label={attribute.name}
      />
    );
  }
  // A value the attribute cannot hold (an option that does not exist, an impossible date): shown as it is stored.
  const invalid = invalidAttributeValue(attribute);
  // A Number's range, and whether its value lies outside it.
  const range = canHaveRange(attribute.type) ? rangeText(attribute.range) : "";
  const outOfRange = range ? rangeProblem(attribute) : null;
  return (
    <TableCell data-testid={`table-attribute-${attribute.name}`}>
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

export function CanvasTableMode({
  projectType,
  displayMode,
  onDisplayModeChange,
  nodeTableRows,
  attributeColumns,
  onBeginAttributeEdit,
  onAttributeValueChange,
  filteredNodeTableRows,
  nodeTableFilter,
  onNodeTableFilterChange,
  edgeTableRows,
  filteredEdgeTableRows,
  edgeTableFilter,
  onEdgeTableFilterChange,
  selectedNodeId,
  selectedEdgeId,
  instanceNodeTypeOptions,
  metamodelNodeTypeOptions,
  onSelectNode,
  onSelectEdge,
  onOpenNodePanel,
  onOpenEdgePanel,
  onInlineNodeFieldChange,
  onInlineEdgeFieldChange,
}: CanvasTableModeProps) {
  // A column for tags appears as soon as a rule tags something in this diagram.
  const showTags = nodeTableRows.some((row) => row.tags.length > 0);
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
        </div>
        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Elements</CardTitle>
            <CardDescription>
              {filteredNodeTableRows.length} of {nodeTableRows.length} element
              {nodeTableRows.length === 1 ? "" : "s"}
              {attributeColumns.length > 0 ? ". Attribute values can be edited in place." : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="mb-3">
              <Input
                value={nodeTableFilter}
                onChange={(event) => onNodeTableFilterChange(event.target.value)}
                placeholder="Filter by name, type, tag, description or attribute value"
                data-testid="input-node-table-filter"
              />
            </div>
            <div className="rounded-lg border border-slate-200 bg-card">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50">
                    <TableHead className="min-w-[220px]">Name</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="min-w-[160px]">Description</TableHead>
                    {showTags ? <TableHead className="min-w-[120px]" data-testid="table-tags-column">Tags</TableHead> : null}
                    {attributeColumns.map((name) => (
                      <TableHead key={name} className="min-w-[120px] whitespace-nowrap" data-testid={`table-attribute-column-${name}`}>
                        {name}
                      </TableHead>
                    ))}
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
                          ? "No elements in this diagram."
                          : "No elements match the filter."}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredNodeTableRows.map((row) => {
                      const isSelected = selectedNodeId === row.id;
                      const isReadOnly = row.isReadOnly;
                      const nodeTypeValue =
                        projectType === "instance"
                          ? row.typeId || "untyped"
                          : row.type || "Object";
                      const nodeTypeOptions =
                        projectType === "instance"
                          ? instanceNodeTypeOptions
                          : metamodelNodeTypeOptions;
                      return (
                        <TableRow
                          key={row.id}
                          data-state={isSelected ? "selected" : undefined}
                          data-testid="table-element-row"
                          data-element-name={row.name}
                          className={cn(
                            "cursor-pointer",
                            isSelected && "bg-sky-50 hover:bg-sky-50",
                          )}
                          onClick={() => onSelectNode(row.id)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              onSelectNode(row.id);
                            }
                          }}
                          tabIndex={0}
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
                                <SelectValue placeholder="Type" />
                              </SelectTrigger>
                              <SelectContent>
                                {projectType === "instance" && (
                                  <SelectItem value="untyped">
                                    Unmapped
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
                              attribute={row.attributes.find((attr) => attr.name.trim().toLowerCase() === name.toLowerCase())}
                              disabled={isReadOnly}
                              onBegin={onBeginAttributeEdit}
                              onChange={(attributeId, value) => onAttributeValueChange(row.id, attributeId, value)}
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
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Relationships</CardTitle>
            <CardDescription>
              {filteredEdgeTableRows.length} of {edgeTableRows.length} relationship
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
            <div className="rounded-lg border border-slate-200 bg-card">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50">
                    <TableHead className="min-w-[180px]">Label</TableHead>
                    <TableHead>From</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>To</TableHead>
                    <TableHead className="min-w-[160px]">Description</TableHead>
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
                          : "No edges match the current filter."}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredEdgeTableRows.map((row) => {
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
                      const isSelected = selectedEdgeId === row.id;
                      return (
                        <TableRow
                          key={row.id}
                          data-state={isSelected ? "selected" : undefined}
                          className={cn(
                            "cursor-pointer",
                            isSelected && "bg-sky-50 hover:bg-sky-50",
                          )}
                          onClick={() => onSelectEdge(row.id)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              onSelectEdge(row.id);
                            }
                          }}
                          tabIndex={0}
                        >
                          <TableCell className="font-medium">
                            <div className="flex items-center gap-3">
                              <div className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-600">
                                <EdgeIcon className="h-4 w-4" />
                              </div>
                              <Input
                                value={row.name}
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
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-sm">{row.sourceName}</TableCell>
                          <TableCell>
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
                                <SelectValue placeholder="Type" />
                              </SelectTrigger>
                              <SelectContent>
                                {magicRelationTypeCatalog.map((relation) => (
                                  <SelectItem key={relation.id} value={relation.id}>
                                    {relation.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-sm">{row.targetName}</TableCell>
                          <TableCell className="max-w-[380px]">
                            <Input
                              value={row.description}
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
                    })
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
  >,
) {
  const { projectType } = useDiagramModel();
  const nodeTableFilter = useDiagramStore((state) => state.nodeTableFilter);
  const edgeTableFilter = useDiagramStore((state) => state.edgeTableFilter);
  const setNodeTableFilter = useDiagramStore((state) => state.setNodeTableFilter);
  const setEdgeTableFilter = useDiagramStore((state) => state.setEdgeTableFilter);
  const selectedNodeId = useDiagramStore((state) => state.selectedNodeId);
  const selectedEdgeId = useDiagramStore((state) => state.selectedEdgeId);
  const { selectNode, selectEdge, openNodePanel, openEdgePanel } = useElementSelection();
  const rows = useCanvasTableRows({ nodeTableFilter, edgeTableFilter });
  const setNodes = useDiagramStore((state) => state.setNodes);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const changeAttributeValue = (nodeId: string, attributeId: string, value: string) =>
    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId
          ? {
              ...node,
              data: {
                ...node.data,
                // Formulas that use this value give a new result at once:
                // the table, rules and exports read the stored result.
                attributes: recalculateDerivedAttributes(
                  (node.data.attributes ?? []).map((attr) =>
                    attr.id === attributeId ? { ...attr, value } : attr,
                  ),
                ),
              },
            }
          : node,
      ),
    );
  return (
    <CanvasTableMode
      {...props}
      {...rows}
      projectType={projectType}
      nodeTableFilter={nodeTableFilter}
      onNodeTableFilterChange={setNodeTableFilter}
      edgeTableFilter={edgeTableFilter}
      onEdgeTableFilterChange={setEdgeTableFilter}
      selectedNodeId={selectedNodeId}
      selectedEdgeId={selectedEdgeId}
      onBeginAttributeEdit={() => takeSnapshot()}
      onAttributeValueChange={changeAttributeValue}
      onSelectNode={selectNode}
      onSelectEdge={selectEdge}
      onOpenNodePanel={openNodePanel}
      onOpenEdgePanel={openEdgePanel}
    />
  );
}
