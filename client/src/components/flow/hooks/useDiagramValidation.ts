import { useDiagramModel } from "../state/DiagramModelProvider";
import { duplicateValueIssues } from "@shared/unique-values";
import { outOfRangeIssues, outOfRangeRelationshipIssues } from "@shared/attribute-range";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useCallback, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { emitTutorialSignal } from "@/lib/tutorial-signals";

import type { CustomEdgeData } from "../edges/CustomEdges";
import type {
} from "../types";
import { formulaLoopIssues, formulaUnitIssues, invalidFormulaIssues, readAttributeKeys, unevenShareIssues, unmatchedAggregateIssues, validateInstanceModel, wholeModelOf, type ValidationIssue } from "@shared/model-validation";
import { graphElementOf, graphRelationshipOf, RelatedCalculator } from "@shared/related-formula";
import type { ModelRule } from "@shared/schema";
import { modelRuleIssues } from "@shared/model-rules";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { unknownIconIssues } from "@shared/icon-check";
import { symbolIdOf } from "@shared/symbols";
import { useProjectSymbols } from "@/components/symbols/ProjectSymbols";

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
  const { projectType, availablePartDefNodes, relationEdges, parentMap } = useDiagramModel();
  const { ruleGraph } = useRelatedCalculation();
  const symbols = useProjectSymbols();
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
          // An issue about several elements marks them all (#132).
          .flatMap((issue) => [issue.id, ...(issue.relatedNodeIds ?? [])]),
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
    const symbolIds = () => new Set(nodes.flatMap((node) => {
      const id = symbolIdOf(typeof node.data?.icon === "string" ? node.data.icon : null);
      return id && symbols.find(id) ? [id] : [];
    }));
    if (projectType === "metamodel") {
      showResult([
        ...modelRuleIssues(modelRules, nodes, edges, ruleGraph, { projectType }),
        // A type's formula that cannot give a value leaves it empty on every element (#162).
        ...invalidFormulaIssues(nodes.map(graphElementOf)),
        ...unknownIconIssues(nodes, symbolIds()),
        // A type's default outside the range given for it.
        ...outOfRangeIssues(nodes.map((node) => ({ id: node.id, attributes: node.data?.attributes }))),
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
    // An icon an element cannot show (a misspelt name, a missing symbol) shows the box (#57).
    issues.push(...unknownIconIssues(nodes, symbolIds()));
    // A number, entered or calculated, outside the range given for it, or a range that runs backwards.
    const graph = ruleGraph ?? { elements: nodes.map(graphElementOf), relationships: [] };
    const calculator = new RelatedCalculator(graph);
    issues.push(...outOfRangeIssues(nodes.map((node) => ({ id: node.id, attributes: node.data?.attributes })), calculator));
    issues.push(
      ...outOfRangeRelationshipIssues(
        edges.map((edge) => {
          const { name, attributes } = graphRelationshipOf(edge);
          return { id: edge.id, source: edge.source, target: edge.target, name, attributes };
        }),
        graph,
        calculator,
      ),
    );
    // A loop of formulas leaves values empty: say so, rather than let them be blank.
    if (ruleGraph) {
      // An aggregate over a misspelt relationship or attribute adds up nothing without a word (#179).
      issues.push(
        ...unmatchedAggregateIssues(ruleGraph, calculator, nodes.map((node) => node.id), {
          relationNames: relationEdges.map((edge) => edge.label),
          attributeNames: typeNodes.flatMap((type) => type.attributes.map((attribute: { name?: string }) => attribute.name)),
        }),
      );
      issues.push(...unevenShareIssues(calculator, nodes.map((node) => node.id)));
      issues.push(...formulaLoopIssues(calculator, nodes.map((node) => node.id)));
      // A value marked unique within its type, given to several elements of it (#190).
      issues.push(...duplicateValueIssues(typeNodes, parentMap, ruleGraph.elements, nodes.map((node) => node.id)));
      // Formulas whose units do not fit: kg + m, MWh shown as GWh (#56).
      issues.push(...formulaUnitIssues(calculator, nodes.map((node) => node.id)));
    }
    showResult(issues);
  }, [
    showResult,
    availablePartDefNodes,
    edges,
    nodes,
    parentMap,
    projectType,
    modelRules,
    inheritedModelRuleIds,
    relationEdges,
    ruleGraph,
    symbols,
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
