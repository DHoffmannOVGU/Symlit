import { useEffect, useMemo, useState } from "react";
import { isWithoutType } from "@shared/model-validation";
import { magicNodeTypeNamed } from "@shared/metamodel-setup";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useProject } from "@/hooks/use-projects";
import { useToast } from "@/hooks/use-toast";
import { useSubscribeDiagramEvent } from "@/lib/diagram-events";
import { useMakeType } from "../hooks/useMakeType";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import type { DiagramNode } from "../types";
import { canMakeType, kindOfElement, othersLike } from "../utils/make-type";

const NEW_METAMODEL = "new";
const nameOf = (node: DiagramNode) => node.data.label?.trim() || "Unnamed";

/** Opens when an element's panel or the table asks to make a type of an element (#657). */
export function MakeTypeDialog() {
  const { viewId, projectType, isPatternView, isExternalNode } = useDiagramModel();
  const nodes = useDiagramStore((state) => state.nodes);
  const [seedId, setSeedId] = useState<string | null>(null);
  useSubscribeDiagramEvent("make-type-request", (detail) => {
    if (detail.viewId === viewId) setSeedId(detail.nodeId);
  });
  const seed = nodes.find((node) => node.id === seedId);
  if (!seed || projectType !== "instance" || isPatternView || !canMakeType(seed, isExternalNode)) return null;
  return <MakeTypeForm key={seed.id} seed={seed} nodes={nodes} onClose={() => setSeedId(null)} />;
}

function MakeTypeForm({ seed, nodes, onClose }: { seed: DiagramNode; nodes: DiagramNode[]; onClose: () => void }) {
  const { projectId, isExternalNode, referencedMetamodels, partTypeOptions, localModelRules } = useDiagramModel();
  const { data: project } = useProject(projectId);
  const { ruleGraph, requestGraph } = useRelatedCalculation();
  // The relationships of the other diagrams count too: the type gets those its elements have.
  useEffect(requestGraph, [requestGraph]);
  const makeType = useMakeType();
  const { toast } = useToast();
  const others = useMemo(() => othersLike(seed, nodes, isExternalNode), [isExternalNode, nodes, seed]);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [name, setName] = useState("");
  const [metamodelName, setMetamodelName] = useState<string | null>(null);
  const [destination, setDestination] = useState(referencedMetamodels[0] ? String(referencedMetamodels[0].id) : NEW_METAMODEL);
  const [making, setMaking] = useState(false);
  const [failure, setFailure] = useState("");

  const chosen = others.filter(({ id }) => !left.has(id));
  const newName = metamodelName ?? `${project?.name ?? "Model"} types`;
  const typeName = name.trim();
  const known = partTypeOptions.some(({ id, label }) => !isWithoutType({ typeId: id }) && label.toLowerCase() === typeName.toLowerCase());
  const problem = known
    ? `There is a type ${typeName} already. Choose it under Type in the element's editor.`
    : magicNodeTypeNamed(typeName)
      ? `${typeName} is a built-in kind. Say what these are, such as Boat.`
      : "";
  const attributes = (seed.data.attributes ?? []).filter((attribute) => attribute.name.trim());
  const kind = kindOfElement(seed);
  const rulesForKind = localModelRules.filter((rule) => rule.enabled && [kind.id, kind.label, kind.builtInTypeId].includes(rule.targetType ?? ""));
  // With a metamodel, Validate asks for a type everywhere; without one it does not.
  const stillWithout =
    referencedMetamodels.length > 0
      ? 0
      : (ruleGraph?.elements ?? []).filter((element) => element.kind === "part" && isWithoutType(element) && element.id !== seed.id && !chosen.some(({ id }) => id === element.id)).length;

  const confirm = async () => {
    if (!typeName || problem || making) return;
    setMaking(true);
    setFailure("");
    const where = destination === NEW_METAMODEL ? { name: newName.trim() } : { id: Number(destination) };
    try {
      await makeType({ seed, others: chosen, name: typeName, metamodel: where });
      const count = chosen.length + 1;
      const whereName = "name" in where ? where.name : referencedMetamodels.find(({ id }) => id === where.id)?.name;
      toast({
        title: `${typeName} is a type now, and ${count === 1 ? "1 element is" : `${count} elements are`} one`,
        description: `It is in the metamodel ${whereName}. Undo takes the type off the elements; the metamodel stays.`,
      });
      onClose();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "The type could not be made.");
      setMaking(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !making && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[520px]" data-testid="dialog-make-type">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void confirm();
          }}
        >
          <DialogHeader>
            <DialogTitle>Make a type of {nameOf(seed)}</DialogTitle>
            <DialogDescription>
              A type says what things of a kind have in common. New elements of it start with its attributes, and an
              attribute added to it later can be filled in for all of them.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="make-type-name">What is {nameOf(seed)}?</Label>
            <Input id="make-type-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Such as Boat" maxLength={120} data-testid="input-make-type-name" />
            {problem ? <p className="text-sm text-destructive" data-testid="make-type-problem">{problem}</p> : null}
            <p className="text-sm text-muted-foreground" data-testid="make-type-attributes">
              {attributes.length > 0
                ? `It has: ${attributes.map((attribute) => `${attribute.name.trim()}${attribute.unit?.trim() ? ` (${attribute.unit.trim()})` : ""}`).join(", ")}.`
                : `${nameOf(seed)} has no attributes yet, so the type starts without any.`}
            </p>
          </div>
          {others.length > 0 ? (
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">These are of the type too</legend>
              <div className="max-h-44 space-y-1 overflow-y-auto rounded-md border px-3 py-2">
                {others.map((node) => (
                  <label key={node.id} className="flex items-center gap-2 text-sm" data-testid="make-type-element">
                    <Checkbox
                      checked={!left.has(node.id)}
                      onCheckedChange={(checked) =>
                        setLeft((current) => {
                          const next = new Set(current);
                          if (checked === true) next.delete(node.id);
                          else next.add(node.id);
                          return next;
                        })
                      }
                    />
                    <span className="truncate">{nameOf(node)}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">They keep their values. What only one of them has stays its own.</p>
            </fieldset>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="make-type-metamodel">Metamodel, where the types are kept</Label>
            {referencedMetamodels.length > 0 ? (
              <select
                id="make-type-metamodel"
                value={destination}
                onChange={(event) => setDestination(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                data-testid="select-make-type-metamodel"
              >
                {referencedMetamodels.map((metamodel) => (
                  <option key={metamodel.id} value={metamodel.id}>
                    {metamodel.name}
                  </option>
                ))}
                <option value={NEW_METAMODEL}>A new metamodel</option>
              </select>
            ) : null}
            {destination === NEW_METAMODEL ? (
              <Input
                id={referencedMetamodels.length > 0 ? undefined : "make-type-metamodel"}
                aria-label="Name of the new metamodel"
                value={newName}
                onChange={(event) => setMetamodelName(event.target.value)}
                data-testid="input-make-type-metamodel"
              />
            ) : null}
          </div>
          {stillWithout > 0 || rulesForKind.length > 0 ? (
            <div className="space-y-1 text-sm text-muted-foreground" data-testid="make-type-notes">
              {stillWithout > 0 ? (
                <p>
                  {stillWithout === 1 ? "1 other element of the model has" : `${stillWithout} other elements of the model have`} no type yet. Once
                  a model uses a metamodel, Validate asks for one.
                </p>
              ) : null}
              {rulesForKind.length > 0 ? (
                <p>
                  {rulesForKind.map((rule) => `“${rule.name}”`).join(", ")} {rulesForKind.length === 1 ? "is a rule" : "are rules"} for every {kind.label} and will
                  not look at these any more. Choose the new type in the rule.
                </p>
              ) : null}
            </div>
          ) : null}
          {failure ? <p className="text-sm text-destructive" role="alert">{failure}</p> : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={making}>
              Cancel
            </Button>
            <Button type="submit" disabled={!typeName || !!problem || making || (destination === NEW_METAMODEL && !newName.trim())} data-testid="button-confirm-make-type">
              {making ? "Making…" : chosen.length > 0 ? `Make the type, for ${chosen.length + 1} elements` : "Make the type"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
