import { z } from "zod";

/*
 * Custom symbols: images a project brings along for its elements, next to the
 * built-in icons. A project keeps its symbols once, in `projects.symbols`; an
 * element refers to one through its `icon`, as `custom:<id>`. The image is
 * never stored on the element: a type's style is copied to every element of
 * the type, so it would be repeated with each of them.
 *
 * A model also shows the symbols of its metamodels, so ids are random and
 * stay the same through export, import and duplication.
 */

export const MAX_PROJECT_SYMBOLS = 50;
/** Characters of SVG source. */
export const MAX_SVG_LENGTH = 20_000;
/** Characters of base64; uploads are scaled to fit PNG_SYMBOL_SIZE first. */
export const MAX_PNG_LENGTH = 40_000;
/** Raster uploads are scaled down to fit a square of this many pixels. */
export const PNG_SYMBOL_SIZE = 64;

const SYMBOL_PREFIX = "custom:";
const PNG_MAGIC = "iVBORw0KGgo";

export const projectSymbolSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]{4,24}$/, "A symbol id is 4 to 24 lower-case letters and digits"),
    name: z.string().trim().min(1, "A symbol needs a name").max(60),
    kind: z.enum(["svg", "png"]),
    /** SVG source, or the PNG's bytes as base64. */
    data: z.string().min(1),
    /** Drawn in the element's colour, like the built-in icons, instead of its own colours. */
    followColour: z.boolean().default(false),
  })
  .superRefine((symbol, context) => {
    const fail = (message: string) => context.addIssue({ code: z.ZodIssueCode.custom, message, path: ["data"] });
    if (symbol.kind === "svg") {
      if (symbol.data.length > MAX_SVG_LENGTH) fail(`An SVG symbol can be at most ${MAX_SVG_LENGTH / 1000} kB`);
      else if (!/<svg[\s>]/i.test(symbol.data)) fail("The symbol is not an SVG image");
    } else if (symbol.data.length > MAX_PNG_LENGTH) fail("The PNG symbol is too large");
    else if (!symbol.data.startsWith(PNG_MAGIC) || !/^[A-Za-z0-9+/]+={0,2}$/.test(symbol.data)) fail("The symbol is not a PNG image");
  });

export type ProjectSymbol = z.infer<typeof projectSymbolSchema>;

export const projectSymbolsSchema = z
  .array(projectSymbolSchema)
  .max(MAX_PROJECT_SYMBOLS, `A project can have at most ${MAX_PROJECT_SYMBOLS} symbols`)
  .refine((symbols) => new Set(symbols.map((symbol) => symbol.id)).size === symbols.length, "Two symbols have the same id");

/** The symbols in `value` that are usable; anything else is dropped (for files and old data). */
export function readProjectSymbols(value: unknown): ProjectSymbol[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const symbols: ProjectSymbol[] = [];
  for (const entry of value) {
    const parsed = projectSymbolSchema.safeParse(entry);
    if (!parsed.success || seen.has(parsed.data.id) || symbols.length >= MAX_PROJECT_SYMBOLS) continue;
    seen.add(parsed.data.id);
    symbols.push(parsed.data);
  }
  return symbols;
}

/** What an element's `icon` holds to show the symbol with this id. */
export const symbolIconName = (id: string) => `${SYMBOL_PREFIX}${id}`;

/** The symbol id an element's `icon` refers to, or null for a built-in icon name. */
export function symbolIdOf(icon: string | null | undefined): string | null {
  return typeof icon === "string" && icon.startsWith(SYMBOL_PREFIX) ? icon.slice(SYMBOL_PREFIX.length) : null;
}

/** The symbol as a `data:` URL, for an image or a mask. */
export function symbolDataUrl(symbol: Pick<ProjectSymbol, "kind" | "data">): string {
  return symbol.kind === "svg"
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(symbol.data)}`
    : `data:image/png;base64,${symbol.data}`;
}
