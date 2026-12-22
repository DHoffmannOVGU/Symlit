import type { ValidationIssue } from "@shared/model-validation";
import type { OtherDiagramIssues } from "../hooks/useDiagramValidation";
import { useReactFlow } from "@xyflow/react";
import { AlertTriangle, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { canvasFitOptions } from "../utils/fit-options";

export interface ValidationResultsDialogProps {
  validationOpen: boolean;
  setValidationOpen: React.Dispatch<React.SetStateAction<boolean>>;
  validationIssues: ValidationIssue[];
  highlightIssues: boolean;
  setHighlightIssues: React.Dispatch<React.SetStateAction<boolean>>;
  applyIssueHighlights: (enable: boolean, issues?: ValidationIssue[]) => void;
  /** Runs validation again (after fixing something). */
  handleValidate: () => void;
  /** The project's other diagrams that have issues: they are not in this list (#486). */
  otherDiagrams: OtherDiagramIssues[];
  openDiagram: (viewId: number) => void;
}

/**
 * The issues the last validation found, in a panel beside the canvas that
 * stays open while they are fixed. Clicking an issue selects the element or
 * relationship and brings it into view. (A clean result is only a toast.)
 */
export function ValidationResultsDialog({
  validationOpen,
  setValidationOpen,
  validationIssues,
  highlightIssues,
  setHighlightIssues,
  applyIssueHighlights,
  handleValidate,
  otherDiagrams,
  openDiagram,
}: ValidationResultsDialogProps) {
  const { fitView } = useReactFlow();
  const selectNode = useDiagramStore((state) => state.selectNode);
  const selectEdge = useDiagramStore((state) => state.selectEdge);
  const edges = useDiagramStore((state) => state.edges);
  const nodes = useDiagramStore((state) => state.nodes);

  if (!validationOpen || validationIssues.length === 0) return null;
  // Hints (a value waiting for an input, #214) are counted apart from issues.
  const hintCount = validationIssues.filter((issue) => issue.severity === "hint").length;
  const issueCount = validationIssues.length - hintCount;
  const title = [
    issueCount > 0 ? `${issueCount} ${issueCount === 1 ? "issue" : "issues"}` : null,
    hintCount > 0 ? `${hintCount} ${hintCount === 1 ? "hint" : "hints"}` : null,
  ]
    .filter(Boolean)
    .join(", ");

  const close = () => {
    setValidationOpen(false);
    setHighlightIssues(false);
    applyIssueHighlights(false);
  };

  const show = (issue: ValidationIssue) => {
    let nodeIds = [issue.id];
    if (issue.type === "edge") {
      selectEdge(issue.id);
      const edge = edges.find((candidate) => candidate.id === issue.id);
      nodeIds = edge ? [edge.source, edge.target] : [];
    } else {
      selectNode(issue.id);
      // An issue about several elements brings those of this diagram into view.
      const shown = new Set(nodes.map((node) => node.id));
      nodeIds = Array.from(new Set([issue.id, ...(issue.relatedNodeIds ?? [])])).filter((id) => shown.has(id));
    }
    if (nodeIds.length > 0) {
      void fitView({ ...canvasFitOptions(300), nodes: nodeIds.map((id) => ({ id })) });
    }
  };

  return (
    <section
      aria-label="Validation issues"
      className="absolute right-4 top-[72px] z-30 flex max-h-[min(420px,calc(100%-6rem))] w-[340px] max-w-[calc(100%-2rem)] flex-col overflow-hidden rounded-xl border bg-card shadow-xl"
      data-testid="validation-results"
    >
      <header className="flex items-center gap-2 border-b px-3 py-2">
        {issueCount > 0 ? (
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
        ) : (
          <Info className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <h2 className="flex-1 text-sm font-semibold">{title} in this diagram</h2>
        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={close} aria-label="Close validation issues">
          <X className="h-4 w-4" />
        </Button>
      </header>
      <ol className="space-y-1 overflow-y-auto p-2">
        {validationIssues.map((issue, index) => (
          <li key={`${issue.type}-${issue.id}-${index}`}>
            <button
              type="button"
              onClick={() => show(issue)}
              className={cn(
                "w-full rounded-md border border-transparent px-2.5 py-2 text-left text-sm focus-visible:outline-none",
                issue.severity === "hint"
                  ? "text-muted-foreground hover:border-border hover:bg-muted/40 focus-visible:border-border"
                  : "hover:border-destructive/30 hover:bg-destructive/5 focus-visible:border-destructive/40",
              )}
              title="Show on the diagram"
              data-testid={`validation-issue-${index}`}
              data-severity={issue.severity ?? "issue"}
            >
              <span className="mr-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                {issue.severity === "hint" ? "Hint" : issue.type === "edge" ? "Relationship" : "Element"}
              </span>
              {issue.message}
            </button>
          </li>
        ))}
      </ol>
      {otherDiagrams.length > 0 ? (
        <div className="max-h-24 overflow-y-auto border-t px-3 py-2 text-xs text-muted-foreground" data-testid="validation-other-diagrams">
          Other diagrams with issues:{" "}
          {otherDiagrams.map((diagram, index) => (
            <span key={diagram.viewId}>
              {index > 0 ? ", " : ""}
              <button type="button" className="text-foreground underline-offset-2 hover:underline" onClick={() => openDiagram(diagram.viewId)}>
                {diagram.name} ({diagram.issues})
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <footer className="flex items-center justify-between gap-2 border-t px-3 py-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            const next = !highlightIssues;
            setHighlightIssues(next);
            applyIssueHighlights(next);
          }}
        >
          {highlightIssues ? "Hide marks" : "Mark on diagram"}
        </Button>
        <Button size="sm" variant="outline" onClick={handleValidate} data-testid="button-validate-again">
          Validate again
        </Button>
      </footer>
    </section>
  );
}
