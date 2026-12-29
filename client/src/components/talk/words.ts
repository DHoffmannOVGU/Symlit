import type { About, Asked, Line, Silent, Value } from "@shared/elements-talk";

/*
 * Experiment "The elements talk": what they say, in words. A sentence is a
 * row of texts and elements, so that a name in it can be clicked.
 */

export type Token = string | { id: string };
export type Sentence = Token[];

export const count = (many: number, one: string, more = `${one}s`) => `${many.toLocaleString("en-US")} ${many === 1 ? one : more}`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dateOf = (text: string) => /^(\d{4})-(\d{2})-(\d{2})(T.*)?$/.exec(text);

function numberText(value: number, digits: number): string {
  const text = Number(value.toPrecision(digits));
  return Math.abs(text) >= 10_000 ? text.toLocaleString("en-US") : String(text);
}

export function valueText(text: string, digits = 4): string {
  if (text === "") return "nothing";
  if (text === "true" || text === "false") return text === "true" ? "yes" : "no";
  const date = dateOf(text);
  if (date) return `${Number(date[3])} ${MONTHS[Number(date[2]) - 1]} ${date[1]}`;
  const number = Number(text);
  if (!Number.isFinite(number)) return text;
  // A whole number keeps its digits; it was counted or written that way.
  return numberText(number, Number.isInteger(number) ? 15 : digits);
}

const withUnit = (text: string, unit: string) => (unit && text !== "nothing" ? `${text}${unit === "%" || unit === "°" ? "" : " "}${unit}` : text);

export interface Changed {
  after: string;
  before: string;
  /** "+12 %", "13 days later"; empty where there is nothing to compare. */
  by: string;
  way: "up" | "down" | null;
}

/** Both values with as many digits as it takes to tell them apart. */
export function changedText({ before, after, unit }: Pick<Line, "before" | "after" | "unit">): Changed {
  let digits = 4;
  while (digits < 9 && valueText(before, digits) === valueText(after, digits)) digits++;
  const texts = { after: withUnit(valueText(after, digits), unit), before: withUnit(valueText(before, digits), "") };
  if (dateOf(before) && dateOf(after)) {
    const days = Math.round((Date.parse(after) - Date.parse(before)) / 86_400_000);
    return { ...texts, by: days === 0 ? "" : `${count(Math.abs(days), "day")} ${days > 0 ? "later" : "earlier"}`, way: days > 0 ? "up" : days < 0 ? "down" : null };
  }
  const [a, b] = [Number(before), Number(after)];
  if (before === "" || after === "" || !Number.isFinite(a) || !Number.isFinite(b)) return { ...texts, by: "", way: null };
  const share = a <= 0 || b < 0 ? NaN : (b / a - 1) * 100;
  const by = !Number.isFinite(share) ? "" : `${share > 0 ? "+" : "−"}${Number(Math.abs(share).toPrecision(Math.abs(share) >= 100 ? 3 : 2))} %`;
  return { ...texts, by, way: b > a ? "up" : "down" };
}

export const toldText = ({ text, unit }: Pick<Value, "text" | "unit">) => withUnit(valueText(text, 12), unit);

/* ---- a relationship's name, said by the element it starts from ---- */

const AS_I: Record<string, string> = { is: "am", are: "am", has: "have", does: "do", goes: "go" };
const HELPERS = new Set(["must", "can", "may", "shall", "should", "will"]);
const LINKS_ON = new Set(["by", "to", "in", "on", "with", "from", "at", "of", "for", "as", "through"]);

/** "consists of" → "consist of", "followed by" → "am followed by". Null: not a verb one can say it with. */
export function asI(name: string): string | null {
  const [first = "", ...rest] = name.trim().split(/\s+/);
  const word = first.toLowerCase();
  const said = (verb: string) => [verb, ...rest].join(" ");
  if (AS_I[word]) return said(AS_I[word]);
  if (HELPERS.has(word)) return said(word);
  if (LINKS_ON.has(rest[0]?.toLowerCase() ?? "") && /(ed|en|et|wn|de)$/.test(word)) return `am ${said(word)}`;
  if (!/^[a-z-]{3,}s$/.test(word) || /(ss|us|is)$/.test(word)) return null;
  if (/ies$/.test(word) && word.length > 4) return said(word.replace(/ies$/, "y"));
  if (/(sses|shes|ches|xes|zes)$/.test(word)) return said(word.slice(0, -2));
  return said(word.slice(0, -1));
}

/** The same relationship said by the element it leads to: "Triage is followed by me". */
export function ofMe(name: string, many: boolean): string | null {
  const i = asI(name);
  if (i === null) return null;
  const words = i.split(" ");
  if (words[0] === "am") words[0] = many ? "are" : "is";
  else if (!many) return /^(must|can|may|shall|should|will)$/.test(words[0]) ? i : name.trim();
  return words.join(" ");
}

/* ---- answers ---- */

const MOST = 4;

/** "Majors, Resus and 3 more". */
export function names(ids: readonly string[], most = MOST): Sentence {
  const shown = ids.length <= most + 1 ? ids : ids.slice(0, most);
  const more = ids.length - shown.length;
  return shown.flatMap((id, index): Sentence => {
    const last = index === shown.length - 1;
    return [index === 0 ? "" : last && more === 0 ? " and " : ", ", { id }];
  }).concat(more > 0 ? [` and ${more} more`] : []);
}

const list = (texts: readonly string[], most = 6) => {
  const shown = texts.slice(0, most);
  const more = texts.length - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : (shown[0] ?? "");
};

export interface Person {
  type: string;
  description?: string;
}

export function whoAmI(id: string, { type, description }: Person, about: About): Sentence[] {
  const sentences: Sentence[] = [["I am ", { id }, type ? `. My type is ${type}.` : "."]];
  if (description?.trim()) sentences.push([`Somebody wrote about me: “${description.trim()}”`]);
  for (const { name, elementIds } of about.out) {
    const verb = asI(name);
    if (verb) sentences.push([`I ${verb} `, ...names(elementIds), "."]);
    else sentences.push([name ? `“${name}” leads from me to ` : "I am connected to ", ...names(elementIds), "."]);
  }
  for (const { name, elementIds } of about.into) {
    const verb = ofMe(name, elementIds.length > 1);
    if (verb) sentences.push([...names(elementIds), ` ${verb} me.`]);
    else sentences.push(name ? [`“${name}” leads to me from `, ...names(elementIds), "."] : [...names(elementIds), elementIds.length > 1 ? " are connected to me." : " is connected to me."]);
  }
  if (about.out.length + about.into.length === 0) sentences.push(["I know nobody here: no relationship leads to me or from me."]);
  return sentences;
}

/** The attributes asked of the same elements, together. */
function together(asked: readonly Asked[]): Array<{ attributes: string[]; elementIds: string[] }> {
  const groups = new Map<string, { attributes: string[]; elementIds: string[] }>();
  for (const { name, elementIds } of asked) {
    const key = [...elementIds].sort().join("\t");
    const group = groups.get(key);
    if (group) group.attributes.push(name);
    else groups.set(key, { attributes: [name], elementIds });
  }
  return Array.from(groups.values());
}

export function whomDoIHear(about: About): Sentence[] {
  if (!about.worksOut) return [["Nobody. I work nothing out and no rule looks at me. What I know, somebody told me."]];
  if (about.listensTo.length === 0) return [["Only myself. What I work out, I work out from my own values."]];
  return together(about.listensTo).map(({ attributes, elementIds }) => ["I ask ", ...names(elementIds), ` for ${list(attributes)}.`]);
}

export function whoHearsMe(about: About): Sentence[] {
  const sentences: Sentence[] = together(about.heardBy).map(({ attributes, elementIds }) => [...names(elementIds), ` ${elementIds.length > 1 ? "ask" : "asks"} me for my ${list(attributes)}.`]);
  if (sentences.length === 0) sentences.push(["Nobody asks me for anything."]);
  if (about.unheard.length > 0) sentences.push([`As things stand, no formula and no rule reads my ${list(about.unheard)}.`]);
  return sentences;
}

export function whatBothersMe(id: string, about: About): Sentence[] {
  const sentences: Sentence[] = about.issues.map(({ rule, message }) => [`“${rule}” is reported on me.${message ? ` ${message}` : ""}`]);
  for (const { attributes, elementIds } of together(about.missing)) {
    const others = elementIds.filter((other) => other !== id);
    const it = attributes.length > 1 ? "them" : "it";
    const start = `Nobody has told me my ${list(attributes)}`;
    if (others.length === 0) sentences.push([`${start}, and I need ${it}.`]);
    else sentences.push([`${start}, and `, ...names(others), ` ${others.length > 1 ? "need" : "needs"} ${it}${others.length < elementIds.length ? ", and so do I" : ""}.`]);
  }
  if (about.cannotSay.length > 0) sentences.push([`I cannot say my ${list(about.cannotSay)}: something is missing for it.`]);
  if (sentences.length === 0) sentences.push(["Nothing. No rule reports me, and nothing I am asked for is missing."]);
  return sentences;
}

export const WHY: Record<Silent["why"], string> = {
  mute: "works nothing out, and no rule looks at it",
  elsewhere: "works things out, but not from this",
  unmoved: "heard it, and for it nothing changes",
};

/** A few words for the bubble beside an element in the diagram. */
export function shortly(text: string, most = 46): string {
  return text.length <= most ? text : `${text.slice(0, most - 1).trimEnd()}…`;
}
