/**
 * EXPERIMENT (creative experiment 10): "the model asks you".
 *
 * An interview instead of a canvas. The metamodel says what can be asked, the
 * model says what is still open, and what the other elements of a type have
 * says what is worth asking. Every question is a sentence with a gap ("▁ has
 * tank …"), because a relationship's name reads well in a sentence and badly
 * in a question ("which Tank does Primary clarification has tank?").
 *
 * The answers are a list. The model as it would be with them is worked out
 * from the saved model every time, so nothing is written until the modeller
 * says so, and any answer can be struck out again.
 *
 * Pure: it reads and returns plain data.
 */
import { z } from "zod";

export interface InterviewAttribute {
  id?: string;
  name: string;
  type?: string;
  unit?: string;
  value?: unknown;
  options?: string[];
  /** It has a value per entry of a list; such values are not asked for. */
  per?: string;
}

export interface InterviewType {
  id: string;
  label: string;
  abstract?: boolean;
  color?: string;
  /** Its own and those it inherits. */
  attributes: InterviewAttribute[];
}

/** How many a metamodel relationship allows at an end; null: no upper bound. */
export interface Bounds {
  min: number;
  max: number | null;
}

export interface InterviewRelation {
  id: string;
  label: string;
  edgeType: string;
  sourceTypeId: string;
  targetTypeId: string;
  /** How many targets a source has, and how many sources a target has. */
  targets?: Bounds;
  sources?: Bounds;
  /** What it says about itself ("share"). */
  attributes?: InterviewAttribute[];
}

export interface InterviewMetamodel {
  types: InterviewType[];
  relations: InterviewRelation[];
  /** The types a type specializes, by its id. */
  parents: Record<string, string[]>;
}

export interface InterviewElement {
  id: string;
  name: string;
  typeId: string;
  attributes: InterviewAttribute[];
}

export interface InterviewLink {
  source: string;
  target: string;
  relationId: string;
  /** Its own values, by lower-case name. */
  values?: Record<string, string>;
}

export interface InterviewModel {
  elements: InterviewElement[];
  links: InterviewLink[];
}

export type Direction = "out" | "in";

const pickSchema = z.object({ id: z.string().min(1).max(200), name: z.string().trim().min(1).max(300), typeId: z.string().min(1) });

/** One question answered. It carries the question's words, so that the record reads on its own. */
export const interviewAnswerSchema = z.object({
  key: z.string().min(1).max(1000),
  kind: z.enum(["name", "link", "value"]),
  before: z.string().max(1000),
  after: z.string().max(1000),
  elementId: z.string().optional(),
  typeId: z.string().optional(),
  relationId: z.string().optional(),
  direction: z.enum(["out", "in"]).optional(),
  attribute: z.string().optional(),
  /** The value is one of the relationship from the element to this one. */
  linkTo: z.string().optional(),
  /** given; none: it is meant to be empty; unknown: somebody else has to say; later: not now. */
  reply: z.enum(["given", "none", "unknown", "later"]),
  picks: z.array(pickSchema).max(100).optional(),
  value: z.string().max(5000).optional(),
  /** Who would know. */
  ask: z.string().max(200).optional(),
});
export type InterviewAnswer = z.infer<typeof interviewAnswerSchema>;

export interface Candidate {
  id: string;
  name: string;
  typeId: string;
  /** Nothing has this relationship to it yet. */
  free: boolean;
}

export interface InterviewQuestion {
  key: string;
  kind: "name" | "link" | "value";
  /** The sentence around the gap. */
  before: string;
  after: string;
  /** The element the question is about, and its type's name. */
  elementId?: string;
  elementName?: string;
  typeId?: string;
  typeName: string;
  relationId?: string;
  direction?: Direction;
  attribute?: string;
  /** The value is one of the relationship from the element to this one. */
  linkTo?: string;
  /** What a value has to look like. */
  input?: "string" | "number" | "boolean" | "date" | "list";
  unit?: string;
  options?: string[];
  /** Several may be named. */
  many: boolean;
  /** Elements to choose from, and the types a new one can have. */
  candidates: Candidate[];
  newTypes: Array<{ id: string; label: string }>;
  /** What the others of its kind have. */
  others?: string;
  why: string;
  score: number;
}

/** Below this a question is asked only when nothing better is left. */
export const WORTH_ASKING = 20;
const USUAL = 0.75;
const ASKED_KINDS = new Set(["string", "number", "boolean", "date", "list"]);

const plain = (value: unknown) => (value === undefined || value === null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value).trim());
const lower = (text: string) => text.trim().toLowerCase();
const nameOf = (element: Pick<InterviewElement, "name">) => element.name.trim() || "(no name)";
const article = (noun: string) => (/^[aeiou]/i.test(noun) ? "an" : "a");
/** "FOC satellite" → "FOC satellites", "Treatment category" → "Treatment categories" */
export const plural = (noun: string) =>
  /[^aeiou]y$/i.test(noun) ? `${noun.slice(0, -1)}ies` : /(s|x|z|ch|sh)$/i.test(noun) ? `${noun}es` : `${noun}s`;

/** Whether a type is another one or specializes it, over any number of steps. */
export function kindTest(parents: InterviewMetamodel["parents"]) {
  const above = new Map<string, Set<string>>();
  const ancestors = (typeId: string) => {
    let found = above.get(typeId);
    if (!found) {
      found = new Set([typeId]);
      const queue = [typeId];
      while (queue.length > 0) {
        for (const parent of parents[queue.shift()!] ?? []) {
          if (found.has(parent)) continue;
          found.add(parent);
          queue.push(parent);
        }
      }
      above.set(typeId, found);
    }
    return found;
  };
  return (typeId: string, wanted: string) => ancestors(typeId).has(wanted);
}

export interface Applied extends InterviewModel {
  /** Elements that the answers made. */
  created: Set<string>;
  /** Relationships that the answers added. */
  added: InterviewLink[];
  /** Values that the answers filled, by element. */
  values: Map<string, Array<{ name: string; value: string }>>;
  /** Every element an answer is about. */
  touched: Set<string>;
}

/**
 * The model with the answers in it. An answer about an element that is gone
 * (its own answer was struck out) says nothing any more and is passed over.
 */
export function applyAnswers(metamodel: InterviewMetamodel, model: InterviewModel, answers: InterviewAnswer[]): Applied {
  const elements = new Map(model.elements.map((element) => [element.id, element]));
  const types = new Map(metamodel.types.map((type) => [type.id, type]));
  const links = [...model.links];
  const added: InterviewLink[] = [];
  const created = new Set<string>();
  const values: Applied["values"] = new Map();
  const touched = new Set<string>();

  for (const answer of answers) {
    if (answer.reply !== "given") continue;
    if (answer.kind !== "name" && !elements.has(answer.elementId ?? "")) continue;
    for (const pick of answer.picks ?? []) {
      if (!elements.has(pick.id)) {
        const type = types.get(pick.typeId);
        if (!type) continue;
        elements.set(pick.id, { id: pick.id, name: pick.name, typeId: pick.typeId, attributes: type.attributes.map((attribute) => ({ ...attribute })) });
        created.add(pick.id);
      }
      touched.add(pick.id);
      if (answer.kind !== "link" || !answer.relationId) continue;
      const link: InterviewLink =
        answer.direction === "in"
          ? { source: pick.id, target: answer.elementId!, relationId: answer.relationId }
          : { source: answer.elementId!, target: pick.id, relationId: answer.relationId };
      if (links.some((known) => known.source === link.source && known.target === link.target && known.relationId === link.relationId)) continue;
      links.push(link);
      added.push(link);
      touched.add(answer.elementId!);
    }
    if (answer.kind === "value" && answer.attribute && answer.linkTo) {
      const at = added.findIndex((link) => link.source === answer.elementId && link.target === answer.linkTo && link.relationId === answer.relationId);
      if (at < 0) continue;
      const valued = { ...added[at], values: { ...added[at].values, [lower(answer.attribute)]: answer.value ?? "" } };
      links[links.indexOf(added[at])] = valued;
      added[at] = valued;
    } else if (answer.kind === "value" && answer.attribute) {
      const element = elements.get(answer.elementId!)!;
      const value = answer.value ?? "";
      const known = element.attributes.some((attribute) => lower(attribute.name) === lower(answer.attribute!));
      elements.set(element.id, {
        ...element,
        attributes: known
          ? element.attributes.map((attribute) => (lower(attribute.name) === lower(answer.attribute!) ? { ...attribute, value } : attribute))
          : [
              ...element.attributes,
              ...(types.get(element.typeId)?.attributes ?? []).filter((attribute) => lower(attribute.name) === lower(answer.attribute!)).map((attribute) => ({ ...attribute, value })),
            ],
      });
      values.set(element.id, [...(values.get(element.id) ?? []), { name: answer.attribute, value }]);
      touched.add(element.id);
    }
  }
  return { elements: Array.from(elements.values()), links, created, added, values, touched };
}

/** Which calculated values an empty value is needed for, by `valueKey`. */
export type WaitingFor = ReadonlyMap<string, string[]>;
export const valueKey = (elementId: string, attribute: string) => `value:${elementId}:${lower(attribute)}`;

export interface AskOptions {
  /** Only about this element, or about elements of this type. */
  about?: string;
  waiting?: WaitingFor;
}

/** What the last answers were about: the talk stays with it for a while, then moves on. */
function focusOf(answers: InterviewAnswer[], created: ReadonlySet<string>): Map<string, number> {
  const focus = new Map<string, number>();
  const recent = answers.slice(-6).reverse();
  const timesAsked = new Map<string, number>();
  for (const answer of recent) if (answer.elementId) timesAsked.set(answer.elementId, (timesAsked.get(answer.elementId) ?? 0) + 1);
  for (const [back, answer] of Array.from(recent.entries())) {
    // "Later" is also how one leaves a subject.
    if (answer.reply === "later") break;
    const picked = (answer.picks ?? []).map((pick) => pick.id);
    for (const [index, id] of Array.from([...picked, ...(answer.elementId ? [answer.elementId] : [])].entries())) {
      const bonus = (created.has(id) ? 24 : 12) - back * 5 - Math.min(index, 4);
      if (bonus <= 0 || (timesAsked.get(id) ?? 0) >= 4) continue;
      focus.set(id, Math.max(focus.get(id) ?? 0, bonus));
    }
  }
  return focus;
}

/** "The other Tank has", "All 9 other Tanks have", "3 of the 9 other Tanks have" */
const amongOthers = (have: number, all: number, type: string) =>
  all === 1 ? `The other ${type} has` : `${have === all ? `All ${all}` : `${have} of the ${all}`} other ${plural(type)} ${have === 1 ? "has" : "have"}`;

const numberText = (value: number) => value.toLocaleString("en-GB", { maximumFractionDigits: 6 });

/** What the elements of a type have for an attribute: "450 to 6,900 m³ on the others". */
function othersHave(values: string[], attribute: InterviewAttribute): string | undefined {
  if (values.length === 0) return undefined;
  if (attribute.type === "number") {
    const numbers = values.map(Number).filter(Number.isFinite);
    if (numbers.length === 0) return undefined;
    const [least, most] = [Math.min(...numbers), Math.max(...numbers)];
    const unit = attribute.unit ? ` ${attribute.unit}` : "";
    return least === most ? `${numberText(least)}${unit}` : `${numberText(least)} to ${numberText(most)}${unit}`;
  }
  if (attribute.type === "boolean" || attribute.type === "list") return undefined;
  const distinct = Array.from(new Set(values)).filter((value) => value.length <= 40);
  return distinct.length > 0 ? distinct.slice(0, 3).join(" · ") : undefined;
}

/** Everything that could be asked, the most worthwhile first. */
export function questionsFor(metamodel: InterviewMetamodel, model: InterviewModel, answers: InterviewAnswer[], options: AskOptions = {}): InterviewQuestion[] {
  const isKind = kindTest(metamodel.parents);
  const now = applyAnswers(metamodel, model, answers);
  const answered = new Set(answers.map((answer) => answer.key));
  const focus = focusOf(answers, now.created);
  const types = new Map(metamodel.types.map((type) => [type.id, type]));
  const elements = new Map(now.elements.map((element) => [element.id, element]));
  const byType = new Map<string, InterviewElement[]>();
  for (const element of now.elements) byType.set(element.typeId, [...(byType.get(element.typeId) ?? []), element]);
  const linked = new Map<string, string[]>();
  const linkedKey = (relationId: string, direction: Direction, elementId: string) => `${relationId}\u0000${direction}\u0000${elementId}`;
  for (const link of now.links) {
    for (const [direction, own, other] of [["out", link.source, link.target], ["in", link.target, link.source]] as const) {
      const key = linkedKey(link.relationId, direction, own);
      linked.set(key, [...(linked.get(key) ?? []), other]);
    }
  }

  // What has been answered with "none" is asked less of the others of that type.
  const tired = new Map<string, number>();
  for (const answer of answers) {
    if (answer.reply === "given") continue;
    const typeId = elements.get(answer.elementId ?? "")?.typeId;
    if (!typeId) continue;
    const subject = `${typeId}\u0000${answer.relationId ?? lower(answer.attribute ?? "")}\u0000${answer.direction ?? ""}`;
    tired.set(subject, (tired.get(subject) ?? 0) + ({ none: 16, unknown: 7, later: 5 }[answer.reply]));
  }

  const about = options.about;
  const isAbout = (element: InterviewElement) => !about || element.id === about || isKind(element.typeId, about);
  const questions: InterviewQuestion[] = [];

  for (const element of now.elements) {
    const type = types.get(element.typeId);
    if (!type || !isAbout(element)) continue;
    const peers = (byType.get(element.typeId) ?? []).filter((peer) => peer.id !== element.id);
    const bonus = focus.get(element.id) ?? 0;

    for (const relation of metamodel.relations) {
      for (const direction of ["out", "in"] as const) {
        const [ownEnd, otherEnd] = direction === "out" ? [relation.sourceTypeId, relation.targetTypeId] : [relation.targetTypeId, relation.sourceTypeId];
        if (!isKind(element.typeId, ownEnd)) continue;
        const key = `link:${relation.id}:${direction}:${element.id}`;
        if (answered.has(key)) continue;
        const bounds = direction === "out" ? relation.targets : relation.sources;
        const others = linked.get(linkedKey(relation.id, direction, element.id)) ?? [];
        const least = bounds?.min ?? 0;
        if (others.length > 0 && others.length >= least) continue;

        const have = peers.filter((peer) => linked.has(linkedKey(relation.id, direction, peer.id))).length;
        const share = peers.length > 0 ? have / peers.length : 0;
        let score: number;
        let why: string;
        const otherName = types.get(otherEnd)?.label ?? "element";
        if (others.length < least) {
          score = 40 + (direction === "out" ? 4 : 0);
          why = `The metamodel asks for ${bounds!.max === least ? "" : "at least "}${least}${others.length > 0 ? `, and there ${others.length === 1 ? "is" : "are"} ${others.length}` : ", and there is none"}.`;
        } else if (peers.length >= 2 && share >= USUAL) {
          score = 30 + 10 * share;
          why = `${amongOthers(have, peers.length, type.label)} one.`;
        } else if (have > 0) {
          score = 8 + 20 * share;
          why = `${amongOthers(have, peers.length, type.label)} one.`;
        } else {
          score = direction === "out" ? 9 : 4;
          why = peers.length === 0 ? `It is the only ${type.label}, and the metamodel lets it have one.` : `No ${type.label} has one yet, though the metamodel lets it.`;
        }
        // A chain ("then", "followed by") always has two ends that lack one: not a gap by itself.
        if (others.length >= least && have > 0 && isKind(relation.sourceTypeId, relation.targetTypeId)) {
          score -= 14;
          why += " Or does the chain end here?";
        }
        score += bonus - (tired.get(`${element.typeId}\u0000${relation.id}\u0000${direction}`) ?? 0);

        const opposite = direction === "out" ? relation.sources : relation.targets;
        const back: Direction = direction === "out" ? "in" : "out";
        const candidates = now.elements
          .filter((other) => other.id !== element.id && isKind(other.typeId, otherEnd) && !others.includes(other.id))
          .flatMap((other) => {
            const taken = linked.get(linkedKey(relation.id, back, other.id))?.length ?? 0;
            if (opposite?.max !== null && opposite !== undefined && taken >= opposite.max!) return [];
            return [{ id: other.id, name: nameOf(other), typeId: other.typeId, free: taken === 0 }];
          })
          .sort((a, b) => Number(b.free) - Number(a.free) || (focus.get(b.id) ?? 0) - (focus.get(a.id) ?? 0) || a.name.localeCompare(b.name, undefined, { numeric: true }));
        const newTypes = metamodel.types
          .filter((candidate) => !candidate.abstract && isKind(candidate.id, otherEnd))
          .sort((a, b) => (byType.get(b.id)?.length ?? 0) - (byType.get(a.id)?.length ?? 0) || a.label.localeCompare(b.label))
          .map(({ id, label }) => ({ id, label }));
        if (candidates.length === 0 && newTypes.length === 0) continue;
        const label = relation.label.trim() || "is related to";
        questions.push({
          key,
          kind: "link",
          before: direction === "out" ? `${nameOf(element)} ${label}` : "",
          after: direction === "out" ? "" : `${label} ${nameOf(element)}`,
          elementId: element.id,
          elementName: nameOf(element),
          typeName: otherName,
          relationId: relation.id,
          direction,
          many: bounds?.max !== 1,
          candidates,
          newTypes,
          why,
          score,
        });
      }
    }

    // The element's own attributes, and those of its type that it was never given.
    const own = new Set(element.attributes.map((attribute) => lower(attribute.name)));
    for (const attribute of [...element.attributes, ...type.attributes.filter((candidate) => !own.has(lower(candidate.name)))]) {
      const kind = attribute.type ?? "string";
      if (!attribute.name.trim() || !ASKED_KINDS.has(kind) || attribute.per || plain(attribute.value) !== "") continue;
      const key = valueKey(element.id, attribute.name);
      if (answered.has(key)) continue;
      const values = peers.map((peer) => plain(peer.attributes.find((candidate) => lower(candidate.name) === lower(attribute.name))?.value)).filter(Boolean);
      const share = peers.length > 0 ? values.length / peers.length : 0;
      const waiting = options.waiting?.get(key) ?? [];
      const score =
        (waiting.length > 0 ? 34 + Math.min(4, waiting.length) : 4) +
        18 * share +
        bonus -
        (tired.get(`${element.typeId}\u0000${lower(attribute.name)}\u0000`) ?? 0);
      const why =
        waiting.length > 0
          ? `${waiting.length === 1 ? `${waiting[0]} is` : waiting.length === 2 ? `${waiting[0]} and ${waiting[1]} are` : `${waiting[0]} and ${waiting.length - 1} more numbers are`} calculated with it.`
          : values.length > 0
            ? `${amongOthers(values.length, peers.length, type.label)} it.`
            : `No ${type.label} says it yet.`;
      questions.push({
        key,
        kind: "value",
        before: kind === "boolean" ? `${nameOf(element)}, ${attribute.name}:` : `${nameOf(element)} has ${attribute.name}`,
        after: attribute.unit ?? "",
        elementId: element.id,
        elementName: nameOf(element),
        typeName: type.label,
        attribute: attribute.name,
        input: kind as InterviewQuestion["input"],
        ...(attribute.unit ? { unit: attribute.unit } : {}),
        ...(attribute.options ? { options: attribute.options } : {}),
        many: false,
        candidates: [],
        newTypes: [],
        ...(othersHave(values, attribute) ? { others: othersHave(values, attribute) } : {}),
        why,
        score,
      });
    }
  }

  // What a new relationship says about itself: a step that follows "in 25 %" of cases counts for nothing without it.
  for (const link of now.added) {
    const [source, target] = [elements.get(link.source)!, elements.get(link.target)!];
    const relation = metamodel.relations.find((candidate) => candidate.id === link.relationId)!;
    if (!isAbout(source) && !isAbout(target)) continue;
    for (const attribute of relation.attributes ?? []) {
      const kind = attribute.type ?? "string";
      const name = lower(attribute.name);
      const key = `value:${relation.id}:${link.source}:${link.target}:${name}`;
      if (!name || !ASKED_KINDS.has(kind) || attribute.per || plain(attribute.value) !== "" || link.values?.[name] || answered.has(key)) continue;
      const peers = now.links.filter((other) => other.relationId === relation.id && other !== link);
      const values = peers.flatMap((other) => (other.values?.[name] ? [other.values[name]] : []));
      const others = othersHave(values, attribute);
      questions.push({
        key,
        kind: "value",
        before: `${nameOf(source)} ${relation.label} ${nameOf(target)}, with ${attribute.name}`,
        after: attribute.unit ?? "",
        elementId: link.source,
        elementName: nameOf(source),
        linkTo: link.target,
        relationId: relation.id,
        typeName: relation.label,
        attribute: attribute.name,
        input: kind as InterviewQuestion["input"],
        ...(attribute.unit ? { unit: attribute.unit } : {}),
        ...(attribute.options ? { options: attribute.options } : {}),
        many: false,
        candidates: [],
        newTypes: [],
        ...(others ? { others } : {}),
        why: values.length > 0 ? `${values.length === peers.length ? "All" : `${values.length} of the ${peers.length}`} other relationships “${relation.label}” say it.` : `The metamodel lets “${relation.label}” say it.`,
        // Asked while the relationship is still on one's mind.
        score: (values.length > 0 ? 40 + 20 * (values.length / peers.length) : 30) + Math.max(focus.get(link.source) ?? 0, focus.get(link.target) ?? 0),
      });
    }
  }

  // Types nobody has made an element of. With an empty model this is where the talk starts.
  const empty = now.elements.length === 0;
  for (const type of metamodel.types) {
    if (type.abstract || (about && type.id !== about) || now.elements.some((element) => isKind(element.typeId, type.id))) continue;
    const key = `name:${type.id}`;
    if (answered.has(key)) continue;
    // The whole before its parts: many relationships that start here, few that end here.
    const whole = metamodel.relations.reduce((sum, relation) => {
      const weight = relation.edgeType === "composition" ? 3 : 1;
      return sum + (isKind(type.id, relation.sourceTypeId) ? weight : 0) - (isKind(type.id, relation.targetTypeId) ? weight : 0);
    }, 0);
    questions.push({
      key,
      kind: "name",
      before: "",
      after: `is ${article(type.label)} ${type.label}`,
      typeId: type.id,
      typeName: type.label,
      many: true,
      candidates: [],
      newTypes: [{ id: type.id, label: type.label }],
      why: empty ? "The model is empty. Let us begin with what the others belong to." : `The model has no ${type.label} yet.`,
      score: (empty ? 60 + whole : about ? 30 : 20 + Math.min(4, Math.max(0, whole))),
    });
  }

  return questions.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
}

/** An answer as a sentence: "Primary clarification uses Tank 1 and Tank 2". */
export function sayAnswer(answer: InterviewAnswer): { before: string; filled: string; after: string } {
  const names = (answer.picks ?? []).map((pick) => pick.name);
  const value = answer.value === "true" ? "yes" : answer.value === "false" ? "no" : (answer.value ?? "");
  const said = answer.kind === "value" ? value : names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const filled = { given: said, none: answer.kind === "value" ? "(does not apply)" : "nothing", unknown: "?", later: "…" }[answer.reply];
  return { before: answer.before, filled, after: answer.after };
}

/** The questions that are still open, by whoever would know, to send or to take along. */
export function openQuestionsText(projectName: string, answers: InterviewAnswer[]): string {
  const open = answers.filter((answer) => answer.reply === "unknown");
  const people = Array.from(new Set(open.map((answer) => answer.ask?.trim() ?? ""))).sort((a, b) => Number(a === "") - Number(b === "") || a.localeCompare(b));
  return [
    `Open questions about ${projectName}`,
    ...people.flatMap((person) => [
      "",
      person ? `For ${person}` : "For somebody who knows",
      ...open
        .filter((answer) => (answer.ask?.trim() ?? "") === person)
        .map((answer) => `- ${[answer.before, "_____", answer.after].filter(Boolean).join(" ")}`),
    ]),
  ].join("\n");
}
