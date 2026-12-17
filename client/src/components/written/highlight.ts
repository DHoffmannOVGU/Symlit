/*
 * Experiment (a model written as sentences): which stretches of a line are
 * words of the metamodel or names of the model, so the text can be coloured
 * while it is typed.
 */

export type WordKind = "relationship" | "type" | "element" | "new-element";
export interface Words {
  /** In lower case. */
  phrase: string;
  kind: WordKind;
}
export interface Stretch {
  text: string;
  kind?: WordKind;
}

const isWordChar = (char: string | undefined) => !!char && /[\p{L}\p{N}_]/u.test(char);

/** The words to look for, longest first, each phrase once (the first kind given wins). */
export function wordList(entries: { phrase: string; kind: WordKind }[]): Words[] {
  const seen = new Set<string>();
  const words: Words[] = [];
  for (const entry of entries) {
    const phrase = entry.phrase.trim().toLowerCase();
    if (!phrase || seen.has(phrase)) continue;
    seen.add(phrase);
    words.push({ phrase, kind: entry.kind });
  }
  return words.sort((a, b) => b.phrase.length - a.phrase.length);
}

/** A line cut into stretches: known words (whole words, the longest where two overlap) and the rest. */
export function highlightLine(line: string, words: Words[]): Stretch[] {
  const text = line.toLowerCase();
  const kinds: (WordKind | undefined)[] = new Array(line.length).fill(undefined);
  const taken: boolean[] = new Array(line.length).fill(false);
  for (const word of words) {
    let at = text.indexOf(word.phrase);
    while (at !== -1) {
      const end = at + word.phrase.length;
      const free = !taken.slice(at, end).some(Boolean);
      if (free && !isWordChar(text[at - 1]) && !isWordChar(text[end])) {
        for (let index = at; index < end; index += 1) {
          taken[index] = true;
          kinds[index] = word.kind;
        }
      }
      at = text.indexOf(word.phrase, at + 1);
    }
  }
  const stretches: Stretch[] = [];
  for (let index = 0; index < line.length; index += 1) {
    const last = stretches[stretches.length - 1];
    // Two words of one kind that touch are still two stretches only if something lies between them.
    if (last && last.kind === kinds[index] && (kinds[index] === undefined || taken[index - 1])) last.text += line[index];
    else stretches.push({ text: line[index], ...(kinds[index] ? { kind: kinds[index] } : {}) });
  }
  return stretches;
}
