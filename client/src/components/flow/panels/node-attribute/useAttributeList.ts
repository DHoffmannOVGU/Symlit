import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isCalculatedKind, isNumericKind } from "@shared/attribute-kinds";
import { inUnit } from "@shared/attribute-range";
import { formatMultiselectValue, parseMultiselectValue } from "@shared/attribute-values";
import { formulaUnitsOf } from "@shared/formula-units";
import { displayEntryNames, isCalculatedAttribute, readsModel, remapOwnReferences, storeEntryNames, RelatedCalculator, type GraphAttribute } from "@shared/related-formula";
import type { CheckRelationship } from "@shared/requirement-check";
import { NotComparableError } from "@shared/value-comparison";
import { canBePerEntry, isPerEntry } from "@shared/value-lists";
import { useValueLists } from "@/components/lists/ValueLists";
import type { NodeAttribute } from "../../types";
import {
  evaluateDerivedAttribute,
  formatDerivedValue,
  formatStoredAttributeReference,
  getDisplayFormula,
  getStoredFormulaFromDisplay,
  isFormulaPending,
  MISSING_ATTRIBUTE,
  readsLists,
} from "../../utils/attribute-formula";
import { attributeLike } from "../../utils/attribute-suggestions";
import { isStillEmpty, type SumOffer } from "../../utils/sum-offers";
import type { DerivedAttributeStateMap } from "./AttributeRowEditor";
import {
  buildFormulaDrafts,
  getFormulaAutocompleteContext,
  normalizeAttribute,
  syncFormulaDrafts,
  type FormulaAutocompleteState,
} from "./formula-utils";
import { sanitizeAttributeOptions } from "./style-presets";

type DerivedState = DerivedAttributeStateMap extends globalThis.Map<string, infer V> ? V : never;

export interface UseAttributeListOptions {
  /**
   * The state of a Related Formula with the attributes as edited. Only
   * elements and types have Related Formulas; without this, none is calculated.
   */
  relatedState?: (attribute: NodeAttribute, attributes: NodeAttribute[]) => DerivedState | undefined;
  /**
   * On a type: the attributes it inherits. Its formulas read them as its own,
   * though they are not in its list (#358).
   */
  inheritedOf?: (attributes: NodeAttribute[]) => NodeAttribute[];
  /** A Related Formula as written, in the form it is stored (references by id). */
  storeRelated?: (draft: string, attributes: NodeAttribute[], attributeId: string) => string;
}

const defaultValueForType = (type: NodeAttribute["type"], options?: string[]) => {
  if (type === "boolean") return "false";
  if (type === "date") return new Date().toISOString().slice(0, 10);
  if (type === "list") return options?.[0] ?? "";
  return "";
};

/**
 * Editing a list of attributes: of an element or type, or of a relationship.
 * Holds the list as edited, the formula drafts and the attribute open in the
 * editor, and gives the list back as it is stored, with calculated values.
 */
export function useAttributeList({ relatedState, storeRelated, inheritedOf }: UseAttributeListOptions = {}) {
  const [attributes, setAttributes] = useState<NodeAttribute[]>([]);
  /** What a formula here can read: these attributes and, on a type, the inherited ones. */
  const readableOf = useCallback(
    (own: NodeAttribute[]) => {
      const inherited = inheritedOf?.(own) ?? [];
      return inherited.length > 0 ? [...own, ...inherited] : own;
    },
    [inheritedOf],
  );
  // Entries of lists are stored by id in formulas, and shown and typed by name: `[flow] for "NH3"`.
  const lists = useValueLists();
  const latestLists = useRef(lists);
  latestLists.current = lists;
  const readable = useMemo(() => readableOf(attributes), [attributes, readableOf]);
  // `reset` and `update` keep their identity when the types change: resetting would drop what is being edited.
  const latestReadableOf = useRef(readableOf);
  latestReadableOf.current = readableOf;
  /** The attribute open in the attribute editor, and the list as it was before (for Cancel). */
  const [editingAttribute, setEditingAttribute] = useState<
    { id: string; isNew: boolean; before: NodeAttribute[] } | null
  >(null);
  /** The attribute just added with only its value to enter: its field gets the focus. */
  const [focusValueOf, setFocusValueOf] = useState<string | null>(null);
  const [listOptionDrafts, setListOptionDrafts] = useState<Record<string, string>>({});
  const [formulaDrafts, setFormulaDrafts] = useState<Record<string, string>>({});
  const [formulaAutocomplete, setFormulaAutocomplete] = useState<FormulaAutocompleteState | null>(null);
  const formulaTextareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  /** Starts over with these attributes (another element or relationship was opened). */
  const reset = useCallback((next: NodeAttribute[]) => {
    const normalized = next.map((attr) =>
      normalizeAttribute(attr.formula ? { ...attr, formula: displayEntryNames(attr.formula, latestLists.current) } : attr),
    );
    setAttributes(normalized);
    setFormulaDrafts(buildFormulaDrafts(latestReadableOf.current(normalized)));
    setEditingAttribute(null);
    setListOptionDrafts({});
    setFormulaAutocomplete(null);
  }, []);

  /** Changes the list, keeping the formula drafts in step. */
  const update = useCallback((change: (previous: NodeAttribute[]) => NodeAttribute[]) => {
    setAttributes((previous) => {
      const next = change(previous);
      setFormulaDrafts((drafts) => syncFormulaDrafts(drafts, latestReadableOf.current(next)));
      return next;
    });
  }, []);

  // An inherited attribute a formula names by id reads as missing until its type is loaded: named then.
  useEffect(() => {
    setFormulaDrafts((drafts) => {
      const found = attributes.flatMap((attr) => {
        const draft = drafts[attr.id];
        if (!draft?.includes(MISSING_ATTRIBUTE)) return [];
        const named = getDisplayFormula(attr.formula ?? "", readable, attr.id);
        return named === draft ? [] : [[attr.id, named] as const];
      });
      return found.length > 0 ? { ...drafts, ...Object.fromEntries(found) } : drafts;
    });
  }, [attributes, readable]);

  const duplicateAttributeNameSet = useMemo(() => {
    const counts = new globalThis.Map<string, number>();
    attributes.forEach((attr) => {
      const key = attr.name.trim().toLowerCase();
      if (!key) return;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    return new Set(
      Array.from(counts.entries())
        .filter(([, count]) => count > 1)
        .map(([name]) => name),
    );
  }, [attributes]);

  const derivedAttributeState = useMemo(() => {
    const next: DerivedAttributeStateMap = new globalThis.Map();
    // A Derived Formula reads only its own element: its unit is worked out from the attributes as edited (#56).
    const unitsOf = (attributeId: string, formula: string) => {
      const own = readable.map((candidate) => (candidate.id === attributeId ? { ...candidate, formula } : candidate));
      const calculator = new RelatedCalculator({
        elements: [{ id: "self", name: "", type: "", attributes: own as GraphAttribute[] }],
        relationships: [],
      });
      const { unit, problems } = formulaUnitsOf(calculator, "self", attributeId);
      return { calculatedUnit: unit, unitProblems: problems };
    };
    const withLists = readsLists(readable);
    const takesModel = (attr: NodeAttribute) => readsModel(attr) || withLists.has(attr.id);
    attributes.forEach((attr) => {
      if (!isCalculatedAttribute(attr) || !takesModel(attr)) return;
      const state = relatedState?.(attr, readable);
      if (state) next.set(attr.id, state);
    });
    // A Derived Formula reads a Related Formula's value as calculated over the model,
    // as the table does, not the stored one, which is empty (#247).
    const calculated = readable.map((attr) =>
      takesModel(attr) ? { ...attr, value: next.get(attr.id)?.value ?? "" } : attr,
    );
    attributes.forEach((attr) => {
      if (attr.type !== "derived" || takesModel(attr)) return;
      try {
        const formula = getStoredFormulaFromDisplay(
          formulaDrafts[attr.id] ?? getDisplayFormula(attr.formula ?? "", readable, attr.id),
          readable,
          attr.id,
        );
        const result = evaluateDerivedAttribute({ ...attr, formula }, calculated);
        next.set(attr.id, { value: formatDerivedValue(result.value), references: result.references, ...unitsOf(attr.id, formula) });
      } catch (error) {
        // Not calculable yet (an input is empty) is a normal state, not a mistake. Nor is a text
        // among the inputs that has no order: the formula is right, and the element can be saved (#468).
        next.set(
          attr.id,
          isFormulaPending(error) || error instanceof NotComparableError
            ? { references: [], pending: error.message }
            : { references: [], error: error instanceof Error ? error.message : "Invalid formula." },
        );
      }
    });
    return next;
  }, [attributes, formulaDrafts, readable, relatedState]);

  const handleAddAttribute = () => {
    const id = `attr_${Date.now()}`;
    setEditingAttribute({ id, isNew: true, before: attributes });
    update((previous) => [
      ...previous,
      { id, name: "", description: "", value: "", unit: "", type: "number" as const, options: undefined },
    ]);
  };

  /** Adds an attribute set up like one another element or relationship has, with the value still to enter. */
  const handleAddLike = (attribute: NodeAttribute) => {
    const id = `attr_${Date.now()}`;
    update((previous) => [...previous, normalizeAttribute(attributeLike(attribute, id))]);
    setFocusValueOf(id);
  };

  /** Adds the total under the name of what it adds up, or calculates the element's own one that is still empty (#496). */
  const handleAddSum = ({ attribute, formula }: SumOffer) => {
    const name = attribute.name.trim();
    const sum = { type: "related" as const, value: "", formula, ...(attribute.per ? { per: attribute.per, values: {} } : {}) };
    update((previous) => {
      const empty = previous.find((attr) => isStillEmpty(attr) && attr.name.trim().toLowerCase() === name.toLowerCase());
      if (!empty) return [...previous, normalizeAttribute({ id: `attr_${Date.now()}`, name, unit: attribute.unit ?? "", ...sum })];
      return previous.map((attr) => (attr.id === empty.id ? normalizeAttribute({ ...attr, unit: attr.unit || attribute.unit || "", ...sum }) : attr));
    });
  };

  /** The name, or the name with a number where an attribute has it already. */
  const freeName = (base: string) => {
    const taken = new Set(readable.map((attr) => attr.name.trim().toLowerCase()));
    let name = base;
    for (let count = 2; taken.has(name.toLowerCase()); count += 1) name = `${base} ${count}`;
    return name;
  };

  /** Adds a Related Formula that is written already, and opens it to name it or change it (#623). */
  const handleAddRelatedFormula = (name: string, formula: string) => {
    const id = `attr_${Date.now()}`;
    setEditingAttribute({ id, isNew: true, before: attributes });
    update((previous) => [...previous, normalizeAttribute({ id, name: freeName(name), type: "related", value: "", unit: "", formula })]);
  };

  /** Copies an attribute, formula and unit included, and opens the copy to give it its name (#537). */
  const handleDuplicateAttribute = (id: string) => {
    const source = attributes.find((attr) => attr.id === id);
    if (!source) return;
    const copyId = `attr_${Date.now()}`;
    const name = freeName(`${source.name.trim() || "attribute"} copy`);
    // The copy is this element's own, not its type's. A Stock that reads its own amount reads the copy's.
    const { inheritedFrom: _from, ...rest } = source;
    const copy: NodeAttribute = {
      ...rest,
      id: copyId,
      name,
      ...(source.formula ? { formula: remapOwnReferences(source.formula, new Map([[id, copyId]])) } : {}),
    };
    setEditingAttribute({ id: copyId, isNew: true, before: attributes });
    update((previous) => previous.flatMap((attr) => (attr.id === id ? [attr, copy] : [attr])));
  };

  const handleRemoveAttribute = (id: string) => {
    update((previous) => previous.filter((attr) => attr.id !== id));
    setFormulaAutocomplete((previous) => (previous?.attrId === id ? null : previous));
  };

  /**
   * The attributes with the formulas that read this one by its name (from an import, or from before a
   * Stock kept ids, #490) reading it by id, so that they follow the new name. Others stay as they are:
   * a formula that still is the type's keeps following the type.
   */
  const followingRenameOf = (id: string) =>
    attributes.map((attr) => {
      // A check names other elements' attributes, and the requirement's own by name.
      if (!attr.formula || !isCalculatedAttribute(attr) || attr.type === "check") return attr;
      const linked =
        attr.type === "derived"
          ? getStoredFormulaFromDisplay(attr.formula, readable, attr.id)
          : (storeRelated?.(attr.formula, readable, attr.id) ?? attr.formula);
      const reference = formatStoredAttributeReference(id);
      return linked.includes(reference) && !attr.formula.includes(reference) ? { ...attr, formula: linked } : attr;
    });

  const handleAttributeChange = (id: string, field: keyof NodeAttribute, value: string) => {
    const before = field === "name" ? followingRenameOf(id) : attributes;
    const next = before.map((attr) => {
      if (attr.id !== id) return attr;
      return normalizeAttribute(field === "unit" ? inUnit(attr, value) : { ...attr, [field]: value });
    });
    setAttributes(next);
    if (field !== "formula") setFormulaDrafts((previous) => syncFormulaDrafts(previous, readableOf(next)));
  };

  /** A number typed with its unit (#570): both are taken. */
  const handleQuantityChange = (id: string, value: string, unit: string) =>
    update((previous) => previous.map((attr) => (attr.id === id ? normalizeAttribute({ ...inUnit(attr, unit), value }) : attr)));

  /** Holds a value for each entry of this list from now on, or one value. */
  const handlePerChange = (id: string, listId: string | undefined) =>
    update((previous) =>
      previous.map((attr) => {
        if (attr.id !== id || attr.per === listId) return attr;
        const { per: _per, values: _values, unique, ...rest } = attr;
        return listId ? { ...rest, value: "", per: listId, values: {} } : unique ? { ...rest, unique } : rest;
      }),
    );

  const handleChecksChange = (id: string, checks: CheckRelationship | undefined) =>
    update((previous) =>
      previous.map((attr) => {
        if (attr.id !== id) return attr;
        const { checks: _former, ...rest } = attr;
        return checks ? { ...rest, checks } : rest;
      }),
    );

  const handleEntryValuesChange = (id: string, values: Record<string, string>) =>
    update((previous) => previous.map((attr) => (attr.id === id ? { ...attr, values } : attr)));

  const handleListOptionDraftChange = (id: string, value: string) => {
    setListOptionDrafts((previous) => ({ ...previous, [id]: value }));
  };

  const handleAddListOption = (id: string) => {
    const nextOption = (listOptionDrafts[id] ?? "").trim();
    if (!nextOption) return;
    update((previous) =>
      previous.map((attr) => {
        if (attr.id !== id) return attr;
        const options = sanitizeAttributeOptions([...(attr.options ?? []), nextOption]);
        return normalizeAttribute({
          ...attr,
          options,
          // A list starts on its first option; a multiselect starts with nothing chosen.
          value: attr.type === "multiselect" ? attr.value : attr.value || options[0] || "",
        });
      }),
    );
    setListOptionDrafts((previous) => ({ ...previous, [id]: "" }));
  };

  const handleRemoveListOption = (id: string, optionToRemove: string) => {
    update((previous) =>
      previous.map((attr) => {
        if (attr.id !== id) return attr;
        const options = sanitizeAttributeOptions((attr.options ?? []).filter((option) => option !== optionToRemove));
        return normalizeAttribute({
          ...attr,
          options,
          value:
            attr.type === "multiselect"
              ? attr.value
              : attr.value === optionToRemove
                ? (options[0] ?? "")
                : attr.value,
        });
      }),
    );
  };

  const handleAttributeTypeChange = (id: string, type: NodeAttribute["type"]) => {
    update((previous) =>
      previous.map((attr) => {
        if (attr.id !== id) return attr;
        const hasOptions = type === "list" || type === "multiselect";
        const options = hasOptions ? sanitizeAttributeOptions(attr.options) : undefined;
        // Between a list and a multiselect, the chosen options carry over.
        const chosen = attr.type === "multiselect" ? parseMultiselectValue(attr.value) : attr.value ? [attr.value] : [];
        const nextValue =
          type === "multiselect"
            ? formatMultiselectValue(chosen, options)
            : type === "list"
              ? options?.includes(chosen[0] ?? "")
                ? chosen[0]
                : defaultValueForType(type, options)
              : isCalculatedKind(type)
                ? ""
                : type === "table"
                  ? attr.type === "string" ? attr.value : ""
                : attr.type === "multiselect"
                  ? chosen.join(", ") || defaultValueForType(type)
                  : attr.value || defaultValueForType(type);
        const { per, values, checks, ...rest } = attr;
        return normalizeAttribute({
          ...rest,
          ...(checks && type === "check" ? { checks } : {}),
          // Only numbers have a value for each entry of a list; those entered go when a formula gives them.
          ...(per && canBePerEntry(type) ? { per, values: type === "number" ? values : {} } : {}),
          type,
          value: nextValue,
          unit: isNumericKind(type) ? attr.unit : "",
          // Both formulas store references by id: between them, the formula carries over.
          formula: isCalculatedKind(type) ? (attr.formula ?? "") : undefined,
          options,
        });
      }),
    );
  };

  /** Gives an element's attribute the name, kind and options its type has for it, and keeps what was entered (#640). */
  const handleUseDefinition = (id: string, definition: NodeAttribute) => {
    const next = followingRenameOf(id).map((attr) => {
      if (attr.id !== id) return attr;
      const sameKind = attr.type === definition.type;
      const entered = isCalculatedKind(definition.type) ? "" : isCalculatedKind(attr.type) ? (derivedAttributeState.get(id)?.value ?? "") : attr.value;
      return normalizeAttribute({
        ...attr,
        name: definition.name,
        type: definition.type,
        options: definition.options ? [...definition.options] : undefined,
        ...(sameKind ? {} : { value: entered, unit: definition.unit, formula: definition.formula && displayEntryNames(definition.formula, lists) }),
      });
    });
    update(() => next);
  };

  const handleAutoResize = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };

  const updateFormulaAutocomplete = (id: string, formula: string, cursor: number) => {
    const context = getFormulaAutocompleteContext(formula, cursor);
    if (!context) {
      setFormulaAutocomplete((previous) => (previous?.attrId === id ? null : previous));
      return;
    }
    setFormulaAutocomplete((previous) => ({
      attrId: id,
      query: context.query,
      start: context.start,
      end: context.end,
      selectedIndex: previous?.attrId === id && previous.query === context.query ? previous.selectedIndex : 0,
    }));
  };

  const applyFormulaAutocomplete = (id: string, attributeName: string) => {
    const referencedAttribute = readable.find((attr) => attr.id !== id && attr.name.trim() === attributeName);
    const target = attributes.find((attr) => attr.id === id);
    const activeAutocomplete = formulaAutocomplete?.attrId === id ? formulaAutocomplete : null;
    if (!target || !activeAutocomplete || !referencedAttribute) return;

    const formula = formulaDrafts[id] ?? getDisplayFormula(target.formula ?? "", readable, id);
    const before = formula.slice(0, activeAutocomplete.start);
    const after = formula.slice(activeAutocomplete.end);
    const nextFormula = `${before}[${attributeName}]${after.startsWith("]") ? after.slice(1) : after}`;
    const nextStoredFormula = getStoredFormulaFromDisplay(nextFormula, readable, id);

    setFormulaDrafts((previous) => ({ ...previous, [id]: nextFormula }));
    setAttributes((previous) =>
      previous.map((attr) => (attr.id === id ? normalizeAttribute({ ...attr, formula: nextStoredFormula }) : attr)),
    );
    setFormulaAutocomplete(null);

    const nextCursor = before.length + attributeName.length + 2;
    window.setTimeout(() => {
      const textarea = formulaTextareaRefs.current[id];
      textarea?.focus();
      textarea?.setSelectionRange(nextCursor, nextCursor);
    }, 0);
  };

  /** The attributes as they are stored: named ones only, formulas by id, calculated values filled in. */
  const getAttributesForSave = () => {
    const calculatedOf = (attr: NodeAttribute) => {
      const state = derivedAttributeState.get(attr.id);
      if (!isPerEntry(attr)) return { value: state?.value ?? "" };
      const results = Object.entries(state?.entries ?? {}).flatMap(([id, { value }]) => (value ? [[id, value] as const] : []));
      return { value: "", values: Object.fromEntries(results) };
    };
    return attributes
      .filter((attr) => attr.name.trim())
      .map((attr) => {
        if (attr.type === "related" || attr.type === "stock") {
          // Linked again with what is known now (the project's relationships may have loaded since it was typed).
          const draft = formulaDrafts[attr.id];
          const formula =
            draft !== undefined && storeRelated ? storeRelated(draft, readable, attr.id) : (attr.formula ?? "");
          return normalizeAttribute({ ...attr, formula: storeEntryNames(formula, lists), ...calculatedOf(attr) });
        }
        if (attr.type === "check") return normalizeAttribute({ ...attr, ...calculatedOf(attr) });
        if (attr.type !== "derived") return normalizeAttribute(attr);
        return normalizeAttribute({
          ...attr,
          formula: storeEntryNames(
            getStoredFormulaFromDisplay(formulaDrafts[attr.id] ?? getDisplayFormula(attr.formula ?? "", readable, attr.id), readable, attr.id),
            lists,
          ),
          ...calculatedOf(attr),
        });
      });
  };

  const openAttributeEditor = (id: string) => setEditingAttribute({ id, isNew: false, before: attributes });

  const closeAttributeEditor = (keep: boolean) => {
    if (!editingAttribute) return;
    if (!keep) {
      const restored = editingAttribute.before;
      setAttributes(restored);
      setFormulaDrafts(buildFormulaDrafts(readableOf(restored)));
    }
    setFormulaAutocomplete(null);
    setEditingAttribute(null);
  };

  const hasFormulaErrors = attributes.some(
    (attr) => isCalculatedKind(attr.type) && !!derivedAttributeState.get(attr.id)?.error,
  );
  /** The first formula that cannot be read or calculated, and why, to say beside Apply. */
  const formulaProblem = attributes.flatMap((attr) => {
    const error = derivedAttributeState.get(attr.id)?.error;
    return error ? [`"${attr.name.trim() || "Unnamed attribute"}" has an invalid formula: ${error}`] : [];
  })[0];

  return {
    attributes,
    readable,
    reset,
    update,
    editingAttribute,
    setEditingAttribute,
    listOptionDrafts,
    formulaDrafts,
    setFormulaDrafts,
    formulaAutocomplete,
    setFormulaAutocomplete,
    formulaTextareaRefs,
    duplicateAttributeNameSet,
    derivedAttributeState,
    focusValueOf,
    handleAddAttribute,
    handleAddLike,
    handleAddSum,
    handleDuplicateAttribute,
    handleAddRelatedFormula,
    handleRemoveAttribute,
    handleAttributeChange,
    handlePerChange,
    handleChecksChange,
    handleEntryValuesChange,
    handleQuantityChange,
    handleListOptionDraftChange,
    handleAddListOption,
    handleRemoveListOption,
    handleAttributeTypeChange,
    handleUseDefinition,
    handleAutoResize,
    updateFormulaAutocomplete,
    applyFormulaAutocomplete,
    getAttributesForSave,
    openAttributeEditor,
    closeAttributeEditor,
    hasFormulaErrors,
    formulaProblem,
    hasDuplicateNames: duplicateAttributeNameSet.size > 0,
  };
}

export type AttributeList = ReturnType<typeof useAttributeList>;
