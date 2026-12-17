import React, { memo } from "react";
import { type NodeProps } from "@xyflow/react";
import BasePartNode, { type BasePartNodeConfig } from "./BasePartNode";
import { ELEMENT_KIND_COLORS } from "./element-kinds";

const config: BasePartNodeConfig = {
  defaultTypeLabel: "Object",
  defaultAccentColor: ELEMENT_KIND_COLORS.partdef,
  defaultIconBg: "rgba(34, 197, 94, 0.12)",
  hoverBorderClass: "group-hover:!border-emerald-500",
  containerClassName: `
    relative px-4 py-3 rounded-xl bg-node border-2 shadow-md group
    transition-all duration-200 h-full w-full min-w-[180px]
  `,
  selectedClassName: "shadow-lg -translate-y-0.5",
};

const PartNode = (props: NodeProps) => {
  return <BasePartNode {...props} config={config} />;
};

export default memo(PartNode);
