import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Project } from "@shared/schema";
import { MetamodelSetupFields, type MetamodelSetupDraft } from "./MetamodelSetupFields";
import { ProjectShareSection } from "./ProjectShareSection";

export interface ProjectEditDialogProps {
  project: Project | null;
  name: string;
  description: string;
  isSaving: boolean;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  /** A metamodel's purpose, kinds and relationship types (#101); null for a model. */
  metamodelSetup?: MetamodelSetupDraft | null;
  onMetamodelSetupChange?: (value: MetamodelSetupDraft) => void;
  onClose: () => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
}

export function ProjectEditDialog({
  project,
  name,
  description,
  isSaving,
  onNameChange,
  onDescriptionChange,
  metamodelSetup,
  onMetamodelSetupChange,
  onClose,
  onSubmit,
}: ProjectEditDialogProps) {
  const isMetamodel = project?.projectType === "metamodel" && !!metamodelSetup && !!onMetamodelSetupChange;
  return (
    <Dialog open={!!project} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={isMetamodel ? "w-[95vw] max-h-[90vh] overflow-y-auto sm:max-w-[620px]" : undefined}>
        <DialogHeader>
          <DialogTitle>Edit Project</DialogTitle>
          <DialogDescription>
            {isMetamodel
              ? "Update the metamodel's name, description, and the kinds and relationship types it offers."
              : "Update the project name and description."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="edit-project-name">Name</Label>
            <Input
              id="edit-project-name"
              value={name}
              onChange={(event) => onNameChange(event.target.value)}
              placeholder="Project name"
              data-testid="input-edit-project-name"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-project-description">Description</Label>
            <Textarea
              id="edit-project-description"
              value={description}
              onChange={(event) => onDescriptionChange(event.target.value)}
              placeholder="Brief overview..."
              className="resize-none"
              data-testid="textarea-edit-project-description"
            />
          </div>
          {isMetamodel && (
            <MetamodelSetupFields
              value={metamodelSetup}
              onChange={onMetamodelSetupChange}
              hint="Choosing a purpose suggests kinds and relationship types again; customize them below."
              customizeOpen
            />
          )}
          {project ? <ProjectShareSection key={project.id} project={project} /> : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              data-testid="button-cancel-edit-project"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSaving || !name.trim()}
              data-testid="button-save-project-changes"
            >
              Save Changes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}