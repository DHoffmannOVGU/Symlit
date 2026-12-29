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
  const nameIn = (attributes: GraphAttribute[] | undefined, id: string) => {
    const found = attributes?.find((attribute) => attribute.id === id || attribute.of?.id === id);
    return found?.id === id ? found.name : found?.of?.name;
  };
  const holders = [...graph.elements, ...graph.relationships];
  const byId = new Map(graph.elements.map((element) => [element.id, element]));
  return issues.map((issue) => {
    if (!holdsId(issue.message)) return issue;
    const attributeName = (id: string) => {
      let name = nameIn(byId.get(issue.id)?.attributes, id);
      for (let index = 0; !name?.trim() && index < holders.length; index += 1) name = nameIn(holders[index].attributes, id);
      return name?.trim();
    };
    const message = displayEntryNames(issue.message, lists)
      .replace(/\[attr:([^\]]+)\]/g, (match, id: string) => {
        const name = attributeName(id);
        return name ? `[${name}]` : match;
      })
      .replace(/"rel:([^"]+)"/g, (match, id: string) => {
        const name = graph.relationships.find((relationship) => relationship.relationId === id || relationship.id === id)?.name.trim();
        return name ? `"${name}"` : match;
      });
    return { ...issue, message };
  });
}
