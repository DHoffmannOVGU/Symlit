import type { z } from "zod";
import type { api } from "@shared/routes";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

export type ComparedMetamodel = z.infer<(typeof api.projects.checkImport.responses)[200]>["metamodels"][number];

const listed = (names: string[]) => names.map((name) => `"${name}"`).join(" and ");

/** Asks, for a file whose metamodels the workspace has already, whether the import uses them or adds copies (#58). */
export function ImportMetamodelsDialog({
  metamodels,
  onClose,
  onChoose,
}: {
  metamodels: ComparedMetamodel[] | null;
  onClose: () => void;
  onChoose: (useOwnMetamodels: boolean) => void;
}) {
  const own = metamodels?.flatMap(({ existing }) => (existing ? [existing.name] : [])) ?? [];
  const different = metamodels?.filter(({ existing }) => !existing) ?? [];
  return (
    <AlertDialog open={metamodels !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent data-testid="import-metamodels-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Use the metamodel{own.length === 1 ? "" : "s"} you have?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>The file brings {listed(own)} along, which your workspace has already.</p>
              <p>
                With yours, the imported model shares types, rules and patterns with your other models, and follows changes
                to them. A copy is a project of its own.
              </p>
              {different.length > 0 && <p>{listed(different.map(({ name }) => name))} will be added as new.</p>}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button variant="outline" onClick={() => onChoose(false)} data-testid="button-import-metamodel-copy">
            Add a copy
          </Button>
          <AlertDialogAction onClick={() => onChoose(true)} data-testid="button-import-own-metamodel">
            Use mine
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
