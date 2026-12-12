import React, { memo } from "react";
import { type NodeProps } from "@xyflow/react";
import BasePartNode, { type BasePartNodeConfig } from "./BasePartNode";

export const MEASUREDEF_DEFAULT_ACCENT_COLOR = "#ea580c";

const config: BasePartNodeConfig = {
  defaultTypeLabel: "Measure",
  defaultAccentColor: MEASUREDEF_DEFAULT_ACCENT_COLOR,
  defaultIconBg: "rgba(234, 88, 12, 0.12)",
  hoverBorderClass: "group-hover:!border-orange-600",
  containerClassName: `
    px-4 py-3 shadow-xl rounded-xl bg-card border-2 transition-all duration-200 h-full w-full min-w-[180px] group
  `,
  selectedClassName: "shadow-lg translate-y-[-2px]",
};

const MeasureDefNode = (props: NodeProps) => {
  const data = (props.data || {}) as Record<string, unknown>;
  return (
    <BasePartNode
      {...props}
      data={{ ...data, icon: data.icon ?? "Gauge" }}
      config={config}
    />
  );
};

export default memo(MeasureDefNode);
