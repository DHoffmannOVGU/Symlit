import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Lets what carries the same `data-flip` travel from where it was to where it
 * is now, instead of jumping: an element is one thing, on its card and in a
 * heap alike.
 */
export function useFlip(root: RefObject<HTMLElement>, moment: string) {
  const before = useRef(new Map<string, DOMRect>());
  useLayoutEffect(() => {
    const now = new Map<string, DOMRect>();
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    root.current?.querySelectorAll<HTMLElement>("[data-flip]").forEach((part) => {
      part.getAnimations().forEach((animation) => animation.cancel());
      const key = part.dataset.flip!;
      const to = part.getBoundingClientRect();
      now.set(key, to);
      const from = before.current.get(key);
      if (still || !from || (Math.abs(from.left - to.left) < 1 && Math.abs(from.top - to.top) < 1)) return;
      const shift = `translate(${from.left + from.width / 2 - to.left - to.width / 2}px, ${from.top + from.height / 2 - to.top - to.height / 2}px)`;
      part.animate([{ transform: shift, zIndex: 5 }, { transform: "none", zIndex: 5 }], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" });
    });
    before.current = now;
  }, [root, moment]);
}
