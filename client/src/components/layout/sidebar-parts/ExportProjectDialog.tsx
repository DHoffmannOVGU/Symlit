import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ProjectExportInput } from "@shared/routes";
import type { ProjectType } from "@shared/schema";

export interface ExportProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectType: ProjectType;
  referencedMetamodelCount: number;
  views: Array<{ id: number | string; name: string }>;
  isExporting: boolean;
  onExport: (options: ProjectExportInput) => void | Promise<void>;
}

export function ExportProjectDialog({
  open,
  onOpenChange,
  projectType,
  referencedMetamodelCount,
  views,
  isExporting,
  onExport,
}: ExportProjectDialogProps) {
  const [format, setFormat] = useState<ProjectExportInput["format"]>("json");
  const [selectedViewIds, setSelectedViewIds] = useState<number[]>([]);
  const [includeProjectDetails, setIncludeProjectDetails] = useState(true);
  const [includeElements, setIncludeElements] = useState(true);
  const [includeRelationships, setIncludeRelationships] = useState(true);
  const [includePatterns, setIncludePatterns] = useState(false);
  // On by default: without its metamodels a model's file cannot be imported again.
  const [includeReferencedMetamodels, setIncludeReferencedMetamodels] =
    useState(true);

  useEffect(() => {
    if (!open) return;
    setSelectedViewIds(views.map((view) => Number(view.id)));
  }, [open, views]);

  const isMetamodel = projectType === "metamodel";
  const isInstance = projectType === "instance";
  const modelLabel = isMetamodel
    ? "Metamodel"
    : "Model";
  const elementLabel = isMetamodel
    ? "Types"
    : "Model elements";
  const relationshipLabel = isMetamodel
    ? "Metamodel relationships"
    : "Model relationships";
  /** A table of rows: its only choice is which diagrams it covers. */
  const isTable = format === "elements-xlsx" || format === "elements-csv" || format === "relationships-csv";
  /** Ecore and XMI always cover the whole project: types and elements can sit in any diagram. */
  const isEmf = format === "ecore" || format === "xmi";
  const canExport = isEmf
    ? !(isInstance && referencedMetamodelCount === 0)
    : isTable
      ? selectedViewIds.length > 0
      : selectedViewIds.length > 0 || includeProjectDetails || includePatterns;

  const toggleView = (viewId: number, checked: boolean) => {
    setSelectedViewIds((current) =>
      checked
        ? Array.from(new Set([...current, viewId]))
        : current.filter((id) => id !== viewId),
    );
  };

  const submit = () => {
    onExport({
      format,
      viewIds: selectedViewIds,
      includeProjectDetails,
      includeElements,
      includeRelationships,
      includePatterns,
      includeReferencedMetamodels,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[620px]">
        <DialogHeader>
          <DialogTitle>
            Export {modelLabel}
          </DialogTitle>
          <DialogDescription>
            Choose the diagrams, content and file format.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 text-sm">
          <div className="space-y-2">
            <Label>Download format</Label>
            <Select
              value={format}
              onValueChange={(value) =>
                setFormat(value as ProjectExportInput["format"])
              }
            >
              <SelectTrigger data-testid="select-export-format">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="json">Structured model package (JSON)</SelectItem>
                {!isMetamodel && (
                  <SelectItem value="elements-xlsx" data-testid="export-format-elements-xlsx">
                    {elementLabel} (Excel)
                  </SelectItem>
                )}
                <SelectItem value="elements-csv">
                  {elementLabel} (CSV)
                </SelectItem>
                <SelectItem value="relationships-csv">
                  {relationshipLabel} (CSV)
                </SelectItem>
                {(isMetamodel || isInstance) && (
                  <SelectItem value="ecore" data-testid="export-format-ecore">
                    {isMetamodel ? "Metamodel as Ecore (EMF, MOF)" : "Its metamodel as Ecore (EMF, MOF)"}
                  </SelectItem>
                )}
                {isInstance && (
                  <SelectItem value="xmi" data-testid="export-format-xmi">
                    Model as XMI (instances of the Ecore metamodel)
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {format === "json"
                ? "Best for backups, interchange, and further processing."
                : format === "ecore"
                  ? "An Ecore model (EMOF) for Eclipse EMF and other MOF tools. Kinds, styles, formulas, rules and diagrams are kept as annotations."
                  : format === "xmi"
                    ? "The model's elements as instances of the Ecore export of its metamodel. Diagrams and what else XMI has no place for are kept as annotations. Export the metamodel too to open it in EMF."
                    : format === "elements-xlsx"
                      ? "A list to read or pass on: a row for each element of the selected diagrams, a column for each attribute."
                      : format === "elements-csv"
                        ? "A row for each element, a column for each attribute. Ids, positions and the attributes as JSON follow at the end, for programs."
                        : "A row for each relationship of the selected diagrams, its attributes as JSON in the last column."}
            </p>
          </div>

          {!isEmf && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Diagrams</Label>
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedViewIds(views.map((view) => Number(view.id)))}
                >
                  Select all
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedViewIds([])}
                >
                  Clear
                </Button>
              </div>
            </div>
            <div className="max-h-48 space-y-2 overflow-y-auto rounded-md border p-3">
              {views.length === 0 ? (
                <div className="text-xs text-muted-foreground">No diagrams yet.</div>
              ) : (
                views.map((view) => {
                  const viewId = Number(view.id);
                  return (
                    <label key={view.id} className="flex items-center gap-2">
                      <Checkbox
                        checked={selectedViewIds.includes(viewId)}
                        onCheckedChange={(checked) =>
                          toggleView(viewId, checked === true)
                        }
                      />
                      <span>{view.name}</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
          )}

          {!isTable && !isEmf && (
            <div className="space-y-3">
              <Label>Package contents</Label>
              <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
                <ExportOption
                  checked={includeProjectDetails}
                  onChange={setIncludeProjectDetails}
                  label="Project details"
                />
                <ExportOption
                  checked={includeElements}
                  onChange={setIncludeElements}
                  label={elementLabel}
                />
                <ExportOption
                  checked={includeRelationships}
                  onChange={setIncludeRelationships}
                  label={relationshipLabel}
                />
                <ExportOption
                  checked={includePatterns}
                  onChange={setIncludePatterns}
                  label="Reusable patterns"
                />
                {projectType === "instance" && (
                  <ExportOption
                    checked={includeReferencedMetamodels}
                    onChange={setIncludeReferencedMetamodels}
                    label={`Referenced metamodels (${referencedMetamodelCount}), needed to import this file again`}
                    disabled={referencedMetamodelCount === 0}
                  />
                )}
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={isExporting || !canExport}>
            {isExporting ? "Preparing download..." : "Download"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExportOption({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-start gap-2">
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange(value === true)}
      />
      <span className={disabled ? "text-muted-foreground" : ""}>{label}</span>
    </label>
  );
}
