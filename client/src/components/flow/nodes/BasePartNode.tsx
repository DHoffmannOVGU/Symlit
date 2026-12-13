import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useDiagramStore } from "../state/DiagramStoreProvider";

/** Space the canvas toolbar takes at the top of the canvas, plus the bar itself. */
const ACTION_BAR_CLEARANCE = 110;
import { Handle, Position, NodeProps, NodeResizer } from "@xyflow/react";
import { getNodeIcon } from "@/lib/node-icons";
import { AlertTriangle as AlertTriangleIcon, BadgeAlert as BadgeAlertIcon, BadgeCheck as BadgeCheckIcon, Copy as CopyIcon, Pencil as PencilIcon, Trash2 as Trash2Icon } from "lucide-react";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { elementCardAppearance, pickElementStyle, showsDescription } from "@/lib/element-style";
import { useFitText } from "@/lib/fit-text";
import { useHiddenRelationships } from "./hidden-relationships-context";

interface PartNodeData {
  label: string;
  description?: string;
  /** In a pattern: a slot (see NodeData.slot). */
  slot?: { label?: string };
  /** In a pattern: one element per model, linked from every insert. */
  shared?: boolean;
  /** In a pattern: an option of the pattern's feature model. */
  feature?: { link?: string };
  /** In a pattern: the options the element belongs to. */
  presence?: string;
  /** In a pattern: how many copies an insert makes (#134). */
  repeat?: string;
  type?: string;
  icon?: string;
  color?: string;
  isDraft?: boolean;
  flowStart?: boolean;
  flowEnd?: boolean;
  /** In flow mode: when the element started, one entry per run. */
  flowTick?: number | string | Array<number | string>;
  flowActive?: boolean;
  alwaysShowAccent?: boolean;
  ruleAccentColor?: string;
  ruleEmphasis?: "none" | "soft" | "strong";
  ruleStateLabel?: string;
  modelRuleTags?: Array<{ label: string; color?: string; ruleName: string; origin?: "meta" | "instance" | "model" }>;
  ruleStatusItems?: Array<{
    label: string;
    state: "fulfilled" | "unfulfilled";
    role: "concern" | "target";
  }>;
  showActionToolbar?: boolean;
  isReadOnly?: boolean;
  suppressActionToolbar?: boolean;
  showDescription?: boolean;
  hasFixedSize?: boolean;
  /** Zoomed far out in a large diagram: drawn as a plain box (see OverviewNode). */
  overview?: boolean;
}

export interface BasePartNodeConfig {
  defaultTypeLabel: string;
  defaultAccentColor: string;
  defaultIconBg: string;
  hoverBorderClass: string;
  containerClassName: string;
  selectedClassName: string;
}

type BasePartNodeProps = NodeProps & {
  config: BasePartNodeConfig;
};

/** The wrapper React Flow puts around an element has a 2px border on each side (index.css). */
const WRAPPER_BORDER = 4;

/**
 * An element zoomed far out in a large diagram: a plain box in the element's
 * colour with its name, the same size as the full card (so nothing moves
 * when the canvas switches between the two). No icon, attributes, handles or
 * text fitting, and no store subscriptions: with thousands of elements in
 * view, the full cards made every drag and pan step take half a second.
 */
const OverviewNode = ({ data, selected, width, height, config }: BasePartNodeProps) => {
  const nodeData = data as unknown as PartNodeData;
  const accentColor = nodeData.ruleAccentColor || nodeData.color || config.defaultAccentColor;
  const appearance = elementCardAppearance(pickElementStyle(nodeData), nodeData.color || config.defaultAccentColor);
  return (
    <div
      data-testid="element-card-overview"
      className={`overflow-hidden px-4 py-3 text-sm font-semibold ${appearance.onSolid ? "text-white" : "text-foreground"}`}
      style={{
        boxSizing: "border-box",
        width: (width ?? 0) > WRAPPER_BORDER ? width! - WRAPPER_BORDER : 180,
        height: (height ?? 0) > WRAPPER_BORDER ? height! - WRAPPER_BORDER : 110,
        borderRadius: appearance.borderRadius,
        borderStyle: nodeData.isDraft ? "dashed" : appearance.borderStyle,
        borderWidth: selected ? Math.max(appearance.borderWidth, 4) : appearance.borderWidth,
        borderColor: selected || nodeData.ruleAccentColor || nodeData.alwaysShowAccent ? accentColor : `${accentColor}70`,
        backgroundColor: appearance.backgroundColor ?? "hsl(var(--card))",
      }}
    >
      {nodeData.label}
    </div>
  );
};

const BasePartNode = (props: BasePartNodeProps) =>
  (props.data as unknown as PartNodeData).overview ? <OverviewNode {...props} /> : <FullPartNode {...props} />;

const FullPartNode = ({ id, data, selected, config }: BasePartNodeProps) => {
  const nodeData = data as unknown as PartNodeData;
  const hiddenRelationships = useHiddenRelationships();
  const hiddenRelationshipCount = hiddenRelationships?.countFor(id) ?? 0;
  const IconComponent = getNodeIcon(nodeData.icon);
  const accentColor =
    nodeData.ruleAccentColor || nodeData.color || config.defaultAccentColor;
  const appearance = elementCardAppearance(pickElementStyle(nodeData), nodeData.color || config.defaultAccentColor);

  const onSolid = appearance.onSolid;
  const iconBg = onSolid ? "rgba(255,255,255,0.22)" : nodeData.color ? `${accentColor}25` : config.defaultIconBg;
  const typeLabel = nodeData.type || config.defaultTypeLabel;
  const isDraft = Boolean(nodeData.isDraft);
  const isFlowStart = Boolean(nodeData.flowStart);
  const isFlowEnd = Boolean(nodeData.flowEnd);
  const flowTick = nodeData.flowTick;
  const flowTicks = Array.isArray(flowTick)
    ? flowTick
    : typeof flowTick === "number" || typeof flowTick === "string"
      ? [flowTick]
      : [];
  const isFlowActive = Boolean(nodeData.flowActive);
  const alwaysShowAccent = Boolean(nodeData.alwaysShowAccent);
  const ruleEmphasis = nodeData.ruleEmphasis || "none";
  const ruleStateLabel = nodeData.ruleStateLabel?.trim();
  const ruleStatusItems = nodeData.ruleStatusItems || [];
  const modelRuleTags = nodeData.modelRuleTags || [];
  const shouldShowRuleAccent =
    ruleEmphasis !== "none" && Boolean(nodeData.ruleAccentColor);
  const idleAccentBorderColor = shouldShowRuleAccent
    ? `${accentColor}${ruleEmphasis === "strong" ? "D0" : "90"}`
    : alwaysShowAccent
      ? `${accentColor}70`
      : undefined;
  const idleAccentShadow = shouldShowRuleAccent
    ? ruleEmphasis === "strong"
      ? `0 0 0 1px ${accentColor}35, 0 12px 22px -10px ${accentColor}55`
      : `0 8px 14px -8px ${accentColor}40`
    : alwaysShowAccent
      ? `0 8px 12px -6px ${accentColor}14`
      : undefined;
  const hoverAccentBorderColor = `${accentColor}B0`;
  const hoverAccentShadow = `0 10px 18px -8px ${accentColor}22`;
  const selectedAccentShadow = `0 10px 15px -3px ${accentColor}20`;
  const fulfilledCount = ruleStatusItems.filter((item) => item.state === "fulfilled").length;
  const unfulfilledCount = ruleStatusItems.length - fulfilledCount;
  const hasMixedRuleStates = fulfilledCount > 0 && unfulfilledCount > 0;
  const statusSummary = ruleStatusItems.length
    ? ruleStatusItems.map((item) => `${item.state === "fulfilled" ? "Fulfilled" : "Not fulfilled"}: ${item.label}`).join("\n")
    : undefined;
  const showActionToolbar = Boolean(nodeData.showActionToolbar);
  const isReadOnly = Boolean(nodeData.isReadOnly);
  const suppressActionToolbar = Boolean(nodeData.suppressActionToolbar);
  const elementStyle = pickElementStyle(nodeData);
  const description = nodeData.description?.trim();
  const hasVisibleDescription =
    showsDescription(elementStyle, nodeData.showDescription !== false) && Boolean(description);
  // Resized by hand: the text has to fit the box. Otherwise the card grows,
  // up to a few lines; in both cases text that is still too long gets smaller, then cut.
  const fixedSize = Boolean(nodeData.hasFixedSize);
  const labelRef = useRef<HTMLDivElement>(null);
  // Renaming on the card (F2): the name becomes a text field until Enter, Escape or a click elsewhere.
  const renameRequested = useDiagramStore((state) => state.renamingNodeId === id);
  const setRenamingNodeId = useDiagramStore((state) => state.setRenamingNodeId);
  const renameNode = useDiagramStore((state) => state.renameNode);
  const isRenaming = renameRequested && !isReadOnly;
  const renameInputRef = useRef<HTMLInputElement>(null);
  // Set by Enter and Escape, so the blur that follows them does not apply the text a second time (or at all).
  const renameSettled = useRef(false);
  useEffect(() => {
    // Types from a referenced metamodel are renamed in their own project.
    if (renameRequested && isReadOnly) setRenamingNodeId(null);
  }, [isReadOnly, renameRequested, setRenamingNodeId]);
  useEffect(() => {
    if (!isRenaming) return;
    renameSettled.current = false;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [isRenaming]);
  const cardRef = useRef<HTMLDivElement>(null);
  // The edit/duplicate/delete bar sits above the element, unless that would put
  // it under the canvas toolbar at the top: then it goes below.
  const [actionBarBelow, setActionBarBelow] = useState(false);
  const actionBarVisible = Boolean(nodeData.showActionToolbar) && !nodeData.suppressActionToolbar;
  useLayoutEffect(() => {
    if (!actionBarVisible || !cardRef.current) return;
    const canvas = cardRef.current.closest(".react-flow")?.getBoundingClientRect();
    if (!canvas) return;
    setActionBarBelow(cardRef.current.getBoundingClientRect().top - canvas.top < ACTION_BAR_CLEARANCE);
  }, [actionBarVisible, nodeData.label]);
  const descriptionRef = useRef<HTMLDivElement>(null);
  const labelMax = hasVisibleDescription ? 14 : 18;
  useFitText(labelRef, `${nodeData.label}|${fixedSize}|${hasVisibleDescription}`, { maxSize: labelMax, minSize: 11, lineHeight: 1.25 });
  useFitText(descriptionRef, `${description}|${fixedSize}`, { maxSize: 12, minSize: 9, lineHeight: 1.35 }, hasVisibleDescription);

  const handleAction = (
    event: React.MouseEvent<HTMLButtonElement>,
    action: "edit" | "copy" | "delete",
  ) => {
    event.preventDefault();
    event.stopPropagation();
    dispatchDiagramEvent("diagram-node-action-request", {
      nodeId: id,
      action,
    });
  };

  // One handle per side. Connections can start and end at any of them
  // (ReactFlow runs in loose connection mode), so the direction of a
  // relationship comes from where the user starts dragging.
  const renderHandle = (position: Position) => (
    <Handle
      type="source"
      position={position}
      id={position}
      className="flow-side-handle !w-4 !h-4 !bg-background !border-2 !rounded-full"
      style={{ borderColor: accentColor }}
      title="Drag to connect"
    />
  );

  return (
    <>
      <NodeResizer
        minWidth={180}
        minHeight={110}
        isVisible={selected}
        lineStyle={{ borderColor: accentColor }}
        handleClassName="h-3 w-3 bg-white border-2 rounded"
        handleStyle={{ borderColor: accentColor }}
      />

      <div
        className={`
          ${config.containerClassName}
          min-h-[110px] flex flex-col
          ${fixedSize ? "" : "max-w-[300px]"}
          ${selected ? config.selectedClassName : alwaysShowAccent ? "" : "border-border"}
          ${isDraft ? "border-dashed opacity-80" : ""}
          ${isFlowActive ? "ring-2 ring-emerald-400/70 shadow-[0_0_0_4px_rgba(16,185,129,0.15)]" : ""}
        `}
        ref={cardRef}
        data-testid="element-card"
        data-fixed-size={fixedSize ? "true" : "false"}
        style={{
          borderWidth: appearance.borderWidth,
          borderStyle: isDraft ? "dashed" : appearance.borderStyle,
          borderRadius: appearance.borderRadius,
          backgroundColor: appearance.backgroundColor,
          ...(appearance.borderRadius > 100 ? { paddingLeft: 28, paddingRight: 28 } : {}),
          borderColor: selected
            ? accentColor
            : alwaysShowAccent
              ? idleAccentBorderColor
              : undefined,
          boxShadow: selected
            ? selectedAccentShadow
            : alwaysShowAccent
              ? idleAccentShadow
              : undefined,
        }}
        onMouseEnter={(e) => {
          if (selected) return;
          e.currentTarget.style.borderColor = hoverAccentBorderColor;
          e.currentTarget.style.boxShadow = hoverAccentShadow;
        }}
        onMouseLeave={(e) => {
          if (selected) return;
          e.currentTarget.style.borderColor = idleAccentBorderColor ?? "";
          e.currentTarget.style.boxShadow = idleAccentShadow ?? "";
        }}
      >
        {/* Header */}
        <div className={`flex items-center justify-between gap-3 mb-2 pb-2 border-b ${onSolid ? "border-white/25" : "border-border/50"}`}>
          <div
            className="p-1.5 rounded"
            style={{ backgroundColor: iconBg, color: onSolid ? "#ffffff" : accentColor }}
          >
            <IconComponent className="w-4 h-4" />
          </div>

          {appearance.showTypeLabel ? (
            <div
              className={`text-xs font-mono uppercase tracking-wider truncate max-w-[100px] ${onSolid ? "text-white/80" : "text-muted-foreground"}`}
              title={typeLabel}
              data-testid="element-type-label"
            >
              {typeLabel}
            </div>
          ) : null}
        </div>

        {showActionToolbar && !suppressActionToolbar && (
          <div
            className={`absolute right-[-3.75rem] ${actionBarBelow ? "bottom-0 translate-y-[calc(100%+8px)]" : "top-0 -translate-y-[calc(100%+8px)]"}`}
            data-testid="element-action-bar"
            data-placement={actionBarBelow ? "below" : "above"}
          >
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white/96 p-1 shadow-lg backdrop-blur">
                  <button
                    type="button"
                    className={`
                      inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-slate-700 transition-colors
                      ${isReadOnly ? "cursor-not-allowed opacity-40" : "hover:bg-slate-100"}
                    `}
                    title={isReadOnly ? "Types from a referenced metamodel are read-only" : "Edit"}
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      if (isReadOnly) return;
                      handleAction(event, "edit");
                    }}
                    disabled={isReadOnly}
                  >
                    <PencilIcon className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-slate-700 transition-colors hover:bg-slate-100"
                    title="Duplicate"
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => handleAction(event, "copy")}
                  >
                    <CopyIcon className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    className={`
                      inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-rose-600 transition-colors
                      ${isReadOnly ? "cursor-not-allowed opacity-40" : "hover:bg-rose-50"}
                    `}
                    title={isReadOnly ? "Types from a referenced metamodel cannot be deleted here" : "Delete"}
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      if (isReadOnly) return;
                      handleAction(event, "delete");
                    }}
                    disabled={isReadOnly}
                  >
                    <Trash2Icon className="h-3.5 w-3.5" />
                  </button>
            </div>
          </div>
        )}

        {modelRuleTags.length > 0 ? (
          <div className="mb-2 flex flex-wrap gap-1">
            {modelRuleTags.map((tag, index) => (
              <span
                key={`${tag.ruleName}:${tag.label}:${index}`}
                className="inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                style={{
                  borderColor: `${tag.color || "#6366f1"}70`,
                  backgroundColor: `${tag.color || "#6366f1"}16`,
                  color: tag.color || "#6366f1",
                }}
                title={`Derived by ${tag.origin === "meta" ? "meta rule" : tag.origin === "instance" ? "instance rule" : "model rule"}: ${tag.ruleName}`}
              >
                {tag.label}
              </span>
            ))}
          </div>
        ) : null}

        {ruleStatusItems.length > 0 ? (
          <div className="mb-2 flex items-center justify-between gap-2">
            <div
              className="inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-semibold uppercase tracking-wide"
              style={{
                borderColor: hasMixedRuleStates
                  ? "rgba(217, 119, 6, 0.45)"
                  : unfulfilledCount > 0
                    ? "rgba(185, 28, 28, 0.45)"
                    : "rgba(21, 128, 61, 0.45)",
                backgroundColor: hasMixedRuleStates
                  ? "rgba(217, 119, 6, 0.12)"
                  : unfulfilledCount > 0
                    ? "rgba(185, 28, 28, 0.12)"
                    : "rgba(21, 128, 61, 0.12)",
                color: hasMixedRuleStates
                  ? "#b45309"
                  : unfulfilledCount > 0
                    ? "#b91c1c"
                    : "#15803d",
              }}
              title={statusSummary}
            >
              {hasMixedRuleStates ? (
                <BadgeAlertIcon className="h-3.5 w-3.5" />
              ) : unfulfilledCount > 0 ? (
                <AlertTriangleIcon className="h-3.5 w-3.5" />
              ) : (
                <BadgeCheckIcon className="h-3.5 w-3.5" />
              )}
              <span>{fulfilledCount}/{ruleStatusItems.length}</span>
            </div>
            {ruleStateLabel ? (
              <span className="truncate text-[10px] uppercase tracking-wide text-muted-foreground">
                {ruleStateLabel}
              </span>
            ) : null}
          </div>
        ) : null}

        <div
          className={`flex min-h-0 flex-1 flex-col ${hasVisibleDescription ? "" : "justify-center min-h-[42px]"}`}
        >
          {isRenaming ? (
            <input
              ref={renameInputRef}
              defaultValue={nodeData.label}
              aria-label="Element name"
              data-testid="input-rename-element"
              // nodrag/nopan: selecting text must not move the element or the canvas.
              className="nodrag nopan w-full min-w-0 rounded border border-primary bg-background px-1 py-0.5 text-sm font-semibold text-foreground outline-none ring-2 ring-primary/30"
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter") {
                  renameSettled.current = true;
                  renameNode(id, event.currentTarget.value);
                  setRenamingNodeId(null);
                } else if (event.key === "Escape") {
                  renameSettled.current = true;
                  setRenamingNodeId(null);
                }
              }}
              onBlur={(event) => {
                if (!renameSettled.current) {
                  renameNode(id, event.currentTarget.value);
                  setRenamingNodeId(null);
                }
              }}
              onDoubleClick={(event) => event.stopPropagation()}
            />
          ) : (
            <div
              ref={labelRef}
              className={`shrink-0 overflow-hidden break-words font-semibold ${onSolid ? "text-white" : "text-foreground"}`}
              style={{
                maxHeight: fixedSize && !hasVisibleDescription
                  ? "100%"
                  // With a description, the name gets at most two lines so the description keeps room.
                  : `${(hasVisibleDescription ? 2 : 3) * labelMax * 1.25}px`,
              }}
              title={selected && !isReadOnly ? `${nodeData.label} (F2 to rename)` : nodeData.label}
              data-testid="element-label"
            >
              {nodeData.label}
            </div>
          )}
          {hasVisibleDescription ? (
            <div
              ref={descriptionRef}
              className={`mt-1 overflow-hidden whitespace-pre-line break-words ${fixedSize ? "min-h-0 flex-1" : ""} ${onSolid ? "text-white/80" : "text-muted-foreground"}`}
              style={fixedSize ? undefined : { maxHeight: `${8 * 12 * 1.35}px` }}
              title={description}
              data-testid="element-description"
            >
              {description}
            </div>
          ) : null}
        </div>

        {nodeData.slot && (
          <div className="pointer-events-none absolute left-0 top-0 -translate-x-1 -translate-y-[calc(100%+4px)]">
            <span
              className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-700 shadow-sm"
              title="Slot: an existing element can take this element's place when the pattern is inserted"
              data-testid="element-slot-badge"
            >
              Slot{nodeData.slot.label ? `: ${nodeData.slot.label}` : ""}
            </span>
          </div>
        )}
        {!nodeData.slot && (nodeData.feature || nodeData.presence || nodeData.repeat?.trim()) && (
          <div className="pointer-events-none absolute left-0 top-0 -translate-x-1 -translate-y-[calc(100%+4px)] flex gap-1">
            {(nodeData.feature || nodeData.presence) && (
              <span
                className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-amber-800 shadow-sm"
                title={nodeData.feature ? "Option of the pattern: chosen on insert, never copied" : "Copied only with these options"}
                data-testid={nodeData.feature ? "element-option-badge" : "element-presence-badge"}
              >
                {nodeData.feature ? `OPTION · ${nodeData.feature.link ?? "optional"}` : `if ${nodeData.presence}`}
              </span>
            )}
            {!nodeData.feature && nodeData.repeat?.trim() && (
              <span
                className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-amber-800 shadow-sm"
                title="Copied this many times on insert, depending on the chosen options"
                data-testid="element-repeat-badge"
              >
                {`× ${nodeData.repeat.trim()}`}
              </span>
            )}
          </div>
        )}
        {!nodeData.slot && !nodeData.feature && !nodeData.presence && !nodeData.repeat?.trim() && nodeData.shared === true && (
          <div className="pointer-events-none absolute left-0 top-0 -translate-x-1 -translate-y-[calc(100%+4px)]">
            <span
              className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-700 shadow-sm"
              title="Shared: one element per model, linked from every insert of the pattern"
              data-testid="element-shared-badge"
            >
              Shared
            </span>
          </div>
        )}
        {hiddenRelationshipCount > 0 && (
          <button
            type="button"
            className="nodrag absolute bottom-0 right-0 translate-x-1 translate-y-[calc(100%+4px)] rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800 shadow-sm hover:bg-violet-500/25"
            title={`${hiddenRelationshipCount} relationship${hiddenRelationshipCount === 1 ? "" : "s"} to elements here, shown in other diagrams. Click to show ${hiddenRelationshipCount === 1 ? "it" : "them"} here too.`}
            data-testid="element-hidden-relationships"
            onClick={(event) => {
              event.stopPropagation();
              hiddenRelationships?.show(id);
            }}
          >
            +{hiddenRelationshipCount} hidden
          </button>
        )}
        {(isFlowStart || isFlowEnd) && (
          <div className="absolute left-0 top-0 -translate-y-[calc(100%+4px)] -translate-x-1 flex flex-col items-start gap-1 pointer-events-none">
            {isFlowStart && (
              <span className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide rounded bg-emerald-500/20 text-emerald-700 shadow-sm">
                Start
              </span>
            )}
            {isFlowEnd && (
              <span className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide rounded bg-rose-500/20 text-rose-700 shadow-sm">
                End
              </span>
            )}
          </div>
        )}
        {flowTicks.length > 0 && (
          <div className="absolute right-0 top-0 -translate-y-[calc(100%+4px)] translate-x-1 flex flex-col items-end gap-1 pointer-events-none">
            <span
              className="px-1.5 py-0.5 text-[10px] font-semibold tracking-wide rounded bg-slate-900 text-slate-100 shadow-sm"
              data-testid="element-flow-time"
              title="When this element started in the flow run"
            >
              t = {flowTicks.join(", ")}
            </span>
          </div>
        )}

        {/* Handles */}
        {renderHandle(Position.Top)}
        {renderHandle(Position.Right)}
        {renderHandle(Position.Bottom)}
        {renderHandle(Position.Left)}
      </div>
    </>
  );
};

export default BasePartNode;
