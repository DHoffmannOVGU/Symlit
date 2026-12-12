import { useLayoutEffect, type RefObject } from "react";

/**
 * Fits text into its box: the font shrinks step by step down to a minimum;
 * if the text still does not fit, it is cut after the last whole line with
 * an ellipsis (the full text belongs in a `title` tooltip).
 *
 * The box is the element itself: give it a height (a flex child with
 * `min-h-0`) or a `max-height`, and `overflow: hidden`.
 */

export interface FitTextOptions {
  /** Largest font size in px (used when everything fits). */
  maxSize: number;
  /** Smallest font size in px before lines are cut. */
  minSize: number;
  /** Line height as a multiple of the font size. */
  lineHeight?: number;
}

export interface FitResult {
  fontSize: number;
  /** Lines to show before cutting, or null when everything fits. */
  clampLines: number | null;
}

/**
 * The largest font size from `maxSize` down to `minSize` at which `fits`
 * holds; otherwise `minSize` with the number of whole lines that fit.
 */
export function chooseFit(
  fits: (fontSize: number) => boolean,
  boxHeight: number,
  { maxSize, minSize, lineHeight = 1.3 }: FitTextOptions,
): FitResult {
  for (let size = maxSize; size >= minSize; size -= 1) {
    if (fits(size)) return { fontSize: size, clampLines: null };
  }
  const lines = Math.max(1, Math.floor(boxHeight / (minSize * lineHeight)));
  return { fontSize: minSize, clampLines: lines };
}

/** Clears what an earlier fit set and starts at the largest size. */
function resetFit(element: HTMLElement, options: FitTextOptions) {
  const style = element.style;
  style.lineHeight = String(options.lineHeight ?? 1.3);
  style.display = "";
  style.clipPath = "";
  style.webkitLineClamp = "";
  style.setProperty("-webkit-box-orient", "");
  style.fontSize = `${options.maxSize}px`;
}

const fitsBox = (element: HTMLElement) =>
  element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1;

function applyFit(element: HTMLElement, options: FitTextOptions) {
  const lineHeight = options.lineHeight ?? 1.3;
  const style = element.style;
  resetFit(element, options);
  const result = chooseFit(
    (size) => {
      style.fontSize = `${size}px`;
      return fitsBox(element);
    },
    element.clientHeight,
    options,
  );
  style.fontSize = `${result.fontSize}px`;
  if (result.clampLines !== null) {
    style.display = "-webkit-box";
    style.setProperty("-webkit-box-orient", "vertical");
    style.webkitLineClamp = String(result.clampLines);
    // Only whole lines: without this the box shows part of the next line.
    style.clipPath = `inset(0 0 calc(100% - ${result.clampLines * result.fontSize * lineHeight}px) 0)`;
  }
  element.dataset.fitClamped = result.clampLines !== null ? "true" : "false";
}

type PendingFit = { options: FitTextOptions; done: (box: string) => void };
const pendingFits = new Map<HTMLElement, PendingFit>();
let flushScheduled = false;

const boxOf = (element: HTMLElement) => `${element.clientWidth}x${element.clientHeight}`;

/**
 * Fits every element that asked since the last flush, together. Measuring
 * an element right after changing another one makes the browser lay out
 * the page again; one element at a time, a diagram with a thousand elements
 * spent seconds on that while opening. So all elements first get their
 * largest size (writes only), are then measured in one go (one layout),
 * and only the ones whose text does not fit are shrunk step by step.
 */
export function flushFits() {
  flushScheduled = false;
  const batch = Array.from(pendingFits.entries()).filter(([element]) => element.isConnected);
  pendingFits.clear();
  for (const [element, { options }] of batch) resetFit(element, options);
  const tooBig: Array<[HTMLElement, PendingFit]> = [];
  for (const entry of batch) {
    if (fitsBox(entry[0])) entry[0].dataset.fitClamped = "false";
    else tooBig.push(entry);
  }
  for (const [element, { options }] of tooBig) applyFit(element, options);
  for (const [element, { done }] of batch) done(boxOf(element));
}

function scheduleFit(element: HTMLElement, fit: PendingFit) {
  pendingFits.set(element, fit);
  if (flushScheduled) return;
  flushScheduled = true;
  // Before the browser paints: layout effects of one render all land in the same flush.
  queueMicrotask(flushFits);
}

/** Keeps the text in `ref` fitted while the text or the box size changes. */
export function useFitText(
  ref: RefObject<HTMLElement | null>,
  text: string | undefined,
  { maxSize, minSize, lineHeight }: FitTextOptions,
  enabled = true,
) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return;
    const options = { maxSize, minSize, lineHeight };
    let frame = 0;
    let lastBox = "";
    let active = true;
    const remember = (box: string) => {
      if (active) lastBox = box;
    };
    const fit = () => {
      if (boxOf(element) === lastBox) return;
      scheduleFit(element, { options, done: remember });
    };
    scheduleFit(element, { options, done: remember });
    if (typeof ResizeObserver === "undefined") {
      return () => {
        active = false;
      };
    }
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(element);
    return () => {
      active = false;
      pendingFits.delete(element);
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [ref, text, maxSize, minSize, lineHeight, enabled]);
}
