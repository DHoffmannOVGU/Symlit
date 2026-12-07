import type { EdgeProps } from "@xyflow/react";
import { BaseCustomEdge } from "./BaseCustomEdge";

/** Same as: shown as "same as" until someone gives it a label of its own. */
const EQUIVALENCE_CONFIG = { toolbarIconName: "Equal", fallbackLabel: "same as" } as const;

export const EquivalenceEdge = (props: EdgeProps) => (
  <BaseCustomEdge {...props} config={EQUIVALENCE_CONFIG} />
);
