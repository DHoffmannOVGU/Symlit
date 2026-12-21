import { ELEMENT_KINDS, ELEMENT_KIND_COLORS, elementKindStyle } from "@/components/flow/nodes/element-kinds";
import {
  magicNodeTypeCatalog,
  magicNodeTypeNamed,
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
  const named = magicNodeTypeNamed(dataType);
  const kind = ELEMENT_KINDS.find((entry) => entry.id !== "partdef" && (entry.id === nodeType || entry.id === named));
  return kindStyle(kind?.id ?? "partdef");
};

export const METAMODEL_NODE_TYPE_ITEMS = magicNodeTypeCatalog.map((item) => ({
  type: item.id,
  label: item.label,
  description: item.description,
  iconName: item.iconName,
  color: ELEMENT_KIND_COLORS[item.id],
}));
