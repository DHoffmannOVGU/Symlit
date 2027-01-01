import { nameIsHidden, readLineNotation, type LineNotation } from "@shared/line-notation";
import { getEdgeSemanticDefaults } from "./edge-utils";
import type { CustomEdgeData } from "../types";

/*
 * How a relationship's line looks (#565). Its colour and thickness can be
 * chosen; its course follows from the layout. Dashes, what stands at its ends
 * and whether it carries its name follow from the kind of relationship, or from
 * the notation its metamodel gives it (#680). A model's line without a colour
 * or thickness of its own follows the metamodel relationship it is made from,
 * and always follows its notation. That is worked out for display and never
 * stored in the model.
 */

export type LineLook = Pick<CustomEdgeData, "strokeColor" | "strokeWidth">;

/** What a metamodel relationship hands down to the lines models draw from it. */
export type RelationLook = LineLook & { notation?: LineNotation; /** Its name, where models leave it off the line. */ name?: string };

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

/** The look a metamodel relationship hands down; undefined when it has none of its own. */
export function relationLook(data: Record<string, unknown> | null | undefined): RelationLook | undefined {
  const notation = readLineNotation(data);
  const look: RelationLook = {
    ...ownLineLook(data),
    ...(notation ? { notation } : {}),
    ...(notation?.hideName && typeof data?.label === "string" ? { name: data.label } : {}),
  };
  return Object.keys(look).length > 0 ? look : undefined;
}

/** A line's data as it is drawn: its own look, else the one of its metamodel relationship. The same object when that changes nothing. */
export function withDrawnLook(data: CustomEdgeData, inherited?: RelationLook): CustomEdgeData {
  const own = ownLineLook(data);
  const strokeColor = own.strokeColor ?? inherited?.strokeColor;
  const strokeWidth = own.strokeWidth ?? inherited?.strokeWidth;
  const notation = inherited?.notation;
  if (!notation && strokeColor === data.strokeColor && strokeWidth === data.strokeWidth) return data;
  return {
    ...data,
    strokeColor,
    strokeWidth,
    ...(notation ? { notation } : {}),
    ...(nameIsHidden(notation, inherited?.name, data.label) ? { nameHidden: true } : {}),
  };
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
