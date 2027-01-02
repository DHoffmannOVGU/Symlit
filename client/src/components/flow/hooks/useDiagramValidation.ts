import { readBalanceSpaces } from "@shared/balance-spaces";
import { useProject } from "@/hooks/use-projects";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { duplicateValueIssues } from "@shared/unique-values";
import { outOfRangeIssues, outOfRangeRelationshipIssues, rangeUnitIssues } from "@shared/attribute-range";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { createElement, useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { api } from "@shared/routes";
import { ToastAction } from "@/components/ui/toast";
import { apiCall } from "@/lib/api-client";
import { useToast } from "@/hooks/use-toast";
import { emitTutorialSignal } from "@/lib/tutorial-signals";

import type { CustomEdgeData } from "../edges/CustomEdges";
import { balanceSpaceIssues, formulaLoopIssues, formulaUnitIssues, invalidFormulaIssues, listEntryIssues, readAttributeKeys, relationshipFormulaIssues, unevenShareIssues, unmatchedAggregateIssues, validateInstanceModel, wholeModelOf, type ValidationIssue } from "@shared/model-validation";
import { graphElementOf, graphRelationshipOf } from "@shared/related-formula";
import type { ModelRule } from "@shared/schema";
import { calculatorFor, modelRuleIssues, unknownRuleTargetIssues } from "@shared/model-rules";
import { issuesByName } from "@shared/issue-names";
import { ruleRelationshipIssues } from "@shared/unknown-relationships";
import { undecidedRuleHints } from "@shared/rule-empty-values";
import { redefinedAttributeIssues } from "@shared/attribute-redefinition";
import { unknownKindIssues } from "@shared/attribute-kinds";
import { comparisonAdviceIssues } from "@shared/comparison-advice";
import { unmatchedNameIssues } from "@shared/unmatched-name-advice";
import { invalidCheckIssues, requirementCheckIssues } from "@shared/requirement-check-issues";
import { uncountedElementIssues } from "@shared/counted-elements";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { unknownIconIssues } from "@shared/icon-check";
import { symbolIdOf } from "@shared/symbols";
import { useProjectSymbols } from "@/components/symbols/ProjectSymbols";
import { useValueLists } from "@/components/lists/ValueLists";
import { unfoldAttributes } from "@shared/value-lists";

export type { ValidationIssue };

interface UseDiagramValidationParams {
  modelRules?: ModelRule[];
  inheritedModelRuleIds?: Set<string>;
  /** The open diagram has changes that are not saved: the other diagrams are checked without them. */
  isDirty?: boolean;
  /** What the diagram holds: another one than when it was checked makes the list out of date (#584). */
  signature?: string;
}

/** A diagram of the project other than the open one, with the number of issues in it. */
export interface OtherDiagramIssues {
  viewId: number;
  name: string;
  issues: number;
}

/** "2 other diagrams have issues: Rider (3), Regulator (1)." */
const otherDiagramsText = (diagrams: OtherDiagramIssues[]) => {
  const named = diagrams.slice(0, 3).map((diagram) => `${diagram.name} (${diagram.issues})`);
  const more = diagrams.length - named.length;
  return `${diagrams.length === 1 ? "Another diagram has" : `${diagrams.length} other diagrams have`} issues: ${named.join(", ")}${more > 0 ? ` and ${more} more` : ""}.`;
};

export function useDiagramValidation({
  modelRules = [],
  inheritedModelRuleIds = new Set(),
  isDirty = false,
  signature = "",
}: UseDiagramValidationParams) {
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const setNodes = useDiagramStore((state) => state.setNodes);
  const setEdges = useDiagramStore((state) => state.setEdges);
  const { projectId, viewId, projectType, availablePartDefNodes, relationEdges, parentMap, metamodelStatus, inheritedBy, fitMap, isPatternView, folding } = useDiagramModel();
  const { data: project } = useProject(projectId);
  const { ruleGraph } = useRelatedCalculation();
  const symbols = useProjectSymbols();
  const lists = useValueLists();
  const [validationOpen, setValidationOpen] = useState(false);
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>(
    [],
  );
  // What the rules say nothing about yet, because a value is not entered: no issues (#581).
  const [undecidedRules, setUndecidedRules] = useState<ValidationIssue[]>([]);
  const [highlightIssues, setHighlightIssues] = useState(false);
  // Validate checks the open diagram; these are the others that have issues too (#486).
  const [otherDiagrams, setOtherDiagrams] = useState<OtherDiagramIssues[]>([]);
  const checkRun = useRef(0);
  // The diagram the last check ran on and that diagram's signature (#584, #693).
  // A check of another diagram is not reported on this one: its list is closed
  // when the open diagram changes, and it cannot make this diagram look out of date.
  const [checked, setChecked] = useState<{ viewId: number; signature: string } | null>(null);
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const openDiagram = useCallback((id: number) => navigate(`/project/${projectId}/view/${id}`), [navigate, projectId]);
  // An answer that comes after the diagram was left is about another one; the
  // last check and its list belong to the diagram that was open when it ran (#693).
  useEffect(() => {
    setOtherDiagrams([]);
    setValidationIssues([]);
    setUndecidedRules([]);
    setValidationOpen(false);
    setHighlightIssues(false);
    setChecked(null);
    return () => {
      checkRun.current += 1;
    };
  }, [viewId]);

  const applyIssueHighlights = useCallback(
    (enable: boolean, issues = validationIssues) => {
      const issueNodeIds = new Set(
        issues
          .filter((issue) => issue.type === "node")
          // An issue about several elements marks them all (#132).
          .flatMap((issue) => [issue.id, ...(issue.relatedNodeIds ?? [])])
          // One of a folded interface is marked on its part.
          .map((id) => folding.shownAt.get(id) ?? id),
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
    [folding, setEdges, setNodes, validationIssues],
  );

  /**
   * A clean result is a short confirmation that needs no dismissing. Issues
   * open the results panel, which stays open while they are fixed, and are
   * marked on the canvas. `hints`: what the rules could not look at; with no
   * issues, the confirmation says so and leads to them.
   */
  const showResult = useCallback(
    (found: ValidationIssue[], hints: ValidationIssue[] = []) => {
      const issues = issuesByName(found, ruleGraph, lists);
      const run = ++checkRun.current;
      setOtherDiagrams([]);
      const others = apiCall(api.projects.diagramIssues, { params: { id: projectId } })
        .then((counts) => counts.filter((diagram) => diagram.viewId !== viewId))
        .then((diagrams) => (run === checkRun.current ? diagrams : null), () => null);
      setValidationIssues(issues);
      setChecked({ viewId, signature });
      setUndecidedRules(hints);
      emitTutorialSignal("validation-run");
      if (issues.length === 0) {
        emitTutorialSignal("validation-passed");
        setValidationOpen(false);
        setHighlightIssues(false);
        applyIssueHighlights(false, []);
        const follows = projectType === "instance" ? "It follows its metamodels and all model rules." : "All model rules pass.";
        if (hints.length > 0) {
          const shown = toast({
            keep: true,
            title: "No issues in this diagram",
            description: hints.length === 1 ? hints[0].message : `${hints[0].message} ${hints.length - 1} more like this.`,
            action: createElement(
              ToastAction,
              { altText: "Show what the rules say nothing about", onClick: () => setValidationOpen(true), "data-testid": "button-show-undecided-rules" } as never,
              "Show",
            ) as never,
          });
          void others.then((diagrams) => {
            const withIssues = (diagrams ?? []).filter((diagram) => diagram.issues > 0);
            if (withIssues.length === 0) return;
            // The panel leads to them.
            setOtherDiagrams(withIssues);
            shown.update({ id: shown.id, description: `${hints[0].message} ${otherDiagramsText(withIssues)}` });
          });
          return;
        }
        const shown = toast({ keep: true, title: "No issues in this diagram", description: follows });
        void others.then((diagrams) => {
          if (!diagrams?.length) return;
          const withIssues = diagrams.filter((diagram) => diagram.issues > 0);
          if (withIssues.length === 0) {
            shown.update({ id: shown.id, description: `${follows} The other ${diagrams.length === 1 ? "diagram has" : `${diagrams.length} diagrams have`} none either.` });
            return;
          }
          const [first] = withIssues;
          shown.update({
            id: shown.id,
            description: `${otherDiagramsText(withIssues)}${isDirty ? " They were checked as last saved." : ""}`,
            action: createElement(
              ToastAction,
              { altText: `Open ${first.name}`, onClick: () => openDiagram(first.viewId), "data-testid": "button-open-diagram-with-issues" } as never,
              `Open ${first.name.length > 24 ? "it" : first.name}`,
            ) as never,
          });
        });
        return;
      }
      void others.then((diagrams) => {
        if (diagrams) setOtherDiagrams(diagrams.filter((diagram) => diagram.issues > 0));
      });
      setValidationOpen(true);
      setHighlightIssues(true);
      applyIssueHighlights(true, issues);
    },
    [applyIssueHighlights, isDirty, lists, openDiagram, projectId, projectType, ruleGraph, signature, toast, viewId],
  );

  const validate = useCallback(() => {
    const rangeChecked = (node: (typeof nodes)[number]) => ({ id: node.id, attributes: unfoldAttributes(graphElementOf(node).attributes, lists) });
    const symbolIds = () => new Set(nodes.flatMap((node) => {
      const id = symbolIdOf(typeof node.data?.icon === "string" ? node.data.icon : null);
      return id && symbols.find(id) ? [id] : [];
    }));
    const typeNodes = availablePartDefNodes.map((node) => {
      const data = node.data;
      return {
        id: node.id,
        label: data?.label || node.id,
        nodeType: node.type,
        abstract: data?.abstract === true,
        attributes: Array.isArray(data?.attributes) ? data.attributes : [],
      };
    });
    // An attribute of a kind there is not (#196).
    const kindIssues = () => [
      ...unknownKindIssues(nodes.map(graphElementOf)),
      ...unknownKindIssues(edges.map((edge) => ({ ...graphRelationshipOf(edge), id: edge.id })), "edge"),
    ];
    // A rule for a relationship, or for a type that is not there, checks nothing (#400).
    const targetIssues = () =>
      ruleGraph
        ? [
            ...unknownRuleTargetIssues(modelRules, ruleGraph, { firstNodeId: nodes[0]?.id, relationNames: relationEdges.map((edge) => edge.label) }),
            // Nor does one that asks for a relationship nothing here has (#622).
            ...ruleRelationshipIssues(modelRules, ruleGraph, nodes.map((node) => node.id), relationEdges.map((edge) => edge.label)),
          ]
        : [];
    if (projectType === "metamodel") {
      showResult([
        ...modelRuleIssues(modelRules, nodes, edges, ruleGraph, { projectType }),
        ...targetIssues(),
        ...kindIssues(),
        // A type's own attribute that takes the place of one it inherits (#255).
        ...redefinedAttributeIssues(typeNodes, parentMap, nodes.map((node) => node.id)),
        // A type's formula that cannot give a value leaves it empty on every element (#162).
        ...invalidFormulaIssues(
          nodes.map(graphElementOf).map((type) => ({ ...type, inherited: inheritedBy(type.id, type.attributes) })),
          lists,
        ),
        ...invalidCheckIssues(nodes.map(graphElementOf).map((type) => ({ ...type, inherited: inheritedBy(type.id, type.attributes) }))),
        ...unknownIconIssues(nodes, symbolIds()),
        // A type's default outside the range given for it.
        ...outOfRangeIssues(nodes.map(rangeChecked)),
      ]);
      return;
    }

    if (projectType !== "instance") return;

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
        fitMap,
        readAttributes: readAttributeKeys(ruleGraph?.elements ?? nodes.map((node) => ({ attributes: node.data?.attributes })), modelRules),
      },
      // Multiplicities count the relationships of all the model's diagrams, as formulas and rules do.
      ruleGraph ? wholeModelOf(ruleGraph) : undefined,
    );
    // First what is wrong with elements and relationships: a rule may only fail because of it (#500).
    const issues: ValidationIssue[] = [
      ...structuralIssues,
      ...modelRuleIssues(modelRules, nodes, edges, ruleGraph, { projectType, inheritedRuleIds: inheritedModelRuleIds }),
    ];
    issues.push(...targetIssues(), ...kindIssues());
    issues.push(...invalidFormulaIssues(nodes.map(graphElementOf)));
    // An icon an element cannot show (a misspelt name, a missing symbol) shows the box (#57).
    issues.push(...unknownIconIssues(nodes, symbolIds()));
    // A number, entered or calculated, outside the range given for it, or a range that runs backwards.
    const graph = ruleGraph ?? { elements: nodes.map(graphElementOf), relationships: [] };
    const calculator = calculatorFor(graph);
    issues.push(...outOfRangeIssues(nodes.map(rangeChecked), calculator));
    // Its type's limit read in another unit (#621).
    issues.push(...rangeUnitIssues(nodes.map(graphElementOf), typeNodes));
    issues.push(
      ...outOfRangeRelationshipIssues(
        edges.map((edge) => {
          const { name, attributes } = graphRelationshipOf(edge);
          return { id: edge.id, source: edge.source, target: edge.target, name, attributes: attributes && unfoldAttributes(attributes, lists) };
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
      // An aggregate that looks for a name no element has (#596); a pattern does not hold all the elements.
      if (projectType === "instance" && !isPatternView) {
        issues.push(...unmatchedNameIssues(ruleGraph, calculator, nodes.map((node) => node.id)));
      }
      // Requirements whose check is broken, or cannot be decided (#299).
      issues.push(...requirementCheckIssues(ruleGraph, calculator, nodes.map((node) => node.id), relationEdges.map((edge) => edge.label)));
      // An element that stands for many, added up as one (#316).
      issues.push(...uncountedElementIssues(ruleGraph, calculator, nodes.map((node) => node.id)));
      issues.push(...unevenShareIssues(calculator, nodes.map((node) => node.id)));
      issues.push(...formulaLoopIssues(calculator, nodes.map((node) => node.id)));
      issues.push(...listEntryIssues(calculator, nodes.map((node) => node.id)));
      // A value marked unique within its type, given to several elements of it (#190).
      issues.push(...duplicateValueIssues(typeNodes, parentMap, ruleGraph.elements, nodes.map((node) => node.id)));
      // Formulas whose units do not fit: kg + m, MWh shown as GWh (#56).
      issues.push(...formulaUnitIssues(calculator, nodes.map((node) => node.id)));
      // Relationships' formulas (#288), which can read their two ends (#98).
      issues.push(...relationshipFormulaIssues(edges.map((edge) => edge.id), calculator));
      // A balance space whose conserved quantity does not come out as it goes in.
      issues.push(...balanceSpaceIssues(readBalanceSpaces(project?.balanceSpaces), ruleGraph, calculator, nodes.map((node) => node.id)));
      // Comparisons that cannot be meant (#410, #421) and a default never used (#415).
      issues.push(...comparisonAdviceIssues(ruleGraph, calculator, nodes.map((node) => node.id), modelRules));
    }
    showResult(issues, undecidedRuleHints(modelRules, nodes, edges, ruleGraph));
  }, [
    showResult,
    availablePartDefNodes,
    edges,
    nodes,
    parentMap,
    fitMap,
    isPatternView,
    projectType,
    modelRules,
    inheritedModelRuleIds,
    inheritedBy,
    relationEdges,
    ruleGraph,
    symbols,
    lists,
    project?.balanceSpaces,
  ]);

  // Pressed before the metamodel's types are here, Validate waits for them:
  // without them every element would have a type that is missing (#438).
  const [waiting, setWaiting] = useState(false);
  const handleValidate = useCallback(() => {
    if (metamodelStatus === "ready") {
      validate();
      return;
    }
    setWaiting(true);
    if (metamodelStatus === "loading") {
      toast({ title: "Loading the metamodel…", description: "The model is checked as soon as its types are here." });
    }
  }, [metamodelStatus, toast, validate]);
  useEffect(() => {
    if (!waiting || metamodelStatus === "loading") return;
    setWaiting(false);
    if (metamodelStatus === "ready") {
      validate();
      return;
    }
    toast({
      title: "The model was not checked",
      description: "Its metamodel could not be loaded. Reload the page and validate again.",
      variant: "destructive",
    });
  }, [metamodelStatus, toast, validate, waiting]);

  // Until the effect above runs, a check from the previous diagram is not this one's (#693).
  const ownCheck = checked?.viewId === viewId;
  return {
    applyIssueHighlights,
    handleValidate,
    otherDiagrams,
    openDiagram,
    highlightIssues,
    setHighlightIssues,
    validationIssues: ownCheck ? validationIssues : [],
    outOfDate: checked !== null && checked.viewId === viewId && checked.signature !== signature,
    undecidedRules: ownCheck ? undecidedRules : [],
    validationOpen: validationOpen && ownCheck,
    setValidationOpen,
  };
}
