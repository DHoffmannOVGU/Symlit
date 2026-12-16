import { useEffect, useMemo, useState } from "react";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { Edge, Node } from "@xyflow/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  ArrowDownRight,
  BadgeCheck,
  Boxes,
  Diamond,
  Equal,
  GitBranch,
  Link2,
  Sparkles,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CustomEdgeData,
  getEdgeSemanticDefaults,
} from "../edges/CustomEdges";
import { inferFlowTypeFromNodes, type FlowType } from "../utils/flow-type";
import { PresenceInput } from "./NodeAttributePanel";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  getMagicRelationTypeDefinition,
  magicRelationTypeCatalog,
  type MagicRelationType,
} from "@shared/metamodel-setup";
import {
  readCorrespondences,
  readRelationCorrespondences,
  type AttributeCorrespondence,
  type RelationCorrespondence,
} from "@shared/equivalence";
import { RelationCorrespondenceEditor } from "./equivalence/RelationCorrespondenceEditor";
import { CorrespondenceEditor, conceptSideOf } from "./equivalence/CorrespondenceEditor";
import { missingRelationAttributes, type RelationWithAttributes } from "@/lib/type-attributes";
import { parseOutcome } from "@shared/related-formula";
import { AttributeListSection } from "./node-attribute/AttributeListSection";
import { useAttributeList } from "./node-attribute/useAttributeList";
import { attributeTypes } from "./node-attribute/style-presets";

/** Relationships calculate Derived Formulas over their own attributes; Related Formulas belong to elements. */
const RELATIONSHIP_ATTRIBUTE_TYPES = attributeTypes.filter((type) => type.value !== "related");

interface EdgeAttributePanelProps {
  edge: Edge | null;
  nodes?: Node[];
  isOpen: boolean;
  onClose: () => void;
  onSave: (edgeId: string, data: CustomEdgeData) => void;
  onDelete: (edgeId: string) => void;
  allowedEdgeTypes?: MagicRelationType[];
  /** A relationship of a model: its attributes hold values, not defaults. */
  isModel?: boolean;
  /** In a model: the metamodel relationship this one is made from, with the attributes it defines. */
  relation?: (RelationWithAttributes & { label?: string }) | null;
}

import { Slider } from "@/components/ui/slider";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const EDGE_COLORS = [
  { name: "Muted", value: "#94a3b8" },
  { name: "Primary", value: "#3b82f6" },
  { name: "Success", value: "#22c55e" },
  { name: "Warning", value: "#eab308" },
  { name: "Destructive", value: "#ef4444" },
  { name: "Violet", value: "#8b5cf6" },
  { name: "Slate", value: "#475569" },
];

export function EdgeAttributePanel({
  edge,
  nodes = [],
  isOpen,
  onClose,
  onSave,
  onDelete,
  allowedEdgeTypes,
  isModel = false,
  relation = null,
}: EdgeAttributePanelProps) {
  const attributeList = useAttributeList();
  const { attributes, reset: resetAttributes, update: updateAttributes } = attributeList;
  const [edgeType, setEdgeType] =
    useState<CustomEdgeData["edgeType"]>("association");
  const [flowType, setFlowType] = useState<FlowType>("partflow");
  const [label, setLabel] = useState("");
  const [multiplicity, setMultiplicity] = useState("");
  /** Role names of the two ends (what the end is called seen from the other side). */
  const [sourceRole, setSourceRole] = useState("");
  const [targetRole, setTargetRole] = useState("");
  const [variability, setVariability] = useState<"mandatory" | "optional" | "">("");
  const [description, setDescription] = useState("");
  /** From a decision: when this relationship is followed (#219). */
  const [outcome, setOutcome] = useState("");
  const [strokeWidth, setStrokeWidth] = useState(2);
  const [strokeColor, setStrokeColor] = useState("#94a3b8");
  const [lineStyle, setLineStyle] = useState<"solid" | "dashed" | "dotted">("solid");
  const [sourceArrow, setSourceArrow] = useState<"none" | "arrow" | "arrowclosed">("none");
  const [targetArrow, setTargetArrow] = useState<"none" | "arrow" | "arrowclosed">("arrowclosed");
  const [pathType, setPathType] = useState<"default" | "straight" | "step" | "smoothstep">("straight");
  const [animated, setAnimated] = useState(false);
  const [correspondences, setCorrespondences] = useState<AttributeCorrespondence[]>([]);
  const [relationCorrespondences, setRelationCorrespondences] = useState<RelationCorrespondence[]>([]);
  /** In a pattern: the options this relationship belongs to. */
  const { isPatternView } = useDiagramModel();
  const [presence, setPresence] = useState("");

  useEffect(() => {
    if (edge) {
      const data = edge.data as CustomEdgeData | undefined;
      const sourceNode = nodes.find((node) => node.id === edge.source);
      const targetNode = nodes.find((node) => node.id === edge.target);
      const inferredFlowType = inferFlowTypeFromNodes(sourceNode, targetNode);
      const resolvedEdgeType =
        (edge.type as CustomEdgeData["edgeType"] | undefined) ||
        data?.edgeType ||
        "association";
      setEdgeType(resolvedEdgeType);
      setFlowType((data?.flowType as FlowType | undefined) || inferredFlowType);
      setLabel(data?.label || "");
      setMultiplicity(data?.multiplicity || "");
      setSourceRole(typeof data?.sourceRole === "string" ? data.sourceRole : "");
      setTargetRole(typeof data?.targetRole === "string" ? data.targetRole : "");
      setVariability((data?.variability as "mandatory" | "optional" | undefined) || "");
      setDescription(data?.description || "");
      setOutcome(typeof data?.outcome === "string" ? data.outcome : "");
      setStrokeWidth(data?.strokeWidth || 2);
      setStrokeColor(data?.strokeColor || "#94a3b8");
      const semanticDefaults = getEdgeSemanticDefaults(resolvedEdgeType);
      setLineStyle(data?.lineStyle || semanticDefaults.lineStyle || "solid");
      setSourceArrow(data?.sourceArrow || semanticDefaults.sourceArrow || "none");
      setTargetArrow(
        data?.targetArrow ?? semanticDefaults.targetArrow ?? "arrowclosed",
      );
      setPathType(data?.pathType || "straight");
      setAnimated(data?.animated || false);
      setCorrespondences(readCorrespondences(data));
      setRelationCorrespondences(readRelationCorrespondences(data));
      setPresence(typeof data?.presence === "string" ? data.presence : "");
    }
    resetAttributes(((edge?.data as CustomEdgeData | undefined)?.attributes ?? []));
  }, [edge, nodes, resetAttributes]);

  /** Attributes the metamodel relationship defines that this one does not have (drawn before they were added). */
  const missingFromRelation = useMemo(
    () => (isModel ? missingRelationAttributes(attributes, relation ?? undefined) : []),
    [attributes, isModel, relation],
  );

  /** The element the relationship leaves, when it is a decision: its relationships carry outcomes. */
  const decision = useMemo(() => {
    const source = edge ? nodes.find((node) => node.id === edge.source) : undefined;
    return (source?.data as { decision?: boolean; label?: string } | undefined)?.decision === true
      ? ((source?.data as { label?: string }).label?.trim() || "the decision")
      : null;
  }, [edge, nodes]);
  const outcomeProblem = useMemo(() => {
    if (!outcome.trim()) return null;
    const read = parseOutcome(outcome);
    return read instanceof Error ? read.message : null;
  }, [outcome]);

  const handleSave = () => {
    if (!edge) return;
    const savedAttributes = attributeList.getAttributesForSave();

    const data: CustomEdgeData = {
      edgeType,
      flowType: edgeType === "association" ? flowType : undefined,
      label: label.trim() || undefined,
      multiplicity: multiplicity.trim() || undefined,
      sourceRole: sourceRole.trim() || undefined,
      targetRole: targetRole.trim() || undefined,
      variability:
        edgeType === "aggregation" || edgeType === "composition"
          ? variability || undefined
          : undefined,
      description: description.trim() || undefined,
      outcome: outcome.trim() || undefined,
      strokeWidth,
      strokeColor,
      lineStyle,
      sourceArrow,
      targetArrow,
      pathType,
      animated,
      correspondences:
        edgeType === "equivalence" && correspondences.length > 0
          ? correspondences.map((item) => ({ ...item, note: item.note?.trim() || undefined }))
          : undefined,
      relationCorrespondences:
        edgeType === "equivalence" && relationCorrespondences.length > 0
          ? relationCorrespondences.map((item) => ({ ...item, note: item.note?.trim() || undefined }))
          : undefined,
      attributes: edgeType !== "equivalence" && savedAttributes.length ? savedAttributes : undefined,
      presence: isPatternView && presence.trim() ? presence.trim() : undefined,
    };

    onSave(edge.id, data);
    onClose();
  };

  const handleDelete = () => {
    if (!edge) return;
    onDelete(edge.id);
  };

  const configuredEdgeTypes =
    allowedEdgeTypes ?? magicRelationTypeCatalog.map((relation) => relation.id);
  const visibleEdgeTypes = configuredEdgeTypes.includes(
    edgeType as MagicRelationType,
  )
    ? configuredEdgeTypes
    : [...configuredEdgeTypes, edgeType as MagicRelationType];

  if (!edge) return null;

  return (
    <Sheet open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-[540px] overflow-y-auto px-4 sm:px-6" data-testid="edge-attribute-panel">
        <SheetHeader className="relative">
          <div className="flex items-center justify-between pr-8">
            <div>
              <SheetTitle>Edit relationship</SheetTitle>
              <SheetDescription>
                Label, kind, attributes, multiplicity and appearance of this relationship.
              </SheetDescription>
            </div>
            <Button 
              variant="ghost" 
              size="icon"
              className="text-muted-foreground hover:text-destructive"
              onClick={handleDelete}
              title="Delete relationship"
              data-testid="button-delete-edge"
            >
              <Trash2 className="w-5 h-5" />
            </Button>
          </div>
        </SheetHeader>

        <Tabs defaultValue="content" className="w-full mt-6">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="content">Content</TabsTrigger>
            <TabsTrigger value="cardinality">Multiplicity</TabsTrigger>
            <TabsTrigger value="style">Styling</TabsTrigger>
          </TabsList>

          <TabsContent value="content" className="space-y-6 py-4">
            <div className="space-y-2">
              <Label htmlFor="edge-label">Label</Label>
              <Input
                id="edge-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g., contains, uses, depends on"
                data-testid="input-edge-label"
              />
            </div>

            {isPatternView && (
              <div className="space-y-2">
                <Label>Condition</Label>
                <PresenceInput value={presence} onChange={setPresence} />
              </div>
            )}

            {isModel && (decision || outcome.trim()) ? (
              <div className="space-y-2" data-testid="edge-outcome">
                <Label htmlFor="edge-outcome">Outcome</Label>
                <Input
                  id="edge-outcome"
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                  placeholder="[remaining] >= 3970, or otherwise"
                  className="font-mono text-sm"
                  data-testid="input-edge-outcome"
                />
                <p className="text-xs text-muted-foreground" data-testid="text-edge-outcome-help">
                  {outcomeProblem ? (
                    <span className="text-destructive">{outcomeProblem}</span>
                  ) : decision ? (
                    <>
                      When {decision} goes this way: a condition on its values, or <code>otherwise</code> for when no other
                      outcome holds. What an outcome does not lead to is not reached and stays out of sums.
                    </>
                  ) : (
                    <>The element this relationship leaves is not a decision, so the outcome is not read.</>
                  )}
                </p>
              </div>
            ) : null}

            <div className="space-y-2">
              <Label htmlFor="edge-description">Description</Label>
              <Textarea
                id="edge-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional notes about this relationship..."
                className="resize-none"
                rows={3}
                data-testid="input-edge-description"
              />
            </div>

            <div className="space-y-2">
              <Label>Relationship Type</Label>
              <ToggleGroup
                type="single"
                value={edgeType}
                onValueChange={(value) => {
                  const semanticDefaults = getEdgeSemanticDefaults(value);
                  setEdgeType(value);
                  setLineStyle(semanticDefaults.lineStyle || "solid");
                  setSourceArrow(semanticDefaults.sourceArrow || "none");
                  setTargetArrow(semanticDefaults.targetArrow || "none");
                }}
                className={cn(
                  "grid w-full rounded-lg bg-muted/50 p-1",
                  visibleEdgeTypes.length === 1
                    ? "grid-cols-1"
                    : visibleEdgeTypes.length === 2
                      ? "grid-cols-2"
                      : visibleEdgeTypes.length === 3
                        ? "grid-cols-3"
                        : "grid-cols-2",
                )}
                data-testid="toggle-edge-type"
              >
                {visibleEdgeTypes.map(
                  (type) => {
                    const isAssociation = type === "association";
                    const isAggregation = type === "aggregation";
                    const isComposition = type === "composition";
                    const isDependency = type === "dependency";
                    const isGeneralization = type === "generalization";
                    const isEquivalence = type === "equivalence";
                    const relation = getMagicRelationTypeDefinition(type);
                    const Icon = isAssociation
                      ? Link2
                      : isAggregation
                        ? Diamond
                        : isComposition
                          ? Boxes
                          : isDependency
                            ? ArrowDownRight
                            : isGeneralization
                              ? GitBranch
                              : isEquivalence
                                ? Equal
                                : BadgeCheck;
                    return (
                      <ToggleGroupItem
                        key={type}
                        value={type}
                        aria-label={type}
                        className={cn(
                          "h-auto gap-2 rounded-md border border-transparent bg-transparent px-3 py-2 text-sm font-medium text-muted-foreground",
                          edgeType === type &&
                            "border-border bg-background text-foreground shadow-sm hover:bg-background",
                        )}
                      >
                        <Icon
                          className={cn(
                            "h-4 w-4",
                            edgeType === type
                              ? "text-violet-600"
                              : "text-muted-foreground",
                          )}
                        />
                        <span>{relation?.label ?? type}</span>
                      </ToggleGroupItem>
                    );
                  },
                )}
              </ToggleGroup>
              <p className="text-xs text-muted-foreground">
                {getMagicRelationTypeDefinition(edgeType).description}
              </p>
            </div>

            {edgeType === "equivalence" && (
              <CorrespondenceEditor
                source={conceptSideOf(nodes.find((node) => node.id === edge.source), "Source")}
                target={conceptSideOf(nodes.find((node) => node.id === edge.target), "Target")}
                value={correspondences}
                onChange={setCorrespondences}
              />
            )}
            {edgeType === "equivalence" && (
              <RelationCorrespondenceEditor
                edgeId={edge.id}
                sourceId={edge.source}
                targetId={edge.target}
                sourceLabel={conceptSideOf(nodes.find((node) => node.id === edge.source), "Source").label}
                targetLabel={conceptSideOf(nodes.find((node) => node.id === edge.target), "Target").label}
                value={relationCorrespondences}
                onChange={setRelationCorrespondences}
              />
            )}

            {edgeType === "association" && (
              <div className="space-y-2">
                <Label>Flow Type</Label>
                <ToggleGroup
                  type="single"
                  value={flowType}
                  onValueChange={(value) => {
                    if (
                      value === "partflow" ||
                      value === "actionflow" ||
                      value === "informationflow"
                    ) {
                      setFlowType(value);
                    }
                  }}
                  className="grid w-full grid-cols-3 rounded-lg bg-muted/50 p-1"
                  data-testid="toggle-edge-flow-type"
                >
                  <ToggleGroupItem
                    value="partflow"
                    aria-label="Object Flow"
                    className={cn(
                      "h-auto gap-2 px-3 py-2 text-sm font-medium rounded-md border border-transparent bg-transparent text-muted-foreground",
                      flowType === "partflow" &&
                        "border-border bg-background text-foreground shadow-sm hover:bg-background",
                    )}
                  >
                    <Boxes
                      className={cn(
                        "h-4 w-4",
                        flowType === "partflow" ? "text-slate-600" : "text-muted-foreground",
                      )}
                    />
                    <span>Object</span>
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="actionflow"
                    aria-label="Behavior Flow"
                    className={cn(
                      "h-auto gap-2 px-3 py-2 text-sm font-medium rounded-md border border-transparent bg-transparent text-muted-foreground",
                      flowType === "actionflow" &&
                        "border-border bg-background text-foreground shadow-sm hover:bg-background",
                    )}
                  >
                    <Sparkles
                      className={cn(
                        "h-4 w-4",
                        flowType === "actionflow" ? "text-emerald-600" : "text-muted-foreground",
                      )}
                    />
                    <span>Behavior</span>
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="informationflow"
                    aria-label="Information Flow"
                    className={cn(
                      "h-auto gap-2 px-3 py-2 text-sm font-medium rounded-md border border-transparent bg-transparent text-muted-foreground",
                      flowType === "informationflow" &&
                        "border-border bg-background text-foreground shadow-sm hover:bg-background",
                    )}
                  >
                    <Link2
                      className={cn(
                        "h-4 w-4",
                        flowType === "informationflow" ? "text-violet-600" : "text-muted-foreground",
                      )}
                    />
                    <span>Info</span>
                  </ToggleGroupItem>
                </ToggleGroup>
                <p className="text-xs text-muted-foreground">
                  {flowType === "actionflow"
                    ? "Control flow between behaviors"
                    : flowType === "informationflow"
                    ? "Information transfer between elements"
                    : "Object flow involving behaviors and objects"}
                </p>
              </div>
            )}

            {edgeType !== "equivalence" && (
              <AttributeListSection
                list={attributeList}
                ownerId={edge.id}
                ownerLabel={label ? `the "${label}" relationship` : "this relationship"}
                ownerNoun="relationship"
                valueEditable={isModel}
                valueLabel={isModel ? "Value" : "Default value"}
                typeOptions={RELATIONSHIP_ATTRIBUTE_TYPES}
                emptyText={
                  isModel
                    ? "No attributes. Data that belongs to the link itself, such as a cost or a distance, goes here. A number attribute named quantity shows on the line as ×N."
                    : "No attributes yet. Relationships made from this one get them, for data that belongs to the link, such as a cost or a distance. A number attribute named quantity shows on the line as ×N."
                }
                notice={
                  missingFromRelation.length > 0 ? (
                    <div
                      className="flex items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm"
                      data-testid="attributes-missing-from-relation"
                    >
                      <span>
                        {relation?.label ? `"${relation.label}"` : "Its metamodel relationship"} defines{" "}
                        {missingFromRelation.length === 1 ? "an attribute" : `${missingFromRelation.length} attributes`} this
                        relationship does not have: {missingFromRelation.map((attr) => attr.name).join(", ")}.
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => updateAttributes((previous) => [...previous, ...missingFromRelation])}
                        data-testid="button-add-missing-relation-attributes"
                      >
                        Add
                      </Button>
                    </div>
                  ) : null
                }
              />
            )}

          </TabsContent>

          <TabsContent value="cardinality" className="space-y-6 py-4">
            <div className="space-y-2">
              <Label htmlFor="edge-multiplicity">Multiplicity</Label>
              <Input
                id="edge-multiplicity"
                value={multiplicity}
                onChange={(e) => setMultiplicity(e.target.value)}
                placeholder="e.g., 1..*, 0..1, or 2..* : 1..2"
                data-testid="input-edge-multiplicity"
              />
              <p className="text-xs text-muted-foreground">
                How many target elements one source element has, such as 1..*. To set both ends, write
                source end : target end, such as 2..* : 1..2 (each target has 2 or more sources). In a
                metamodel, Validate checks the models against it.
              </p>
            </div>

            {edge && nodes.find((node) => node.id === edge.source)?.type !== "part" && (
              <div className="space-y-2" data-testid="edge-role-names">
                <Label>Role names</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    aria-label="Role of the source end"
                    value={sourceRole}
                    onChange={(e) => setSourceRole(e.target.value)}
                    placeholder="Source end, e.g. whole"
                    data-testid="input-edge-source-role"
                  />
                  <Input
                    aria-label="Role of the target end"
                    value={targetRole}
                    onChange={(e) => setTargetRole(e.target.value)}
                    placeholder="Target end, e.g. parts"
                    data-testid="input-edge-target-role"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  What each end is called, seen from the other one. The Ecore export names its references after them.
                </p>
              </div>
            )}

            {(edgeType === "aggregation" || edgeType === "composition") && (
              <div className="space-y-2">
                <Label>Variability</Label>
                <ToggleGroup
                  type="single"
                  value={variability}
                  onValueChange={(v) =>
                    setVariability(v as "mandatory" | "optional" | "")
                  }
                  className="grid w-full grid-cols-2 rounded-lg bg-muted/50 p-1"
                  data-testid="toggle-edge-variability"
                >
                  <ToggleGroupItem
                    value="mandatory"
                    aria-label="Mandatory"
                    className={cn(
                      "h-auto gap-2 px-3 py-2 text-sm font-medium rounded-md border border-transparent bg-transparent text-muted-foreground",
                      variability === "mandatory" &&
                        "border-border bg-background text-foreground shadow-sm hover:bg-background",
                    )}
                  >
                    <Diamond
                      className={cn(
                        "h-4 w-4",
                        variability === "mandatory" ? "text-rose-600" : "text-muted-foreground",
                      )}
                    />
                    <span>Mandatory</span>
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="optional"
                    aria-label="Optional"
                    className={cn(
                      "h-auto gap-2 px-3 py-2 text-sm font-medium rounded-md border border-transparent bg-transparent text-muted-foreground",
                      variability === "optional" &&
                        "border-border bg-background text-foreground shadow-sm hover:bg-background",
                    )}
                  >
                    <Sparkles
                      className={cn(
                        "h-4 w-4",
                        variability === "optional" ? "text-emerald-600" : "text-muted-foreground",
                      )}
                    />
                    <span>Optional</span>
                  </ToggleGroupItem>
                </ToggleGroup>
                <p className="text-xs text-muted-foreground">
                  Specifies whether the part is required for the whole.
                </p>
              </div>
            )}
          </TabsContent>

          <TabsContent value="style" className="space-y-6 py-4">
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <Label>Stroke Thickness</Label>
                  <span className="text-xs text-muted-foreground font-mono">{strokeWidth}px</span>
                </div>
                <Slider
                  value={[strokeWidth]}
                  min={1}
                  max={10}
                  step={1}
                  onValueChange={([v]) => setStrokeWidth(v)}
                  className="py-2"
                  data-testid="slider-edge-stroke-width"
                />
              </div>

              <div className="space-y-2">
                <Label>Line Style</Label>
                <Select value={lineStyle} onValueChange={(v) => setLineStyle(v as typeof lineStyle)}>
                  <SelectTrigger data-testid="select-edge-style">
                    <SelectValue placeholder="Select style" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="solid">Solid</SelectItem>
                    <SelectItem value="dashed">Dashed</SelectItem>
                    <SelectItem value="dotted">Dotted</SelectItem>
                  </SelectContent>
                </Select>
              </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Start Arrow</Label>
                <Select 
                  value={sourceArrow || "none"} 
                  onValueChange={(v) => setSourceArrow(v as typeof sourceArrow)}
                >
                  <SelectTrigger data-testid="select-edge-source-arrow">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    <SelectItem value="arrow">Arrow (Open)</SelectItem>
                    <SelectItem value="arrowclosed">Arrow (Closed)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>End Arrow</Label>
                <Select 
                  value={targetArrow || "none"} 
                  onValueChange={(v) => setTargetArrow(v as typeof targetArrow)}
                >
                  <SelectTrigger data-testid="select-edge-target-arrow">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    <SelectItem value="arrow">Arrow (Open)</SelectItem>
                    <SelectItem value="arrowclosed">Arrow (Closed)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Path Type</Label>
                <Select 
                  value={pathType} 
                  onValueChange={(v) => setPathType(v as typeof pathType)}
                >
                  <SelectTrigger data-testid="select-edge-path-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">Bezier</SelectItem>
                    <SelectItem value="straight">Straight</SelectItem>
                    <SelectItem value="smoothstep">Smooth Step</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2 flex flex-col justify-end">
                <div className="flex items-center space-x-2 pb-2">
                  <input
                    type="checkbox"
                    id="edge-animated"
                    checked={animated}
                    onChange={(e) => setAnimated(e.target.checked)}
                    className="w-4 h-4 rounded border-gray-300 text-primary focus:ring-primary"
                    data-testid="checkbox-edge-animated"
                  />
                  <Label htmlFor="edge-animated" className="cursor-pointer">Animated</Label>
                </div>
              </div>
            </div>

              <div className="space-y-2">
                <Label>Color</Label>
                <div className="grid grid-cols-7 gap-2">
                  {EDGE_COLORS.map((color) => (
                    <button
                      key={color.value}
                      onClick={() => setStrokeColor(color.value)}
                      className={cn(
                        "w-8 h-8 rounded-full border-2 transition-all",
                        strokeColor === color.value 
                          ? "border-primary scale-110" 
                          : "border-transparent hover:scale-105"
                      )}
                      style={{ backgroundColor: color.value }}
                      title={color.name}
                      type="button"
                      data-testid={`button-edge-color-${color.name.toLowerCase()}`}
                    />
                  ))}
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>

        <div className="grid grid-cols-2 gap-2 pt-4 border-t border-border mt-6">
          <Button variant="outline" onClick={onClose} data-testid="button-cancel-edge">
            Cancel
          </Button>
          <Button
            onClick={handleSave}
            disabled={attributeList.hasFormulaErrors || attributeList.hasDuplicateNames}
            data-testid="button-save-edge"
          >
            Apply
          </Button>
        </div>
        <p className="pt-2 text-right text-xs text-muted-foreground">
          Apply updates the diagram. Use Save in the header to keep it.
        </p>
      </SheetContent>
    </Sheet>
  );
}
