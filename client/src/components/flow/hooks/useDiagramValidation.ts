import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useCallback, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { emitTutorialSignal } from "@/lib/tutorial-signals";

import type { CustomEdgeData } from "../edges/CustomEdges";
import type {
} from "../types";
import { formulaLoopIssues, invalidFormulaIssues, readAttributeKeys, validateInstanceModel, wholeModelOf, type ValidationIssue } from "@shared/model-validation";
import { graphElementOf, RelatedCalculator } from "@shared/related-formula";
import type { ModelRule } from "@shared/schema";
import { modelRuleIssues } from "@shared/model-rules";
import { flowIssues } from "@shared/flow-checks";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";

export type { ValidationIssue };

interface UseDiagramValidationParams {
  modelRules?: ModelRule[];
  inheritedModelRuleIds?: Set<string>;
}

export function useDiagramValidation({
  modelRules = [],
  inheritedModelRuleIds = new Set(),
}: UseDiagramValidationParams) {
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const setNodes = useDiagramStore((state) => state.setNodes);
  const setEdges = useDiagramStore((state) => state.setEdges);
  const { projectType, availablePartDefNodes, relationEdges, parentMap, isFlowDiagram } = useDiagramModel();
  const { ruleGraph } = useRelatedCalculation();
  const [validationOpen, setValidationOpen] = useState(false);
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>(
    [],
  );
  const [highlightIssues, setHighlightIssues] = useState(false);
  const { toast } = useToast();

  const applyIssueHighlights = useCallback(
    (enable: boolean, issues = validationIssues) => {
      const issueNodeIds = new Set(
        issues
          .filter((issue) => issue.type === "node")
          .map((issue) => issue.id),
      );
      const issueEdgeIds = new Set(
        issues
          .filter((issue) => issue.type === "edge")
          .map((issue) => issue.id),
      );

      setNodes((current) =>
        current.map((node) => {
          const base =
            node.className?.replace(/\bvalidation-issue\b/g, "").trim() || "";
          if (enable && issueNodeIds.has(node.id)) {
            return { ...node, className: `${base} validation-issue`.trim() };
          }
          return { ...node, className: base || undefined };
        }),
      );

      setEdges((current) =>
        current.map((edge) => {
          const base =
            edge.className?.replace(/\bvalidation-issue\b/g, "").trim() || "";
          if (enable && issueEdgeIds.has(edge.id)) {
            return { ...edge, className: `${base} validation-issue`.trim() };
          }
          return { ...edge, className: base || undefined };
        }),
      );
    },
    [setEdges, setNodes, validationIssues],
  );

  /**
   * A clean result is a short confirmation that needs no dismissing. Issues
   * open the results panel, which stays open while they are fixed, and are
   * marked on the canvas.
   */
  const showResult = useCallback(
    (issues: ValidationIssue[]) => {
      setValidationIssues(issues);
      emitTutorialSignal("validation-run");
      if (issues.length === 0) {
        emitTutorialSignal("validation-passed");
        setValidationOpen(false);
        setHighlightIssues(false);
        applyIssueHighlights(false, []);
        toast({
          title: "No issues found",
          description:
            projectType === "instance"
              ? "The model follows its metamodels and all model rules."
              : "All model rules pass.",
        });
        return;
      }
      setValidationOpen(true);
      setHighlightIssues(true);
      applyIssueHighlights(true, issues);
    },
    [applyIssueHighlights, projectType, toast],
  );

  const handleValidate = useCallback(() => {
    if (projectType === "metamodel") {
      showResult([
        ...modelRuleIssues(modelRules, nodes, edges, ruleGraph, { projectType }),
        // A type's formula that cannot give a value leaves it empty on every element (#162).
        ...invalidFormulaIssues(nodes.map(graphElementOf)),
      ]);
      return;
    }

    if (projectType !== "instance") return;

    const issues: ValidationIssue[] = modelRuleIssues(modelRules, nodes, edges, ruleGraph, {
      projectType,
      inheritedRuleIds: inheritedModelRuleIds,
    });
    const typeNodes = availablePartDefNodes.map((node) => {
      const data = node.data;
      return {
        id: node.id,
        label: data?.label || node.id,
        abstract: data?.abstract === true,
        attributes: Array.isArray(data?.attributes) ? data.attributes : [],
      };
    });
    const structuralIssues = validateInstanceModel(
      {
        nodes: nodes.map((node) => ({
          id: node.id,
          type: node.type,
          data: node.data,
        })),
        edges: edges.map((edge) => {
          const edgeData = edge.data as CustomEdgeData | undefined;
          return {
            id: edge.id,
            source: edge.source,
            target: edge.target,
            edgeType:
              (edge.type as CustomEdgeData["edgeType"] | undefined) ||
              edgeData?.edgeType,
            data: edgeData,
          };
        }),
      },
      {
        typeNodes,
        relationEdges,
        parentMap,
        readAttributes: readAttributeKeys(ruleGraph?.elements ?? nodes.map((node) => ({ attributes: node.data?.attributes })), modelRules),
      },
      // Multiplicities count the relationships of all the model's diagrams, as formulas and rules do.
      ruleGraph ? wholeModelOf(ruleGraph) : undefined,
    );
    issues.push(...structuralIssues);
    issues.push(...invalidFormulaIssues(nodes.map(graphElementOf)));
    // A loop of formulas leaves values empty: say so, rather than let them be blank.
    if (ruleGraph) issues.push(...formulaLoopIssues(new RelatedCalculator(ruleGraph), nodes.map((node) => node.id)));
    // A flow diagram is also checked as a flow: steps connected, one start, durations.
    if (isFlowDiagram) {
      issues.push(
        ...flowIssues(
          nodes.map((node) => ({ id: node.id, type: node.type, data: node.data })),
          edges.map((edge) => {
            const edgeData = edge.data as CustomEdgeData | undefined;
            return { id: edge.id, source: edge.source, target: edge.target, edgeType: edge.type ?? edgeData?.edgeType, data: edgeData };
          }),
          new Map(availablePartDefNodes.map((typeNode) => [typeNode.id, typeNode.type])),
        ),
      );
    }

    showResult(issues);
  }, [
    showResult,
    availablePartDefNodes,
    edges,
    isFlowDiagram,
    nodes,
    parentMap,
    projectType,
    modelRules,
    inheritedModelRuleIds,
    relationEdges,
    ruleGraph,
  ]);

  return {
    applyIssueHighlights,
    handleValidate,
    highlightIssues,
    setHighlightIssues,
    validationIssues,
    validationOpen,
    setValidationOpen,
  };
}
