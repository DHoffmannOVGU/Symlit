import { sayMoved, type Fall } from "@shared/without";

export type Tone = "issue" | "good" | "moved" | "cut";
export interface Mark {
  elementId: string;
  tone: Tone;
  text: string;
  /** For a picture too small for whole sentences. */
  short: string;
}

/** "Too light (Crate (first))": the rule without the element, which the mark stands on. */
const ruleOf = (text: string) => text.replace(/ \([^()]*(\([^()]*\)[^()]*)*\)$/, "");

/** What stands on the elements after something was taken away: one mark each, the worst thing first. */
export function marksOf(fall: Fall): Mark[] {
  const marks = new Map<string, Mark>();
  const more = new Map<string, number>();
  const add = (elementId: string, tone: Tone, text: string, short: string) => {
    if (marks.has(elementId)) more.set(elementId, (more.get(elementId) ?? 0) + 1);
    else marks.set(elementId, { elementId, tone, text, short });
  };
  fall.came.forEach((turn) => add(turn.elementId, "issue", ruleOf(turn.text), "issue"));
  fall.lost.forEach((number) => add(number.elementId, "issue", `${number.attribute}: no value`, "no value"));
  fall.went.forEach((turn) => add(turn.elementId, "good", `gone: ${ruleOf(turn.text)}`, "issue gone"));
  fall.moved.forEach((number) => add(number.elementId, "moved", `${number.attribute} ${sayMoved(number)}`, sayMoved(number)));
  fall.cutOff.forEach((id) => {
    if (!marks.has(id)) marks.set(id, { elementId: id, tone: "cut", text: "cut off", short: "cut off" });
  });
  return Array.from(marks.values(), (mark) => ({ ...mark, text: more.has(mark.elementId) ? `${mark.text} +${more.get(mark.elementId)}` : mark.text }));
}

/** What the model does not notice, as questions to take to somebody. */
export function questionsOf(model: string, elements: Array<{ name: string; type: string }>): string {
  return [
    `${model}: what would we miss?`,
    "",
    "If one of these were gone, no rule and no calculated number of the model would change. What would stop working, and should the model know?",
    "",
    ...elements.map((element) => `- ${element.name} (${element.type})`),
  ].join("\n");
}
