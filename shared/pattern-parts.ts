import { isCalculatedKind } from "./attribute-kinds";

/*
 * The parts an element's or relationship's content is made of, for Update from
 * pattern (rules U1 to U3 in docs/decisions/patterns.md): the name, the
 * description, the type and each attribute are compared and taken over on
 * their own, so a copy adapted in one value can take over a change to another.
 */

type Data = Record<string, unknown>;
const asData = (value: unknown): Data => (typeof value === "object" && value !== null ? (value as Data) : {});

/** JSON with sorted keys and without empty values, so equal content reads the same. */
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Data)
      .filter(([, entry]) => entry !== undefined && entry !== null && entry !== "")
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stable(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** FNV-1a, 32 bit: short and good enough to tell whether content changed. */
export function hash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Everything but the attributes: `keys` are compared, `along` follow when the part is taken over. */
interface FieldPart {
  id: string;
  label: string;
  keys: readonly string[];
  along?: readonly string[];
}

export const ELEMENT_PARTS: readonly FieldPart[] = [
  { id: "name", label: "name", keys: ["label"] },
  { id: "description", label: "description", keys: ["description"] },
  { id: "type", label: "type", keys: ["typeId"], along: ["type"] },
];

/** A relationship's name usually is that of its type, so the two change together. */
export const RELATIONSHIP_PARTS: readonly FieldPart[] = [
  { id: "type", label: "type", keys: ["edgeType", "relationId", "label"] },
  { id: "description", label: "description", keys: ["description"] },
  { id: "multiplicity", label: "multiplicity", keys: ["multiplicity"] },
  { id: "sourceRole", label: "source role", keys: ["sourceRole"] },
  { id: "targetRole", label: "target role", keys: ["targetRole"] },
  { id: "variability", label: "variability", keys: ["variability"] },
];

/** The fingerprint of each part, by part id (`attr:…` for attributes). */
export type PartFingerprints = Record<string, string>;

const attributesOf = (data: unknown): Data[] => {
  const { attributes } = asData(data);
  return Array.isArray(attributes) ? attributes.map(asData) : [];
};

const nameOf = (attribute: Data) => (typeof attribute.name === "string" ? attribute.name.trim() : "");
/** An attribute is the same one by its id, which a copy keeps; files written by a script may have none. */
const partIdOf = (attribute: Data) =>
  typeof attribute.id === "string" && attribute.id ? `attr:${attribute.id}` : `attr:name:${nameOf(attribute)}`;

function attributeFingerprint(attribute: Data): string {
  // Ids and the link to the type are bookkeeping. A calculated value follows from the rest: not a change.
  const { id: _id, inheritedFrom: _inheritedFrom, ...content } = attribute;
  if (isCalculatedKind(content.type)) {
    delete content.value;
    delete content.values;
  }
  return hash(stable(content));
}

const fieldFingerprint = (part: FieldPart, data: unknown) => {
  const source = asData(data);
  return hash(stable(Object.fromEntries(part.keys.map((key) => [key, source[key]]))));
};

export function partFingerprints(fields: readonly FieldPart[], data: unknown): PartFingerprints {
  return Object.fromEntries([
    ...fields.map((part) => [part.id, fieldFingerprint(part, data)]),
    ...attributesOf(data).map((attribute) => [partIdOf(attribute), attributeFingerprint(attribute)]),
  ]);
}

/** Whether content still is what the fingerprints were taken of. */
export function sameParts(base: PartFingerprints, now: PartFingerprints): boolean {
  const keys = Object.keys(base);
  return keys.length === Object.keys(now).length && keys.every((key) => base[key] === now[key]);
}

/** What taking over some parts changes in a copy; null removes. */
export interface PartsPatch {
  set: Record<string, unknown>;
  /** By the attribute's id and name in the copy; `value` is the pattern's attribute. */
  attributes: Array<{ id?: string; name: string; value: Record<string, unknown> | null }>;
}

export interface PartChange {
  /** The copy has this part as the pattern had it, so nothing of the modeller's is lost. */
  clean: boolean;
  /** What changed, for the review. */
  text: string;
  patch: PartsPatch;
}

const find = (attributes: Data[], id: unknown, name: string) => {
  const byId = typeof id === "string" && id ? attributes.find((attribute) => attribute.id === id) : undefined;
  return byId ?? attributes.find((attribute) => nameOf(attribute) === name);
};

const shownValue = (attribute: Data) => {
  const { value, unit } = attribute;
  if (isCalculatedKind(attribute.type) || (typeof value !== "string" && typeof value !== "number")) return null;
  const shown = String(value);
  if (shown.length > 40) return null;
  return shown === "" ? "empty" : `${shown}${typeof unit === "string" && unit ? ` ${unit}` : ""}`;
};

/**
 * Compares each part three ways: as the pattern had it when copied or last
 * updated (`base`), in the copy now (`mine`) and in the pattern now
 * (`theirs`). Returns the parts the pattern changed and the copy does not have.
 */
export function changedParts(fields: readonly FieldPart[], base: PartFingerprints, mine: unknown, theirs: unknown): PartChange[] {
  const changes: PartChange[] = [];
  const [own, from] = [asData(mine), asData(theirs)];
  for (const part of fields) {
    const [ownPrint, fromPrint] = [fieldFingerprint(part, own), fieldFingerprint(part, from)];
    if (fromPrint === ownPrint || fromPrint === base[part.id]) continue;
    const clean = ownPrint === base[part.id];
    const before = part.id === "name" && typeof own.label === "string" && own.label ? ` (was "${own.label}")` : "";
    changes.push({
      clean,
      text: clean ? `${part.label}${before}` : part.label,
      patch: {
        set: Object.fromEntries([...part.keys, ...(part.along ?? [])].map((key) => [key, from[key] ?? null])),
        attributes: [],
      },
    });
  }

  const [ownAttributes, fromAttributes] = [attributesOf(mine), attributesOf(theirs)];
  const change = (clean: boolean, text: string, target: Data, value: Data | null) =>
    changes.push({
      clean,
      text,
      patch: {
        set: {},
        attributes: [{ ...(typeof target.id === "string" ? { id: target.id } : {}), name: nameOf(target), value }],
      },
    });
  for (const attribute of fromAttributes) {
    const basePrint = base[partIdOf(attribute)];
    const fromPrint = attributeFingerprint(attribute);
    if (fromPrint === basePrint) continue;
    const copy = find(ownAttributes, attribute.id, nameOf(attribute));
    const name = nameOf(attribute) || "attribute";
    if (!copy) {
      const isNew = basePrint === undefined;
      change(isNew, isNew ? `${name} (new)` : `${name} (you removed it)`, attribute, attribute);
      continue;
    }
    const ownPrint = attributeFingerprint(copy);
    if (ownPrint === fromPrint) continue;
    const clean = ownPrint === basePrint;
    const [here, there] = [shownValue(copy), shownValue(attribute)];
    const values = here === null || there === null || here === there ? "" : clean ? ` (${here} → ${there})` : ` (${here} here, ${there} in the pattern)`;
    change(clean, `${name}${values}`, copy, attribute);
  }
  const known = new Set(fromAttributes.map(partIdOf));
  for (const copy of ownAttributes) {
    const id = partIdOf(copy);
    if (base[id] === undefined || known.has(id)) continue; // The copy's own, or still in the pattern.
    if (find(fromAttributes, undefined, nameOf(copy))) continue; // Made again under the same name: compared above.
    change(attributeFingerprint(copy) === base[id], `${nameOf(copy) || "attribute"} (removed)`, copy, null);
  }
  return changes;
}

export const joinPatches = (patches: PartsPatch[]): PartsPatch => ({
  set: Object.assign({}, ...patches.map((patch) => patch.set)),
  attributes: patches.flatMap((patch) => patch.attributes),
});

/** The copy's data with the patch's parts taken over; everything else stays. */
export function withPatch(data: unknown, patch: PartsPatch): Record<string, unknown> {
  const result: Data = { ...asData(data) };
  for (const [key, value] of Object.entries(patch.set)) {
    if (value === null) delete result[key];
    else result[key] = value;
  }
  if (patch.attributes.length === 0) return result;
  let attributes = attributesOf(data);
  for (const { id, name, value } of patch.attributes) {
    const copy = find(attributes, id, name);
    if (!copy) {
      if (value) attributes = [...attributes, value];
    } else if (value) {
      // The copy's formulas name its attributes by id.
      attributes = attributes.map((attribute) => (attribute === copy ? { ...value, ...(copy.id === undefined ? {} : { id: copy.id }) } : attribute));
    } else {
      attributes = attributes.filter((attribute) => attribute !== copy);
    }
  }
  return { ...result, attributes };
}
