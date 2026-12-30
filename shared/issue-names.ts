/**
 * Formulas hold attributes, relationships and entries of lists by id, so that
 * they follow a rename. An issue that quotes one shows their names now, as
 * the editor does (#625): nobody recognises `[attr:attr_1798530274227]`.
 */
import type { ValidationIssue } from "./model-validation";
import { displayEntryNames, type GraphAttribute, type RelatedGraph } from "./related-formula";
import type { ValueList } from "./value-lists";

const holdsId = (message: string) => /\[attr:|"rel:|"entry:/.test(message);

export function issuesByName<I extends ValidationIssue>(issues: I[], graph: Pick<RelatedGraph, "elements" | "relationships"> | null | undefined, lists?: ValueList[]): I[] {
  if (!graph || !issues.some(({ message }) => holdsId(message))) return issues;
  // Names by id, the first that is not blank: an issue can quote many ids, and a model has many attributes.
  const addNames = (names: Map<string, string>, attributes: GraphAttribute[] | undefined) => {
    for (const { id, name, of } of attributes ?? []) {
      if (!names.has(id) && name?.trim()) names.set(id, name.trim());
      if (of && !names.has(of.id) && of.name?.trim()) names.set(of.id, of.name.trim());
    }
    return names;
  };
  const anywhere = new Map<string, string>();
  for (const holder of [...graph.elements, ...graph.relationships]) addNames(anywhere, holder.attributes);
  const byId = new Map(graph.elements.map((element) => [element.id, element]));
  const relations = new Map<string, string>();
  for (const { id, relationId, name } of graph.relationships) {
    for (const key of [relationId, id]) if (key && !relations.has(key)) relations.set(key, name.trim());
  }
  return issues.map((issue) => {
    if (!holdsId(issue.message)) return issue;
    const own = addNames(new Map(), byId.get(issue.id)?.attributes);
    const message = displayEntryNames(issue.message, lists)
      // An unclosed one takes the rest, so that its end is looked for once.
      .replace(/\[attr:([^\]]+)(?:\]|$)/g, (match, id: string) => {
        const name = match.endsWith("]") ? (own.get(id) ?? anywhere.get(id)) : undefined;
        return name ? `[${name}]` : match;
      })
      .replace(/"rel:([^"]+)"/g, (match, id: string) => {
        const name = relations.get(id);
        return name ? `"${name}"` : match;
      });
    return { ...issue, message };
  });
}
