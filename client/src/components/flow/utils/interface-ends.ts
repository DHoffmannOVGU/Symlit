import type { Folding, InterfaceTypes, ModelInterfaces } from "@shared/interfaces";
import type { PartDefEdge } from "../hooks/useMetamodelParts";
import type { DiagramEdge, DiagramNode } from "../types";
import { relationsToDraw } from "./relationship-defaults";

/** One way to connect two elements: a relationship of the metamodel, and the elements it is between. */
export interface ConnectionWay {
  relation: PartDefEdge;
  source: string;
  target: string;
  /** Drawn the other way round, because the metamodel has it only in that direction (#500). */
  turned: boolean;
}

/** What a line to an element can end at: the element, or one of the interfaces folded into it. */
export const endsAt = (elementId: string, { shownAt }: Folding): string[] => [
  elementId,
  ...Array.from(shownAt).flatMap(([id, shown]) => (shown === elementId ? [id] : [])),
];

/** The element with its interfaces folded into it has some: a line to it may be meant for one of them. */
export const hasFolded = (elementId: string, { shownAt }: Folding) => Array.from(shownAt.values()).includes(elementId);

/**
 * The ways to connect two elements of a model as a line between them is drawn,
 * by what the metamodel allows: between the elements themselves, and between
 * the interfaces folded into them. `taken`: what would fit, but is connected to
 * as many as it can be.
 */
export function connectionWays(
  source: DiagramNode,
  target: DiagramNode,
  {
    nodes,
    folding,
    types,
    typeOf,
    model,
  }: {
    nodes: DiagramNode[];
    folding: Folding;
    types: InterfaceTypes<PartDefEdge>;
    typeOf: (node: DiagramNode | undefined) => string | undefined;
    model: ModelInterfaces<PartDefEdge> | null;
  },
): { ways: ConnectionWay[]; taken: ConnectionWay[] } {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const ways: ConnectionWay[] = [];
  const taken: ConnectionWay[] = [];
  const seen = new Set<string>();
  for (const from of endsAt(source.id, folding)) {
    for (const to of endsAt(target.id, folding)) {
      const straight = from === source.id && to === target.id;
      const { matches, turned } = relationsToDraw(typeOf(byId.get(from)), typeOf(byId.get(to)), types.fitMap, types.relations);
      for (const relation of matches) {
        const way = { relation, turned, ...(turned ? { source: to, target: from } : { source: from, target: to }) };
        // Having an interface of another part is not what connects the two.
        if (!straight && types.interfaceTypes.has(relation.targetTypeId) && ["composition", "aggregation"].includes(relation.edgeType)) continue;
        // One shown in several diagrams of the metamodel is one relationship.
        const key = JSON.stringify([way.source, way.target, relation.edgeType, relation.label ?? ""]);
        if (seen.has(key)) continue;
        seen.add(key);
        (straight || !model || model.hasRoom(way.source, way.target, relation) ? ways : taken).push(way);
      }
    }
  }
  return { ways, taken };
}

/** Whether a new relationship gives an interface its part: that one is then drawn unfolded, or the interface would vanish into it. */
export const givesInterface = (edge: DiagramEdge, nodes: DiagramNode[], interfaceTypes: ReadonlySet<string>) =>
  ["composition", "aggregation"].includes(edge.type ?? edge.data?.edgeType ?? "") &&
  interfaceTypes.has(nodes.find((node) => node.id === edge.target)?.data.typeId ?? "");
