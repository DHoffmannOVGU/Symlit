import { isNeedKindLabel } from "@shared/metamodel-setup";
import { ELEMENT_KINDS, ELEMENT_KIND_COLORS, elementKindStyle } from "@/components/flow/nodes/element-kinds";
import {
  magicNodeTypeCatalog,
  type MagicNodeType,
} from "@shared/metamodel-setup";

export const METAMODEL_NODE_DRAG_MIME = "application/x-mbse-metamodel-node";
export const BASE_METAMODEL_ID = "__base_metamodel__";

export const BASE_INSTANCE_TYPE_ITEMS = ELEMENT_KINDS.map((kind) => ({
  id: kind.builtInTypeId,
  label: kind.label,
  description: kind.builtInDescription,
  iconName: kind.iconName,
  color: kind.color,
}));

export type SidebarNodeInsertMode =
  | "insert-reference"
  | "create-instance-node";

export type SidebarNodeTransfer = {
  nodeId: string;
  typeId?: string;
  viewId: number;
  mode: SidebarNodeInsertMode;
  typeLabel?: string;
  icon?: string;
  color?: string;
};

export type SidebarCreateMetamodelNodeDetail = {
  viewId: number;
  nodeType: MagicNodeType;
  parentTypeId?: string;
  typeLabel?: string;
  icon?: string;
  color?: string;
};

export type SidebarCreateMetamodelNodeDragPayload =
  SidebarCreateMetamodelNodeDetail;

const kindStyle = (kind: MagicNodeType) => {
  const { icon, color } = elementKindStyle(kind);
  return { iconName: icon, color };
};

/** Icon and colour of an element kind, also recognised by its type's name. */
export const getDefaultNodeStyle = (
  nodeType?: string,
  dataType?: string,
): { iconName: string; color: string } => {
  if (nodeType === "actiondef" || dataType === "Behavior" || dataType === "Action") return kindStyle("actiondef");
  if (nodeType === "concerndef" || dataType === "Concern") return kindStyle("concerndef");
  if (nodeType === "agentdef" || dataType === "Performer" || dataType === "Agent") return kindStyle("agentdef");
  if (nodeType === "requirementdef" || isNeedKindLabel(dataType)) return kindStyle("requirementdef");
  if (nodeType === "eventdef" || dataType === "Event") return kindStyle("eventdef");
  if (nodeType === "capabilitydef" || dataType === "Capability") return kindStyle("capabilitydef");
  if (nodeType === "measuredef" || dataType === "Measure") return kindStyle("measuredef");
  return kindStyle("partdef");
};

export const METAMODEL_NODE_TYPE_ITEMS = magicNodeTypeCatalog.map((item) => ({
  type: item.id,
  label: item.label,
  description: item.description,
  iconName: item.iconName,
  color: ELEMENT_KIND_COLORS[item.id],
}));
