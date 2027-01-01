import { DEFAULT_ELEMENT_STYLE, type ElementStyle } from "@shared/element-style";
import { elementTint } from "./element-colors";

/** CSS for an element card with the given style. */
export function elementCardAppearance(style: ElementStyle, accentColor: string) {
  const borderWidth = style.borderWidth ?? DEFAULT_ELEMENT_STYLE.borderWidth;
  const borderStyle = style.borderStyle ?? DEFAULT_ELEMENT_STYLE.borderStyle;
  const shape = style.shape ?? DEFAULT_ELEMENT_STYLE.shape;
  const fill = style.fill ?? DEFAULT_ELEMENT_STYLE.fill;
  /** The element is drawn as its icon, without a card: where its name goes. */
  const symbol = shape === "symbol" ? ("name-below" as const) : shape === "symbol-under-name" ? ("name-above" as const) : undefined;
  const solid = fill === "solid" && !symbol;
  return {
    symbol,
    borderWidth,
    borderStyle,
    borderRadius: shape === "square" ? 4 : shape === "pill" ? 9999 : 12,
    backgroundColor: solid ? accentColor : fill === "tint" && !symbol ? elementTint(accentColor) : undefined,
    /** Text on a solid fill is near-black or white (onSolidText); everything else uses the theme colours. */
    onSolid: solid,
    showTypeLabel: style.showTypeLabel ?? DEFAULT_ELEMENT_STYLE.showTypeLabel,
  };
}
