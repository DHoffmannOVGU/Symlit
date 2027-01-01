import { useCallback, useMemo, useRef, useState, useEffect } from "react";
import { displayEntryNames, remapOwnReferences, storeEntryNames, storeRelatedFormula } from "@shared/related-formula";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Trash2, Check, X } from "lucide-react";
import type { DiagramNode as Node } from "../types";
import { isWithoutType } from "@shared/model-validation";
import { unreadableCheck } from "@shared/requirement-check";
import { definedFormulaError, definedNote, previewState } from "../related/preview-state";

import type {
  CustomEdgeData,
  DiagramEdge,
  NodeAttribute,
  NodeData,
} from "../types";
export type { NodeAttribute, NodeData };

import { normalizeAttribute } from "./node-attribute/formula-utils";
import { useValueLists } from "@/components/lists/ValueLists";
import { AttributeListSection } from "./node-attribute/AttributeListSection";
import { useToast } from "@/hooks/use-toast";
import { useMissingTypeAttributes } from "../hooks/useMissingTypeAttributes";
import { attributeSuggestions } from "../utils/attribute-suggestions";
import { sumOffers } from "../utils/sum-offers";
import { useAttributeList } from "./node-attribute/useAttributeList";
import { ATTRIBUTE_KIND_LABELS, isCalculatedKind } from "@shared/attribute-kinds";
import { rangeForUnit, rangeText, rangeWithUnit } from "@shared/attribute-range";
import { attributesForElementOfType, definitionOf, definitionsOwnToElement, formulasOwnToElement, isDefinedByType, isEnteredOrCalculated, missingTypeAttributes, rangesOwnToElement, type OwnDefinition } from "@/lib/type-attributes";
import { recalculateDerivedAttributes } from "../utils/attribute-formula";
import { InheritAttributesDialog } from "./node-attribute/InheritAttributesDialog";
import { NodeStyleTab } from "./node-attribute/NodeStyleTab";
import { magicNodeTypeNamed } from "@shared/metamodel-setup";
import { ELEMENT_KINDS } from "../nodes/element-kinds";
import { ELEMENT_STYLE_KEYS, matchesTypeStyle, pickElementStyle, typeStyle, type ElementStyle } from "@shared/element-style";
import { getDefaultStyleForType } from "../hooks/useMetamodelParts";

interface NodeAttributePanelProps {
  node: Node | null;
  open: boolean;
  onClose: () => void;
  onSave: (nodeId: string, data: NodeData) => void;
  onDelete: (nodeId: string) => void;
  availablePartDefs?: Array<{ id: string; label: string }>;
  availablePartDefNodes?: Node[];
  availablePartDefEdges?: Array<{
    id: string;
    edgeType: CustomEdgeData["edgeType"];
    label?: string;
    sourceTypeId: string;
    targetTypeId: string;
  }>;
  allNodes?: Node[];
  allEdges?: DiagramEdge[];
  parentNodes?: Node[];
  /** Which types each type specializes (Generalization), for attributes that come from further up. */
  typeParentMap?: Map<string, Set<string>>;
}

const NO_NODES: Node[] = [];
const NO_EDGES: DiagramEdge[] = [];
const NO_TYPE_PARENTS = new Map<string, Set<string>>();

/** Object: what an element without a type, or with a type that is not known, is. */
const DEFAULT_KIND = ELEMENT_KINDS[0];
/** The built-in kind a type name stands for (Object, Behavior, ..., also under an old name such as Requirement). */
const kindNamed = (typeLabel: string) => {
  const kind = magicNodeTypeNamed(typeLabel);
  return kind ? ELEMENT_KINDS.find((entry) => entry.id === kind) : undefined;
};

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ReachSection } from "./node-attribute/ReachSection";
import { SameAsSection } from "./equivalence/SameAsSection";
import { ElementCompanionsSection, TypeCompanionsEditor } from "./node-attribute/CompanionSections";
import { companionsOf, type Companion } from "@shared/patterns";
import { FEATURE_LINKS, featureOf, parsePresence, parseRepeat, parseValuesByOption, type FeatureLink } from "@shared/variability";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { firstSpan, openBalanceSpaces } from "@/components/balance/balance-selection";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { useUnappliedChanges } from "./useUnappliedChanges";

/** How an element's attribute is not what its type says, after its name. */
function ownDefinitionText(attribute: NodeAttribute, typeAttribute: NodeAttribute, differs: OwnDefinition["differs"], typeName: string) {
  if (differs === "name") return `is called ${typeAttribute.name} in ${typeName}.`;
  if (differs === "options") return `has other options than ${typeName} gives it.`;
  if (isEnteredOrCalculated(attribute.type) && isEnteredOrCalculated(typeAttribute.type)) {
    if (attribute.type === "number") return `is entered here, while ${typeName} calculates it.`;
    if (typeAttribute.type === "number") return `is calculated here, while ${typeName} leaves it to be entered.`;
  }
  return `is a ${ATTRIBUTE_KIND_LABELS[attribute.type]} here and a ${ATTRIBUTE_KIND_LABELS[typeAttribute.type]} in ${typeName}.`;
}

export function NodeAttributePanel({ 
  node, 
  open, 
  onClose, 
  onSave, 
  onDelete,
  availablePartDefs = [],
  availablePartDefNodes = [],
  allNodes = NO_NODES,
  allEdges = NO_EDGES,
  parentNodes = [],
  typeParentMap = NO_TYPE_PARENTS,
}: NodeAttributePanelProps) {
  const { toast } = useToast();
  // There from the first render, so that it can be selected when the panel opens.
  const [label, setLabel] = useState(() => String(node?.data?.label || ""));
  const nameField = useRef<HTMLInputElement>(null);
  const [description, setDescription] = useState("");
  /** A type marked abstract: models use the types that specialize it, never it directly. */
  const [isAbstract, setIsAbstract] = useState(false);
  /** In a pattern: whether the element is a slot, and what the slot stands for. */
  const { viewId, isPatternView, projectType, inheritedBy, referencedMetamodels } = useDiagramModel();
  const [isSlot, setIsSlot] = useState(false);
  /** In a pattern: one element per model, linked from every insert (catalog content). */
  const [isShared, setIsShared] = useState(false);
  /** On a metamodel type: the patterns its elements bring along. */
  const [companions, setCompanions] = useState<Companion[]>([]);
  /** In a pattern: the element is an option of the pattern (part of its feature model), and how it hangs. */
  const [optionLink, setOptionLink] = useState<FeatureLink | null>(null);
  /** In a pattern: the options this element belongs to ("Welding and not Manual"). */
  const [presence, setPresence] = useState("");
  // What the options set: how often the element is copied, and its values (#134).
  const [repeat, setRepeat] = useState("");
  const [valuesByOption, setValuesByOption] = useState("");
  const [slotLabel, setSlotLabel] = useState("");
  const [nodeTypeLabel, setNodeTypeLabel] = useState("Object");
  const [nodeTypeId, setNodeTypeId] = useState<string | undefined>(undefined);
  /** The element's own style (used when it does not match its type). */
  const [ownStyle, setOwnStyle] = useState<ElementStyle>({});
  const [inheritStyle, setInheritStyle] = useState(false);
  const [inheritDialogOpen, setInheritDialogOpen] = useState(false);
  const [selectedParentId, setSelectedParentId] = useState<string>("");
  const [selectedInherited, setSelectedInherited] = useState<Set<string>>(new Set());
  // The types this element can be of: never itself (a type in a metamodel is
  // in the diagram's own types, and must not be offered as its own type).
  const typeChoices = useMemo(
    () => availablePartDefs.filter((def) => def.id !== node?.id),
    [availablePartDefs, node?.id],
  );
  // Instance projects also receive the built-in types in availablePartDefs;
  // they are listed above as "(Default)" already.
  const metamodelTypes = typeChoices.filter((def) => !def.id.startsWith("__default_"));
  const attributeValueLabel = node?.type === "part" ? "Value" : "Default value";

  const lists = useValueLists();
  const { preview: previewRelated, formulaContext } = useRelatedCalculation();
  const relatedState = useCallback(
    (attr: NodeAttribute, attributes: NodeAttribute[]) => {
      // On a type, the formula is only checked: each element of the type calculates it.
      if (node?.type !== "part") {
        const error = definedFormulaError(attr, attributes, false, lists);
        return error ? { references: [], error } : { references: [], note: definedNote(attr, lists, "Each element of this type calculates it over its own related elements.") };
      }
      // Calculated over the related elements, with the attributes as edited here.
      const unreadable = attr.type === "check" ? unreadableCheck(attr.formula) : null;
      const result = node ? previewRelated(node.id, attributes, attr.id) : null;
      if (unreadable) return { references: [], check: result?.check, error: unreadable };
      return result ? previewState(result) : undefined;
    },
    [lists, node, previewRelated],
  );
  const storeRelated = useCallback(
    (draft: string, attributes: NodeAttribute[], attributeId: string) =>
      node ? storeRelatedFormula(draft, formulaContext(node.id, attributes, attributeId)) : draft,
    [formulaContext, node],
  );
  // A type's formulas read what it inherits too; an element has all of it itself (#358).
  const typeId = projectType === "metamodel" && node?.type !== "part" ? node?.id : undefined;
  const inheritedOf = useMemo(
    () => (typeId ? (own: NodeAttribute[]) => inheritedBy(typeId, own) : undefined),
    [inheritedBy, typeId],
  );
  const attributeList = useAttributeList({ relatedState, storeRelated, inheritedOf });
  const { attributes, reset: resetAttributes, update: updateAttributes } = attributeList;
  const getAttributeKey = (attr: NodeAttribute) => attr.id;

  // The element as it was when the panel opened (each one opened gets its own panel). When the diagram
  // behind the panel changes, such as a calculated value that arrives, what is being typed stays.
  const [opened] = useState(node);
  useEffect(() => {
    if (opened) {
      const data = opened.data;
      setLabel(String(data?.label || ""));
      setDescription(String(data?.description || ""));
      setIsAbstract(data?.abstract === true);
      const slot = data?.slot && typeof data.slot === "object" ? (data.slot as { label?: string }) : null;
      setIsSlot(!!slot);
      setSlotLabel(slot?.label ?? "");
      setIsShared(data?.shared === true);
      setCompanions(companionsOf(data));
      setOptionLink(featureOf(data)?.link ?? null);
      setPresence(typeof data?.presence === "string" ? data.presence : "");
      setRepeat(typeof data?.repeat === "string" ? data.repeat : "");
      setValuesByOption(typeof data?.valuesByOption === "string" ? data.valuesByOption : "");
      setNodeTypeLabel(data?.type === "Part" ? "Object" : data?.type === "Action" ? "Behavior" : data?.type === "Agent" ? "Performer" : data?.type || "Object");
      setNodeTypeId(data?.typeId);
      setOwnStyle(pickElementStyle(data));
      setInheritStyle(opened.type === "part" && matchesTypeStyle(data));
    }
    resetAttributes(opened?.data?.attributes ?? []);
  }, [opened, resetAttributes]);

  useEffect(() => {
    if (nodeTypeId || kindNamed(nodeTypeLabel)) return;
    const match = typeChoices.find((def) => def.label === nodeTypeLabel);
    if (match) {
      setNodeTypeId(match.id);
    }
  }, [typeChoices, nodeTypeId, nodeTypeLabel]);

  const parentOptions = useMemo(() => {
    if (nodeTypeId) {
      const parent = availablePartDefNodes.find((candidate) => candidate.id === nodeTypeId);
      if (!parent) return [];
      const data = parent.data;
      return [
        {
          id: parent.id,
          label: data?.label || parent.id,
          attributes: (data?.attributes || []).map(normalizeAttribute),
        },
      ];
    }

    return parentNodes.map((parent) => {
      const data = parent.data;
      return {
        id: parent.id,
        label: data?.label || parent.id,
        attributes: (data?.attributes || []).map(normalizeAttribute),
      };
    });
  }, [availablePartDefNodes, nodeTypeId, parentNodes]);

  const kindDefaults = getDefaultStyleForType(node?.type === "part" ? "partdef" : node?.type);
  const inheritedStyle = useMemo<ElementStyle | null>(() => {
    if (!nodeTypeId) return null;
    const parent = availablePartDefNodes.find((candidate) => candidate.id === nodeTypeId);
    return typeStyle(parent?.data, getDefaultStyleForType(parent?.type));
  }, [availablePartDefNodes, nodeTypeId]);

  const shownStyle: ElementStyle =
    inheritStyle && inheritedStyle ? inheritedStyle : { ...ownStyle, icon: ownStyle.icon ?? kindDefaults.icon };

  /** Changing a setting gives the element its own style, starting from what it shows now. */
  const handleStyleChange = (patch: ElementStyle) => {
    setOwnStyle({ ...shownStyle, ...patch });
    setInheritStyle(false);
  };
  const handleInheritStyleChange = (checked: boolean) => {
    // Turning matching off keeps the look the element has now, so nothing jumps.
    if (!checked && inheritedStyle) setOwnStyle(inheritedStyle);
    setInheritStyle(checked);
  };

  const isPartNode = node?.type === "part";
  const canInheritStyle = isPartNode && Boolean(nodeTypeId);
  // Node-level rules are intentionally retired. Consistency rules now belong
  // to the view and are edited in the Model Rules workspace.

  useEffect(() => {
    if (!inheritDialogOpen) return;
    if (parentOptions.length === 0) {
      setSelectedParentId("");
      setSelectedInherited(new Set());
      return;
    }
    const nextParentId = parentOptions[0]?.id || "";
    setSelectedParentId(nextParentId);
    setSelectedInherited(new Set());
  }, [inheritDialogOpen, parentOptions]);

  useEffect(() => {
    if (!inheritDialogOpen) return;
    setSelectedInherited(new Set());
  }, [inheritDialogOpen, selectedParentId]);

  const selectedParent = parentOptions.find(
    (parent) => parent.id === selectedParentId,
  );

  const selectedParentAttributes = selectedParent?.attributes || [];
  const selectableParentAttributes = selectedParentAttributes.filter(
    (attr) => !!attr.id,
  );
  const inheritedKeySet = useMemo(() => {
    if (!selectedParentId) return new Set<string>();
    return new Set(
      attributes
        .filter((attr) => attr.inheritedFrom?.nodeId === selectedParentId)
        .map((attr) => attr.inheritedFrom?.attrId)
        .filter((attrId): attrId is string => !!attrId),
    );
  }, [attributes, selectedParentId]);

  const handleSave = () => {
    if (!node) return;
    onSave(node.id, {
      label,
      description,
      attributes: attributeList.getAttributesForSave(),
      type: nodeTypeLabel,
      typeId: nodeTypeId,
      // Every style key is written, so settings removed here are removed on the element too.
      ...Object.fromEntries(ELEMENT_STYLE_KEYS.map((key) => [key, undefined])),
      ...(inheritStyle && nodeTypeId ? {} : ownStyle),
      inheritStyle: inheritStyle && !!nodeTypeId,
      abstract: node.type !== "part" && isAbstract ? true : undefined,
      // Only a pattern's elements are slots.
      slot: isPatternView && node.type === "part" && isSlot ? { label: slotLabel.trim() || undefined } : undefined,
      shared: isPatternView && node.type === "part" && !isSlot && !optionLink && isShared ? true : undefined,
      feature: isPatternView && optionLink && !isSlot ? { link: optionLink } : undefined,
      presence: isPatternView && !optionLink && presence.trim() ? presence.trim() : undefined,
      repeat: isPatternView && !optionLink && !isSlot && repeat.trim() ? repeat.trim() : undefined,
      valuesByOption: isPatternView && !optionLink && valuesByOption.trim() ? valuesByOption.trim() : undefined,
      companions: node.type !== "part" && companions.length > 0 ? companions : undefined,
      rule: undefined,
    });
    onClose();
  };

  const handleDelete = () => {
    if (!node) return;
    onDelete(node.id);
  };

  const handleToggleInherited = (key: string, checked: boolean) => {
    setSelectedInherited((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  };

  const handleSelectAllInherited = () => {
    const allKeys = selectableParentAttributes
      .map((attr) => getAttributeKey(attr))
      .filter((key): key is string => !!key && !inheritedKeySet.has(key));
    setSelectedInherited(new Set(allKeys));
  };

  const handleSelectNoneInherited = () => {
    setSelectedInherited(new Set());
  };

  const handleConfirmInheritance = () => {
    if (!selectedParentAttributes.length) {
      setInheritDialogOpen(false);
      return;
    }

    const existingKeys = new Set(
      attributes
        .filter((attr) => attr.inheritedFrom?.nodeId === selectedParentId)
        .map((attr) => attr.inheritedFrom?.attrId)
        .filter((attrId): attrId is string => !!attrId),
    );
    const inheritedDrafts = selectedParentAttributes
      .filter((attr) => {
        const key = getAttributeKey(attr);
        return key ? selectedInherited.has(key) && !existingKeys.has(key) : false;
      })
      .map((attr, index) => ({
        source: attr,
        next: normalizeAttribute({
          ...attr,
          options: attr.options ? [...attr.options] : undefined,
          id: `attr_${Date.now()}_${index}`,
          inheritedFrom: {
            nodeId: selectedParentId,
            attrId: getAttributeKey(attr) || "",
          },
        }),
      }));

    if (inheritedDrafts.length) {
      const inheritedAttributeIdMap = new Map(
        inheritedDrafts.map(({ source, next }) => [source.id, next.id] as const),
      );
      updateAttributes((prev) => {
        const remappedInherited = inheritedDrafts.map(({ source, next }) => {
          if (!isCalculatedKind(source.type) || !source.formula?.trim()) {
            return next;
          }
          // Its own references get the new ids; those inside a Related Formula's aggregates name the related elements' attributes.
          return normalizeAttribute({ ...next, formula: remapOwnReferences(source.formula, inheritedAttributeIdMap) });
        });
        return [...prev, ...remappedInherited];
      });
    }

    setInheritDialogOpen(false);
  };

  /** Attributes of the element's type it does not have (created earlier, or the type gained them since). */
  const missingFromType = useMemo(() => {
    if (node?.type !== "part" || !nodeTypeId) return [];
    return missingTypeAttributes(attributes, nodeTypeId, availablePartDefNodes, typeParentMap);
  }, [attributes, availablePartDefNodes, node?.type, nodeTypeId, typeParentMap]);

  /** What was just added: the message stays, so that nothing moves under the pointer (#582). */
  const [addedFromType, setAddedFromType] = useState<NodeAttribute[]>([]);
  const addMissingFromType = () => {
    updateAttributes((prev) => [...prev, ...missingFromType]);
    setAddedFromType(missingFromType);
  };

  /** The other elements of the diagram that lack one of them too. */
  const { missingOf, addToAll } = useMissingTypeAttributes();
  const alsoMissing = useMemo(() => {
    if (missingFromType.length === 0) return 0;
    const ids = new Set(missingFromType.map((attr) => attr.id));
    return allNodes.filter((other) => other.id !== node?.id && missingOf(other).some((attr) => ids.has(attr.id))).length;
  }, [allNodes, missingFromType, missingOf, node?.id]);
  const addMissingToAll = () => {
    const ids = new Set(missingFromType.map((attr) => attr.id));
    // This one gets them too, and so does what is being edited here, which Apply writes over it.
    addToAll((attr) => ids.has(attr.id));
    addMissingFromType();
    toast({ title: `Added to all ${alsoMissing + 1} elements`, description: "Undo takes it back." });
  };
  const fromType = missingFromType.length > 0 ? missingFromType : addedFromType;

  /** For an element, what others got by hand; a type's attributes come with the type. */
  const suggestions = useMemo(
    () =>
      node?.type === "part" ? attributeSuggestions(attributes, allNodes.filter((other) => other.id !== node.id && other.type === "part").map((other) => other.data?.attributes)) : [],
    [allNodes, attributes, node?.id, node?.type],
  );

  /** In a model, what its related elements have can be added up; a type's or a pattern's formulas are written. */
  const sums = useMemo(
    () => (node?.type === "part" && projectType === "instance" && !isPatternView ? sumOffers(node.id, attributes, allNodes, allEdges) : []),
    [allEdges, allNodes, attributes, isPatternView, node?.id, node?.type, projectType],
  );

  /** Calculated attributes whose formula differs from the type's: changed on purpose here (#280). */
  const ownFormulas = useMemo(() => {
    if (node?.type !== "part" || !nodeTypeId) return [];
    // Compared as they are stored: while edited, a formula names a list's entries (`for "NH3"`), the type's holds their ids.
    const stored = attributes.map((attr) => (attr.formula ? { ...attr, formula: storeEntryNames(attr.formula, lists) } : attr));
    return formulasOwnToElement(stored, nodeTypeId, availablePartDefNodes, typeParentMap);
  }, [attributes, availablePartDefNodes, lists, node?.type, nodeTypeId, typeParentMap]);

  const applyTypeFormula = (attributeId: string) => {
    const own = ownFormulas.find((entry) => entry.attribute.id === attributeId);
    if (!own) return;
    updateAttributes((prev) =>
      recalculateDerivedAttributes(
        prev.map((attr) =>
          attr.id === attributeId ? { ...attr, formula: displayEntryNames(own.typeAttribute.formula ?? "", lists), unit: own.typeAttribute.unit } : attr,
        ),
      ),
    );
  };

  /** Attributes whose range is not their type's: a change to the type's does not reach them (#308). */
  const ownRanges = useMemo(() => {
    if (node?.type !== "part" || !nodeTypeId) return [];
    return rangesOwnToElement(attributes, nodeTypeId, availablePartDefNodes, typeParentMap);
  }, [attributes, availablePartDefNodes, node?.type, nodeTypeId, typeParentMap]);

  /** What the type gives the element: in a model, the metamodel decides what these are (#640). */
  const typeAttributes = useMemo(
    () => (isPartNode && projectType === "instance" && !isPatternView && nodeTypeId ? attributesForElementOfType(nodeTypeId, availablePartDefNodes, typeParentMap) : []),
    [availablePartDefNodes, isPartNode, isPatternView, nodeTypeId, projectType, typeParentMap],
  );
  const typeNamed = (id = nodeTypeId) => String(availablePartDefNodes.find((type) => type.id === id)?.data?.label || nodeTypeLabel);
  const definedBy = (attribute: NodeAttribute) => {
    if (!isDefinedByType(attribute, typeAttributes)) return undefined;
    const from = definitionOf(attribute, typeAttributes)?.inheritedFrom?.nodeId ?? nodeTypeId ?? "";
    const metamodel = referencedMetamodels.find(({ id }) => from.startsWith(`mm:${id}:`))?.name;
    return `the type ${typeNamed(from)}${metamodel ? ` of ${metamodel}` : ""}`;
  };
  const ownDefinitions = useMemo(() => definitionsOwnToElement(attributes, typeAttributes), [attributes, typeAttributes]);

  const applyTypeRange = (attributeId: string) => {
    const own = ownRanges.find((entry) => entry.attribute.id === attributeId);
    if (!own) return;
    updateAttributes((prev) => prev.map((attr) => (attr.id === attributeId ? { ...attr, range: rangeForUnit(rangeWithUnit(own.typeAttribute), attr.unit) } : attr)));
  };

  const hasDerivedFormulaErrors = attributeList.hasFormulaErrors;
  const hasDuplicateAttributeNames = attributeList.hasDuplicateNames;

  /** Applies and saves the element, since a balance reads the model as saved, and opens a new balance space around it. */
  const followOverTime = (stock: NodeAttribute) => {
    if (!node) return;
    handleSave();
    dispatchDiagramEvent("diagram-save-request", { viewId });
    openBalanceSpaces(undefined, { name: label.trim() || stock.name.trim(), members: [node.id], time: firstSpan(stock.formula) });
  };

  /** Applies what is typed, since the type is made of the element as it is in the diagram. */
  const makeTypeOfThis = () => {
    if (!node) return;
    handleSave();
    dispatchDiagramEvent("make-type-request", { viewId, nodeId: node.id });
  };

  const { requestClose, watch, applyOnEnter, question } = useUnappliedChanges({
    edited: [
      label, description, isAbstract, isSlot, slotLabel, isShared, companions, optionLink, presence, repeat, valuesByOption,
      nodeTypeLabel, nodeTypeId, inheritStyle || ownStyle, attributes,
    ],
    noun: node?.type === "part" ? "element" : "type",
    canApply: !hasDerivedFormulaErrors && !hasDuplicateAttributeNames,
    onApply: handleSave,
    onClose,
  });

  if (!node) return null;

  return (
    <>
      <Sheet open={open} onOpenChange={(isOpen) => !isOpen && requestClose()}>
      <SheetContent
        {...watch}
        className="w-full sm:max-w-[540px] overflow-y-auto px-4 sm:px-6"
        data-testid="node-attribute-panel"
        // Ready to be typed over: naming an element is what the panel is opened for most (#653).
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          nameField.current?.focus({ preventScroll: true });
          nameField.current?.select();
        }}
      >
        <SheetHeader className="relative">
          <div className="flex items-center justify-between pr-8">
            <div>
              <SheetTitle>{node.type === "part" ? "Edit element" : "Edit type"}</SheetTitle>
              <SheetDescription>{node.type === "part" ? "Name, attributes and appearance of this element." : "Name, attributes and appearance of this type. Elements of this type start from it."}</SheetDescription>
            </div>
            <Button 
              variant="ghost" 
              size="icon"
              className="text-muted-foreground hover:text-destructive"
              onClick={handleDelete}
              title="Delete"
              data-testid="button-delete-node"
            >
              <Trash2 className="w-5 h-5" />
            </Button>
          </div>
        </SheetHeader>

        <Tabs defaultValue="content" className="w-full mt-6">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="content">Content</TabsTrigger>
            <TabsTrigger value="style">Styling</TabsTrigger>
          </TabsList>

          <TabsContent value="content" className="space-y-6 py-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="node-label">Name</Label>
                <Input
                  ref={nameField}
                  id="node-label"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  onKeyDown={applyOnEnter}
                  placeholder="Name"
                  data-testid="input-node-label"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="node-type-select">{node.type === "part" ? "Type" : "Kind"}</Label>
                <Select
                  value={
                    nodeTypeId ||
                    kindNamed(nodeTypeLabel)?.builtInTypeId ||
                    typeChoices.find((def) => def.label === nodeTypeLabel)?.id ||
                    DEFAULT_KIND.builtInTypeId
                  }
                  onValueChange={(value) => {
                    const kind = ELEMENT_KINDS.find((entry) => entry.builtInTypeId === value);
                    if (kind) {
                      setNodeTypeLabel(kind.label);
                      setNodeTypeId(undefined);
                      setInheritStyle(false);
                      return;
                    }
                    const match = typeChoices.find((def) => def.id === value);
                    setNodeTypeLabel(match?.label || DEFAULT_KIND.label);
                    setNodeTypeId(match?.id);
                    setInheritStyle(true);
                  }}
                >
                  <SelectTrigger id="node-type-select" data-testid="select-node-type">
                    <SelectValue placeholder="Select type" />
                  </SelectTrigger>
                  <SelectContent>
                    {ELEMENT_KINDS.map((kind) => (
                      <SelectItem key={kind.id} value={kind.builtInTypeId}>
                        {kind.label} (Default)
                      </SelectItem>
                    ))}
                    {metamodelTypes.map((def) => (
                      <SelectItem key={def.id} value={def.id}>
                        {def.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {isPartNode && projectType === "instance" && !isPatternView && isWithoutType({ typeId: nodeTypeId }) ? (
                  <button
                    type="button"
                    className="text-xs text-primary hover:underline disabled:opacity-50"
                    onClick={makeTypeOfThis}
                    disabled={hasDerivedFormulaErrors || hasDuplicateAttributeNames}
                    title="A type of your own, such as Boat, with the attributes this element has"
                    data-testid="button-make-type"
                  >
                    Make a type of this…
                  </button>
                ) : null}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="node-description">Description</Label>
              <Textarea
                id="node-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Enter description"
                rows={3}
                data-testid="input-node-description"
              />
            </div>

            {node.type !== "part" && (
              <label className="flex items-start gap-2 text-sm" data-testid="type-abstract">
                <Checkbox
                  checked={isAbstract}
                  onCheckedChange={(checked) => setIsAbstract(checked === true)}
                  data-testid="checkbox-type-abstract"
                />
                <span>
                  <span className="font-medium">Abstract</span>
                  <span className="block text-xs text-muted-foreground">
                    Models use the types that specialize it, not this type itself.
                  </span>
                </span>
              </label>
            )}

            {isPatternView && node.type === "part" && (
              <div className="space-y-2 rounded-lg border border-violet-200 bg-violet-50/50 p-3" data-testid="pattern-slot-section">
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox
                    checked={isSlot}
                    onCheckedChange={(checked) => setIsSlot(checked === true)}
                    data-testid="checkbox-pattern-slot"
                  />
                  <span>
                    <span className="font-medium">Slot</span>
                    <span className="block text-xs text-muted-foreground">
                      Usually there already. Dropping the pattern onto an element of this type (or one that
                      specializes it) uses that element instead of a copy; its empty values are filled from here.
                    </span>
                  </span>
                </label>
                {isSlot && (
                  <Input
                    value={slotLabel}
                    onChange={(event) => setSlotLabel(event.target.value)}
                    placeholder={`What it stands for, e.g. Input ${nodeTypeLabel.toLowerCase()}`}
                    aria-label="Slot name"
                    data-testid="input-pattern-slot-label"
                  />
                )}
                {!isSlot && (
                  <div className="space-y-2">
                    <label className="flex items-start gap-2 text-sm">
                      <Checkbox
                        checked={!!optionLink}
                        onCheckedChange={(checked) => setOptionLink(checked === true ? "optional" : null)}
                        data-testid="checkbox-pattern-option"
                      />
                      <span>
                        <span className="font-medium">Option</span>
                        <span className="block text-xs text-muted-foreground">
                          Part of the pattern&apos;s options, chosen on insert; never copied. Draw a relationship from
                          an option to the ones that refine it, or name it &quot;requires&quot; or &quot;excludes&quot;.
                        </span>
                      </span>
                    </label>
                    {optionLink && (
                      <select
                        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                        value={optionLink}
                        onChange={(event) => setOptionLink(event.target.value as FeatureLink)}
                        aria-label="How the option is chosen"
                        data-testid="select-pattern-option-link"
                      >
                        {FEATURE_LINKS.map((link) => (
                          <option key={link} value={link}>
                            {link === "mandatory"
                              ? "Mandatory (always)"
                              : link === "optional"
                                ? "Optional"
                                : link === "alternative"
                                  ? "Alternative (exactly one of its siblings)"
                                  : "Or (at least one of its siblings)"}
                          </option>
                        ))}
                      </select>
                    )}
                    {!optionLink && (
                      <PresenceInput value={presence} onChange={setPresence} />
                    )}
                    {!optionLink && (
                      <OptionSettingInput
                        label="Repeat"
                        value={repeat}
                        onChange={setRepeat}
                        check={parseRepeat}
                        placeholder='12 if "12 modules"; 9 if "9 modules"; 8'
                        hint="How often it is copied, by option; the first that holds counts. {n} in its name is its number. {apartments} asks for the count on each insert."
                        testId="input-pattern-repeat"
                      />
                    )}
                    {!optionLink && (
                      <OptionSettingInput
                        label="Values by option or insert"
                        value={valuesByOption}
                        onChange={setValuesByOption}
                        check={parseValuesByOption}
                        placeholder={'[mass] = 96 if "9 modules"\n[mass] = 88 if "8 modules"'}
                        hint="One per line; the first that holds sets the value, otherwise the value above stays. [level] = {level} asks for it on each insert."
                        testId="input-pattern-values-by-option"
                        multiline
                      />
                    )}
                  </div>
                )}
                {!isSlot && !optionLink && (
                  <label className="flex items-start gap-2 text-sm">
                    <Checkbox
                      checked={isShared}
                      onCheckedChange={(checked) => setIsShared(checked === true)}
                      data-testid="checkbox-pattern-shared"
                    />
                    <span>
                      <span className="font-medium">Shared</span>
                      <span className="block text-xs text-muted-foreground">
                        One element per model, such as a standard requirement: the first insert copies it, later
                        inserts link to it.
                      </span>
                    </span>
                  </label>
                )}
              </div>
            )}

            {projectType === "metamodel" && !isPatternView && node.type !== "part" && (
              <TypeCompanionsEditor typeNodeId={node.id} value={companions} onChange={setCompanions} />
            )}
            {node.type === "part" && <ElementCompanionsSection nodeId={node.id} typeId={nodeTypeId} />}

            <AttributeListSection
              list={attributeList}
              ownerId={node.id}
              onEnter={applyOnEnter}
              onNewBalanceSpace={
                node.type === "part" && projectType === "instance" && !isPatternView && !hasDerivedFormulaErrors && !hasDuplicateAttributeNames
                  ? followOverTime
                  : undefined
              }
              ownerLabel={label}
              valueEditable={node.type === "part"}
              valueLabel={attributeValueLabel}
              allowUnique={projectType === "metamodel" && !isPatternView && node.type !== "part"}
              definedBy={definedBy}
              suggestions={suggestions}
              sums={sums}
              emptyText="No attributes yet. Add one to describe properties such as mass or range."
              actions={
                // Typed elements get their type's attributes when created; this copies
                // attributes from a general type (a Generalization parent).
                !nodeTypeId && parentOptions.length > 0 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setInheritDialogOpen(true)}
                    title="Copy attributes from the type this one specializes"
                    data-testid="button-inherit-attributes"
                  >
                    Copy from parent…
                  </Button>
                ) : null
              }
              notice={
                fromType.length > 0 || ownDefinitions.length > 0 || ownFormulas.length > 0 || ownRanges.length > 0 ? (
                  <div className="space-y-2">
                    {ownDefinitions.map(({ attribute, typeAttribute, differs }) => (
                      <div
                        key={attribute.id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm"
                        data-testid={`attribute-own-definition-${attribute.id}`}
                      >
                        <span>
                          <strong>{attribute.name}</strong> {ownDefinitionText(attribute, typeAttribute, differs, typeNamed())}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => attributeList.handleUseDefinition(attribute.id, typeAttribute)}
                          data-testid={`button-use-type-definition-${attribute.id}`}
                        >
                          Use the type's
                        </Button>
                      </div>
                    ))}
                    {ownFormulas.map(({ attribute }) => (
                      <div
                        key={attribute.id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm"
                        data-testid={`attribute-own-formula-${attribute.id}`}
                      >
                        <span>
                          <strong>{attribute.name}</strong> is calculated with a formula other than {nodeTypeLabel}&apos;s, so a change to
                          the type&apos;s formula does not reach it.
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => applyTypeFormula(attribute.id)}
                          data-testid={`button-use-type-formula-${attribute.id}`}
                        >
                          Use the type's
                        </Button>
                      </div>
                    ))}
                    {ownRanges.map(({ attribute, typeAttribute }) => (
                      <div
                        key={attribute.id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm"
                        data-testid={`attribute-own-range-${attribute.id}`}
                      >
                        <span>
                          <strong>{attribute.name}</strong> has {rangeText(attribute.range) ? "a range of its own" : "no range"}; {nodeTypeLabel}
                          &apos;s is {rangeText(typeAttribute.range, typeAttribute.unit)}.
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => applyTypeRange(attribute.id)}
                          data-testid={`button-use-type-range-${attribute.id}`}
                        >
                          Use the type's
                        </Button>
                      </div>
                    ))}
                    {fromType.length > 0 ? (
                  <div
                    className="flex items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm"
                    data-testid={missingFromType.length > 0 ? "attributes-missing-from-type" : "attributes-added-from-type"}
                  >
                    <span>
                      {nodeTypeLabel} defines {fromType.length === 1 ? "an attribute" : `${fromType.length} attributes`} this
                      element {missingFromType.length > 0 ? "does" : "did"} not have: {fromType.map((attr) => attr.name).join(", ")}.
                    </span>
                    <div className="flex shrink-0 gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={addMissingFromType}
                        disabled={missingFromType.length === 0}
                        data-testid="button-add-missing-attributes"
                      >
                        {missingFromType.length > 0 ? "Add" : "Added"}
                      </Button>
                      {alsoMissing > 0 ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={addMissingToAll}
                          title={`Also to the ${alsoMissing === 1 ? "other element" : `${alsoMissing} other elements`} of this diagram without it`}
                          data-testid="button-add-missing-to-all"
                        >
                          Add to all {alsoMissing + 1}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                    ) : null}
                  </div>
                ) : null
              }
            />

            {node.type === "part" && projectType === "instance" && !isPatternView ? (
              <ReachSection nodeId={node.id} onKeep={attributeList.handleAddRelatedFormula} />
            ) : null}

            <SameAsSection nodeId={node.id} ownAttributes={attributes} />
          </TabsContent>



          <TabsContent value="style">
          <NodeStyleTab
            canInheritStyle={canInheritStyle}
            inheritStyle={inheritStyle}
            typeLabel={nodeTypeLabel}
            style={shownStyle}
            defaultColor={inheritStyle && inheritedStyle?.color ? inheritedStyle.color : kindDefaults.color}
            onInheritStyleChange={handleInheritStyleChange}
            onStyleChange={handleStyleChange}
          />
          </TabsContent>
        </Tabs>

        {hasDuplicateAttributeNames ? (
          <p className="mt-4 text-sm text-destructive">
            Attribute names must be unique before you can apply.
          </p>
        ) : null}

        {hasDerivedFormulaErrors ? (
          <p className="mt-4 text-sm text-destructive" data-testid="text-formula-problem">
            {attributeList.formulaProblem} Fix it to apply your changes.
          </p>
        ) : null}

        <SheetFooter className="grid grid-cols-2 gap-2 mt-6 border-t pt-4">
          <Button variant="outline" onClick={onClose} data-testid="button-cancel-attributes">
            <X className="w-4 h-4 mr-1" />
            Cancel
          </Button>
          <Button
            onClick={handleSave}
            disabled={hasDerivedFormulaErrors || hasDuplicateAttributeNames}
            data-testid="button-save-attributes"
          >
            <Check className="w-4 h-4 mr-1" />
            Apply
          </Button>
        </SheetFooter>
        {/* Applying changes the diagram on screen; only "Save" in the header writes it. */}
        <p className="pt-2 text-right text-xs text-muted-foreground" data-testid="text-apply-hint">
          Apply updates the diagram, which saves itself.
        </p>
      </SheetContent>
      </Sheet>
      <InheritAttributesDialog
        open={inheritDialogOpen}
        onOpenChange={setInheritDialogOpen}
        parentOptions={parentOptions}
        selectedParentId={selectedParentId}
        onSelectedParentChange={setSelectedParentId}
        selectableParentAttributes={selectableParentAttributes}
        selectedInherited={selectedInherited}
        inheritedKeySet={inheritedKeySet}
        getAttributeKey={getAttributeKey}
        onToggleInherited={handleToggleInherited}
        onSelectAll={handleSelectAllInherited}
        onSelectNone={handleSelectNoneInherited}
        onConfirm={handleConfirmInheritance}
      />
      {question}
    </>
  );
}

/** A presence condition with its syntax checked as it is typed. */
export function PresenceInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  let problem: string | null = null;
  try {
    parsePresence(value);
  } catch (error) {
    problem = error instanceof Error ? error.message : "Invalid condition";
  }
  return (
    <div className="space-y-1">
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder='Only with options, e.g. Welding and not Manual'
        aria-label="Condition"
        data-testid="input-pattern-presence"
      />
      <p className={`text-xs ${problem ? "text-destructive" : "text-muted-foreground"}`}>
        {problem ?? "Empty: always copied. Names with spaces go in quotes."}
      </p>
    </div>
  );
}

/** A setting by option (repeat, values), its syntax checked as it is typed (#134). */
function OptionSettingInput({
  label,
  value,
  onChange,
  check,
  placeholder,
  hint,
  testId,
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  check: (text: string) => unknown;
  placeholder: string;
  hint: string;
  testId: string;
  multiline?: boolean;
}) {
  let problem: string | null = null;
  try {
    check(value);
  } catch (error) {
    problem = error instanceof Error ? error.message : "Invalid setting";
  }
  return (
    <div className="space-y-1">
      <span className="text-xs font-medium">{label}</span>
      {multiline ? (
        <Textarea
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          aria-label={label}
          className="min-h-16 text-sm"
          data-testid={testId}
        />
      ) : (
        <Input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={label} data-testid={testId} />
      )}
      <p className={`text-xs ${problem ? "text-destructive" : "text-muted-foreground"}`}>{problem ?? hint}</p>
    </div>
  );
}
