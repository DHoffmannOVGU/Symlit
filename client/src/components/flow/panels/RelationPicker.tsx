import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getMagicRelationTypeDefinition } from "@shared/metamodel-setup";
import type { PartDefEdge } from "../hooks/useMetamodelParts";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { distinctRelations, type RelationChoice } from "../utils/relationship-defaults";

/** Which of the metamodel's relationships a relationship of a model is (#565). */
export function RelationPicker({
  choice,
  value,
  onPick,
}: {
  choice: Extract<RelationChoice, { free: false }>;
  value: PartDefEdge | undefined;
  onPick: (relation: PartDefEdge) => void;
}) {
  const { typeMetaById } = useDiagramModel();
  const options = distinctRelations(choice.relations, typeMetaById);
  const current = value && options.find((option) => option.relations.includes(value));

  return (
    <div className="space-y-2" data-testid="relation-picker">
      <Label htmlFor="edge-relation">Relationship</Label>
      {options.length > 0 ? (
        <Select
          value={current?.relations[0].id ?? ""}
          onValueChange={(id) => {
            const next = options.find((option) => option.relations[0].id === id);
            if (next) onPick(next.relations[0]);
          }}
        >
          <SelectTrigger id="edge-relation" data-testid="select-edge-relation">
            <SelectValue placeholder="Choose what it is in the metamodel" />
          </SelectTrigger>
          <SelectContent>
            {options.map(({ name, relations: [relation] }) => (
              <SelectItem key={relation.id} value={relation.id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      <p className="text-xs text-muted-foreground" data-testid="text-edge-relation">
        {current
          ? getMagicRelationTypeDefinition(current.relations[0].edgeType).description
          : options.length > 0
            ? "It is none of the relationships the metamodel has between these two elements, and Validate reports it."
            : choice.otherWay.length > 0
              ? `The metamodel has ${choice.otherWay.map((name) => `"${name}"`).join(", ")} the other way round: reverse the line with the button on it.`
              : "The metamodel has no relationship between these two elements, and Validate reports it."}
      </p>
    </div>
  );
}
