import { useMemo } from "react";
import { Equal } from "lucide-react";
import { Label } from "@/components/ui/label";
import { useEquivalents, useFlow } from "@/hooks/use-flow";
import {
  correspondencesFrom,
  counterpartOf,
  describeConceptRelationship,
  relationCorrespondencesFrom,
  type EquivalentConcept,
} from "@shared/equivalence";
import { useConceptRelations } from "./useConceptRelations";
import { useDiagramModel } from "../../state/DiagramModelProvider";
import { useDiagramStore } from "../../state/DiagramStoreProvider";
import { conceptSideOf } from "./CorrespondenceEditor";

const edgeTypeOf = (edge: { type?: string; data?: unknown }) =>
  edge.type ?? (edge.data as { edgeType?: string } | undefined)?.edgeType;

/**
 * Lists, in a metamodel concept's panel, the concepts it is "Same as" and
 * which of their attributes correspond. Relationships in the open diagram
 * are shown as they are now (also unsaved); those drawn in other diagrams
 * or other metamodels come from the server.
 */
export function SameAsSection({
  nodeId,
  ownAttributes,
}: {
  nodeId: string;
  ownAttributes: Array<{ id: string; name: string }>;
}) {
  const { projectType, viewId, projectId, referencedMetamodels } = useDiagramModel();
  const edges = useDiagramStore((state) => state.edges);
  const nodes = useDiagramStore((state) => state.nodes);
  const isMetamodel = projectType === "metamodel";
  const saved = useEquivalents(nodeId, isMetamodel);
  // Which project an element of the open diagram belongs to (another metamodel's, when placed as a reference).
  const flow = useFlow(viewId);

  const entries = useMemo<EquivalentConcept[]>(() => {
    if (!isMetamodel) return [];
    const local = edges
      .filter((edge) => edgeTypeOf(edge) === "equivalence" && (edge.source === nodeId || edge.target === nodeId))
      .flatMap((edge): EquivalentConcept[] => {
        const otherId = counterpartOf(edge, nodeId);
        if (otherId === nodeId) return [];
        const other = nodes.find((node) => node.id === otherId);
        const side = conceptSideOf(other, otherId);
        const fromServer = saved.data?.find((entry) => entry.edgeId === edge.id);
        const label = (edge.data as { label?: string } | undefined)?.label?.trim();
        return [
          {
            edgeId: edge.id,
            viewId,
            viewName: "this diagram",
            projectId,
            projectName: "",
            ...(label ? { label } : {}),
            counterpart: {
              id: otherId,
              label: side.label,
              projectId:
                fromServer?.counterpart.projectId ??
                flow.data?.nodes.find((node) => node.id === otherId)?.projectId ??
                projectId,
              projectName: fromServer?.counterpart.projectName ?? "",
              attributes: side.attributes,
            },
            correspondences: correspondencesFrom(edge, nodeId),
            relationCorrespondences: relationCorrespondencesFrom(edge, nodeId),
          },
        ];
      });
    const localIds = new Set(edges.map((edge) => edge.id));
    // Saved relationships of this diagram are shown from the editor's state above.
    const elsewhere = (saved.data ?? []).filter((entry) => entry.viewId !== viewId && !localIds.has(entry.edgeId));
    return [...local, ...elsewhere];
  }, [edges, flow.data, isMetamodel, nodeId, nodes, projectId, saved.data, viewId]);

  if (!isMetamodel || entries.length === 0) return null;

  const ownName = (id: string) => ownAttributes.find((attribute) => attribute.id === id)?.name;
  const metamodelName = (entry: EquivalentConcept) => {
    const id = entry.counterpart.projectId;
    if (id === projectId) return undefined;
    return entry.counterpart.projectName || referencedMetamodels.find((metamodel) => metamodel.id === id)?.name;
  };

  return (
    <div className="space-y-2" data-testid="same-as-section">
      <Label className="flex items-center gap-1.5">
        <Equal className="h-3.5 w-3.5 text-violet-600" /> Same as
      </Label>
      <ul className="space-y-2">
        {entries.map((entry) => {
          const otherName = (id: string) => entry.counterpart.attributes.find((attribute) => attribute.id === id)?.name;
          const where = metamodelName(entry);
          return (
            <li key={entry.edgeId} className="rounded-md border bg-muted/20 px-3 py-2 text-sm" data-testid="same-as-entry">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{entry.counterpart.label}</span>{" "}
                {where && <span className="text-xs text-muted-foreground">in {where}</span>}{" "}
                {entry.label && <span className="text-xs italic text-muted-foreground">"{entry.label}"</span>}
              </div>
              {entry.viewName !== "this diagram" && (
                <p className="text-[11px] text-muted-foreground">
                  Drawn in {entry.projectName ? `${entry.projectName} / ` : ""}{entry.viewName}
                </p>
              )}
              {entry.correspondences.length === 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">No attributes paired.</p>
              ) : (
                <ul className="mt-1 space-y-0.5 text-xs" data-testid="same-as-correspondences">
                  {entry.correspondences.map((item, index) => (
                    <li key={index}>
                      <span className="font-medium">{ownName(item.ownAttributeId) ?? "(removed attribute)"}</span>{" "}
                      <span className="text-muted-foreground">{item.match === "same" ? "=" : "≈"}</span>{" "}
                      <span className="font-medium">{otherName(item.otherAttributeId) ?? "(removed attribute)"}</span>{" "}
                      <span className="text-muted-foreground">
                        ({item.match}{item.note ? `: ${item.note}` : ""})
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {entry.relationCorrespondences.length > 0 && (
                <RelationPairs nodeId={nodeId} counterpartId={entry.counterpart.id} pairs={entry.relationCorrespondences} />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The paired relationships of one Same as, by name, own relationship first. */
function RelationPairs({
  nodeId,
  counterpartId,
  pairs,
}: {
  nodeId: string;
  counterpartId: string;
  pairs: EquivalentConcept["relationCorrespondences"];
}) {
  const own = useConceptRelations(nodeId);
  const other = useConceptRelations(counterpartId);
  const describe = (relationships: typeof own.relationships, id: string) => {
    const relationship = relationships.find((candidate) => candidate.id === id);
    return relationship ? describeConceptRelationship(relationship) : own.isLoading || other.isLoading ? "…" : "(removed relationship)";
  };
  return (
    <ul className="mt-1 space-y-0.5 border-t pt-1 text-xs" data-testid="same-as-relation-correspondences">
      {pairs.map((item, index) => (
        <li key={index}>
          <span className="font-medium">{describe(own.relationships, item.ownRelationId)}</span>{" "}
          <span className="text-muted-foreground">{item.match === "same" ? "=" : "≈"}</span>{" "}
          <span className="font-medium">{describe(other.relationships, item.otherRelationId)}</span>{" "}
          <span className="text-muted-foreground">
            ({item.match}{item.note ? `: ${item.note}` : ""})
          </span>
        </li>
      ))}
    </ul>
  );
}
