/*
 * Draws a diagram onto a canvas for the 3D view: the sheet with the
 * diagram's name, its relationships and its element cards, close to how the
 * editor draws them. The picture becomes the sheet's texture; the top of
 * every element standing on the sheet shows its part of the same picture.
 */
import { createElement, Fragment } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { LucideIcon } from "lucide-react";
import { routePath, type RoutePoint } from "@shared/edge-route";
import { symbolDataUrl, symbolIdOf, type ProjectSymbol } from "@shared/symbols";
import { getBundledIcon } from "@/lib/node-icons";
import { SHEET_TITLE, type SpaceElement, type SpaceRelationship, type SpaceSheet } from "./space-model";

/** How round a sheet's corners are. */
export const SHEET_CORNER = 40;

/** The colours of the picture, read from the app's theme. */
export interface SpacePalette {
  card: string;
  text: string;
  muted: string;
  border: string;
  primary: string;
  /** The tint of a model's sheets and of a metamodel's. */
  model: string;
  metamodel: string;
  dark: boolean;
}

/**
 * A colour of the theme as `rgb(r, g, b)`: the browser works it out, so it
 * does not matter how the theme writes it, and both the canvas and the 3D
 * renderer read the result.
 */
function themeColor(root: Element, name: string, fallback: string): string {
  const probe = document.createElement("span");
  probe.style.display = "none";
  probe.style.color = `hsl(var(${name}))`;
  root.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return /^rgba?\(/.test(color) ? color : fallback;
}

export function readPalette(root: Element): SpacePalette {
  const dark = document.documentElement.classList.contains("dark");
  return {
    card: themeColor(root, "--card", "#ffffff"),
    text: themeColor(root, "--foreground", "#0f172a"),
    muted: themeColor(root, "--muted-foreground", "#64748b"),
    border: themeColor(root, "--border", "#e2e8f0"),
    primary: themeColor(root, "--primary", "#2563eb"),
    model: dark ? "#60a5fa" : "#2563eb",
    metamodel: dark ? "#a78bfa" : "#7c3aed",
    dark,
  };
}

/** `#rrggbb` with an opacity, as a colour the canvas takes. */
const withAlpha = (hex: string, alpha: number) => {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
};

/** Draws an element's icon into a square; resolves names and symbols once per colour. */
export type IconPainter = (ctx: CanvasRenderingContext2D, icon: string, color: string, x: number, y: number, size: number) => void;

const iconKey = (icon: string, color: string) => `${icon}|${color}`;

/** The SVG text of icons in given colours: all of them rendered in one go. */
function iconMarkups(icons: Array<{ key: string; Icon: LucideIcon; color: string }>): string[] {
  if (icons.length === 0) return [];
  const host = document.createElement("div");
  const root = createRoot(host);
  flushSync(() =>
    root.render(createElement(Fragment, null, icons.map(({ key, Icon, color }) => createElement(Icon, { key, color, size: 48, strokeWidth: 2 })))),
  );
  const markups = Array.from(host.children, (child) => child.outerHTML);
  root.unmount();
  return markups;
}

function loadImage(source: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = source;
  });
}

/**
 * Loads the icons the given elements show (bundled icons, any other Lucide
 * icon, the projects' own symbols), each in each colour it is shown in.
 */
export async function prepareIcons(elements: Iterable<SpaceElement>, symbols: ProjectSymbol[]): Promise<IconPainter> {
  // Called from an effect, React may still be at work: the icons are rendered once it is done.
  await Promise.resolve();
  const wanted = new Map<string, { icon: string; color: string }>();
  for (const element of elements) {
    const color = element.fill === "solid" ? "#ffffff" : element.color;
    wanted.set(iconKey(element.icon, color), { icon: element.icon, color });
  }
  const symbolById = new Map(symbols.map((symbol) => [symbol.id, symbol]));
  const needsFullSet = Array.from(wanted.values()).some(({ icon }) => !symbolIdOf(icon) && !getBundledIcon(icon));
  const fullSet = needsFullSet
    ? ((await import("lucide-react").catch(() => null)) as unknown as Record<string, unknown> | null)
    : null;
  const isIcon = (value: unknown): value is LucideIcon => typeof value === "object" && value !== null && "$$typeof" in value;

  const images = new Map<string, CanvasImageSource>();
  const loading: Array<Promise<void>> = [];
  const lucide: Array<{ key: string; Icon: LucideIcon; color: string }> = [];
  for (const [key, { icon, color }] of wanted) {
    const symbolId = symbolIdOf(icon);
    if (!symbolId) {
      const candidate = getBundledIcon(icon) ?? (icon === "Icon" ? undefined : fullSet?.[icon]);
      const Icon = isIcon(candidate) ? candidate : getBundledIcon("Box");
      if (Icon) lucide.push({ key, Icon, color });
      continue;
    }
    const symbol = symbolById.get(symbolId);
    if (!symbol) continue;
    loading.push(
      loadImage(symbolDataUrl(symbol)).then((image) => {
        if (!image) return;
        if (!symbol.followColour) {
          images.set(key, image);
          return;
        }
        // Drawn in the element's colour: the picture is only the shape.
        const tinted = document.createElement("canvas");
        tinted.width = 96;
        tinted.height = 96;
        const context = tinted.getContext("2d");
        if (!context) return;
        context.drawImage(image, 0, 0, 96, 96);
        context.globalCompositeOperation = "source-in";
        context.fillStyle = color;
        context.fillRect(0, 0, 96, 96);
        images.set(key, tinted);
      }),
    );
  }
  iconMarkups(lucide).forEach((markup, index) => {
    loading.push(
      loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`).then((image) => {
        if (image) images.set(lucide[index].key, image);
      }),
    );
  });
  await Promise.all(loading);

  return (ctx, icon, color, x, y, size) => {
    const image = images.get(iconKey(icon, color));
    if (image) ctx.drawImage(image, x, y, size, size);
  };
}

/** The fonts the cards use, loaded before anything is drawn (a canvas does not wait for them). */
export async function prepareFonts(): Promise<void> {
  if (!document.fonts?.load) return;
  await Promise.all(
    ["600 18px Inter", "500 12px Inter", "400 12px Inter", "500 12px 'JetBrains Mono'"].map((font) =>
      document.fonts.load(font).catch(() => undefined),
    ),
  );
}

const SANS = "Inter, system-ui, sans-serif";
const MONO = "'JetBrains Mono', ui-monospace, monospace";

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function fitted(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Breaks a text into lines no wider than `maxWidth`; a single word that is too long is broken too. */
function wrapped(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    while (ctx.measureText(line).width > maxWidth && line.length > 1) {
      let end = line.length - 1;
      while (end > 1 && ctx.measureText(line.slice(0, end)).width > maxWidth) end -= 1;
      lines.push(line.slice(0, end));
      line = line.slice(end);
    }
  }
  if (line) lines.push(line);
  return lines;
}

function paintCard(ctx: CanvasRenderingContext2D, element: SpaceElement, palette: SpacePalette, paintIcon: IconPainter, scale: number) {
  const { x, y, width, height } = element;
  const solid = element.fill === "solid";
  const accent = element.color;
  const radius = Math.min(element.cornerRadius, width / 2, height / 2);

  // The card, with the shadow it casts on the sheet.
  ctx.save();
  ctx.shadowColor = palette.dark ? "rgba(0, 0, 0, 0.55)" : "rgba(15, 23, 42, 0.22)";
  ctx.shadowBlur = 22 * scale;
  ctx.shadowOffsetY = 9 * scale;
  roundedRect(ctx, x, y, width, height, radius);
  ctx.fillStyle = palette.card;
  ctx.fill();
  ctx.restore();
  if (element.fill !== "plain") {
    roundedRect(ctx, x, y, width, height, radius);
    ctx.fillStyle = solid ? accent : withAlpha(accent, 0.1);
    ctx.fill();
  }
  roundedRect(ctx, x + 1, y + 1, width - 2, height - 2, Math.max(0, radius - 1));
  ctx.lineWidth = 2;
  ctx.strokeStyle = withAlpha(accent, solid ? 1 : 0.62);
  if (element.abstract) ctx.setLineDash([7, 5]);
  ctx.stroke();
  ctx.setLineDash([]);

  const pad = radius > 40 ? 28 : 16;
  const inner = width - 2 * pad;

  // Header: the icon, and what the element is.
  roundedRect(ctx, x + pad, y + 12, 28, 28, 4);
  ctx.fillStyle = solid ? "rgba(255, 255, 255, 0.22)" : withAlpha(accent, 0.13);
  ctx.fill();
  paintIcon(ctx, element.icon, solid ? "#ffffff" : accent, x + pad + 6, y + 18, 16);

  ctx.font = `500 11px ${MONO}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  ctx.fillStyle = solid ? "rgba(255, 255, 255, 0.82)" : palette.muted;
  const spaced = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if ("letterSpacing" in spaced) spaced.letterSpacing = "0.6px";
  const kind = `${element.typeLabel}${element.abstract ? " · abstract" : ""}`.toUpperCase();
  ctx.fillText(fitted(ctx, kind, Math.max(20, inner - 40)), x + width - pad, y + 26.5);
  if ("letterSpacing" in spaced) spaced.letterSpacing = "0px";

  ctx.beginPath();
  ctx.moveTo(x + pad, y + 48.5);
  ctx.lineTo(x + width - pad, y + 48.5);
  ctx.lineWidth = 1;
  ctx.strokeStyle = solid ? "rgba(255, 255, 255, 0.25)" : palette.border;
  ctx.stroke();

  // The name: as large as fits in up to three lines, like the editor's cards.
  const top = y + 54;
  const room = Math.max(18, height - 54 - 10);
  ctx.textAlign = "left";
  ctx.fillStyle = solid ? "#ffffff" : palette.text;
  let lines: string[] = [];
  let size = 18;
  for (; size >= 11; size -= 1) {
    ctx.font = `${element.abstract ? "italic " : ""}600 ${size}px ${SANS}`;
    lines = wrapped(ctx, element.label, inner);
    if (lines.length <= Math.min(3, Math.floor(room / (size * 1.25)))) break;
  }
  size = Math.max(size, 11);
  const maxLines = Math.max(1, Math.min(3, Math.floor(room / (size * 1.25))));
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    lines[maxLines - 1] = fitted(ctx, `${lines[maxLines - 1]}…`, inner);
  }
  const lineHeight = size * 1.25;
  const first = top + (room - lines.length * lineHeight) / 2 + lineHeight / 2;
  lines.forEach((line, index) => ctx.fillText(line, x + pad, first + index * lineHeight));
}

function direction(from: RoutePoint, to: RoutePoint) {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

function paintRelationship(ctx: CanvasRenderingContext2D, relationship: SpaceRelationship, palette: SpacePalette) {
  const { points } = relationship;
  if (points.length < 2) return;
  const color = relationship.color ?? palette.muted;
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = color;
  ctx.setLineDash(relationship.lineStyle === "dashed" ? [7, 6] : relationship.lineStyle === "dotted" ? [1.5, 5] : []);
  if (relationship.routed) {
    ctx.stroke(new Path2D(routePath(points, 8)));
  } else {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // The end at the target.
  const end = points[points.length - 1];
  const into = direction(points[points.length - 2], end);
  const across = { x: -into.y, y: into.x };
  const head = (length: number, half: number) => {
    ctx.beginPath();
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(end.x - into.x * length + across.x * half, end.y - into.y * length + across.y * half);
    ctx.lineTo(end.x - into.x * length - across.x * half, end.y - into.y * length - across.y * half);
    ctx.closePath();
  };
  if (relationship.targetMarker === "arrowclosed") {
    head(11, 5);
    ctx.fillStyle = color;
    ctx.fill();
  } else if (relationship.targetMarker === "generalization") {
    head(15, 8);
    ctx.fillStyle = palette.card;
    ctx.fill();
    ctx.stroke();
  } else if (relationship.targetMarker === "arrow") {
    ctx.beginPath();
    ctx.moveTo(end.x - into.x * 11 + across.x * 5.5, end.y - into.y * 11 + across.y * 5.5);
    ctx.lineTo(end.x, end.y);
    ctx.lineTo(end.x - into.x * 11 - across.x * 5.5, end.y - into.y * 11 - across.y * 5.5);
    ctx.stroke();
  }

  // The diamond at the whole of a whole-part relationship.
  if (relationship.sourceMarker !== "none") {
    const start = points[0];
    const out = direction(start, points[1]);
    const side = { x: -out.y, y: out.x };
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(start.x + out.x * 9 + side.x * 5.5, start.y + out.y * 9 + side.y * 5.5);
    ctx.lineTo(start.x + out.x * 18, start.y + out.y * 18);
    ctx.lineTo(start.x + out.x * 9 - side.x * 5.5, start.y + out.y * 9 - side.y * 5.5);
    ctx.closePath();
    ctx.fillStyle = relationship.sourceMarker === "composition" ? color : palette.card;
    ctx.fill();
    ctx.stroke();
  }
}

function paintRelationshipLabel(ctx: CanvasRenderingContext2D, relationship: SpaceRelationship, palette: SpacePalette) {
  if (!relationship.label || !relationship.labelAt) return;
  ctx.font = `500 11px ${SANS}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const text = fitted(ctx, relationship.label, 220);
  const width = ctx.measureText(text).width + 12;
  roundedRect(ctx, relationship.labelAt.x - width / 2, relationship.labelAt.y - 9, width, 18, 5);
  ctx.fillStyle = palette.card;
  ctx.globalAlpha = 0.94;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = palette.muted;
  ctx.fillText(text, relationship.labelAt.x, relationship.labelAt.y + 0.5);
}

/** A sheet's picture, `scale` canvas pixels to one diagram pixel. */
export function paintSheet(sheet: SpaceSheet, palette: SpacePalette, paintIcon: IconPainter, scale: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.ceil(sheet.width * scale));
  canvas.height = Math.max(2, Math.ceil(sheet.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.scale(canvas.width / sheet.width, canvas.height / sheet.height);

  // The sheet: tinted glass, the tint saying whether it is a model's or a metamodel's.
  const tint = sheet.isMetamodel ? palette.metamodel : palette.model;
  // Its edge is not drawn here: the scene draws it as a line that stays sharp from far away.
  roundedRect(ctx, 3, 3, sheet.width - 6, sheet.height - 6, SHEET_CORNER);
  ctx.fillStyle = palette.card;
  ctx.globalAlpha = palette.dark ? 0.55 : 0.66;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = withAlpha(tint, 0.045);
  ctx.fill();

  if (sheet.elements.length === 0) {
    ctx.font = `400 22px ${SANS}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = "center";
    ctx.fillText("No elements yet", sheet.width / 2, sheet.height / 2 + 30);
  }

  for (const relationship of sheet.relationships) paintRelationship(ctx, relationship, palette);
  for (const relationship of sheet.relationships) paintRelationshipLabel(ctx, relationship, palette);
  for (const element of sheet.elements) paintCard(ctx, element, palette, paintIcon, canvas.width / sheet.width);
  return canvas;
}

/** A sheet's pictures: the diagram, and the diagram's name to lay on it. */
export interface SheetPictures {
  sheet: HTMLCanvasElement;
  /** The name, with the room it takes on the sheet (in the sheet's units, from the sheet's back left corner). */
  title: { canvas: HTMLCanvasElement; x: number; y: number; width: number; height: number };
}

/**
 * The diagram's name as it is written on its sheet. It is a picture of its
 * own so that the view can show it only where it is large enough to read,
 * and a label in its place from further away.
 */
export function paintTitle(sheet: SpaceSheet, palette: SpacePalette): SheetPictures["title"] {
  const canvas = document.createElement("canvas");
  const font = `600 ${SHEET_TITLE.size}px ${SANS}`;
  const measure = canvas.getContext("2d");
  const room = sheet.width - 2 * SHEET_TITLE.left;
  let text = sheet.name;
  let width = room;
  if (measure) {
    measure.font = font;
    text = fitted(measure, sheet.name, room);
    width = Math.min(room, Math.ceil(measure.measureText(text).width) + 8);
  }
  const height = Math.ceil(SHEET_TITLE.size * 1.4);
  const scale = 2;
  canvas.width = Math.max(2, Math.ceil(width * scale));
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.scale(scale, scale);
    ctx.font = font;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = palette.text;
    ctx.fillText(text, 2, SHEET_TITLE.size);
  }
  return { canvas, x: SHEET_TITLE.left - 2, y: SHEET_TITLE.baseline - SHEET_TITLE.size, width, height };
}

/**
 * How many canvas pixels each sheet gets per diagram pixel: sharp enough to
 * read up close (2), less for a very large sheet or a very large model so the
 * pictures stay within what a graphics card holds comfortably.
 */
export function sheetScales(sheets: SpaceSheet[], maxTextureSize: number, pixelBudget = 44_000_000): number[] {
  const side = Math.min(maxTextureSize, 4096);
  const scales = sheets.map((sheet) => Math.min(2, side / Math.max(sheet.width, sheet.height)));
  const pixels = sheets.reduce((sum, sheet, index) => sum + sheet.width * sheet.height * scales[index] ** 2, 0);
  const shrink = pixels > pixelBudget ? Math.sqrt(pixelBudget / pixels) : 1;
  return scales.map((scale) => scale * shrink);
}
