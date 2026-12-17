/*
 * Experiment: a model written as sentences, with the metamodel as the grammar.
 *
 * "Kaditz is a Treatment plant." "Kaditz has tank Screen and Grit chamber."
 * The reader knows no language. It knows the words of one metamodel: the names
 * of its types, of its relationships and of its attributes. A line is read by
 * finding one of those words in it; what stands to the left and right of a
 * relationship's name are elements, and what kind of element they are follows
 * from the relationship where the text does not say it.
 *
 * Everything here is pure: the page reads while the user types, the server
 * reads the same text again before it adds anything to the model.
 */

/** An attribute a type gives its elements (its own and those of the types it specializes). */
export interface WrittenAttribute {
  id?: string;
  name: string;
  /** `number`, `string`, `derived`, … as stored. */
  type?: string;
  unit?: string;
  value?: string;
  /** For a choice: what can be chosen. */
  options?: string[];
}

export interface WrittenType {
  id: string;
  label: string;
  abstract?: boolean;
  /** The type's accent colour (#rrggbb), for a picture of what was read. */
  color?: string;
  attributes: WrittenAttribute[];
}

export interface WrittenRelation {
  id: string;
  label: string;
  edgeType: string;
  sourceTypeId: string;
  targetTypeId: string;
  attributes?: WrittenAttribute[];
}

/** An element the model already has. */
export interface WrittenElement {
  id: string;
  name: string;
  typeId?: string;
  attributes: WrittenAttribute[];
}

/** A relationship the model already has. */
export interface WrittenRelationship {
  source: string;
  target: string;
  label: string;
  relationId?: string;
  attributes?: WrittenAttribute[];
}

/** The words a text is read with: the metamodel, and what the model already holds. */
export interface Vocabulary {
  types: WrittenType[];
  relations: WrittenRelation[];
  /** Type id → the types it specializes directly. */
  parents: Record<string, string[]>;
  elements: WrittenElement[];
  relationships: WrittenRelationship[];
}

export interface ReadElement {
  /** The name in lower case: what the text refers to it by. */
  key: string;
  name: string;
  typeId?: string;
  /** Set when the model already has it. */
  existingId?: string;
  /** The line that first names it (from 1). */
  line: number;
  /** How its type is known: the text says it, a relationship implies it, or the model has it. */
  typedBy?: "said" | "relationship" | "model";
  /** For a new element: names of the model that are close to its name. It may be one of them, misspelt. */
  near?: string[];
}

export interface ReadRelationship {
  sourceKey: string;
  targetKey: string;
  relation: WrittenRelation;
  line: number;
  /** The model already has it. */
  exists: boolean;
  /** Values of the relationship's own attributes: `(quantity 4)`. */
  attributes: { name: string; id?: string; value: string }[];
}

export interface ReadValue {
  elementKey: string;
  attribute: WrittenAttribute;
  value: string;
  line: number;
  /** The model already has this value. */
  exists: boolean;
}

export type LineKind = "empty" | "comment" | "is" | "relationship" | "value" | "problem";

export interface LineReading {
  line: number;
  text: string;
  kind: LineKind;
  /** What the line was read as, in words. */
  summary: string;
  /** Why it could not be read, and what would help. */
  problem?: string;
  hint?: string;
  /** Nothing new: the model has all of it. */
  known?: boolean;
}

/** A word the text uses that the metamodel does not have. */
export interface MissingWord {
  kind: "type" | "relationship" | "attribute";
  word: string;
  /** For a relationship: the types it would join. For an attribute: the type it would belong to. */
  between?: string;
  lines: number[];
}

export interface Reading {
  lines: LineReading[];
  elements: ReadElement[];
  relationships: ReadRelationship[];
  values: ReadValue[];
  missingWords: MissingWord[];
  /** What adding the text would add. */
  counts: { newElements: number; newRelationships: number; newValues: number; problems: number };
}

const lower = (text: string) => text.trim().toLowerCase();
const isWordChar = (char: string | undefined) => !!char && /[\p{L}\p{N}_]/u.test(char);

/** Where `phrase` stands in `text` as whole words, from `from` on; -1 if nowhere. Both in lower case. */
function findPhrase(text: string, phrase: string, from = 0): number {
  let at = text.indexOf(phrase, from);
  while (at !== -1) {
    if (!isWordChar(text[at - 1]) && !isWordChar(text[at + phrase.length])) return at;
    at = text.indexOf(phrase, at + 1);
  }
  return -1;
}

/** The text in lower case with everything inside quotes blanked, so that no word is found in a quoted name. */
function searchable(text: string): string {
  let out = "";
  let quote = "";
  for (const char of Array.from(text)) {
    if (quote) {
      if (char === quote || (quote === "“" && char === "”")) quote = "";
      out += "\u0000".repeat(char.length);
    } else if (char === '"' || char === "“") {
      quote = char;
      out += "\u0000";
    } else out += char.toLowerCase();
  }
  return out;
}

const unquote = (text: string) => {
  const trimmed = text.trim();
  const match = /^["“](.*)["”]$/.exec(trimmed);
  return match ? match[1].trim() : trimmed;
};

/**
 * "A, B and C" as its parts; commas and "and" inside quotes or brackets stay,
 * and so do those inside a name that is known (`names`, in lower case):
 * "then Dewatering and disposal" names one element if the model has it.
 */
function splitList(text: string, names: string[] = []): string[] {
  const chars = text.split("");
  const kept: boolean[] = new Array(chars.length).fill(false);
  const lowered = text.toLowerCase();
  for (const name of names) {
    let at = findPhrase(lowered, name);
    while (at !== -1) {
      for (let index = at; index < at + name.length; index += 1) kept[index] = true;
      at = findPhrase(lowered, name, at + name.length);
    }
  }
  const parts: string[] = [];
  let current = "";
  let quote = false;
  let depth = 0;
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    if (char === '"' || char === "“" || char === "”") quote = !quote;
    if (!quote && char === "(") depth += 1;
    if (!quote && char === ")") depth = Math.max(0, depth - 1);
    if (!quote && depth === 0 && !kept[index]) {
      if (char === "," || char === ";") {
        parts.push(current);
        current = "";
        continue;
      }
      if (/\s/.test(char) && lowered.slice(index + 1, index + 5) === "and " && !kept[index + 1]) {
        parts.push(current);
        current = "";
        index += 4;
        continue;
      }
    }
    current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const next = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = row[j];
      row[j] = next;
    }
  }
  return row[b.length];
}

/** The known words nearest to `word`: those that contain it or are a few letters away. */
export function nearestWords(word: string, known: string[], limit = 3): string[] {
  const target = lower(word);
  if (!target) return [];
  return known
    .map((candidate) => {
      const text = lower(candidate);
      const distance = text.includes(target) || target.includes(text) ? 0.5 : editDistance(target, text);
      return { candidate, distance };
    })
    .filter(({ candidate, distance }) => distance <= Math.max(2, Math.floor(Math.min(target.length, candidate.length) / 3)))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, limit)
    .map(({ candidate }) => candidate);
}

const article = (word: string) => (/^[aeiou]/i.test(word.trim()) ? "an" : "a");
const withArticle = (word: string) => `${article(word)} ${word}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const listOf = (words: string[], last = "or") =>
  words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} ${last} ${words[words.length - 1]}`;

interface Statement {
  line: number;
  raw: string;
  /** The line as read: without bullet and full stop, and with the subject of the line above when indented. */
  text: string;
  indented: boolean;
  done: boolean;
}

type Fit =
  | { state: "ok"; kind: "relationship" | "value"; apply: () => void; summary: string; subjectKey: string; known: boolean }
  | { state: "wait"; problem: string; hint?: string }
  | { state: "no"; problem: string; hint?: string; missing?: MissingWord };

/**
 * Reads a text against a vocabulary. Lines are read one by one, but the order
 * does not matter for what a name is: "P-101 feeds T-2" can stand above
 * "P-101 is a Pump".
 */
export function readText(text: string, vocabulary: Vocabulary): Reading {
  const typeById = new Map(vocabulary.types.map((type) => [type.id, type]));
  const typeByLabel = new Map(vocabulary.types.map((type) => [lower(type.label), type]));
  const typesLongestFirst = [...vocabulary.types].sort((a, b) => b.label.length - a.label.length);
  const ancestorsCache = new Map<string, Set<string>>();
  const ancestorsOf = (typeId: string) => {
    const cached = ancestorsCache.get(typeId);
    if (cached) return cached;
    const seen = new Set<string>();
    const stack = [typeId];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      stack.push(...(vocabulary.parents[current] ?? []));
    }
    ancestorsCache.set(typeId, seen);
    return seen;
  };
  /** The types an element of a relationship's end may be: the end's type and what specializes it, without abstract ones. */
  const concreteOf = (typeId: string) => vocabulary.types.filter((type) => !type.abstract && ancestorsOf(type.id).has(typeId));
  const labelOf = (typeId: string | undefined) => (typeId ? (typeById.get(typeId)?.label ?? "element") : "element");

  const relationLabels = Array.from(new Set(vocabulary.relations.map((relation) => lower(relation.label)).filter(Boolean))).sort(
    (a, b) => b.length - a.length,
  );
  const relationsByLabel = new Map<string, WrittenRelation[]>();
  for (const relation of vocabulary.relations) {
    const key = lower(relation.label);
    if (!key) continue;
    relationsByLabel.set(key, [...(relationsByLabel.get(key) ?? []), relation]);
  }

  // Names are not unique in a model: two elements of different types can share one. The first
  // keeps the plain name; another is told apart by its type ("Triage area Triage").
  const existingByName = new Map<string, WrittenElement[]>();
  const existingByKey = new Map<string, WrittenElement>();
  for (const element of vocabulary.elements) {
    const name = lower(element.name);
    const same = existingByName.get(name) ?? [];
    existingByName.set(name, [...same, element]);
    existingByKey.set(same.length === 0 ? name : `${name}\u0001${element.id}`, element);
  }
  const keyOfExisting = (element: WrittenElement) =>
    existingByName.get(lower(element.name))?.[0] === element ? lower(element.name) : `${lower(element.name)}\u0001${element.id}`;
  const existingRelationships = new Set(
    vocabulary.relationships.map((relationship) => `${relationship.source}\u0001${relationship.target}\u0001${relationship.relationId ?? lower(relationship.label)}`),
  );

  /** Known names that a list would be cut in: they hold a comma or an "and". Longest first. */
  const listNames = (extra: string[] = []) =>
    Array.from(new Set([...vocabulary.elements.map((element) => lower(element.name)), ...extra.map(lower)]))
      .filter((name) => /[,;]|\sand\s/.test(name))
      .sort((a, b) => b.length - a.length);
  let namesKept = listNames();

  const elements = new Map<string, ReadElement>();
  const relationships: ReadRelationship[] = [];
  const values: ReadValue[] = [];
  const missing = new Map<string, MissingWord>();
  const addMissing = (word: MissingWord) => {
    const key = `${word.kind}\u0001${lower(word.word)}\u0001${word.between ?? ""}`;
    const entry = missing.get(key);
    if (entry) entry.lines = Array.from(new Set([...entry.lines, ...word.lines]));
    else missing.set(key, word);
  };

  /** A name in the text as an element: one of the model, one named before, or a new one. Nothing is kept yet. */
  type Ref = { key: string; name: string; typeId?: string; existingId?: string; saidType?: WrittenType; entry?: ReadElement };
  const refOf = (input: string): Ref | null => {
    let name = unquote(input);
    if (!name) return null;
    const quoted = name !== input.trim();
    const find = (candidate: string, type?: WrittenType): Ref | null => {
      const same = existingByName.get(lower(candidate)) ?? [];
      const existing = (type ? same.find((element) => element.typeId && ancestorsOf(element.typeId).has(type.id)) : undefined) ?? same[0];
      const key = existing ? keyOfExisting(existing) : lower(candidate);
      const entry = elements.get(key);
      if (entry) return { key, name: entry.name, typeId: entry.typeId, existingId: entry.existingId, entry };
      if (existing) return { key, name: existing.name, typeId: existing.typeId, existingId: existing.id };
      return null;
    };
    const direct = find(name);
    if (direct) return direct;
    if (!quoted) {
      const withoutArticle = /^(?:the|a|an)\s+(.+)$/i.exec(name);
      if (withoutArticle) {
        const found = find(withoutArticle[1]);
        if (found) return found;
        name = withoutArticle[1].trim();
      }
      // "pump P-101": the type stands before the name. "Tank 3" stays a Tank called "Tank 3".
      for (const type of typesLongestFirst) {
        const label = lower(type.label);
        if (!lower(name).startsWith(`${label} `)) continue;
        const rest = unquote(name.slice(type.label.length));
        if (!rest) continue;
        const short = /^[\d.#]+$/.test(rest);
        const found = find(short ? name : rest, type);
        if (found) return { ...found, saidType: type };
        const kept = short ? name : rest;
        return { key: lower(kept), name: kept, typeId: type.id, saidType: type };
      }
    }
    return { key: lower(name), name };
  };

  /** Keeps an element named in a line that was read, with the type the line gives it. */
  const keep = (ref: Ref, line: number, typeId: string | undefined, typedBy: ReadElement["typedBy"]): ReadElement => {
    const entry = elements.get(ref.key);
    if (entry) {
      if (!entry.typeId && typeId) {
        entry.typeId = typeId;
        entry.typedBy = typedBy;
      }
      return entry;
    }
    const created: ReadElement = {
      key: ref.key,
      name: ref.name,
      ...(ref.existingId ? { existingId: ref.existingId } : {}),
      line,
      ...(ref.existingId && ref.typeId
        ? { typeId: ref.typeId, typedBy: "model" as const }
        : typeId
          ? { typeId, typedBy }
          : {}),
    };
    elements.set(ref.key, created);
    return created;
  };

  /** A type said before a name ("pump P-101") must not contradict what the element is. */
  const saidTypeClash = (ref: Ref): string | null => {
    if (!ref.saidType || !ref.typeId || ref.typeId === ref.saidType.id) return null;
    if (ancestorsOf(ref.typeId).has(ref.saidType.id)) return null;
    return `${ref.name} is ${withArticle(labelOf(ref.typeId))}, not ${withArticle(ref.saidType.label)}.`;
  };

  const lines: LineReading[] = [];
  const statements: Statement[] = [];
  let subjectAbove = "";
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (!trimmed) {
      lines.push({ line, text: raw, kind: "empty", summary: "" });
      subjectAbove = "";
      return;
    }
    if (trimmed.startsWith("#") || trimmed.startsWith("//")) {
      lines.push({ line, text: raw, kind: "comment", summary: "" });
      return;
    }
    const bullet = /^(\s*)(?:[-*•–]\s+)?(.*)$/.exec(raw)!;
    const indented = bullet[1].length > 0 && subjectAbove !== "";
    const body = bullet[2].trim().replace(/[.;]$/, "").trim();
    lines.push({ line, text: raw, kind: "problem", summary: "" });
    statements.push({ line, raw, text: indented ? `${subjectAbove} ${body}` : body, indented, done: false });
    if (!indented) subjectAbove = "";
    // The subject for indented lines below is what stands before the first known word of this line.
    if (!indented) {
      const masked = searchable(body);
      let cut = -1;
      const isA = /\s(?:is|are)\s+(?:an?|the)\s/.exec(masked);
      if (isA) cut = isA.index;
      for (const label of [...relationLabels, "has"]) {
        const at = findPhrase(masked, label, 1);
        if (at > 0 && (cut === -1 || at < cut)) cut = at;
      }
      subjectAbove = cut > 0 ? body.slice(0, cut).trim() : body.replace(/:$/, "").trim();
      // A line that only names a subject ("Kaditz:") is a heading for the lines below it.
      if (cut <= 0 && /:$/.test(body)) {
        lines[lines.length - 1] = { line, text: raw, kind: "comment", summary: "" };
        statements.pop();
      }
    }
  });
  const readingOf = (statement: Statement) => lines[statement.line - 1];

  // "X is a T": said types first, so that every other line can rest on them wherever it stands.
  for (const statement of statements) {
    const match = /^(.+?)\s+(is|are)\s+(?:an?|the)\s+(.+)$/i.exec(statement.text);
    if (!match) continue;
    const typeText = unquote(match[3]);
    const type = typeByLabel.get(lower(typeText)) ?? (match[2].toLowerCase() === "are" ? typeByLabel.get(lower(typeText).replace(/e?s$/, "")) : undefined);
    const masked = searchable(statement.text);
    const hasRelationWord = relationLabels.some((label) => findPhrase(masked, label, 1) > 0);
    if (!type) {
      // "X is a part of Y" may be a relationship; leave it to the next pass if one fits.
      if (hasRelationWord) continue;
      const near = nearestWords(typeText, vocabulary.types.map((entry) => entry.label));
      addMissing({ kind: "type", word: typeText, lines: [statement.line] });
      Object.assign(readingOf(statement), {
        kind: "problem",
        problem: `The metamodel has no type "${typeText}".`,
        hint: near.length > 0 ? `Did you mean ${listOf(near)}?` : undefined,
      });
      statement.done = true;
      continue;
    }
    statement.done = true;
    const reading = readingOf(statement);
    if (type.abstract) {
      const concrete = concreteOf(type.id).map((entry) => entry.label);
      Object.assign(reading, {
        problem: `${type.label} is abstract: an element is one of its kinds.`,
        hint: concrete.length > 0 ? `Use ${listOf(concrete)}.` : undefined,
      });
      continue;
    }
    const names: string[] = [];
    let problem = "";
    let allKnown = true;
    for (const part of splitList(match[1], namesKept)) {
      const ref = refOf(part);
      if (!ref) continue;
      if (ref.typeId && ref.typeId !== type.id) {
        problem = ref.existingId
          ? `${ref.name} is already ${withArticle(labelOf(ref.typeId))} in the model.`
          : `${ref.name} was called ${withArticle(labelOf(ref.typeId))} above.`;
        continue;
      }
      const entry = keep(ref, statement.line, type.id, "said");
      if (!entry.existingId) allKnown = false;
      names.push(entry.name);
    }
    Object.assign(reading, {
      kind: problem ? "problem" : "is",
      summary: names.length > 0 ? `${listOf(names, "and")}: ${type.label}` : "",
      ...(problem ? { problem } : {}),
      ...(!problem && allKnown ? { known: true } : {}),
    });
  }

  // Names the text itself declares count as known from here on.
  namesKept = listNames(Array.from(elements.values()).map((element) => element.name));

  const attributesOfRef = (ref: Ref): WrittenAttribute[] => {
    const typeId = ref.entry?.typeId ?? ref.typeId;
    const ofType = typeId ? (typeById.get(typeId)?.attributes ?? []) : [];
    if (!ref.existingId) return ofType;
    // An element of the model: its own attributes, and those of its type that it was never given.
    const own = existingByKey.get(ref.key)?.attributes ?? [];
    const names = new Set(own.map((attribute) => lower(attribute.name)));
    return [...own, ...ofType.filter((attribute) => !names.has(lower(attribute.name)))];
  };

  /** "X has <attribute> <value>", "X's <attribute> is <value>", "<attribute> of X is <value>". */
  const fitValue = (statement: Statement): Fit | null => {
    const forms: { subject: string; rest: string; attributeFirst?: boolean }[] = [];
    const has = /^(.+?)\s+has\s+(?:an?\s+|the\s+)?(.+)$/i.exec(statement.text);
    if (has) forms.push({ subject: has[1], rest: has[2] });
    const genitive = /^(.+?)[’']s\s+(.+)$/i.exec(statement.text);
    if (genitive) forms.push({ subject: genitive[1], rest: genitive[2] });
    const of = /^(?:the\s+)?(.+?)\s+of\s+(.+?)\s+(is\s+.+)$/i.exec(statement.text);
    if (of) forms.push({ subject: of[2], rest: `${of[1]} ${of[3]}` });
    let failure: Fit | null = null;
    for (const form of forms) {
      const ref = refOf(form.subject);
      if (!ref) continue;
      const typeId = ref.entry?.typeId ?? ref.typeId;
      if (!typeId) {
        if (form === forms[0] && has) failure ??= { state: "wait", problem: `What is ${ref.name}?`, hint: `Say it first: "${ref.name} is a …".` };
        continue;
      }
      const attributes = [...attributesOfRef(ref)].filter((attribute) => attribute.name.trim()).sort((a, b) => b.name.length - a.name.length);
      const rest = form.rest.trim();
      const attribute = attributes.find((candidate) => {
        const name = lower(candidate.name);
        return lower(rest).startsWith(name) && !isWordChar(rest[name.length]);
      });
      if (!attribute) {
        if (has && form === forms[0]) {
          const word = rest.split(/\s+/)[0];
          const names = attributes.map((candidate) => candidate.name);
          const near = nearestWords(word, names);
          failure ??= {
            state: "no",
            problem: capital(`${withArticle(labelOf(typeId))} has no "${word}".`),
            hint: near.length > 0 ? `Did you mean ${listOf(near)}?` : names.length > 0 ? `It has: ${names.slice(0, 8).join(", ")}${names.length > 8 ? ", …" : ""}.` : undefined,
            missing: { kind: "attribute", word, between: labelOf(typeId), lines: [statement.line] },
          };
        }
        continue;
      }
      let value = rest.slice(attribute.name.length).trim().replace(/^(?:of|is|=|:)\s*/i, "").trim();
      value = unquote(value);
      if (!value) return { state: "no", problem: `No value for ${attribute.name}.` };
      if (attribute.type === "derived" || attribute.type === "related") {
        return { state: "no", problem: `${attribute.name} is calculated. It cannot be written.` };
      }
      const unit = (attribute.unit ?? "").trim();
      if (unit && lower(value).endsWith(lower(unit)) && value.length > unit.length) value = value.slice(0, -unit.length).trim();
      if (attribute.type === "number") {
        const plain = value.replace(/\s/g, "");
        if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(plain)) {
          return { state: "no", problem: `${attribute.name} is a number${unit ? ` in ${unit}` : ""}; "${value}" is not one.` };
        }
        value = plain;
      }
      if (attribute.options && attribute.options.length > 0 && attribute.type !== "multiselect") {
        const option = attribute.options.find((candidate) => lower(candidate) === lower(value));
        if (!option) return { state: "no", problem: `${attribute.name} is one of: ${attribute.options.join(", ")}.` };
        value = option;
      }
      const clash = saidTypeClash(ref);
      if (clash) return { state: "no", problem: clash };
      const exists = !!ref.existingId && (attribute.value ?? "").trim() === value;
      return {
        state: "ok",
        kind: "value",
        subjectKey: ref.key,
        known: exists,
        summary: `${ref.name}: ${attribute.name} = ${value}${unit ? ` ${unit}` : ""}`,
        apply: () => {
          const entry = keep(ref, statement.line, typeId, ref.saidType ? "said" : undefined);
          values.push({ elementKey: entry.key, attribute, value, line: statement.line, exists });
        },
      };
    }
    return failure;
  };

  /** "(quantity 4, since 2019)" after an element: values of the relationship's attributes. */
  const relationValues = (text: string | undefined, relation: WrittenRelation): { values: ReadRelationship["attributes"]; problem?: string } => {
    if (!text) return { values: [] };
    const result: ReadRelationship["attributes"] = [];
    const attributes = [...(relation.attributes ?? [])].sort((a, b) => b.name.length - a.name.length);
    for (const part of text.split(",").map((entry) => entry.trim()).filter(Boolean)) {
      const attribute = attributes.find((candidate) => lower(part).startsWith(lower(candidate.name)) && !isWordChar(part[candidate.name.length]));
      if (!attribute) {
        const names = attributes.map((candidate) => candidate.name);
        return { values: [], problem: names.length > 0 ? `"${relation.label}" has ${listOf(names, "and")}, not "${part}".` : `"${relation.label}" has no attributes.` };
      }
      const value = part.slice(attribute.name.length).trim().replace(/^(?:of|is|=|:)\s*/i, "").trim();
      result.push({ name: attribute.name, ...(attribute.id ? { id: attribute.id } : {}), value });
    }
    return { values: result };
  };

  /** Every way to cut a line at a relationship's name: what stands before it, and the names after it. */
  type Split = { label: string; at: number; left: string; objects: { name: string; bracket?: string }[] };
  const splits = new Map<Statement, Split[]>();
  const splitsOf = (statement: Statement): Split[] => {
    const cached = splits.get(statement);
    if (cached) return cached;
    const masked = searchable(statement.text);
    const found: Split[] = [];
    for (const label of relationLabels) {
      let at = findPhrase(masked, label, 1);
      while (at !== -1) {
        const left = statement.text.slice(0, at).trim();
        const objects = splitList(statement.text.slice(at + label.length).trim(), namesKept).map((part) => {
          const bracket = /^(.*?)\s*\(([^()]*)\)$/.exec(part);
          return bracket ? { name: bracket[1], bracket: bracket[2] } : { name: part };
        });
        if (left && objects.length > 0) found.push({ label, at, left, objects });
        at = findPhrase(masked, label, at + 1);
      }
    }
    splits.set(statement, found);
    return found;
  };

  /**
   * Whether a type for a name suits the other lines that are not read yet: of
   * each line that names it, at least one reading must allow the type.
   * "M-1 serves T-1" leaves a Pump or a Mixer; "M-1 feeds T-2" below it settles it.
   */
  const fitsElsewhere = (key: string, typeId: string, self: Statement): boolean => {
    const ancestors = ancestorsOf(typeId);
    for (const other of statements) {
      if (other === self || other.done) continue;
      let named = false;
      let fits = false;
      for (const split of splitsOf(other)) {
        const asSubject = refOf(split.left)?.key === key;
        const asObject = split.objects.some((object) => refOf(object.name)?.key === key);
        if (!asSubject && !asObject) continue;
        named = true;
        fits = (relationsByLabel.get(split.label) ?? []).some(
          (relation) => (!asSubject || ancestors.has(relation.sourceTypeId)) && (!asObject || ancestors.has(relation.targetTypeId)),
        );
        if (fits) break;
      }
      if (!fits) {
        const has = /^(.+?)\s+has\s+(?:an?\s+|the\s+)?(.+)$/i.exec(other.text);
        // "X has <attribute> …" can only speak for a type, not against it: the attribute may be a word the metamodel lacks.
        if (has && refOf(has[1])?.key === key) {
          const rest = lower(has[2]);
          fits = (typeById.get(typeId)?.attributes ?? []).some((attribute) => {
            const name = lower(attribute.name);
            return !!name && rest.startsWith(name) && !isWordChar(rest[name.length]);
          });
        }
      }
      if (named && !fits) return false;
    }
    return true;
  };

  /** One reading of a line as "<subject> <relationship> <objects>". */
  const fitRelation = (statement: Statement, split: Split): Fit => {
    const { label } = split;
    const candidates = relationsByLabel.get(label) ?? [];
    const subject = refOf(split.left);
    const objects = split.objects.map((object) => ({ ref: refOf(object.name), bracket: object.bracket }));
    if (!subject || objects.length === 0 || objects.some((object) => !object.ref)) return { state: "no", problem: "A name is missing." };
    const clash = saidTypeClash(subject) ?? objects.map((object) => saidTypeClash(object.ref!)).find(Boolean);
    if (clash) return { state: "no", problem: clash };

    const plans: { object: Ref; relation: WrittenRelation; subjectType: string; objectType: string; attributes: ReadRelationship["attributes"] }[] = [];
    let subjectType = subject.entry?.typeId ?? subject.typeId;
    const shape = (relation: WrittenRelation) => `${labelOf(relation.sourceTypeId)} ${relation.label} ${labelOf(relation.targetTypeId)}`;
    const shapes = Array.from(new Set(candidates.map(shape)));
    for (const { ref, bracket } of objects) {
      const object = ref!;
      const objectType = object.entry?.typeId ?? object.typeId;
      const fitting = candidates.filter(
        (relation) =>
          (!subjectType || ancestorsOf(subjectType).has(relation.sourceTypeId)) &&
          (!objectType || ancestorsOf(objectType).has(relation.targetTypeId)),
      );
      if (fitting.length === 0) {
        return {
          state: "no",
          problem: capital(`${withArticle(labelOf(subjectType))} does not "${label}" ${withArticle(labelOf(objectType))}.`),
          hint: `The metamodel says: ${shapes.slice(0, 4).join("; ")}.`,
        };
      }
      // What a name with no type must be: the relationship's end, if all fitting relationships agree on it.
      const endType = (known: string | undefined, end: "sourceTypeId" | "targetTypeId", ref: Ref): string | Fit => {
        if (known) return known;
        const ends = Array.from(new Set(fitting.map((relation) => relation[end])));
        const concrete = Array.from(new Map(ends.flatMap((id) => concreteOf(id)).map((type) => [type.id, type])).values());
        const single = ends.length === 1 && !typeById.get(ends[0])?.abstract ? ends[0] : undefined;
        // The other lines that name it have a say: a type must fit at least one reading of each.
        if (single && fitsElsewhere(ref.key, single, statement)) return single;
        const agreed = concrete.filter((type) => fitsElsewhere(ref.key, type.id, statement));
        if (agreed.length === 1) return agreed[0].id;
        if (agreed.length === 0) {
          // No type suits every line that names it: nothing is guessed.
          return {
            state: "wait",
            problem: `What is ${ref.name}?`,
            hint: `Here it would be ${listOf(concrete.slice(0, 4).map((type) => withArticle(type.label)))}, but another line uses it differently. Say it: "${ref.name} is a …".`,
          };
        }
        return {
          state: "wait",
          problem: `What is ${ref.name}?`,
          hint: `It could be ${listOf(agreed.slice(0, 6).map((type) => withArticle(type.label)))}. Say it: "${ref.name} is ${withArticle(agreed[0].label)}".`,
        };
      };
      const sourceType = endType(subjectType, "sourceTypeId", subject);
      if (typeof sourceType !== "string") return sourceType;
      const targetType = endType(objectType, "targetTypeId", object);
      if (typeof targetType !== "string") return targetType;
      const relation =
        fitting.find((candidate) => ancestorsOf(sourceType).has(candidate.sourceTypeId) && ancestorsOf(targetType).has(candidate.targetTypeId)) ?? fitting[0];
      const read = relationValues(bracket, relation);
      if (read.problem) return { state: "no", problem: read.problem };
      subjectType = sourceType;
      plans.push({ object, relation, subjectType: sourceType, objectType: targetType, attributes: read.values });
    }

    const existsAlready = (plan: (typeof plans)[number]) =>
      !!subject.existingId &&
      !!plan.object.existingId &&
      (existingRelationships.has(`${subject.existingId}\u0001${plan.object.existingId}\u0001${plan.relation.id}`) ||
        existingRelationships.has(`${subject.existingId}\u0001${plan.object.existingId}\u0001${lower(plan.relation.label)}`));
    return {
      state: "ok",
      kind: "relationship",
      subjectKey: subject.key,
      known: plans.every(existsAlready),
      summary: `${subject.name} → ${label} → ${plans.map((plan) => plan.object.name).join(", ")}`,
      apply: () => {
        const source = keep(subject, statement.line, subjectType, subject.saidType ? "said" : "relationship");
        for (const plan of plans) {
          const target = keep(plan.object, statement.line, plan.objectType, plan.object.saidType ? "said" : "relationship");
          if (relationships.some((entry) => entry.sourceKey === source.key && entry.targetKey === target.key && entry.relation.id === plan.relation.id)) continue;
          relationships.push({
            sourceKey: source.key,
            targetKey: target.key,
            relation: plan.relation,
            line: statement.line,
            exists: existsAlready(plan),
            attributes: plan.attributes,
          });
        }
      },
    };
  };

  /** The best reading of one line, or why there is none. */
  const fit = (statement: Statement): Fit => {
    const value = fitValue(statement);
    if (value?.state === "ok") return value;
    const masked = searchable(statement.text);
    let waiting: Fit | null = null;
    let refused: Fit | null = null;
    for (const split of splitsOf(statement)) {
      const result = fitRelation(statement, split);
      if (result.state === "ok") return result;
      if (result.state === "wait") waiting ??= result;
      else refused ??= result;
    }
    if (waiting) return waiting;
    if (value) return value;
    if (refused) return refused;

    // No word of the metamodel in the line. If it starts and ends with names that are known,
    // what stands between them is a relationship the metamodel lacks.
    const known = [
      ...Array.from(elements.values()).map((entry) => ({ name: entry.name, typeId: entry.typeId })),
      ...vocabulary.elements.map((entry) => ({ name: entry.name, typeId: entry.typeId })),
    ].sort((a, b) => b.name.length - a.name.length);
    const start = known.find((entry) => masked.startsWith(`${lower(entry.name)} `));
    const end = known.find((entry) => masked.endsWith(` ${lower(entry.name)}`) && (!start || lower(entry.name).length + lower(start.name).length < masked.length - 1));
    if (start && end) {
      const word = statement.text.slice(start.name.length, statement.text.length - end.name.length).trim();
      const between = vocabulary.relations.filter(
        (relation) =>
          start.typeId && end.typeId && ancestorsOf(start.typeId).has(relation.sourceTypeId) && ancestorsOf(end.typeId).has(relation.targetTypeId),
      );
      const pair = `${labelOf(start.typeId)} and ${labelOf(end.typeId)}`;
      return {
        state: "no",
        problem: `The metamodel has no relationship "${word}".`,
        hint:
          between.length > 0
            ? `Between ${pair} it has: ${Array.from(new Set(between.map((relation) => relation.label))).join(", ")}.`
            : `It has none between ${pair}.`,
        missing: { kind: "relationship", word, between: `${labelOf(start.typeId)} → ${labelOf(end.typeId)}`, lines: [statement.line] },
      };
    }
    if (start?.typeId) {
      const can = vocabulary.relations.filter((relation) => ancestorsOf(start.typeId!).has(relation.sourceTypeId) && relation.label.trim());
      const word = statement.text.slice(start.name.length).trim().split(/\s+/)[0] ?? "";
      const type = labelOf(start.typeId);
      return {
        state: "no",
        problem: `The metamodel has no relationship that starts with "${word}" here.`,
        hint:
          can.length > 0
            ? `${capital(withArticle(type))} can: ${Array.from(new Set(can.map((relation) => `${relation.label} ${labelOf(relation.targetTypeId)}`))).slice(0, 5).join(", ")}.`
            : `${capital(withArticle(type))} is where relationships end, not where one starts.`,
        missing: { kind: "relationship", word, between: `${type} → ?`, lines: [statement.line] },
      };
    }
    return { state: "no", problem: "No word of the metamodel in this line.", hint: 'Write "<name> is a <type>" or "<name> <relationship> <name>".' };
  };

  // Lines are read until none of them brings anything new: a line can wait for a type that a later line gives.
  let progress = true;
  while (progress) {
    progress = false;
    for (const statement of statements) {
      if (statement.done) continue;
      const result = fit(statement);
      if (result.state !== "ok") continue;
      result.apply();
      statement.done = true;
      progress = true;
      Object.assign(readingOf(statement), {
        kind: result.kind,
        summary: result.summary,
        ...(result.known ? { known: true } : {}),
      });
    }
  }
  for (const statement of statements) {
    if (statement.done) continue;
    const result = fit(statement);
    if (result.state === "ok") continue;
    if (result.state === "no" && result.missing) addMissing(result.missing);
    Object.assign(readingOf(statement), { kind: "problem", problem: result.problem, ...(result.hint ? { hint: result.hint } : {}) });
  }

  const elementList = Array.from(elements.values());
  const namesOfModel = Array.from(new Set(vocabulary.elements.map((element) => element.name)));
  for (const element of elementList) {
    if (element.existingId || element.key.length < 4) continue;
    const near = nearestWords(element.name, namesOfModel.filter((name) => name.length >= 4), 2);
    if (near.length > 0) element.near = near;
  }
  const problems = lines.filter((line) => line.kind === "problem").length;
  return {
    lines,
    elements: elementList,
    relationships,
    values,
    missingWords: Array.from(missing.values()),
    counts: {
      newElements: elementList.filter((element) => !element.existingId && element.typeId).length,
      newRelationships: relationships.filter((relationship) => !relationship.exists).length,
      newValues: values.filter((value) => !value.exists).length,
      problems,
    },
  };
}

/** A name as the reader takes it back: quoted where a word in it would be read as something else. */
function writtenName(name: string, vocabulary: Vocabulary): string {
  const masked = lower(name);
  const risky =
    /[,;()"“”]/.test(name) ||
    /(^|\s)(and|is|are|has|of)(\s|$)/i.test(name) ||
    /^(the|a|an)\s/i.test(name) ||
    /[.:]$/.test(name) ||
    vocabulary.relations.some((relation) => relation.label.trim() && findPhrase(masked, lower(relation.label)) !== -1) ||
    vocabulary.types.some((type) => masked.startsWith(`${lower(type.label)} `));
  return risky ? `"${name}"` : name;
}

/**
 * The sentences that say what a part of the model holds: the reverse of
 * `readText`. `elementIds` are the elements to write out (a diagram's);
 * relationships are written when both ends are among them.
 */
export function writeText(vocabulary: Vocabulary, elementIds: string[], options: { values?: boolean } = {}): string {
  const chosen = new Set(elementIds);
  const typeById = new Map(vocabulary.types.map((type) => [type.id, type]));
  const elements = vocabulary.elements.filter((element) => chosen.has(element.id));
  const timesNamed = new Map<string, number>();
  for (const element of vocabulary.elements) timesNamed.set(lower(element.name), (timesNamed.get(lower(element.name)) ?? 0) + 1);
  const nameOf = new Map(
    elements.map((element) => {
      const name = writtenName(element.name, vocabulary);
      const type = element.typeId ? typeById.get(element.typeId) : undefined;
      // A name two elements share is told apart by the type before it.
      const quoted = name.startsWith('"') ? name : `"${name}"`;
      return [element.id, (timesNamed.get(lower(element.name)) ?? 0) > 1 && type ? `${type.label} ${quoted}` : name];
    }),
  );
  const out: string[] = [];

  const byType = new Map<string, WrittenElement[]>();
  for (const element of elements) {
    if (!element.typeId || !typeById.has(element.typeId)) continue;
    byType.set(element.typeId, [...(byType.get(element.typeId) ?? []), element]);
  }
  for (const [typeId, members] of Array.from(byType)) {
    const label = typeById.get(typeId)!.label;
    for (const member of members) out.push(`${nameOf.get(member.id)} is ${withArticle(label)}.`);
  }

  const relationById = new Map(vocabulary.relations.map((relation) => [relation.id, relation]));
  const groups = new Map<string, { source: string; label: string; targets: string[] }>();
  for (const relationship of vocabulary.relationships) {
    if (!chosen.has(relationship.source) || !chosen.has(relationship.target)) continue;
    const label = (relationship.relationId ? relationById.get(relationship.relationId)?.label : undefined) ?? relationship.label;
    if (!label.trim()) continue;
    const entered = (relationship.attributes ?? []).filter((attribute) => (attribute.value ?? "").trim() && attribute.type !== "derived" && attribute.type !== "related");
    const bracket = entered.length > 0 ? ` (${entered.map((attribute) => `${attribute.name} ${attribute.value}`).join(", ")})` : "";
    const key = `${relationship.source}\u0001${lower(label)}`;
    const group = groups.get(key) ?? { source: relationship.source, label, targets: [] };
    const target = `${nameOf.get(relationship.target)}${bracket}`;
    if (!group.targets.includes(target)) group.targets.push(target);
    groups.set(key, group);
  }
  if (groups.size > 0) out.push("");
  for (const group of Array.from(groups.values())) {
    out.push(`${nameOf.get(group.source)} ${group.label} ${listOf(group.targets, "and")}.`);
  }

  if (options.values) {
    const lines: string[] = [];
    for (const element of elements) {
      for (const attribute of element.attributes) {
        const value = (attribute.value ?? "").trim();
        if (!value || !attribute.name.trim() || attribute.type === "derived" || attribute.type === "related") continue;
        if (/[\n"]/.test(value)) continue;
        const unit = (attribute.unit ?? "").trim();
        lines.push(`${nameOf.get(element.id)} has ${attribute.name} ${attribute.type === "number" ? value : `"${value}"`}${unit && attribute.type === "number" ? ` ${unit}` : ""}.`);
      }
    }
    if (lines.length > 0) out.push("", ...lines);
  }
  return out.join("\n");
}
