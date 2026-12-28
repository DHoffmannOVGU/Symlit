/**
 * Element colours that read well in the light and the dark theme.
 *
 * An element keeps the colour its user chose. Icons and small labels are drawn
 * in that colour mixed toward black (light theme) or white (dark theme), and
 * chips and tinted cards use the colour over the card's own colour, so a
 * light green or a dark indigo stays readable on both a white and a dark card.
 * The mix amounts are CSS variables of the theme (index.css), so switching the
 * theme needs no re-render. Colours are any CSS colour (usually #rrggbb).
 */

/** Icon and label colour of an element. */
export function elementInk(color: string): string {
  return `color-mix(in srgb, ${color}, var(--element-ink-toward) var(--element-ink-amount))`;
}

/** Chip and tinted-card fill of an element. */
export function elementTint(color: string): string {
  return `color-mix(in srgb, ${color} var(--element-tint-amount), hsl(var(--node)))`;
}

/** The colour at a given opacity (0–1), for borders and glows. Works for any CSS colour. */
export function withAlpha(color: string, alpha: number): string {
  const percent = Math.round(Math.min(1, Math.max(0, alpha)) * 1000) / 10;
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

function relativeLuminance(hex: string): number | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(hex.trim());
  if (!match) return null;
  const digits = match[1].length === 3 ? match[1].split("").map((d) => d + d).join("") : match[1];
  const [r, g, b] = [0, 2, 4].map((i) => {
    const channel = parseInt(digits.slice(i, i + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** RGB triplet ("r g b") of the text on a solid fill: near-black on light colours, white otherwise. */
export function onSolidText(fill: string): string {
  const luminance = relativeLuminance(fill);
  return luminance !== null && luminance > 0.3 ? "11 17 32" : "255 255 255";
}

/**
 * A stored colour to paint a line with, or undefined: a name, #rrggbb, rgb(...) or
 * hsl(...). Other SVG paints, such as a reference to a pattern, are not used for relationships.
 */
export function linePaint(color: unknown): string | undefined {
  if (typeof color !== "string") return undefined;
  return /^\s*(#[0-9a-f]{3,8}|[a-z]+|(rgb|hsl)a?\([\d\s.,%/a-z+-]*\))\s*$/i.test(color) ? color : undefined;
}
