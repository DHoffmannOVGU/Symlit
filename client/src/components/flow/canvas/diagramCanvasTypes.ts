import type { Node } from "@xyflow/react";
import type { MagicNodeType } from "@shared/metamodel-setup";

export const METAMODEL_NODE_DRAG_MIME = "application/x-mbse-metamodel-node";
export const DRAG_PREVIEW_NODE_ID = "__drag-preview__";
export const DRAG_PREVIEW_WIDTH = 180;
export const DRAG_PREVIEW_HEIGHT = 110;

export type SidebarNodeInsertMode = "insert-reference" | "create-instance-node";

export type SidebarNodeTransfer = {
  nodeId: string;
  typeId?: string;
  viewId: number;
  mode?: SidebarNodeInsertMode;
  position?: { x: number; y: number };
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

export type DiagramSaveRequestDetail = {
  viewId: number;
};

export type DiagramDirtyStateDetail = {
  viewId: number;
  isDirty: boolean;
  /** Rules written in the rules panel that are not saved: they do not change the diagram, but leaving it loses them. */
  unsavedRules: boolean;
};

export type DiagramSaveStateDetail = {
  viewId: number;
  isSaving: boolean;
  /** The last save did not go through: the changes are only in this tab. */
  saveFailed: boolean;
};

export type DiagramModelNodeCreatedDetail = {
  viewId: number;
  nodeId: string;
  /** Set when the element is an instance of a referenced metamodel type. */
  typeId?: string;
};

export type DiagramModelEdgeCreatedDetail = {
  viewId: number;
  edgeId: string;
};

export type DiagramNodeActionRequestDetail = {
  nodeId: string;
  action: "edit" | "copy" | "delete";
};

export type DiagramEdgeActionRequestDetail = {
  edgeId: string;
  action: "edit" | "delete" | "toggle-type" | "reverse-direction";
};

export type DragPreviewState = {
  nodeType: SidebarCreateMetamodelNodeDetail["nodeType"];
  position: { x: number; y: number };
  typeLabel?: string;
  icon?: string;
  color?: string;
};

export type CopiedNodeSnapshot = {
  id: string;
  type?: Node["type"];
  position: Node["position"];
  data: Record<string, unknown>;
  className?: Node["className"];
  style?: Node["style"];
  width?: Node["width"];
  height?: Node["height"];
  parentId?: Node["parentId"];
  unfolded?: boolean;
};
