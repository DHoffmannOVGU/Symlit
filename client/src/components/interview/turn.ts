import type { InterviewQuestion } from "@shared/interview";

/*
 * Experiment: "the model asks you". What the server answers a turn with
 * (server/services/interview.ts), as the page reads it.
 */

export interface PictureBox {
  id: string;
  name: string;
  type: string;
  color?: string;
  values: string[];
  state: "new" | "known" | "gap";
  asked: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface PictureLine {
  id: string;
  label: string;
  state: "new" | "known" | "gap";
  points: { x: number; y: number }[];
  at?: { x: number; y: number };
}
export interface Picture {
  boxes: PictureBox[];
  lines: PictureLine[];
}

export interface Effect {
  moved: Array<{ element: string; attribute: string; unit: string; before: number | null; value: number | null }>;
  moreMoved: number;
  lost: string[];
  came: string[];
  went: string[];
}

export interface Turn {
  question: InterviewQuestion | null;
  worthAsking: number;
  open: number;
  effect: Effect | null;
  picture: Picture;
  counts: { elements: number; relationships: number; values: number };
  subjects: { types: Array<{ id: string; label: string; elements: number }>; elements: Array<{ id: string; name: string }> };
}

/** A number as it was typed ("1 200", "12,5"), as the model stores it; null when it is none. */
export function readNumber(text: string): string | null {
  const compact = text.replace(/[\s\u00a0\u202f]/g, "");
  // One comma that cannot be a thousands separator is a decimal comma.
  const plain = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(compact) ? compact.replace(/,/g, "") : compact.replace(/^(-?\d+),(\d+)$/, "$1.$2");
  return plain !== "" && Number.isFinite(Number(plain)) && /^-?[\d.]+(e-?\d+)?$/i.test(plain) ? String(Number(plain)) : null;
}
