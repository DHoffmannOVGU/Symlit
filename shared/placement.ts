import { z } from "zod";

/**
 * How a diagram shows an element: where it is and, on a part with interfaces,
 * whether those are drawn as elements of their own here (`unfolded`). Left out
 * when they are folded into the part, which is the usual case
 * (shared/interfaces.ts).
 */
export const placementSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  unfolded: z.literal(true).optional(),
});
export type Placement = z.infer<typeof placementSchema>;

/** The element moved there; it stays as folded or unfolded as it was. */
export const movedTo = (placement: unknown, position: { x: number; y: number }): Placement => ({
  x: position.x,
  y: position.y,
  ...((placement as Placement | null | undefined)?.unfolded === true ? { unfolded: true as const } : {}),
});
