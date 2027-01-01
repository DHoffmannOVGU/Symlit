import type { Dispatch, SetStateAction } from "react";
import { isCalculatedAttribute, type AggregateExplanation } from "@shared/related-formula";
import { DateInput } from "./DateInput";
import { RelatedFormulaEditor } from "./RelatedFormulaEditor";
import { MultiselectValue } from "./MultiselectValue";
import { TableValueEditor } from "./TableValueEditor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { canBeUnique } from "@shared/unique-values";
import { Badge } from "@/components/ui/badge";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Plus,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { canBePerEntry, isPerEntry, listToCalculateFor, type ValueList } from "@shared/value-lists";
import { NewListFields } from "@/components/lists/NewListFields";
import { useValueListEditor } from "@/components/lists/ValueLists";
import { EntryValues, type EntryResult } from "./EntryValues";
import type { CheckRelationship, CheckResult } from "@shared/requirement-check";
import type { NodeAttribute } from "../../types";
import { canHaveRange, type AttributeRange } from "@shared/attribute-range";
import { isEnteredOrCalculated } from "@/lib/type-attributes";
import { AttributeRangeButton } from "./AttributeRangeButton";
import { CheckEditor } from "./CheckEditor";
import {
  attributeTypes,
  sanitizeAttributeOptions,
} from "./style-presets";
import {
  extractFormulaReferences,
  getDisplayFormula,
  getStoredFormulaFromDisplay,
} from "../../utils/attribute-formula";
import type { SumOffer } from "../../utils/sum-offers";
import type { FormulaAutocompleteState } from "./formula-utils";
import { UnitPicker } from "./UnitPicker";
import { FormulaUnitNote } from "./FormulaUnitNote";

/** The choice of one value in the "Holds" list; no list has this id. */
const ONE_VALUE = "one";
/** The choice that makes a list. */
const NEW_LIST = "new";
const HOLDS_CHOICE =
  "h-9 flex-1 border border-muted-foreground/30 text-sm data-[state=on]:border-foreground data-[state=on]:bg-foreground data-[state=on]:text-background";

export type DerivedAttributeStateMap = globalThis.Map<
  string,
  {
    value?: string;
    references: string[];
    error?: string;
    pending?: string;
    /** A Related Formula: what its aggregates looked at. */
    explanations?: AggregateExplanation[];
    /** A Check: what it gives, and for which elements. */
    check?: CheckResult;
    /** A Related Formula on a type: what happens instead of a value. */
    note?: string;
    /** The unit the formula works out from what it reads ("kW·h"), when it can tell (#56). */
    calculatedUnit?: string;
    /** Where units in the formula do not fit (kg + m, MWh shown as GWh). */
    unitProblems?: string[];
    /** With a value for each entry of a list: what it gives for each, by the entry's id. */
    entries?: Record<string, EntryResult>;
  }
>;

export interface AttributeRowEditorProps {
  /** The element (or type) the attribute belongs to. */
  nodeId?: string;
  attr: NodeAttribute;
  index: number;
  attributes: NodeAttribute[];
  duplicateAttributeNameSet: Set<string>;
  /** Shown under the name when another attribute has it. */
  duplicateNameMessage?: string;
  attributeValueLabel: string;
  /** The kinds of attribute offered; all by default. */
  typeOptions?: typeof attributeTypes;
  listOptionDraft: string;
  formulaDrafts: Record<string, string>;
  formulaAutocomplete: FormulaAutocompleteState | null;
  derivedAttributeState: DerivedAttributeStateMap;
  formulaTextareaRefs: React.MutableRefObject<
    Record<string, HTMLTextAreaElement | null>
  >;
  /** A number typed with its unit. */
  onQuantityChange: (id: string, value: string, unit: string) => void;
  onAttributeChange: (
    id: string,
    field: keyof NodeAttribute,
    value: string,
  ) => void;
  onAttributeTypeChange: (id: string, type: NodeAttribute["type"]) => void;
  /** The lists an attribute can have a value for each entry of (#473). */
  lists: ValueList[];
  onPerChange: (id: string, listId: string | undefined) => void;
  /** A list is being made for it (#537). */
  makingList: boolean;
  onMakingListChange: (making: boolean) => void;
  /** Which relationship leads to the elements a check is read on. */
  onChecksChange: (id: string, checks: CheckRelationship | undefined) => void;
  onEntryValuesChange: (id: string, values: Record<string, string>) => void;
  onListOptionDraftChange: (id: string, value: string) => void;
  onAddListOption: (id: string) => void;
  onRemoveListOption: (id: string, option: string) => void;
  onAutoResize: (el: HTMLTextAreaElement) => void;
  setFormulaDrafts: Dispatch<SetStateAction<Record<string, string>>>;
  setFormulaAutocomplete: Dispatch<
    SetStateAction<FormulaAutocompleteState | null>
  >;
  updateFormulaAutocomplete: (
    id: string,
    text: string,
    cursor: number,
  ) => void;
  applyFormulaAutocomplete: (id: string, name: string) => void;
  /** Focus the name field when shown (a new attribute). */
  autoFocusName?: boolean;
  /** Opens a new balance space with the element inside, for a Stock that is in none (#552). */
  onNewBalanceSpace?: () => void;
  /** Totals over the related elements, for a formula not written yet (#496). */
  sums?: SumOffer[];
  /** On a type: marks the attribute unique within the type, which Validate checks (#190). */
  onUniqueChange?: (id: string, unique: boolean) => void;
  /** The type defines it (#640): its name, kind, description and options are shown to read, and its range is set here. */
  definedByType?: boolean;
  onRangeChange?: (range: AttributeRange | undefined) => void;
}

export function AttributeRowEditor({
  nodeId,
  attr,
  index,
  attributes,
  duplicateAttributeNameSet,
  duplicateNameMessage = "Another attribute of this element already has this name.",
  attributeValueLabel,
  typeOptions = attributeTypes,
  listOptionDraft,
  formulaDrafts,
  formulaAutocomplete,
  derivedAttributeState,
  formulaTextareaRefs,
  onAttributeChange,
  onQuantityChange,
  onAttributeTypeChange,
  lists,
  onPerChange,
  makingList,
  onMakingListChange,
  onChecksChange,
  onEntryValuesChange,
  onListOptionDraftChange,
  onAddListOption,
  onRemoveListOption,
  onAutoResize,
  setFormulaDrafts,
  setFormulaAutocomplete,
  updateFormulaAutocomplete,
  applyFormulaAutocomplete,
  autoFocusName = false,
  onUniqueChange,
  onNewBalanceSpace,
  definedByType = false,
  onRangeChange,
  sums = [],
}: AttributeRowEditorProps) {
  const formulaSuggestions =
    formulaAutocomplete?.attrId === attr.id
      ? attributes
          .filter(
            (candidate) =>
              (candidate.id !== attr.id || attr.type === "stock") && candidate.name.trim().length > 0,
          )
          .filter((candidate) =>
            candidate.name
              .trim()
              .toLowerCase()
              .includes(formulaAutocomplete.query.trim().toLowerCase()),
          )
          .slice(0, 8)
      : [];

  const listEditor = useValueListEditor();
  // Of what the type defines, an element chooses only whether a number is entered or calculated.
  const kinds = definedByType
    ? typeOptions.filter(({ value }) => value === attr.type || (isEnteredOrCalculated(value) && isEnteredOrCalculated(attr.type)))
    : typeOptions;
  const list = lists.find(({ id }) => id === attr.per);
  const state = derivedAttributeState.get(attr.id);
  const holdsShown =
    canBePerEntry(attr.type) && (lists.length > 0 || isPerEntry(attr) || (!!listEditor && !attr.inheritedFrom && !definedByType));
  const entryLikeName = (among: ValueList) => among.entries.find(({ name }) => name.toLowerCase() === attr.name.trim().toLowerCase());
  const namedLikeEntry = !attr.inheritedFrom && !definedByType && !!list && !!entryLikeName(list);
  const takeNewList = (made: ValueList) => {
    onPerChange(attr.id, made.id);
    // What was entered as "protein" is the value for protein.
    const entry = entryLikeName(made);
    if (entry && attr.type === "number" && attr.value.trim()) onEntryValuesChange(attr.id, { [entry.id]: attr.value });
    onMakingListChange(false);
    // On to what is to be typed next: a name that fits all of them, or the first value.
    window.setTimeout(() => {
      const name = document.getElementById(`attr-name-${attr.id}`) as HTMLInputElement | null;
      if (entry || !attr.name.trim()) name?.select();
      else document.querySelector<HTMLInputElement>(`[data-testid="input-attr-entries-${index}"] input`)?.focus();
    });
  };
  const entryFields = (calculated: boolean) =>
    list ? (
      <EntryValues
        attr={attr}
        list={list}
        calculated={calculated}
        results={state?.entries}
        label={attributeValueLabel}
        testId={`input-attr-entries-${index}`}
        onChange={(values) => onEntryValuesChange(attr.id, values)}
      />
    ) : null;
  // A sum over what has a value for each nutrient is meant for each nutrient, more often than not.
  const wantedList = isPerEntry(attr) || attr.inheritedFrom || definedByType ? undefined : listToCalculateFor(state?.error, lists);
  const listsRead = lists.filter(({ id }) => attributes.some((candidate) => candidate.per === id));
  const example = listsRead.flatMap(({ entries }) => entries)[0];
  // How formulas read attributes with a value for each entry, once there are any.
  const listSyntax =
    wantedList && canBePerEntry(attr.type) ? (
      <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => onPerChange(attr.id, wantedList.id)} data-testid={`button-attr-for-each-${index}`}>
        Calculate it for each of {wantedList.name}
      </Button>
    ) : isCalculatedAttribute(attr) && attr.type !== "check" && example ? (
      <p className="text-[11px] leading-4 text-muted-foreground" data-testid={`list-syntax-${index}`}>
        An attribute with a value for each of {listsRead.map(({ name }) => name).join(", ")} is read for the entry being calculated;{" "}
        <code>[flow] for &quot;{example.name}&quot;</code> reads one entry, <code>sum([flow])</code> goes over all of them.
      </p>
    ) : null;

  return (
    <div className="space-y-4" data-testid={`attribute-row-${index}`}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_170px]">
            {definedByType ? null : (
              <div className="space-y-1">
                <Label className="text-xs" htmlFor={`attr-name-${attr.id}`}>Name</Label>
                <Input
                  id={`attr-name-${attr.id}`}
                  value={attr.name}
                  autoFocus={autoFocusName}
                  // A copy's name is there to be typed over.
                  onFocus={autoFocusName ? (e) => e.target.select() : undefined}
                  onChange={(e) =>
                    onAttributeChange(attr.id, "name", e.target.value)
                  }
                  placeholder="e.g. mass"
                  className="h-9 text-sm"
                  data-testid={`input-attr-name-${index}`}
                />
                {duplicateAttributeNameSet.has(
                  attr.name.trim().toLowerCase(),
                ) ? (
                  <p className="text-[11px] text-destructive">
                    {duplicateNameMessage}
                  </p>
                ) : null}
              </div>
            )}
            <div className="space-y-1">
              <Label className="text-xs">Kind</Label>
              {kinds.length < 2 ? (
                <p className="text-sm" data-testid={`text-attr-type-${index}`}>{kinds[0]?.label ?? attr.type}</p>
              ) : (
              <Select
                value={attr.type}
                onValueChange={(v) =>
                  onAttributeTypeChange(attr.id, v as NodeAttribute["type"])
                }
              >
                <SelectTrigger
                  className="h-9 text-sm"
                  data-testid={`select-attr-type-${index}`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {kinds.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              )}
            </div>
          </div>

          {definedByType ? (
            attr.description?.trim() ? (
              <p className="whitespace-pre-line text-sm text-muted-foreground" data-testid={`text-attr-description-${index}`}>{attr.description}</p>
            ) : null
          ) : (
            <div className="space-y-1">
              <Label className="text-xs" htmlFor={`attr-description-${attr.id}`}>Description</Label>
              <Textarea
                id={`attr-description-${attr.id}`}
                value={attr.description || ""}
                onChange={(e) => {
                  onAttributeChange(attr.id, "description", e.target.value);
                  onAutoResize(e.currentTarget);
                }}
                onInput={(e) => onAutoResize(e.currentTarget)}
                placeholder="What does this attribute mean? (optional)"
                className="min-h-16 h-auto text-sm resize-none"
                rows={2}
                data-testid={`input-attr-description-${index}`}
              />
            </div>
          )}

          {holdsShown ? (
            <div className="space-y-1">
              <Label className="text-xs">Holds</Label>
              {attr.inheritedFrom || definedByType ? (
                // Which it is belongs to the type: its elements' copies follow it.
                <p className="text-sm" data-testid={`text-attr-holds-${index}`}>
                  {isPerEntry(attr) ? `A value for each of ${list?.name ?? "a list that is not there"}` : "One value"}, as its type says
                </p>
              ) : lists.length === 0 && !isPerEntry(attr) ? (
                // Both in sight: nothing else says that an attribute can hold more than one value (#537).
                <ToggleGroup
                  type="single"
                  value={makingList ? NEW_LIST : ONE_VALUE}
                  onValueChange={(value) => value && onMakingListChange(value === NEW_LIST)}
                  className="w-full"
                  data-testid={`toggle-attr-holds-${index}`}
                >
                  <ToggleGroupItem value={ONE_VALUE} className={HOLDS_CHOICE}>
                    One value
                  </ToggleGroupItem>
                  <ToggleGroupItem value={NEW_LIST} className={HOLDS_CHOICE} data-testid={`button-attr-holds-several-${index}`}>
                    One for each of several
                  </ToggleGroupItem>
                </ToggleGroup>
              ) : (
                <Select
                  value={makingList ? NEW_LIST : (attr.per ?? ONE_VALUE)}
                  onValueChange={(value) => {
                    onMakingListChange(value === NEW_LIST);
                    if (value !== NEW_LIST) onPerChange(attr.id, value === ONE_VALUE ? undefined : value);
                  }}
                >
                  <SelectTrigger className="h-9 text-sm" data-testid={`select-attr-holds-${index}`}>
                    <SelectValue placeholder="A value for each entry of a list that is not there" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ONE_VALUE}>One value</SelectItem>
                    {lists.map(({ id, name }) => (
                      <SelectItem key={id} value={id}>
                        A value for each of {name}
                      </SelectItem>
                    ))}
                    {listEditor ? <SelectItem value={NEW_LIST}>A value for each of something else …</SelectItem> : null}
                  </SelectContent>
                </Select>
              )}
              {lists.length === 0 && !makingList && !isPerEntry(attr) && listEditor && !attr.inheritedFrom && !definedByType ? (
                <p className="text-[11px] leading-4 text-muted-foreground">Several: one for each month, gas or product, and one formula calculates them all.</p>
              ) : null}
              {makingList ? <NewListFields onMade={takeNewList} /> : null}
              {namedLikeEntry ? (
                <p className="text-xs text-amber-700" data-testid={`attr-named-like-entry-${index}`}>
                  “{attr.name.trim()}” is one of {list!.name} now. Give the attribute a name that fits all of them, such as “amount”.
                </p>
              ) : null}
            </div>
          ) : null}

          {onUniqueChange && canBeUnique(attr.type) && !isPerEntry(attr) ? (
            <label className="flex items-start gap-2 text-sm" htmlFor={`attr-unique-${attr.id}`}>
              <Checkbox
                id={`attr-unique-${attr.id}`}
                checked={attr.unique === true}
                onCheckedChange={(checked) => onUniqueChange(attr.id, checked === true)}
                className="mt-0.5"
                data-testid={`checkbox-attr-unique-${index}`}
              />
              <span>
                Unique within the type
                <span className="block text-xs text-muted-foreground">
                  Validate reports elements of this type (and its specializations) that share a value, such as two parts with one part number.
                </span>
              </span>
            </label>
          ) : null}

          {attr.type === "list" || attr.type === "multiselect" ? (
            <div className="space-y-2">
              {definedByType ? null : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-[220px_minmax(0,1fr)] sm:items-start">
                  <div className="space-y-1">
                    <Label className="text-xs">Add Option</Label>
                    <div className="flex gap-2">
                      <Input
                        value={listOptionDraft}
                        onChange={(e) =>
                          onListOptionDraftChange(attr.id, e.target.value)
                        }
                        onKeyDown={(e) => {
                          if (e.key !== "Enter") return;
                          e.preventDefault();
                          onAddListOption(attr.id);
                        }}
                        placeholder="Add option"
                        className="h-8 text-sm"
                        data-testid={`input-attr-options-${index}`}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 px-2"
                        onClick={() => onAddListOption(attr.id)}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Options</Label>
                    <div className="flex min-h-11 flex-wrap gap-2 rounded-md border border-border/70 bg-muted/20 p-2">
                      {sanitizeAttributeOptions(attr.options).length > 0 ? (
                        sanitizeAttributeOptions(attr.options).map((option) => (
                          <Badge
                            key={option}
                            variant="secondary"
                            className="flex items-center gap-1 rounded-full px-2.5 py-1 text-xs"
                          >
                            <span>{option}</span>
                            <button
                              type="button"
                              className="inline-flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                              onClick={() => onRemoveListOption(attr.id, option)}
                              aria-label={`Remove option ${option}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </Badge>
                        ))
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          No options yet.
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              )}
              <div className="space-y-1">
                <Label className="text-xs">{attributeValueLabel}</Label>
                {attr.type === "multiselect" ? (
                  <MultiselectValue
                    options={sanitizeAttributeOptions(attr.options)}
                    value={attr.value}
                    onChange={(value) => onAttributeChange(attr.id, "value", value)}
                    ariaLabel={`${attr.name || "Attribute"} ${attributeValueLabel.toLowerCase()}`}
                    className="w-full max-w-none"
                    testId={`input-attr-value-${index}`}
                  />
                ) : sanitizeAttributeOptions(attr.options).length > 0 ? (
                  <Select
                    value={
                      sanitizeAttributeOptions(attr.options).includes(
                        attr.value,
                      )
                        ? attr.value
                        : undefined
                    }
                    onValueChange={(value) =>
                      onAttributeChange(attr.id, "value", value)
                    }
                  >
                    <SelectTrigger
                      className="h-8 text-sm"
                      data-testid={`input-attr-value-${index}`}
                    >
                      <SelectValue placeholder="Select option" />
                    </SelectTrigger>
                    <SelectContent>
                      {sanitizeAttributeOptions(attr.options).map((option) => (
                        <SelectItem key={option} value={option}>
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <div className="flex h-8 items-center rounded-md border border-dashed border-muted-foreground/30 px-3 text-xs text-muted-foreground">
                    {definedByType ? "The type has no options to choose from yet." : "Add list options to choose a default value."}
                  </div>
                )}
              </div>
            </div>
          ) : attr.type === "table" ? (
            <TableValueEditor
              value={attr.value ?? ""}
              label={attributeValueLabel}
              index={index}
              onChange={(value) => onAttributeChange(attr.id, "value", value)}
            />
          ) : attr.type === "check" ? (
            <CheckEditor
              nodeId={nodeId}
              index={index}
              attr={attr}
              state={state}
              onFormulaChange={(formula) => onAttributeChange(attr.id, "formula", formula)}
              onChecksChange={(checks) => onChecksChange(attr.id, checks)}
              onAutoResize={onAutoResize}
            />
          ) : attr.type === "related" || attr.type === "stock" ? (
            <>
            <RelatedFormulaEditor
              nodeId={nodeId}
              index={index}
              attr={attr}
              attributes={attributes}
              draft={formulaDrafts[attr.id]}
              state={derivedAttributeState.get(attr.id)}
              onDraftChange={(text) => setFormulaDrafts((prev) => ({ ...prev, [attr.id]: text }))}
              onStoredChange={(formula) => onAttributeChange(attr.id, "formula", formula)}
              onAutoResize={onAutoResize}
              sums={sums}
              entries={state?.entries ? entryFields(true) : null}
              onNewBalanceSpace={onNewBalanceSpace}
            />
            {listSyntax}
            </>
          ) : attr.type === "derived" ? (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label className="text-xs">Formula</Label>
                <div className="relative">
                  <Textarea
                    ref={(element) => {
                      formulaTextareaRefs.current[attr.id] = element;
                    }}
                    value={
                      formulaDrafts[attr.id] ??
                      getDisplayFormula(
                        attr.formula ?? "",
                        attributes,
                        attr.id,
                      )
                    }
                    onChange={(e) => {
                      const nextDraft = e.target.value;
                      setFormulaDrafts((prev) => ({
                        ...prev,
                        [attr.id]: nextDraft,
                      }));
                      onAttributeChange(
                        attr.id,
                        "formula",
                        getStoredFormulaFromDisplay(
                          nextDraft,
                          attributes,
                          attr.id,
                        ),
                      );
                      onAutoResize(e.currentTarget);
                      updateFormulaAutocomplete(
                        attr.id,
                        nextDraft,
                        e.currentTarget.selectionStart ?? nextDraft.length,
                      );
                    }}
                    onInput={(e) => onAutoResize(e.currentTarget)}
                    onClick={(e) =>
                      updateFormulaAutocomplete(
                        attr.id,
                        formulaDrafts[attr.id] ??
                          getDisplayFormula(
                            attr.formula ?? "",
                            attributes,
                            attr.id,
                          ),
                        e.currentTarget.selectionStart ??
                          (
                            formulaDrafts[attr.id] ??
                            getDisplayFormula(
                              attr.formula ?? "",
                              attributes,
                              attr.id,
                            )
                          ).length,
                      )
                    }
                    onKeyUp={(e) =>
                      updateFormulaAutocomplete(
                        attr.id,
                        e.currentTarget.value,
                        e.currentTarget.selectionStart ??
                          e.currentTarget.value.length,
                      )
                    }
                    onBlur={() => {
                      window.setTimeout(() => {
                        setFormulaAutocomplete((prev) =>
                          prev?.attrId === attr.id ? null : prev,
                        );
                      }, 100);
                    }}
                    onKeyDown={(e) => {
                      const autocompleteIsActive =
                        formulaAutocomplete?.attrId === attr.id;
                      if (
                        !autocompleteIsActive ||
                        formulaSuggestions.length === 0
                      ) {
                        return;
                      }

                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setFormulaAutocomplete((prev) =>
                          prev
                            ? {
                                ...prev,
                                selectedIndex:
                                  (prev.selectedIndex + 1) %
                                  formulaSuggestions.length,
                              }
                            : prev,
                        );
                        return;
                      }

                      if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setFormulaAutocomplete((prev) =>
                          prev
                            ? {
                                ...prev,
                                selectedIndex:
                                  (prev.selectedIndex -
                                    1 +
                                    formulaSuggestions.length) %
                                  formulaSuggestions.length,
                              }
                            : prev,
                        );
                        return;
                      }

                      if (e.key === "Enter" || e.key === "Tab") {
                        e.preventDefault();
                        const selected =
                          formulaSuggestions[
                            Math.min(
                              formulaAutocomplete?.selectedIndex ?? 0,
                              formulaSuggestions.length - 1,
                            )
                          ];
                        if (selected) {
                          applyFormulaAutocomplete(
                            attr.id,
                            selected.name.trim(),
                          );
                        }
                        return;
                      }

                      if (e.key === "Escape") {
                        setFormulaAutocomplete((prev) =>
                          prev?.attrId === attr.id ? null : prev,
                        );
                      }
                    }}
                    placeholder="[Length] * [Width] * [Height]"
                    className="min-h-16 h-auto resize-none font-mono text-sm"
                    rows={2}
                    data-testid={`input-attr-formula-${index}`}
                  />
                  {formulaAutocomplete?.attrId === attr.id ? (
                    <div className="absolute left-0 right-0 top-[calc(100%+0.35rem)] z-20 overflow-hidden rounded-md border bg-popover shadow-lg">
                      {formulaSuggestions.map((candidate, candidateIndex) => (
                        <button
                          key={candidate.id}
                          type="button"
                          className={cn(
                            "flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors",
                            candidateIndex === formulaAutocomplete.selectedIndex
                              ? "bg-accent text-accent-foreground"
                              : "hover:bg-accent/60",
                          )}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            applyFormulaAutocomplete(
                              attr.id,
                              candidate.name.trim(),
                            );
                          }}
                        >
                          <span className="font-medium">{candidate.name}</span>
                          <span className="ml-auto text-xs text-muted-foreground">
                            {candidate.type}
                          </span>
                        </button>
                      ))}
                      {formulaSuggestions.length === 0 ? (
                        <div className="px-3 py-2 text-sm text-muted-foreground">
                          No matching attributes.
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Type `[` to open attribute suggestions. Keep typing to
                  filter, then use arrow keys with `Enter` or `Tab` to insert.
                </p>
                <p className="text-[11px] text-muted-foreground" data-testid={`formula-syntax-${index}`}>
                  Use + - * /, parentheses, numbers such as 0.5 and functions
                  such as min, max, sum, avg or round([x], 1). Other attributes
                  of this element go in square brackets, by name.
                </p>
                {listSyntax}
                {extractFormulaReferences(
                  formulaDrafts[attr.id] ??
                    getDisplayFormula(attr.formula ?? "", attributes, attr.id),
                  attributes,
                  attr.id,
                ).length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {extractFormulaReferences(
                      formulaDrafts[attr.id] ??
                        getDisplayFormula(
                          attr.formula ?? "",
                          attributes,
                          attr.id,
                        ),
                      attributes,
                      attr.id,
                    ).map((reference, refIndex) => (
                      <Badge
                        key={`${reference.name}-${reference.start}-${refIndex}`}
                        variant="secondary"
                        className={cn(
                          "text-[10px]",
                          reference.missing &&
                            "border-destructive/40 text-destructive",
                        )}
                      >
                        {reference.name}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
              <div
                className={cn(
                  "grid grid-cols-1 gap-2 sm:grid-cols-2",
                  !attr.unit.trim() && "sm:grid-cols-[minmax(0,1fr)_180px]",
                )}
              >
                <div className="space-y-1">
                  <Label className="text-xs">Calculated Value</Label>
                  <div
                    className={cn(
                      "min-h-8 rounded-md border px-3 py-2 text-sm",
                      derivedAttributeState.get(attr.id)?.error
                        ? "border-destructive/50 bg-destructive/5 text-destructive"
                        : "border-border/70 bg-muted/20",
                    )}
                    data-testid={`input-attr-value-${index}`}
                  >
                    {derivedAttributeState.get(attr.id)?.error ||
                      (state?.entries ? entryFields(true) : null) ||
                      state?.note ||
                      derivedAttributeState.get(attr.id)?.value ||
                      (derivedAttributeState.get(attr.id)?.pending
                        ? `Not calculated yet: ${derivedAttributeState.get(attr.id)?.pending}`
                        : "Enter a formula")}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Unit</Label>
                  <UnitPicker
                    value={attr.unit}
                    onChange={(unit) => onAttributeChange(attr.id, "unit", unit)}
                    testId={`input-attr-unit-${index}`}
                  />
                </div>
              </div>
              <FormulaUnitNote state={derivedAttributeState.get(attr.id)} unit={attr.unit} index={index} />
              {derivedAttributeState.get(attr.id)?.references?.length ? (
                <p className="text-[11px] text-muted-foreground">
                  Depends on{" "}
                  {derivedAttributeState.get(attr.id)?.references.join(", ")}.
                </p>
              ) : null}
            </div>
          ) : (
            <div
              className={cn(
                "grid grid-cols-1 sm:grid-cols-2 gap-2",
                attr.type !== "number" && "sm:grid-cols-1",
              )}
            >
              <div className="space-y-1">
                <Label className="text-xs">{attributeValueLabel}</Label>
                {isPerEntry(attr) ? (
                  entryFields(false) ?? <p className="text-xs text-destructive">The list it has values for is not there any more. Choose what it holds.</p>
                ) : attr.type === "boolean" ? (
                  <ToggleGroup
                    type="single"
                    value={attr.value === "true" ? "true" : "false"}
                    onValueChange={(value) => {
                      if (!value) return;
                      onAttributeChange(attr.id, "value", value);
                    }}
                    className="w-full"
                    data-testid={`input-attr-value-${index}`}
                  >
                    <ToggleGroupItem
                      value="true"
                      className="flex-1 border border-muted-foreground/30 data-[state=on]:bg-foreground data-[state=on]:text-background data-[state=on]:border-foreground"
                    >
                      Yes
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      value="false"
                      className="flex-1 border border-muted-foreground/30 data-[state=on]:bg-foreground data-[state=on]:text-background data-[state=on]:border-foreground"
                    >
                      No
                    </ToggleGroupItem>
                  </ToggleGroup>
                ) : attr.type === "string" ? (
                  <Textarea
                    value={attr.value}
                    onChange={(e) => {
                      onAttributeChange(attr.id, "value", e.target.value);
                      onAutoResize(e.currentTarget);
                    }}
                    onInput={(e) => onAutoResize(e.currentTarget)}
                    placeholder="Enter text"
                    className="min-h-8 h-auto text-sm resize-none"
                    rows={1}
                    data-testid={`input-attr-value-${index}`}
                  />
                ) : attr.type === "date" ? (
                  <DateInput
                    value={attr.value}
                    onChange={(e) => onAttributeChange(attr.id, "value", e.target.value)}
                    className="h-8 text-sm"
                    data-testid={`input-attr-value-${index}`}
                  />
                ) : (
                  <NumberInput
                    value={attr.value}
                    onValueChange={(value) => onAttributeChange(attr.id, "value", value)}
                    unit={attr.unit}
                    onQuantityChange={(value, unit) => onQuantityChange(attr.id, value, unit)}
                    placeholder="e.g. 150"
                    className="h-8 text-sm"
                    data-testid={`input-attr-value-${index}`}
                  />
                )}
              </div>
              {attr.type === "number" ? (
                <div className="space-y-1">
                  <Label className="text-xs">Unit</Label>
                  <UnitPicker
                    value={attr.unit}
                    onChange={(unit) => onAttributeChange(attr.id, "unit", unit)}
                    testId={`input-attr-unit-${index}`}
                  />
                </div>
              ) : null}
            </div>
          )}

          {definedByType && onRangeChange && canHaveRange(attr.type) ? (
            <div className="space-y-1">
              <Label className="text-xs">Range</Label>
              <div>
                <AttributeRangeButton
                  labelled
                  attributeName={attr.name}
                  range={attr.range}
                  unit={attr.unit.trim() || state?.calculatedUnit}
                  index={index}
                  onChange={onRangeChange}
                />
              </div>
            </div>
          ) : null}
    </div>
  );
}
