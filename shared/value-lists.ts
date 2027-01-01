import { z } from "zod";
import { isNumericKind } from "./attribute-kinds";
import type { GraphAttribute, GraphElement, GraphRelationship } from "./related-formula";

/*
 * Lists whose entries attributes hold a value for (#473).
 *
 * A metamodel names a list, such as Gases with H2, N2 and NH3. An attribute
 * `per` that list holds one value for each entry (`values`, by the entry's
 * id) in place of its one `value`: a stream has one "flow", with a flow of
 * H2, of N2 and of NH3. It has one name, one unit, one range and, when it is
 * calculated, one formula, which is calculated for each entry.
 *
 * Before a model is calculated, such an attribute is unfolded into one for
 * each entry ("flow for NH3"), and everything that calculates (loops, stocks,
 * curves, Validate) treats those as any other attribute. The results are
 * folded back into `values`.
 *
 * Entries are kept by id: renaming one keeps its values and the formulas
 * that name it. The list is kept once, on the metamodel, and models follow it.
 */

export const MAX_VALUE_LISTS = 20;
export const MAX_LIST_ENTRIES = 60;

const idSchema = (what: string) => z.string().regex(/^[a-z0-9]{4,24}$/, `${what} id is 4 to 24 lower-case letters and digits`);
const unique = (values: string[]) => new Set(values).size === values.length;
const nameKey = (name: string) => name.trim().toLowerCase();

export const listEntrySchema = z.object({
  id: idSchema("An entry's"),
  name: z
    .string()
    .trim()
    .min(1, "An entry needs a name")
    .max(80)
    .refine((name) => !/["“”[\]]/.test(name), 'An entry\'s name cannot have quotes or square brackets: a formula writes it as [flow] for "name"'),
});

export const valueListSchema = z.object({
  id: idSchema("A list's"),
  name: z.string().trim().min(1, "A list needs a name").max(80),
  entries: z
    .array(listEntrySchema)
    .max(MAX_LIST_ENTRIES, `A list can have at most ${MAX_LIST_ENTRIES} entries`)
    .refine((entries) => unique(entries.map((entry) => entry.id)), "Two entries have the same id")
    .refine((entries) => unique(entries.map((entry) => nameKey(entry.name))), "Two entries have the same name"),
});

export type ListEntry = z.infer<typeof listEntrySchema>;
export type ValueList = z.infer<typeof valueListSchema>;

export const projectValueListsSchema = z
  .array(valueListSchema)
  .max(MAX_VALUE_LISTS, `A metamodel can have at most ${MAX_VALUE_LISTS} lists`)
  .refine((lists) => unique(lists.map((list) => list.id)), "Two lists have the same id")
  .refine((lists) => unique(lists.map((list) => nameKey(list.name))), "Two lists have the same name");

/** The lists in `value` that are usable; anything else is dropped (for files and old data). */
export function readValueLists(value: unknown): ValueList[] {
  if (!Array.isArray(value)) return [];
  const lists: ValueList[] = [];
  for (const candidate of value) {
    const parsed = valueListSchema.safeParse(candidate);
    if (parsed.success && !lists.some((list) => list.id === parsed.data.id)) lists.push(parsed.data);
  }
  return lists.slice(0, MAX_VALUE_LISTS);
}

/** Of an unfolded attribute: the attribute it is one entry of. */
export interface UnfoldedFrom {
  /** The attribute's own id and name. */
  id: string;
  name: string;
  list: ValueList;
  entry: ListEntry;
}

const unfoldedId = (attributeId: string, entryId: string) => `${attributeId}@${entryId}`;

/** Whether an attribute holds a value for each entry of a list. */
export const isPerEntry = (attribute: object): boolean => {
  const { per } = attribute as { per?: unknown };
  return typeof per === "string" && per !== "";
};

/** An attribute's values by entry, as stored: texts; anything else is left out. */
export function entryValues(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).flatMap(([id, value]) => (typeof value === "string" || typeof value === "number" ? [[id, String(value)]] : [])),
  );
}

/**
 * Attributes with each that holds a value for every entry of a list replaced
 * by one for each entry. One whose list is not among these stays as it is
 * (and has no value). The same array when there is none.
 */
export function unfoldAttributes<A extends GraphAttribute>(attributes: A[], lists: ValueList[] | undefined): A[] {
  if (!lists?.length || !attributes.some(isPerEntry)) return attributes;
  return attributes.flatMap((attribute) => {
    const list = isPerEntry(attribute) ? lists.find((candidate) => candidate.id === attribute.per) : undefined;
    if (!list) return [attribute];
    const { per: _per, values, ...rest } = attribute;
    const held = entryValues(values);
    return list.entries.map(
      (entry) =>
        ({
          ...rest,
          id: unfoldedId(attribute.id, entry.id),
          name: entryAttributeName(attribute.name, entry),
          value: held[entry.id] ?? "",
          of: { id: attribute.id, name: attribute.name, list, entry },
        }) as unknown as A,
    );
  });
}

/** The list a name of these attributes has values for: of unfolded ones, "flow" is what "flow for H2" and "flow for N2" come from. */
export function unfoldedNamed(attributes: Iterable<GraphAttribute>, name: string): UnfoldedFrom | undefined {
  for (const { of } of Array.from(attributes)) if (of && nameKey(of.name) === nameKey(name)) return of;
  return undefined;
}

/** What an attribute of one entry is called: "flow for H2". */
export const entryAttributeName = (name: string, entry: ListEntry) => `${name.trim()} for ${entry.name}`;

/** Attributes with one's value changed: its own, or, by the id of an unfolded one, that of an entry. */
export function withValue<A extends { id: string; per?: unknown; value?: unknown; values?: unknown }>(attributes: A[], id: string, value: string): A[] {
  return attributes.map((attribute) => {
    if (attribute.id === id) return { ...attribute, value };
    const prefix = unfoldedId(attribute.id, "");
    if (!isPerEntry(attribute) || !id.startsWith(prefix)) return attribute;
    return { ...attribute, values: { ...entryValues(attribute.values), [id.slice(prefix.length)]: value } };
  });
}

/** Unfolded attributes as they are stored, each once, for what names attributes. */
export function foldedAttributes<A extends GraphAttribute>(attributes: A[]): A[] {
  if (!attributes.some((attribute) => attribute.of)) return attributes;
  const seen = new Set<string>();
  return attributes.flatMap((attribute) => {
    if (!attribute.of) return [attribute];
    const { of, ...rest } = attribute;
    if (seen.has(of.id)) return [];
    seen.add(of.id);
    return [{ ...rest, id: of.id, name: of.name } as unknown as A];
  });
}

/** A graph with the attributes of its elements and relationships unfolded. */
export function unfoldGraph<G extends { elements: GraphElement[]; relationships: GraphRelationship[] }>(graph: G, lists: ValueList[] | undefined): G {
  if (!lists?.length) return graph;
  const unfolded = <T extends { attributes?: GraphAttribute[] }>(item: T): T => {
    if (!item.attributes) return item;
    const attributes = unfoldAttributes(item.attributes, lists);
    return attributes === item.attributes ? item : { ...item, attributes };
  };
  return { ...graph, elements: graph.elements.map(unfolded), relationships: graph.relationships.map(unfolded) };
}

/**
 * An attribute as stored with what was calculated for it: `calculated` gives
 * values by attribute id, those of an unfolded attribute under its entries'.
 * The same attribute when nothing changes.
 */
export function withCalculated<A extends { id: string; per?: unknown; value?: unknown; values?: unknown }>(attribute: A, calculated: ReadonlyMap<string, string>): A {
  if (!isPerEntry(attribute)) {
    const value = calculated.get(attribute.id);
    return value === undefined || value === String(attribute.value ?? "") ? attribute : { ...attribute, value };
  }
  const prefix = unfoldedId(attribute.id, "");
  const found = Array.from(calculated).filter(([id]) => id.startsWith(prefix));
  if (found.length === 0) return attribute;
  const before = entryValues(attribute.values);
  const values = Object.fromEntries(found.map(([id, value]) => [id.slice(prefix.length), value]).filter(([, value]) => value !== ""));
  const same = Object.keys(values).length === Object.keys(before).length && Object.entries(values).every(([id, value]) => before[id] === value);
  return same ? attribute : { ...attribute, values };
}

/** Which entry of a list a reference asks for: the one being calculated, one picked by `for "…"`, or any (only what they share is read). */
export type WantedEntry = { list: string; id: string } | { picked: string } | "any" | undefined;

/** Prefix of an entry stored by id: `[flow] for "entry:<id>"`. */
export const ENTRY_REFERENCE_PREFIX = "entry:";

export const entryNamed = (list: ValueList, text: string): ListEntry | undefined => {
  const wanted = text.trim();
  if (wanted.startsWith(ENTRY_REFERENCE_PREFIX)) return list.entries.find((entry) => entry.id === wanted.slice(ENTRY_REFERENCE_PREFIX.length));
  return list.entries.find((entry) => nameKey(entry.name) === nameKey(wanted));
};

/** A formula or rule reads an attribute with a value for each entry of a list without saying which, or one that is not there. */
export class ListEntryError extends Error {
  /** The calculated attribute whose formula it is about. */
  place?: { elementId: string; attributeId: string };
  /** `list`: of the attribute read, when it has one. */
  constructor(
    message: string,
    readonly list?: ValueList,
  ) {
    super(message);
  }
}

/** What a message about reading such an attribute without saying which entry begins with, after its name. */
const forEachEntryOf = (list: ValueList) => `has a value for each entry of ${list.name}`;

/** The list a formula with one value would have to be calculated for, going by its error; undefined when it is about something else. */
export const listToCalculateFor = (error: string | undefined, lists: ValueList[]): ValueList | undefined =>
  error ? lists.find((list) => error.includes(`" ${forEachEntryOf(list)}: `)) : undefined;

const namesOf = (list: ValueList) => {
  const LISTED = 8;
  const names = list.entries.slice(0, LISTED).map((entry) => entry.name).join(", ");
  return names === "" ? "no entries yet" : list.entries.length > LISTED ? `${names} and ${list.entries.length - LISTED} more` : names;
};

/** Of the attributes one attribute was unfolded into, the one a reference asks for. Throws a ListEntryError when it says none that is there. */
export function pickEntry<A extends GraphAttribute>(unfolded: A[], wanted: WantedEntry): A {
  const { name, list } = unfolded[0].of!;
  if (wanted === "any") return unfolded[0];
  if (wanted && "picked" in wanted) {
    const entry = entryNamed(list, wanted.picked);
    const found = entry && unfolded.find((attribute) => attribute.of!.entry.id === entry.id);
    if (found) return found;
    const shown = wanted.picked.startsWith(ENTRY_REFERENCE_PREFIX) ? "an entry that is no longer in the list" : `"${wanted.picked}"`;
    throw new ListEntryError(`"${name}" has no value for ${shown}: ${list.name} has ${namesOf(list)}.`, list);
  }
  const example = `add them up, as in sum([${name}]), or pick one, as in [${name}] for "${list.entries[0]?.name ?? "…"}"`;
  if (!wanted) throw new ListEntryError(`"${name}" ${forEachEntryOf(list)}: ${example}.`, list);
  const own = unfolded.find((attribute) => attribute.of!.entry.id === wanted.id);
  if (own) return own;
  // The one being calculated is not among those its formula can read.
  if (wanted.list === list.id) throw new Error(`Unknown attribute "${name}".`);
  throw new ListEntryError(`"${name}" ${forEachEntryOf(list)}, which is another list than the one this is calculated for: ${example}.`, list);
}

const newId = (): string => {
  let id = "";
  while (id.length < 10) id += Math.random().toString(36).slice(2);
  return id.slice(0, 10);
};
export const newValueList = (name = ""): ValueList => ({ id: newId(), name, entries: [] });
/** The names in a text that names several, with commas, semicolons or line breaks between them. */
export const namesIn = (text: string): string[] => text.split(/[,;\n\t]/).map((name) => name.trim()).filter(Boolean);
export const newListEntry = (name: string): ListEntry => ({ id: newId(), name });

export type ProjectWithLists = { id: number; referencedMetamodels?: number[] | null; valueLists?: unknown };

/** The lists a metamodel or model can use: its own, and those of the metamodels it builds on, nearest first. */
export function listsOfProject(project: ProjectWithLists, others: ProjectWithLists[]): ValueList[] {
  const byId = new Map(others.map((other) => [other.id, other]));
  const seen = new Set<number>([project.id]);
  const lists = readValueLists(project.valueLists);
  const queue = [...(project.referencedMetamodels ?? [])];
  while (queue.length > 0) {
    const metamodel = byId.get(queue.shift()!);
    if (!metamodel || seen.has(metamodel.id)) continue;
    seen.add(metamodel.id);
    for (const list of readValueLists(metamodel.valueLists)) if (!lists.some((known) => known.id === list.id)) lists.push(list);
    queue.push(...(metamodel.referencedMetamodels ?? []));
  }
  return lists;
}

/** Numbers, entered or calculated, can have a value for each entry of a list. */
export const canBePerEntry = isNumericKind;

/** An attribute's values with their entries' names, in the list's order: "H2 3, N2 1"; "" when it has none. */
export function entriesText(attribute: { per?: unknown; values?: unknown }, lists: ValueList[]): string {
  const values = entryValues(attribute.values);
  const list = lists.find((candidate) => candidate.id === attribute.per);
  return (list?.entries ?? []).flatMap((entry) => (values[entry.id]?.trim() ? [`${entry.name} ${values[entry.id]}`] : [])).join(", ");
}
