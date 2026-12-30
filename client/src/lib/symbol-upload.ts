import { drawingCost, MAX_DRAWING_COST } from "./svg-cost";
import { MAX_PNG_LENGTH, MAX_SVG_LENGTH, PNG_SYMBOL_SIZE, type ProjectSymbol } from "@shared/symbols";

/*
 * Turns a file the user picked into a symbol. An SVG is kept as SVG (tidied,
 * and checked for whether it has a single colour); every other image, and an
 * SVG too large to keep, is scaled down to a small PNG.
 */

export class SymbolUploadError extends Error {}

const NO_COLOUR = new Set(["", "none", "transparent", "currentcolor", "inherit"]);
const PAINT_ATTRIBUTES = ["fill", "stroke", "stop-color", "color"];
const BLACK = new Set(["black", "#000", "#000000", "rgb(0,0,0)"]);
/** Shapes that are filled black when neither they nor anything around them names a fill. */
const FILLED_SHAPES = new Set(["path", "rect", "circle", "ellipse", "polygon", "polyline", "text"]);

const namesFill = (element: Element) =>
  element.hasAttribute("fill") || Boolean((element as SVGElement).style?.getPropertyValue("fill"));

function filledByDefault(element: Element): boolean {
  if (!FILLED_SHAPES.has(element.localName)) return false;
  for (let at: Element | null = element; at; at = at.parentElement) if (namesFill(at)) return false;
  return true;
}

/** A new symbol id: random, so symbols of different projects do not clash. */
export function newSymbolId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (byte) => (byte % 36).toString(36)).join("");
}

const nameFromFile = (file: File) =>
  file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim().slice(0, 60) || "Symbol";

/**
 * Whether the drawing uses one colour at most, so that showing it in the
 * element's colour loses nothing. Anything that cannot be told (style
 * sheets, gradients, embedded pictures) counts as several colours.
 */
function hasSingleColour(root: Element): boolean {
  if (root.querySelector("style, image, linearGradient, radialGradient, pattern")) return false;
  const colours = new Set<string>();
  const note = (value: string | null | undefined) => {
    const colour = (value ?? "").replace(/\s+/g, "").toLowerCase();
    if (!NO_COLOUR.has(colour)) colours.add(BLACK.has(colour) ? "black" : colour);
  };
  for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
    // These say where something is drawn, not in which colour.
    if (element.closest("clipPath, mask")) continue;
    if (filledByDefault(element)) note("black");
    for (const attribute of PAINT_ATTRIBUTES) note(element.getAttribute(attribute));
    const style = (element as SVGElement).style;
    if (style) for (const attribute of PAINT_ATTRIBUTES) note(style.getPropertyValue(attribute));
  }
  return colours.size <= 1;
}

/** The SVG as Symlit keeps it, or null when it is not a usable SVG. */
function tidySvg(source: string): { svg: string; singleColour: boolean } | null {
  const document = new DOMParser().parseFromString(source, "image/svg+xml");
  const root = document.documentElement;
  if (!root || root.nodeName.toLowerCase() !== "svg" || document.querySelector("parsererror")) return null;
  if (drawingCost(document) > MAX_DRAWING_COST) {
    throw new SymbolUploadError("The SVG repeats its parts too many times to be drawn as a symbol.");
  }
  // Symbols are only ever drawn as images, where scripts do not run; they are removed all the same.
  root.querySelectorAll("script, foreignObject").forEach((element) => element.remove());
  for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
    for (const attribute of Array.from(element.attributes)) {
      if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name);
    }
  }
  // Without a viewBox the drawing would be cut off instead of scaled.
  if (!root.getAttribute("viewBox")) {
    const width = parseFloat(root.getAttribute("width") ?? "");
    const height = parseFloat(root.getAttribute("height") ?? "");
    if (width > 0 && height > 0) root.setAttribute("viewBox", `0 0 ${width} ${height}`);
  }
  if (!root.getAttribute("xmlns")) root.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  return { svg: new XMLSerializer().serializeToString(root), singleColour: hasSingleColour(root) };
}

/**
 * The image scaled to fit the symbol size, as base64 PNG. A small picture is
 * not made larger; a drawing is (`isDrawing`), as it has no size of its own.
 */
async function toSmallPng(source: Blob, isDrawing = false): Promise<string> {
  const url = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const width = image.naturalWidth || PNG_SYMBOL_SIZE;
    const height = image.naturalHeight || PNG_SYMBOL_SIZE;
    const fit = PNG_SYMBOL_SIZE / Math.max(width, height);
    const scale = isDrawing ? fit : Math.min(1, fit);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new SymbolUploadError("This browser cannot scale the image.");
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
  } catch (error) {
    if (error instanceof SymbolUploadError) throw error;
    throw new SymbolUploadError("The file is not an image Symlit can read. Use an SVG or PNG.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function symbolFromFile(file: File): Promise<ProjectSymbol> {
  const base = { id: newSymbolId(), name: nameFromFile(file) };
  const isSvg = file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
  if (isSvg) {
    const tidy = tidySvg(await file.text());
    if (!tidy) throw new SymbolUploadError("The file is not a valid SVG.");
    if (tidy.svg.length <= MAX_SVG_LENGTH) {
      return { ...base, kind: "svg", data: tidy.svg, followColour: tidy.singleColour };
    }
    // Too detailed to keep as a drawing: keep a small picture of it instead.
    const png = await toSmallPng(new Blob([tidy.svg], { type: "image/svg+xml" }), true);
    return { ...base, kind: "png", data: png, followColour: tidy.singleColour };
  }
  const png = await toSmallPng(file);
  if (png.length > MAX_PNG_LENGTH) throw new SymbolUploadError("The image is too detailed to use as a symbol.");
  return { ...base, kind: "png", data: png, followColour: false };
}
