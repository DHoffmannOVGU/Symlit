import { balanceOf, readBalanceSpaces, type BalanceSpace, type SpaceBalance } from "@shared/balance-spaces";
import { graphFromFlows, linkRelationships, RelatedCalculator, withCalculatedValues } from "@shared/related-formula";
import { modelDataOf } from "./linked-projects";
import { metamodelKnowledge } from "./relationship-links";

/**
 * A project's balance spaces (shared/balance-spaces.ts) with what crosses
 * their edges added up, from the project as saved, over all its diagrams
 * and those of linked projects.
 * `spaces` are added up in place of the saved ones (while they are edited).
 */
export async function projectBalances(projectId: number, spaces?: BalanceSpace[]): Promise<SpaceBalance[]> {
  const data = await modelDataOf(projectId);
  const defined = spaces ?? readBalanceSpaces(data.project.balanceSpaces);
  if (defined.length === 0) return [];
  const diagrams = data.views.filter((view) => view.viewType !== "pattern");
  const knowledge = await metamodelKnowledge((data.project.referencedMetamodels as number[] | null) ?? []);
  // Elements can lie in the balance spaces of linked projects too.
  const all = [...defined, ...data.linkedSpaces];
  const views = data.project.projectType === "instance" ? withCalculatedValues(diagrams, knowledge, all) : diagrams;
  const graph = linkRelationships({ ...graphFromFlows(views), spaces: all }, knowledge.relations, knowledge.parentMap, knowledge.typeNames, knowledge.sameAs, knowledge.lists);
  // One calculator for all spaces: a loop is solved once.
  const calculator = new RelatedCalculator(graph);
  return defined.map((space) => balanceOf(space, graph, calculator));
}
