import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { linkedProjectsOf } from "@/lib/linked-projects";
import { MAX_PROJECT_SYMBOLS, readProjectSymbols, symbolDataUrl, type ProjectSymbol } from "@shared/symbols";

/*
 * The symbols the open project can show: its own, and those of the
 * metamodels it builds on. Each is drawn through a CSS class written once
 * here, so a diagram with thousands of elements carries every picture once.
 */

interface ProjectLike {
  id: number;
  referencedMetamodels?: number[] | null;
  symbols?: unknown;
  linkGroup?: string | null;
}

interface ProjectSymbolsValue {
  /** The open project's own symbols, which it can change. */
  own: ProjectSymbol[];
  /** Symbols of linked projects and of the metamodels the project builds on. */
  inherited: ProjectSymbol[];
  find: (id: string) => ProjectSymbol | undefined;
  canEdit: boolean;
  /** Replaces the project's own symbols. Rejects with a message for the user. */
  save: (symbols: ProjectSymbol[]) => Promise<void>;
}

const NONE: ProjectSymbolsValue = {
  own: [],
  inherited: [],
  find: () => undefined,
  canEdit: false,
  save: async () => undefined,
};

const ProjectSymbolsContext = createContext<ProjectSymbolsValue>(NONE);

export const useProjectSymbols = () => useContext(ProjectSymbolsContext);

export const symbolClassName = (id: string) => `symlit-symbol-${id}`;

function symbolCss(symbols: ProjectSymbol[]): string {
  const rules = symbols.map((symbol) => {
    const image = `url("${symbolDataUrl(symbol)}")`;
    return symbol.followColour
      ? `.${symbolClassName(symbol.id)}{background-color:currentColor;-webkit-mask:${image} center/contain no-repeat;mask:${image} center/contain no-repeat}`
      : `.${symbolClassName(symbol.id)}{background:${image} center/contain no-repeat}`;
  });
  return rules.join("\n");
}

/**
 * The stored symbols (unchecked) of the projects linked to `project`, then of
 * every metamodel it builds on, directly or through another metamodel,
 * nearest first.
 */
function inheritedSymbolSources(project: ProjectLike, others: ProjectLike[]): unknown[] {
  const byId = new Map(others.map((other) => [other.id, other]));
  const seen = new Set<number>([project.id]);
  const queue = [...(project.referencedMetamodels ?? [])];
  // Elements of linked projects can be shown here, with their symbols.
  const sources: unknown[] = linkedProjectsOf(project, others).map((linked) => linked.symbols);
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const metamodel = byId.get(id);
    if (!metamodel) continue;
    sources.push(metamodel.symbols);
    queue.push(...(metamodel.referencedMetamodels ?? []));
  }
  return sources;
}

/**
 * `list`, or the list from the previous render when it holds the same
 * entries. The project list is fetched again after every save, as a new
 * array; its unchanged parts keep their identity, so comparing entries tells
 * whether any metamodel's symbols really changed.
 */
function useSameEntries<T>(list: T[]): T[] {
  const previous = useRef(list);
  const same = previous.current.length === list.length && list.every((entry, index) => entry === previous.current[index]);
  if (!same) previous.current = list;
  return previous.current;
}

export function ProjectSymbolsProvider({
  project,
  projects,
  canEdit,
  onSave,
  children,
}: {
  project: ProjectLike;
  /** The projects the user can see, to find the project's metamodels in. */
  projects: ProjectLike[];
  canEdit: boolean;
  onSave: (symbols: ProjectSymbol[]) => Promise<unknown>;
  children: React.ReactNode;
}) {
  // What was just saved, shown until the project comes back from the server.
  const [pending, setPending] = useState<ProjectSymbol[] | null>(null);
  useEffect(() => setPending(null), [project.symbols]);

  const stored = useMemo(() => readProjectSymbols(project.symbols), [project.symbols]);
  const own = pending ?? stored;
  // Recomputed only when a metamodel's symbols change: the context value
  // reaches every element's icon, so a new value re-renders all of them.
  const sources = useSameEntries(inheritedSymbolSources(project, projects));
  const inherited = useMemo(() => {
    const ownIds = new Set(own.map((symbol) => symbol.id));
    const unique = new Map<string, ProjectSymbol>();
    for (const symbol of sources.flatMap(readProjectSymbols)) {
      if (!ownIds.has(symbol.id) && !unique.has(symbol.id)) unique.set(symbol.id, symbol);
    }
    return Array.from(unique.values());
  }, [own, sources]);

  // Callers pass a new onSave with every render; reading it through a ref
  // keeps `save`, and so the context value, the same.
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const save = useCallback(
    async (symbols: ProjectSymbol[]) => {
      if (symbols.length > MAX_PROJECT_SYMBOLS) {
        throw new Error(`A project can have at most ${MAX_PROJECT_SYMBOLS} symbols. Delete one first.`);
      }
      setPending(symbols);
      try {
        await onSaveRef.current(symbols);
      } catch (error) {
        setPending(null);
        throw new Error(error instanceof Error && error.message ? error.message : "The symbols could not be saved.");
      }
    },
    [],
  );

  const value = useMemo<ProjectSymbolsValue>(() => {
    const byId = new Map([...inherited, ...own].map((symbol) => [symbol.id, symbol]));
    return { own, inherited, find: (id) => byId.get(id), canEdit, save };
  }, [own, inherited, canEdit, save]);
  const css = useMemo(() => symbolCss([...own, ...inherited]), [own, inherited]);

  return (
    <ProjectSymbolsContext.Provider value={value}>
      {css ? <style data-testid="project-symbol-styles">{css}</style> : null}
      {children}
    </ProjectSymbolsContext.Provider>
  );
}
