import { getEdgeSemanticDefaults } from "./edge-utils";
import type { CustomEdgeData } from "../types";

/*
 * How a relationship's line looks (#565). Its colour and thickness can be
 * chosen; dashes and arrow heads follow from the kind of relationship, and its
 * course from the layout. A model's line without a look of its own follows the
 * metamodel relationship it is made from. That is worked out for display and
 * never stored in the model.
 */

export type LineLook = Pick<CustomEdgeData, "strokeColor" | "strokeWidth">;

export const DEFAULT_LINE_WIDTH = 2;

/**
 * Until #565 the panel stored this grey, with a thickness of 2, on every Apply
 * without being asked (#519): it says that nobody chose a colour.
 */
const UNCHOSEN_COLOR = "#94a3b8";

/** The colour and thickness somebody chose for this line; without the ones nobody did. */
export function ownLineLook(data: Record<string, unknown> | null | undefined): LineLook {
  const color = typeof data?.strokeColor === "string" ? data.strokeColor.trim() : "";
  const width = typeof data?.strokeWidth === "number" ? data.strokeWidth : undefined;
  const unchosen = color.toLowerCase() === UNCHOSEN_COLOR;
  return {
    ...(color && !unchosen ? { strokeColor: color } : {}),
    ...(width !== undefined && !(unchosen && width === DEFAULT_LINE_WIDTH) ? { strokeWidth: width } : {}),
  };
}

/** A line's data as it is drawn: its own look, else the one of its metamodel relationship. The same object when that changes nothing. */
export function withDrawnLook(data: CustomEdgeData, inherited?: LineLook): CustomEdgeData {
  const own = ownLineLook(data);
  const strokeColor = own.strokeColor ?? inherited?.strokeColor;
  const strokeWidth = own.strokeWidth ?? inherited?.strokeWidth;
  if (strokeColor === data.strokeColor && strokeWidth === data.strokeWidth) return data;
  return { ...data, strokeColor, strokeWidth };
}

/** What a line holds that its panel no longer offers: in words, and the change that takes it away. */
export function retiredSettings(data: CustomEdgeData | undefined, isModel: boolean): { names: string[]; without: Partial<CustomEdgeData> } {
  const names: string[] = [];
  const without: Partial<CustomEdgeData> = {};
  if (!data) return { names, without };
  const usual = getEdgeSemanticDefaults(data.edgeType);
  if (isModel && data.multiplicity) {
    names.push(`multiplicity ${data.multiplicity}`);
    without.multiplicity = undefined;
  }
  if (isModel && data.variability) {
    names.push(data.variability);
    without.variability = undefined;
  }
  if (data.lineStyle && data.lineStyle !== usual.lineStyle) {
    names.push(`${data.lineStyle} line`);
    without.lineStyle = undefined;
  }
  if ((data.sourceArrow ?? "none") !== "none" || (data.targetArrow && data.targetArrow !== usual.targetArrow)) {
    names.push("other arrow heads");
    without.sourceArrow = undefined;
    without.targetArrow = undefined;
  }
  if (data.animated) {
    names.push("animated");
    without.animated = undefined;
  }
  if (data.pathType === "default") {
    names.push("curved");
    without.pathType = undefined;
  }
  return { names, without };
}
