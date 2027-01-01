import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Plus, Sigma } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useValueLists } from "@/components/lists/ValueLists";
import { AttributeEditorDialog } from "./AttributeEditorDialog";
import { AttributeRowEditor } from "./AttributeRowEditor";
import { AttributeSummaryRow } from "./AttributeSummaryRow";
import { attributeTypes } from "./style-presets";
import type { AttributeRange } from "@shared/attribute-range";
import type { NodeAttribute } from "../../types";
import type { AttributeList } from "./useAttributeList";
import type { SumOffer } from "../../utils/sum-offers";

interface AttributeListSectionProps {
  list: AttributeList;
  /** The element, type or relationship the attributes belong to. */
  ownerId: string;
  /** Its name, for the attribute editor's title. */
  ownerLabel: string;
  /** What it is, for messages: "element", "relationship". */
  ownerNoun?: string;
  /** Values are entered in the list (model elements and relationships); otherwise they are defaults. */
  valueEditable: boolean;
  valueLabel: string;
  /** The kinds of attribute offered; all by default. */
  typeOptions?: typeof attributeTypes;
  /** Buttons next to "Add attribute". */
  actions?: ReactNode;
  /** Shown above the list, such as the attributes the type defines that are missing. */
  notice?: ReactNode;
  emptyText: string;
  /** Attributes others have, each to add with one click, its value then to be entered. */
  suggestions?: NodeAttribute[];
  /** Totals over the related elements, each there with one click (#496). */
  sums?: SumOffer[];
  /** A type's attributes can be marked unique within the type (#190). */
  allowUnique?: boolean;
  /** Keeps what is edited and opens a new balance space with the element inside (#552); its reason when it cannot. */
  onNewBalanceSpace?: (stock: NodeAttribute) => void;
  /** Enter in a value's field (#569). */
  onEnter?: (event: KeyboardEvent) => void;
  /** On a model's element: whose definition an attribute has, when it is its type's (#640). */
  definedBy?: (attribute: NodeAttribute) => string | undefined;
}

/** The attributes of an element, type or relationship: the list, Add attribute, and the editor for one. */
export function AttributeListSection({
  list,
  ownerId,
  ownerLabel,
  ownerNoun = "element",
  valueEditable,
  valueLabel,
  typeOptions = attributeTypes,
  actions,
  notice,
  emptyText,
  suggestions = [],
  sums = [],
  allowUnique = false,
  onNewBalanceSpace,
  onEnter,
  definedBy,
}: AttributeListSectionProps) {
  const { attributes, editingAttribute, duplicateAttributeNameSet } = list;
  const lists = useValueLists();
  // The attribute a list is being made for (#537): its window stays open until the list is there.
  const [makingListFor, setMakingListFor] = useState<string | null>(null);
  const editedAttribute = editingAttribute ? attributes.find((attr) => attr.id === editingAttribute.id) : undefined;
  // As it was when its window opened: one being written is the element's own, whatever its name spells on the way.
  const opened = editingAttribute?.isNew ? undefined : editingAttribute?.before.find(({ id }) => id === editingAttribute.id);
  const definer = opened && definedBy?.(opened);
  const setRange = (id: string, range: AttributeRange | undefined) =>
    list.update((previous) => previous.map((candidate) => (candidate.id === id ? { ...candidate, range } : candidate)));
  const editedAttributeProblem = !editedAttribute
    ? null
    : !editedAttribute.name.trim()
      ? "Give the attribute a name."
      : duplicateAttributeNameSet.has(editedAttribute.name.trim().toLowerCase())
        ? `Another attribute of this ${ownerNoun} already has this name.`
        : null;

  const nameWithUnit = (attr: NodeAttribute) => `${attr.name.trim()}${attr.unit?.trim() ? `, ${attr.unit.trim()}` : ""}`;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Label>Attributes</Label>
        <div className="flex items-center gap-2">
          {actions}
          <Button type="button" variant="outline" size="sm" onClick={list.handleAddAttribute} data-testid="button-add-attribute">
            <Plus className="w-4 h-4 mr-1" />
            Add attribute
          </Button>
        </div>
      </div>

      {sums.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground" data-testid="sum-offers">
          <span>Add up its related elements:</span>
          {sums.map((sum) => (
            <Button
              key={sum.attribute.id}
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-xs"
              title={`Adds up the ${sum.attribute.name.trim()} of ${sum.count} related elements, and follows them`}
              onClick={() => list.handleAddSum(sum)}
              data-testid={`button-add-sum-${sum.attribute.name.trim()}`}
            >
              <Sigma className="mr-1 h-3 w-3" />
              Sum of {nameWithUnit(sum.attribute)}
            </Button>
          ))}
        </div>
      ) : null}

      {suggestions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground" data-testid="attribute-suggestions">
          <span>On other {ownerNoun}s:</span>
          {suggestions.map((attr) => {
            const text = nameWithUnit(attr);
            return (
              <Button
                key={attr.id}
                type="button"
                variant="outline"
                size="sm"
                className="h-6 px-2 text-xs"
                title={`Add "${text}" to this ${ownerNoun}`}
                onClick={() => list.handleAddLike(attr)}
                data-testid={`button-add-suggested-${attr.name.trim()}`}
              >
                <Plus className="mr-1 h-3 w-3" />
                {text}
              </Button>
            );
          })}
        </div>
      ) : null}

      {notice}

      {attributes.length === 0 && !notice ? (
        <p className="text-sm text-muted-foreground text-center py-4 border border-dashed rounded-lg">{emptyText}</p>
      ) : null}

      <div className="space-y-2">
        {attributes.map((attr, index) =>
          editingAttribute?.isNew && editingAttribute.id === attr.id ? null : (
            <AttributeSummaryRow
              key={attr.id}
              attr={attr}
              index={index}
              valueEditable={valueEditable}
              valueLabel={valueLabel}
              derived={list.derivedAttributeState.get(attr.id)}
              lists={lists}
              onValueChange={(value) => list.handleAttributeChange(attr.id, "value", value)}
              onQuantityChange={(value, unit) => list.handleQuantityChange(attr.id, value, unit)}
              onEnter={onEnter}
              onNewBalanceSpace={onNewBalanceSpace && (() => onNewBalanceSpace(attr))}
              onEntryValuesChange={(values) => list.handleEntryValuesChange(attr.id, values)}
              onEdit={() => list.openAttributeEditor(attr.id)}
              definedByType={!!definedBy?.(attr)}
              autoFocusValue={list.focusValueOf === attr.id}
              onDuplicate={() => list.handleDuplicateAttribute(attr.id)}
              onRemove={() => list.handleRemoveAttribute(attr.id)}
              onMetadataChange={(metadata) =>
                list.update((previous) =>
                  previous.map((candidate) =>
                    candidate.id === attr.id ? { ...candidate, metadata: metadata.length ? metadata : undefined } : candidate,
                  ),
                )
              }
              onRangeChange={(range) => setRange(attr.id, range)}
            />
          ),
        )}
      </div>

      <AttributeEditorDialog
        open={!!editedAttribute}
        isNew={!!editingAttribute?.isNew}
        elementLabel={ownerLabel}
        problem={editedAttributeProblem}
        next={editedAttribute && makingListFor === editedAttribute.id ? "Press Use these first, or choose One value." : null}
        onDone={() => list.closeAttributeEditor(true)}
        onCancel={() => {
          setMakingListFor(null);
          list.closeAttributeEditor(false);
        }}
        title={definer ? editedAttribute?.name : undefined}
        description={definer && `Its name, kind, description and options are defined in ${definer}, the same for all its elements.`}
        onDelete={
          definer
            ? undefined
            : () => {
                if (editedAttribute) list.handleRemoveAttribute(editedAttribute.id);
                list.setEditingAttribute(null);
              }
        }
      >
        {editedAttribute ? (
          <TooltipProvider delayDuration={0}>
            <AttributeRowEditor
              nodeId={ownerId}
              definedByType={!!definer}
              sums={sums}
              onRangeChange={(range) => setRange(editedAttribute.id, range)}
              attr={editedAttribute}
              index={attributes.indexOf(editedAttribute)}
              attributes={list.readable}
              autoFocusName={editingAttribute?.isNew}
              duplicateAttributeNameSet={duplicateAttributeNameSet}
              duplicateNameMessage={`Another attribute of this ${ownerNoun} already has this name.`}
              attributeValueLabel={valueLabel}
              typeOptions={typeOptions}
              listOptionDraft={list.listOptionDrafts[editedAttribute.id] ?? ""}
              formulaDrafts={list.formulaDrafts}
              formulaAutocomplete={list.formulaAutocomplete}
              derivedAttributeState={list.derivedAttributeState}
              formulaTextareaRefs={list.formulaTextareaRefs}
              onAttributeChange={list.handleAttributeChange}
              onNewBalanceSpace={onNewBalanceSpace && !editedAttributeProblem ? () => onNewBalanceSpace(editedAttribute) : undefined}
              onQuantityChange={list.handleQuantityChange}
              onAttributeTypeChange={list.handleAttributeTypeChange}
              lists={lists}
              onPerChange={list.handlePerChange}
              makingList={makingListFor === editedAttribute.id}
              onMakingListChange={(making) => setMakingListFor(making ? editedAttribute.id : null)}
              onChecksChange={list.handleChecksChange}
              onEntryValuesChange={list.handleEntryValuesChange}
              onListOptionDraftChange={list.handleListOptionDraftChange}
              onAddListOption={list.handleAddListOption}
              onRemoveListOption={list.handleRemoveListOption}
              onAutoResize={list.handleAutoResize}
              setFormulaDrafts={list.setFormulaDrafts}
              setFormulaAutocomplete={list.setFormulaAutocomplete}
              updateFormulaAutocomplete={list.updateFormulaAutocomplete}
              applyFormulaAutocomplete={list.applyFormulaAutocomplete}
              onUniqueChange={
                allowUnique
                  ? (id, unique) =>
                      list.update((previous) =>
                        previous.map((attr) => {
                          if (attr.id !== id) return attr;
                          const { unique: _was, ...rest } = attr;
                          return unique ? { ...rest, unique: true } : rest;
                        }),
                      )
                  : undefined
              }
            />
          </TooltipProvider>
        ) : null}
      </AttributeEditorDialog>
    </div>
  );
}
