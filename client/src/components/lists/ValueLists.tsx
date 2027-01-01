import { createContext, useContext, useMemo, useRef, type ReactNode } from "react";
import {
  listsOfProject,
  namesIn,
  newListEntry,
  newValueList,
  projectValueListsSchema,
  readValueLists,
  type ListEntry,
  type ProjectWithLists,
  type ValueList,
} from "@shared/value-lists";

/*
 * The lists attributes of the open project can have values for (#473): its
 * own, and those of the metamodels it builds on. Its own can be made and
 * grown where an attribute needs them (#537).
 */

const NONE: ValueList[] = [];
const ValueListsContext = createContext<ValueList[]>(NONE);

export interface ValueListEditor {
  /** The open project's own lists; those of its metamodels are changed there. */
  own: ValueList[];
  /** Makes a list and keeps it with the project; what is wrong with it as an Error. */
  create: (name: string, entries: string) => Promise<ValueList>;
  /** Adds one entry, or several with commas, to a list of the project's own. */
  addEntries: (listId: string, names: string) => Promise<ListEntry[]>;
}
const ValueListEditorContext = createContext<ValueListEditor | null>(null);

export const useValueLists = () => useContext(ValueListsContext);
/** Null where lists cannot be changed: for a viewer, and in what only shows a diagram. */
export const useValueListEditor = () => useContext(ValueListEditorContext);

export function ValueListsProvider({
  project,
  projects,
  onSave,
  children,
}: {
  project: ProjectWithLists;
  projects: ProjectWithLists[];
  /** Keeps the project's own lists; left out where they cannot be changed. */
  onSave?: (lists: ValueList[]) => Promise<unknown>;
  children: ReactNode;
}) {
  const found = useMemo(() => listsOfProject(project, projects), [project, projects]);
  // The projects are fetched again after every save: the same lists stay the same object, so that nothing is calculated again.
  const known = useRef(found);
  if (known.current !== found && JSON.stringify(known.current) !== JSON.stringify(found)) known.current = found;

  const editor = useMemo((): ValueListEditor | null => {
    if (!onSave) return null;
    const own = readValueLists(project.valueLists);
    const save = async (lists: ValueList[]) => {
      const checked = projectValueListsSchema.safeParse(lists);
      if (!checked.success) throw new Error(checked.error.issues[0].message);
      await onSave(checked.data);
    };
    return {
      own,
      create: async (name, entries) => {
        const list = { ...newValueList(name.trim()), entries: namesIn(entries).map(newListEntry) };
        // Two lists of one name could not be told apart in "A value for each of ...".
        if (known.current.some((other) => other.name.trim().toLowerCase() === list.name.toLowerCase())) throw new Error(`There is a list "${list.name}" already.`);
        await save([...own, list]);
        return list;
      },
      addEntries: async (listId, names) => {
        const added = namesIn(names).map(newListEntry);
        await save(own.map((list) => (list.id === listId ? { ...list, entries: [...list.entries, ...added] } : list)));
        return added;
      },
    };
  }, [onSave, project.valueLists]);

  return (
    <ValueListsContext.Provider value={known.current}>
      <ValueListEditorContext.Provider value={editor}>{children}</ValueListEditorContext.Provider>
    </ValueListsContext.Provider>
  );
}
