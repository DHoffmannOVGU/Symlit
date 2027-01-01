import { balanceOf, readBalanceSpaces, type BalanceSpace, type SpaceBalance } from "@shared/balance-spaces";
import { graphFromFlows, linkRelationships, RelatedCalculator, withCalculatedValues } from "@shared/related-formula";
import { storage } from "../storage";
import { metamodelKnowledge } from "./relationship-links";

/**
 * A project's balance spaces (shared/balance-spaces.ts) with what crosses
 * their edges added up, from the project as saved, over all its diagrams.
 * `spaces` are added up in place of the saved ones (while they are edited).
 */
export async function projectBalances(projectId: number, spaces?: BalanceSpace[]): Promise<SpaceBalance[]> {
  const data = await storage.getProjectExportData(projectId);
  const defined = spaces ?? readBalanceSpaces(data.project.balanceSpaces);
  if (defined.length === 0) return [];
  const diagrams = data.views.filter((view) => view.viewType !== "pattern");
  const knowledge = await metamodelKnowledge((data.project.referencedMetamodels as number[] | null) ?? [], data.project.valueLists);
  const views = data.project.projectType === "instance" ? withCalculatedValues(diagrams, knowledge, defined) : diagrams;
  const graph = linkRelationships({ ...graphFromFlows(views), spaces: defined }, knowledge.relations, knowledge.parentMap, knowledge.typeNames, knowledge.sameAs, knowledge.lists, knowledge.interfaceTypes);
  // One calculator for all spaces: a loop is solved once.
  const calculator = new RelatedCalculator(graph);
  return defined.map((space) => balanceOf(space, graph, calculator));
}
