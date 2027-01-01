import { useCallback, useEffect, useMemo, useState } from "react";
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
  CustomEdgeData,
} from "../edges/CustomEdges";
import { PresenceInput } from "./NodeAttributePanel";
import { useUnappliedChanges } from "./useUnappliedChanges";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  getMagicRelationTypeDefinition,
  magicRelationTypeCatalog,
  type MagicRelationType,
} from "@shared/metamodel-setup";
import {
  conceptSideOf,
  readCorrespondences,
  readRelationCorrespondences,
  type AttributeCorrespondence,
  type RelationCorrespondence,
} from "@shared/equivalence";
import { RelationCorrespondenceEditor } from "./equivalence/RelationCorrespondenceEditor";
import { CorrespondenceEditor } from "./equivalence/CorrespondenceEditor";
import { attributesForRelationChange, missingRelationAttributes, relationshipAttributesOf } from "@/lib/type-attributes";
import { useValueLists } from "@/components/lists/ValueLists";
import { AttributeListSection } from "./node-attribute/AttributeListSection";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { attributeSuggestions } from "../utils/attribute-suggestions";
import { useAttributeList } from "./node-attribute/useAttributeList";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { definedFormulaError, definedNote, previewState } from "../related/preview-state";
import type { NodeAttribute } from "../types";
import { DEFAULT_LINE_WIDTH, ownLineLook, retiredSettings } from "../utils/line-look";
import { chosenRelation, type RelationChoice } from "../utils/relationship-defaults";
import { metaRelationIdOf } from "@shared/relationships";
import { DEFAULT_EDGE_STROKE_COLOR } from "../utils/edge-utils";
import { notationToStore, readLineNotation, type LineNotation } from "@shared/line-notation";
import { LineNotationSettings } from "./LineNotationSettings";
import type { PartDefEdge } from "../hooks/useMetamodelParts";
import { RelationPicker } from "./RelationPicker";
import { attributeTypes } from "./node-attribute/style-presets";

/** Relationships calculate Derived Formulas over their own attributes and their two ends; Related Formulas belong to elements. */
const RELATIONSHIP_ATTRIBUTE_TYPES = attributeTypes.filter((type) => type.value !== "related" && type.value !== "stock" && type.value !== "check");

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
  /** What the metamodel lets this relationship be: any kind, or one of its own relationships (#565). */
  choice?: RelationChoice;
}

import { Slider } from "@/components/ui/slider";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

/** The colours a line can be given; without one it has the default. */
const EDGE_COLORS = [
  { name: "Primary", value: "#3b82f6" },
  { name: "Success", value: "#22c55e" },
  { name: "Warning", value: "#eab308" },
  { name: "Destructive", value: "#ef4444" },
  { name: "Violet", value: "#8b5cf6" },
  { name: "Slate", value: "#475569" },
];

const FREE_CHOICE: RelationChoice = { free: true };
const NO_RELATIONS: PartDefEdge[] = [];

export function EdgeAttributePanel({
  edge,
  nodes = [],
  isOpen,
  onClose,
  onSave,
  onDelete,
  allowedEdgeTypes,
  isModel = false,
  choice = FREE_CHOICE,
}: EdgeAttributePanelProps) {
  const lists = useValueLists();
  const { previewRelationship } = useRelatedCalculation();
  const edgeId = edge?.id;
  const relatedState = useCallback(
    (attribute: NodeAttribute, own: NodeAttribute[]) => {
      if (!isModel) {
        const error = definedFormulaError(attribute, own, true, lists);
        return error ? { references: [], error } : { references: [], note: definedNote(attribute, lists, "Each relationship made from this one calculates it from its own two ends.") };
      }
      const result = edgeId ? previewRelationship(edgeId, own, attribute.id) : null;
      return result ? previewState(result) : undefined;
    },
    [edgeId, isModel, lists, previewRelationship],
  );
  const attributeList = useAttributeList({ relatedState });
  const { attributes, reset: resetAttributes, update: updateAttributes } = attributeList;
  const otherEdges = useDiagramStore((state) => state.edges);
  const suggestions = useMemo(
    () => (isModel ? attributeSuggestions(attributes, otherEdges.filter((other) => other.id !== edgeId).map((other) => relationshipAttributesOf(other.data))) : []),
    [attributes, edgeId, isModel, otherEdges],
  );
  const [edgeType, setEdgeType] =
    useState<CustomEdgeData["edgeType"]>("association");
  const [label, setLabel] = useState("");
  const [multiplicity, setMultiplicity] = useState("");
  /** Role names of the two ends (what the end is called seen from the other side). */
  const [sourceRole, setSourceRole] = useState("");
  const [targetRole, setTargetRole] = useState("");
  const [variability, setVariability] = useState<"mandatory" | "optional" | "">("");
  const [description, setDescription] = useState("");
  /** The metamodel relationship it is made from. */
  const [relationId, setRelationId] = useState<string | undefined>();
  /** The look chosen for this line; undefined follows the metamodel, or the default. */
  const [strokeWidth, setStrokeWidth] = useState<number | undefined>();
  const [strokeColor, setStrokeColor] = useState<string | undefined>();
  /** In a metamodel: what it draws otherwise than its kind, for itself and for models. */
  const [notation, setNotation] = useState<LineNotation | undefined>();
  /** Settings it holds from before that are no longer offered are taken away. */
  const [dropRetired, setDropRetired] = useState(false);
  const [correspondences, setCorrespondences] = useState<AttributeCorrespondence[]>([]);
  const [relationCorrespondences, setRelationCorrespondences] = useState<RelationCorrespondence[]>([]);
  /** In a pattern: the options this relationship belongs to. */
  const { isPatternView } = useDiagramModel();
  const [presence, setPresence] = useState("");

  // The relationship as it was when the panel opened, as in the element panel: a change of the
  // diagram behind the panel does not undo what is being typed.
  const [opened] = useState(edge);
  useEffect(() => {
    if (opened) {
      const data = opened.data as CustomEdgeData | undefined;
      const resolvedEdgeType =
        (opened.type as CustomEdgeData["edgeType"] | undefined) ||
        data?.edgeType ||
        "association";
      setEdgeType(resolvedEdgeType);
      setLabel(data?.label || "");
      setMultiplicity(data?.multiplicity || "");
      setSourceRole(typeof data?.sourceRole === "string" ? data.sourceRole : "");
      setTargetRole(typeof data?.targetRole === "string" ? data.targetRole : "");
      setVariability((data?.variability as "mandatory" | "optional" | undefined) || "");
      setDescription(data?.description || "");
      setRelationId(data?.relationId);
      const look = ownLineLook(data);
      setStrokeWidth(look.strokeWidth);
      setStrokeColor(look.strokeColor);
      setNotation(readLineNotation(data));
      setCorrespondences(readCorrespondences(data));
      setRelationCorrespondences(readRelationCorrespondences(data));
      setPresence(typeof data?.presence === "string" ? data.presence : "");
    }
    resetAttributes(((opened?.data as CustomEdgeData | undefined)?.attributes ?? []));
  }, [opened, resetAttributes]);

  const openedData = opened?.data as CustomEdgeData | undefined;
  const retired = useMemo(() => retiredSettings(openedData, isModel), [isModel, openedData]);
  const relations = choice.free ? NO_RELATIONS : choice.relations;
  const relation = useMemo(() => chosenRelation({ label, relationId, edgeType }, relations), [edgeType, label, relationId, relations]);

  /** Makes it another of the metamodel's relationships, with that one's name and attributes. */
  const pickRelation = (next: PartDefEdge) => {
    setRelationId(metaRelationIdOf(next.id));
    setEdgeType(next.edgeType);
    setLabel(next.label ?? "");
    updateAttributes((previous) => attributesForRelationChange(previous, next) ?? []);
  };

  /** A name typed: one of the metamodel's makes it that relationship, and any other none of them. */
  const typeLabel = (next: string) => {
    setLabel(next);
    if (choice.free) return;
    const openedAs = next.trim() === (openedData?.label ?? "").trim() ? openedData : undefined;
    const named = next.trim() ? relations.find((candidate) => (candidate.label ?? "").trim() === next.trim()) : undefined;
    setRelationId(openedAs ? openedAs.relationId : named && metaRelationIdOf(named.id));
    const kind = openedAs ? openedAs.edgeType : named?.edgeType;
    if (kind) setEdgeType(kind);
  };

  /** Attributes the metamodel relationship defines that this one does not have (drawn before they were added). */
  const missingFromRelation = useMemo(
    () => (isModel ? missingRelationAttributes(attributes, relation) : []),
    [attributes, isModel, relation],
  );

  const handleSave = () => {
    if (!edge) return;
    const savedAttributes = attributeList.getAttributesForSave();

    const data: CustomEdgeData = {
      edgeType,
      label: label.trim() || undefined,
      multiplicity: multiplicity.trim() || undefined,
      sourceRole: sourceRole.trim() || undefined,
      targetRole: targetRole.trim() || undefined,
      variability:
        edgeType === "aggregation" || edgeType === "composition"
          ? variability || undefined
          : undefined,
      description: description.trim() || undefined,
      strokeWidth,
      strokeColor,
      notation: isModel ? undefined : notationToStore(notation, edgeType),
      relationId: relation
        ? metaRelationIdOf(relation.id)
        : label.trim() === (openedData?.label ?? "").trim() && edgeType === (openedData?.edgeType ?? opened?.type)
          ? openedData?.relationId
          : undefined,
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
      ...(dropRetired ? retired.without : {}),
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

  const { requestClose, watch, applyOnEnter, question } = useUnappliedChanges({
    edited: [
      edgeType, label, multiplicity, sourceRole, targetRole, variability, description, strokeWidth, strokeColor, notation,
      relationId, dropRetired, correspondences, relationCorrespondences, presence, attributes,
    ],
    noun: "relationship",
    canApply: !attributeList.hasFormulaErrors && !attributeList.hasDuplicateNames,
    onApply: handleSave,
    onClose,
  });

  const shownWidth = strokeWidth ?? relation?.look?.strokeWidth ?? DEFAULT_LINE_WIDTH;

  if (!edge) return null;

  return (
    <>
    <Sheet open={isOpen} onOpenChange={(open) => !open && requestClose()}>
      <SheetContent {...watch} className="w-full sm:max-w-[540px] overflow-y-auto px-4 sm:px-6" data-testid="edge-attribute-panel">
        <SheetHeader className="relative">
          <div className="flex items-center justify-between pr-8">
            <div>
              <SheetTitle>Edit relationship</SheetTitle>
              <SheetDescription>
                {isModel ? "What this relationship is, its attributes and how its line looks." : "Label, kind, attributes, multiplicity and appearance of this relationship."}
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
          <TabsList className={cn("grid w-full", isModel ? "grid-cols-2" : "grid-cols-3")}>
            <TabsTrigger value="content">Content</TabsTrigger>
            {!isModel && <TabsTrigger value="cardinality">Multiplicity</TabsTrigger>}
            <TabsTrigger value="style">Styling</TabsTrigger>
          </TabsList>

          {retired.names.length > 0 && !dropRetired && (
            <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm" data-testid="relationship-retired-settings">
              <span>Still set from before, and no longer offered here: {retired.names.join(", ")}.</span>
              <Button type="button" size="sm" variant="outline" onClick={() => setDropRetired(true)} data-testid="button-drop-retired-settings">
                Remove
              </Button>
            </div>
          )}

          <TabsContent value="content" className="space-y-6 py-4">
            {!choice.free && <RelationPicker choice={choice} value={relation} onPick={pickRelation} />}

            <div className="space-y-2">
              <Label htmlFor="edge-label">Label</Label>
              <Input
                id="edge-label"
                value={label}
                onChange={(e) => typeLabel(e.target.value)}
                onKeyDown={applyOnEnter}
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

            {choice.free && (
            <div className="space-y-2">
              <Label>Kind</Label>
              <ToggleGroup
                type="single"
                value={edgeType}
                onValueChange={(value) => {
                  if (value) setEdgeType(value);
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
            )}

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


            {edgeType !== "equivalence" && (
              <AttributeListSection
                list={attributeList}
                ownerId={edge.id}
                onEnter={applyOnEnter}
                ownerLabel={label ? `the "${label}" relationship` : "this relationship"}
                ownerNoun="relationship"
                valueEditable={isModel}
                valueLabel={isModel ? "Value" : "Default value"}
                typeOptions={RELATIONSHIP_ATTRIBUTE_TYPES}
                suggestions={suggestions}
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
            <div className="space-y-2">
              <Label>Colour</Label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setStrokeColor(undefined)}
                  aria-pressed={strokeColor === undefined}
                  className={cn(
                    "flex h-8 items-center gap-2 rounded-full border-2 px-2.5 text-xs font-medium transition-all",
                    strokeColor === undefined ? "border-primary" : "border-border hover:border-muted-foreground/50",
                  )}
                  data-testid="button-edge-color-default"
                >
                  <span className="h-4 w-4 rounded-full" style={{ backgroundColor: relation?.look?.strokeColor ?? DEFAULT_EDGE_STROKE_COLOR }} />
                  {relation?.look?.strokeColor ? "As in the metamodel" : "Default"}
                </button>
                {EDGE_COLORS.map((color) => (
                  <button
                    key={color.value}
                    onClick={() => setStrokeColor(color.value)}
                    aria-pressed={strokeColor === color.value}
                    aria-label={color.name}
                    className={cn(
                      "h-8 w-8 rounded-full border-2 transition-all",
                      strokeColor === color.value ? "scale-110 border-primary" : "border-transparent hover:scale-105",
                    )}
                    style={{ backgroundColor: color.value }}
                    title={color.name}
                    type="button"
                    data-testid={`button-edge-color-${color.name.toLowerCase()}`}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Thickness</Label>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  {strokeWidth !== undefined && (
                    <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setStrokeWidth(undefined)} data-testid="button-edge-width-default">
                      {relation?.look?.strokeWidth ? "As in the metamodel" : "Default"}
                    </Button>
                  )}
                  <span className="font-mono" data-testid="text-edge-width">{shownWidth}px</span>
                </div>
              </div>
              <Slider
                value={[shownWidth]}
                min={1}
                max={10}
                step={1}
                onValueChange={([v]) => setStrokeWidth(v)}
                className="py-2"
                aria-label="Thickness"
                data-testid="slider-edge-stroke-width"
              />
            </div>

            {!isModel && <LineNotationSettings edgeType={edgeType} notation={notation} color={strokeColor} width={shownWidth} onChange={setNotation} />}

            <p className="text-xs text-muted-foreground">
              {isModel
                ? relation
                  ? "Without a choice here, the line looks as its relationship in the metamodel does. Its dashes and ends always do."
                  : "Dashes and arrow heads follow from the kind of relationship."
                : "Models draw the relationships made from this one the same way."}
            </p>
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
    {question}
    </>
  );
}
