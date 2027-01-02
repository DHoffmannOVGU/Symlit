import type { KeyboardEvent } from "react";
import { DateInput } from "./DateInput";
import { Copy, Pencil, Trash2 } from "lucide-react";
import { isCalculatedKind, isNumericKind } from "@shared/attribute-kinds";
import type { CheckResult } from "@shared/requirement-check";
import { describeCheck } from "@shared/requirement-check-issues";
import { displayAttributeValue } from "@shared/attribute-values";
import { describeLookupTable } from "@shared/lookup-table";
import { MultiselectValue } from "./MultiselectValue";
import { AttributeMetadataButton } from "./AttributeMetadataButton";
import { AttributeRangeButton } from "./AttributeRangeButton";
import { canHaveRange, entriesRangeProblem, rangeProblem, rangeText, type AttributeRange } from "@shared/attribute-range";
import type { AttributeMetadataEntry } from "@shared/attribute-metadata";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { entriesText, isPerEntry, type ValueList } from "@shared/value-lists";
import { EntryValues, type EntryResult } from "./EntryValues";
import { NewBalanceSpaceButton } from "./NewBalanceSpaceButton";
import type { NodeAttribute } from "../../types";
import { attributeTypes, sanitizeAttributeOptions } from "./style-presets";

interface AttributeSummaryRowProps {
  attr: NodeAttribute;
  index: number;
  /** Instance elements set values right in the list. */
  valueEditable: boolean;
  /** Calculated value of a derived attribute, or its error. */
  derived?: { value?: string; error?: string; pending?: string; calculatedUnit?: string; unitProblems?: string[]; entries?: Record<string, EntryResult>; check?: CheckResult };
  /** Label for the value: "Value" on instances, "Default" on types. */
  valueLabel: string;
  /** The lists attributes can have values for, and a change of those values. */
  lists: ValueList[];
  onEntryValuesChange: (values: Record<string, string>) => void;
  onValueChange: (value: string) => void;
  /** A number typed with a unit, which becomes the attribute's. */
  onQuantityChange: (value: string, unit: string) => void;
  /** Enter in the value's field, which finishes the work as in the name field. */
  onEnter?: (event: KeyboardEvent) => void;
  /** Opens a new balance space with the element inside (#552). */
  onNewBalanceSpace?: () => void;
  onEdit: () => void;
  /** The attribute is the type's (#640): it is not duplicated or removed here, and its range is in its window. */
  definedByType?: boolean;
  /** The type's attribute and the type's name, where the type gives another value (#317), and takes that value. */
  typeValue?: { typeAttribute: NodeAttribute; typeName: string };
  onUseTypeValue?: () => void;
  /** Adds a copy of the attribute under another name. */
  onDuplicate: () => void;
  onRemove: () => void;
  /** Focus the value's field when shown (an attribute added with only its value to enter). */
  autoFocusValue?: boolean;
  /** Sets the attribute's metadata (#54). */
  onMetadataChange: (metadata: AttributeMetadataEntry[]) => void;
  /** Sets a number's range, entered or calculated: its lowest and highest value. */
  onRangeChange: (range: AttributeRange | undefined) => void;
}

const typeLabel = (type: NodeAttribute["type"]) =>
  attributeTypes.find((candidate) => candidate.value === type)?.label ?? type;

/** Shown value of an attribute, as text. */
function formatValue(attr: NodeAttribute, derived?: { value?: string; error?: string }) {
  if (isCalculatedKind(attr.type)) return derived?.error ? "Invalid formula" : derived?.value || "–";
  if (attr.type === "boolean") return attr.value === "true" ? "Yes" : "No";
  if (attr.type === "table") return describeLookupTable(attr.value ?? "");
  return displayAttributeValue(attr).trim() || "–";
}

/**
 * One attribute in short form: name, description and value at a glance.
 * Its definition opens in the attribute editor.
 */
export function AttributeSummaryRow({
  attr,
  index,
  valueEditable,
  derived,
  valueLabel,
  lists,
  onEntryValuesChange,
  onValueChange,
  onQuantityChange,
  onEnter,
  onNewBalanceSpace,
  onEdit,
  definedByType = false,
  typeValue,
  onUseTypeValue,
  onDuplicate,
  onRemove,
  autoFocusValue = false,
  onMetadataChange,
  onRangeChange,
}: AttributeSummaryRowProps) {
  const calculated = isCalculatedKind(attr.type);
  // A table is edited in the attribute editor, not in the row (#222).
  const list = lists.find(({ id }) => id === attr.per);
  const perEntry = isPerEntry(attr);
  const inline = valueEditable && !calculated && !perEntry && attr.type !== "table";
  // On a type a calculated attribute has no values: its elements calculate them.
  const entryFields = !!list && (calculated ? !!derived?.entries : valueEditable);
  const shown = perEntry
    ? derived?.error && !derived.entries
      ? "Invalid formula"
      : list
        ? entriesText(attr, lists) || "–"
        : "for a list that is not there"
    : formatValue(attr, derived);
  // A calculated attribute without a unit of its own shows the one its formula works out (#56).
  const unit = isNumericKind(attr.type) ? attr.unit.trim() || (calculated ? derived?.calculatedUnit ?? "" : "") : "";
  const options = sanitizeAttributeOptions(attr.options);
  const description = attr.description?.trim();
  const ranged = canHaveRange(attr.type);
  const range = ranged ? rangeText(attr.range, unit) : "";
  const outOfRange = !ranged ? null : perEntry ? entriesRangeProblem(derived?.entries ? { ...attr, unit, values: Object.fromEntries(Object.entries(derived.entries).map(([id, { value }]) => [id, value ?? ""])) } : { ...attr, unit }, lists) : rangeProblem(calculated ? { ...attr, unit, value: derived?.value } : attr);

  const typeValueText = () => {
    if (!typeValue) return "";
    const { typeAttribute } = typeValue;
    const value = isPerEntry(typeAttribute) ? entriesText(typeAttribute, lists) : formatValue(typeAttribute);
    return isNumericKind(typeAttribute.type) && typeAttribute.unit.trim() ? `${value} ${typeAttribute.unit.trim()}` : value;
  };

  // Of a field that is typed in: Enter on a list or a switch chooses there.
  const enter = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement && event.target.type !== "checkbox" && ["number", "string", "date"].includes(attr.type)) onEnter?.(event);
  };

  const valueField = () => {
    if (attr.type === "boolean") {
      return (
        <Switch
          checked={attr.value === "true"}
          onCheckedChange={(checked) => onValueChange(checked ? "true" : "false")}
          aria-label={`${attr.name} ${valueLabel.toLowerCase()}`}
          data-testid={`input-attr-value-${index}`}
          data-attribute-name={attr.name}
        />
      );
    }
    if (attr.type === "multiselect") {
      return (
        <MultiselectValue
          options={options}
          value={attr.value}
          onChange={onValueChange}
          ariaLabel={`${attr.name} ${valueLabel.toLowerCase()}`}
          testId={`input-attr-value-${index}`}
        />
      );
    }
    if (attr.type === "list") {
      return (
        <Select value={options.includes(attr.value) ? attr.value : undefined} onValueChange={onValueChange}>
          <SelectTrigger
            className="h-8 w-[150px] text-sm"
            data-testid={`input-attr-value-${index}`}
            data-attribute-name={attr.name}
          >
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    }
    if (attr.type === "date") {
      return (
        <DateInput
          value={attr.value}
          onChange={(event) => onValueChange(event.target.value)}
          className="h-8 w-[130px] text-sm"
          aria-label={`${attr.name} ${valueLabel.toLowerCase()}`}
          data-testid={`input-attr-value-${index}`}
          data-attribute-name={attr.name}
        />
      );
    }
    const field = {
      autoFocus: autoFocusValue,
      "aria-label": `${attr.name} ${valueLabel.toLowerCase()}`,
      "data-testid": `input-attr-value-${index}`,
      "data-attribute-name": attr.name,
    };
    return (
      <div className="flex items-center gap-1.5">
        {attr.type === "number" ? (
          <NumberInput value={attr.value} onValueChange={onValueChange} unit={attr.unit} onQuantityChange={onQuantityChange} className="h-8 w-[110px] text-sm" {...field} />
        ) : (
          <Input
            type="text"
            value={attr.value}
            onChange={(event) => onValueChange(event.target.value)}
            className={cn("h-8 text-sm", attr.type === "string" ? "w-[180px]" : "w-[110px]")}
            {...field}
          />
        )}
        {unit ? <span className="min-w-10 text-xs text-muted-foreground">{unit}</span> : null}
      </div>
    );
  };

  return (
    <div
      className="group flex flex-wrap items-start gap-3 rounded-lg border bg-card px-3 py-2.5 hover:border-muted-foreground/30"
      data-testid={`attribute-summary-${index}`}
    >
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        onClick={onEdit}
        title={definedByType ? "Its value, range and formula, and what the type says about it" : "Edit the attribute's definition"}
        data-testid={`button-attr-open-${index}`}
      >
        <div className="flex items-baseline gap-2">
          <span className="truncate text-sm font-medium" data-testid={`attribute-name-${index}`}>
            {attr.name || "Unnamed"}
          </span>
          <span className="shrink-0 text-[11px] text-muted-foreground">{typeLabel(attr.type)}{list ? ` for each of ${list.name}` : ""}</span>
        </div>
        {description ? (
          <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground" data-testid={`attribute-description-${index}`}>
            {description}
          </p>
        ) : null}
        {!inline && !entryFields ? (
          <p className={cn("mt-1 text-sm", derived?.error && "text-destructive")}>
            <span className="text-xs text-muted-foreground">{valueLabel}: </span>
            {shown}
            {unit && shown !== "–" ? ` ${unit}` : ""}
          </p>
        ) : null}
        {/* Why it failed, where the red tag leads to (#585). */}
        {derived?.check && attr.formula?.trim() && !derived.error ? (
          <p className={cn("mt-1 text-xs", derived.check.state === "failed" ? "text-destructive" : "text-muted-foreground")} data-testid={`attribute-check-result-${index}`}>
            {describeCheck(derived.check).text}
          </p>
        ) : null}
        {range ? (
          <p className="mt-1 text-xs text-muted-foreground" data-testid={`attribute-range-text-${index}`}>
            Range: {range}
          </p>
        ) : null}
        {outOfRange ? (
          <p className="mt-1 text-xs text-amber-700" data-testid={`attribute-range-warning-${index}`}>
            {outOfRange[0].toUpperCase() + outOfRange.slice(1)}.
          </p>
        ) : null}
        {calculated && derived?.unitProblems?.length ? (
          <p className="mt-1 text-xs text-amber-700" data-testid={`attribute-unit-warning-${index}`}>
            Units may be off: {derived.unitProblems.join("; ")}.
          </p>
        ) : null}
      </button>
      {entryFields ? (
        <div className="order-last w-full" onKeyDown={calculated ? undefined : enter}>
          <EntryValues
            attr={attr}
            list={list}
            calculated={calculated}
            results={derived?.entries}
            label={unit ? `${valueLabel} in ${unit}` : valueLabel}
            testId={`attr-entries-${index}`}
            onChange={onEntryValuesChange}
          />
          {unit ? <p className="mt-1 text-[11px] text-muted-foreground">In {unit}</p> : null}
        </div>
      ) : null}
      <NewBalanceSpaceButton pending={attr.type === "stock" ? derived?.pending : undefined} onClick={onNewBalanceSpace} />
      {inline ? <div className="shrink-0 pt-0.5" onKeyDown={enter}>{valueField()}</div> : null}
      <div className="flex shrink-0 gap-0.5 opacity-60 group-hover:opacity-100">
        {ranged && !definedByType ? (
          <AttributeRangeButton attributeName={attr.name} range={attr.range} unit={unit} index={index} onChange={onRangeChange} />
        ) : null}
        <AttributeMetadataButton attributeName={attr.name} metadata={attr.metadata} index={index} onChange={onMetadataChange} />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={onEdit}
          aria-label={`Edit ${attr.name || "attribute"}`}
          data-testid={`button-attr-edit-${index}`}
        >
          <Pencil className="h-3.5 w-3.5" />
        </Button>
        {definedByType ? null : (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={onDuplicate}
              title="Duplicate, with its formula and unit"
              aria-label={`Duplicate ${attr.name || "attribute"}`}
              data-testid={`button-attr-duplicate-${index}`}
            >
              <Copy className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 hover:text-destructive"
              onClick={onRemove}
              aria-label={`Remove ${attr.name || "attribute"}`}
              data-testid={`button-remove-attribute-${index}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </>
        )}
      </div>
      {typeValue && onUseTypeValue ? (
        <div className="order-last -mt-1.5 flex w-full items-baseline gap-2 text-xs text-muted-foreground" data-testid={`attribute-type-value-${index}`}>
          <span className="min-w-0 truncate" title={`${typeValue.typeName}: ${typeValueText()}`}>
            {typeValue.typeName}: {typeValueText()}
          </span>
          <button
            type="button"
            className="shrink-0 underline underline-offset-2 hover:text-foreground"
            onClick={onUseTypeValue}
            title="Changed here, so a change to the type's value does not reach it. This takes the type's again."
            aria-label={`Use the type's value of ${attr.name}`}
            data-testid={`button-use-type-value-${index}`}
          >
            Use the type's
          </button>
        </div>
      ) : null}
    </div>
  );
}
