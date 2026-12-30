import { isSharedElement, PATTERN_NAME_PLACEHOLDER, slotOf } from "./patterns";
import { featureOf } from "./variability";

/*
 * The name of a copy of a pattern stands in the names of its parts: "Freezer
 * Lido" is "Freezer {name}" in the pattern and "Freezer Harbour" in the next
 * copy. Saving a pattern asks what the saved elements are called and puts the
 * placeholder there (docs/decisions/patterns.md, F4 and F5).
 */

type Data = Record<string, unknown>;

const labelOf = (data: unknown) => {
  const label = (data as Data | null | undefined)?.label;
  return typeof label === "string" ? label.trim() : "";
};

/** Finds the copy's name as whole words, whatever its case. */
const nameIn = (name: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu");

/**
 * The labels as the pattern has them. Where the copy's name stands in a label
 * already, the placeholder takes its place; the others get it on the same side,
 * at the end when none has it. If labels have the placeholder already, whoever
 * wrote them chose where it goes: nothing is added.
 */
export function labelsWithPlaceholder(labels: string[], name: string): string[] {
  if (!name.trim()) return labels;
  const chosen = labels.some((label) => label.includes(PATTERN_NAME_PLACEHOLDER));
  const swapped = labels.map((label) => label.replace(nameIn(name), () => PATTERN_NAME_PLACEHOLDER));
  if (chosen) return swapped;
  const example = swapped.find((label) => label.includes(PATTERN_NAME_PLACEHOLDER) && label.trim() !== PATTERN_NAME_PLACEHOLDER);
  const inFront = !!example && example.trim().startsWith(PATTERN_NAME_PLACEHOLDER);
  return swapped.map((label) => {
    if (label.includes(PATTERN_NAME_PLACEHOLDER) || !label.trim()) return label;
    return inFront ? `${PATTERN_NAME_PLACEHOLDER} ${label.trim()}` : `${label.trim()} ${PATTERN_NAME_PLACEHOLDER}`;
  });
}

/** The same for a description, which gets the placeholder only where the name stands in it. */
export const textWithPlaceholder = (text: string, name: string) =>
  name.trim() ? text.replace(nameIn(name), () => PATTERN_NAME_PLACEHOLDER) : text;

/** What the saved element itself is called from now on; one that says the copy's name already keeps its name. */
export const ownLabel = (label: string, inPattern: string, name: string) =>
  label.search(nameIn(name)) >= 0 ? label : inPattern.split(PATTERN_NAME_PLACEHOLDER).join(name.trim());

/** The words every label begins or ends with, when that leaves each its own part: most likely the copy's name. */
export function wordsInEveryLabel(labels: string[]): string | null {
  const words = labels.map((label) => label.trim().split(/\s+/).filter(Boolean));
  if (words.length < 2 || words.some((own) => own.length < 2)) return null;
  const most = Math.min(...words.map((own) => own.length)) - 1;
  const shared = (at: (own: string[], index: number) => string) => {
    let count = 0;
    while (count < most && words.every((own) => at(own, count) === at(words[0], count))) count++;
    return count;
  };
  const front = shared((own, index) => own[index]);
  if (front > 0) return words[0].slice(0, front).join(" ");
  const back = shared((own, index) => own[own.length - 1 - index]);
  return back > 0 ? words[0].slice(-back).join(" ") : null;
}

/** What the editor calls an element nobody has named yet. */
const UNNAMED = /^New .+ \d+$/;

/**
 * The elements of a pattern that would have the same name in every copy while
 * most of the others carry the copy's name: usually a part added later (F5).
 * Slots, options and shared elements do not take part.
 */
export function partsWithoutCopyName<N extends { type?: string | null; data?: unknown }>(nodes: N[]): N[] {
  const named = nodes.filter((node) => labelOf(node.data) && !slotOf(node.data) && !isSharedElement(node.data) && !featureOf(node.data));
  const without = named.filter((node) => !labelOf(node.data).includes(PATTERN_NAME_PLACEHOLDER));
  if (without.length * 2 >= named.length) return [];
  return without.filter((node) => !UNNAMED.test(labelOf(node.data)));
}

/** A later part's label with the placeholder where the pattern's other labels have it. */
export function labelLikeTheOthers(label: string, others: string[]): string {
  const carrying = others.map((other) => other.trim()).filter((other) => other.includes(PATTERN_NAME_PLACEHOLDER));
  const inFront = carrying.filter((other) => other.startsWith(PATTERN_NAME_PLACEHOLDER)).length;
  return inFront * 2 > carrying.length ? `${PATTERN_NAME_PLACEHOLDER} ${label.trim()}` : `${label.trim()} ${PATTERN_NAME_PLACEHOLDER}`;
}
