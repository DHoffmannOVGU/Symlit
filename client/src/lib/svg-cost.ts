import type { ProjectSymbol } from "@shared/symbols";

/*
 * How many shapes an SVG comes to, counting those it repeats (`<use>`, masks, clip paths).
 * Symbols are small pictures, so one with a very large number is not drawn.
 */

/** Shapes an SVG may come to, everything it repeats included. A drawing of 20 kB has a few hundred. */
export const MAX_DRAWING_COST = 20_000;

/** An SVG whose cost cannot be told counts as too expensive. */
const UNKNOWN = Infinity;

/** The ids named in a text, as `#id` or `url(#id)`: every one that exists in the drawing. */
function namedIn(text: string, targets: ReadonlyMap<string, Element>): Element[] {
  const named: Element[] = [];
  for (const [, id] of Array.from(text.matchAll(/#([^\s"'();,]+)/g))) {
    let target = targets.get(id);
    try {
      target ??= targets.get(decodeURIComponent(id));
    } catch {
      // Not an encoded id.
    }
    if (target) named.push(target);
  }
  return named;
}

/** Adds what the style sheets of a drawing name to the elements they apply to. False when that cannot be told. */
function readStyles(document: Document, targets: ReadonlyMap<string, Element>, names: Map<Element, Element[]>): boolean {
  const read = (rules: CSSRuleList): boolean =>
    Array.from(rules).every((rule) => {
      const { selectorText, cssRules, style } = rule as CSSStyleRule;
      if (selectorText === undefined) return cssRules ? read(cssRules) : namedIn(rule.cssText, targets).length === 0;
      if (cssRules?.length) return false;
      const named = namedIn(style.cssText, targets);
      if (named.length === 0) return true;
      for (const element of Array.from(document.querySelectorAll(selectorText))) {
        names.set(element, [...(names.get(element) ?? []), ...named]);
      }
      return true;
    });
  return Array.from(document.getElementsByTagNameNS("*", "style")).every((element) => {
    const text = element.textContent ?? "";
    // Names written in these ways are not followed.
    if (/\\|var\(|@import[^;]*data:/i.test(text)) return false;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
    return read(sheet.cssRules);
  });
}

/** How many shapes the drawing comes to, or Infinity when it goes round in a circle or cannot be told. */
export function drawingCost(document: Document): number {
  try {
    if (Array.from(document.childNodes).some((node) => node.nodeName.toLowerCase() === "xml-stylesheet")) return UNKNOWN;
    const elements = Array.from(document.querySelectorAll("*"));
    const targets = new Map<string, Element>();
    for (const element of elements) if (element.id && !targets.has(element.id)) targets.set(element.id, element);
    const names = new Map<Element, Element[]>();
    for (const element of elements) {
      const named: Element[] = [];
      for (const { value } of Array.from(element.attributes)) {
        // A drawing inside the drawing, and names written in ways that are not followed.
        if (/data:image\/svg/i.test(value.replace(/\s+/g, "")) || /\\|var\(/i.test(value)) return UNKNOWN;
        named.push(...namedIn(value, targets));
      }
      if (named.length > 0) names.set(element, named);
    }
    if (!readStyles(document, targets, names)) return UNKNOWN;

    const known = new Map<Element, { cost: number; size: number }>();
    const costOf = (element: Element): { cost: number; size: number } => {
      const before = known.get(element);
      if (before) return before;
      // Until it is known: whoever comes back here goes round in a circle.
      known.set(element, { cost: UNKNOWN, size: 1 });
      let cost = 1;
      let size = 1;
      for (const child of Array.from(element.children)) {
        const part = costOf(child);
        cost += part.cost;
        size += part.size;
      }
      // What an element names may be passed on to everything in it (a line's markers, a fill).
      for (const target of names.get(element) ?? []) cost += costOf(target).cost * size;
      const result = { cost, size };
      known.set(element, result);
      return result;
    };
    return document.documentElement ? costOf(document.documentElement).cost : UNKNOWN;
  } catch {
    return UNKNOWN;
  }
}

const drawn = new Map<string, boolean>();

/** Whether a symbol is simple enough to draw. */
export function canBeDrawn(symbol: Pick<ProjectSymbol, "kind" | "data">): boolean {
  // Without a name or a drawing inside it, an SVG is only as large as its text.
  if (symbol.kind !== "svg" || !/#|&|data:|xml-stylesheet/i.test(symbol.data)) return true;
  let result = drawn.get(symbol.data);
  if (result === undefined) {
    result = drawingCost(new DOMParser().parseFromString(symbol.data, "image/svg+xml")) <= MAX_DRAWING_COST;
    if (drawn.size > 500) drawn.clear();
    drawn.set(symbol.data, result);
  }
  return result;
}
