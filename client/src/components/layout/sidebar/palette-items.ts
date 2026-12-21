import type { FlowNode, Project, View } from "@shared/schema";
import type { FlowQuery, NodeMeta } from "../sidebar-parts/types";
import { getDefaultNodeStyle } from "./SidebarConstants";

/** How an element is shown in the sidebar: its name, its type's name, icon and colour. */
export function getNodeMeta(node: FlowNode): NodeMeta {
  const data = node.data as {
    label?: string;
    type?: string;
    icon?: string;
    color?: string;
  } | null;
  const label = typeof data?.label === "string" ? data.label.trim() : "";
  const typeLabel = typeof data?.type === "string" ? data.type.trim() : "";
  const defaults = getDefaultNodeStyle(node.type, typeLabel);
  const iconName = typeof data?.icon === "string" && data.icon.trim() ? data.icon : defaults.iconName;
  const color = typeof data?.color === "string" && data.color.trim() ? data.color : defaults.color;
  return { label: label || node.id, typeLabel, iconName, color };
}

/** One id per element across projects: a referenced metamodel's element is prefixed with its project. */
export function getCanonicalTypeId(node: FlowNode): string {
  const ownerProjectId = typeof node.projectId === "number" ? node.projectId : undefined;
  return ownerProjectId ? `mm:${ownerProjectId}:${node.id}` : node.id;
}

/**
 * The elements of the given diagrams, once each (an element can appear in
 * several diagrams; the first diagram that shows it is kept, and
 * `duplicateCount` says in how many it appears), sorted by name.
 */
export function uniquePaletteItems(
  entries: { project: Project; view: View }[],
  flowByViewId: Map<number, Pick<FlowQuery, "data"> | undefined>,
  keep: (node: FlowNode) => boolean = () => true,
) {
  const byTypeId = new Map<
    string,
    { project: Project; view: View; node: FlowNode; meta: NodeMeta; duplicateCount: number }
  >();
  for (const { project, view } of entries) {
    for (const node of (flowByViewId.get(view.id)?.data?.nodes ?? []) as FlowNode[]) {
      if (!keep(node)) continue;
      const typeId = getCanonicalTypeId(node);
      const existing = byTypeId.get(typeId);
      if (existing) existing.duplicateCount += 1;
      else byTypeId.set(typeId, { project, view, node, meta: getNodeMeta(node), duplicateCount: 1 });
    }
  }
  return Array.from(byTypeId.values()).sort((a, b) => a.meta.label.localeCompare(b.meta.label));
}
