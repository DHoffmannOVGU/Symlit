import { createContext, useContext, useMemo, useRef, type ReactNode } from "react";
import { listsOfProject, type ProjectWithLists, type ValueList } from "@shared/value-lists";

/*
 * The lists attributes of the open project can have values for (#473): its
 * own, and those of the metamodels it builds on.
 */

const NONE: ValueList[] = [];
const ValueListsContext = createContext<ValueList[]>(NONE);

export const useValueLists = () => useContext(ValueListsContext);

export function ValueListsProvider({ project, projects, children }: { project: ProjectWithLists; projects: ProjectWithLists[]; children: ReactNode }) {
  const found = useMemo(() => listsOfProject(project, projects), [project, projects]);
  // The projects are fetched again after every save: the same lists stay the same object, so that nothing is calculated again.
  const known = useRef(found);
  if (known.current !== found && JSON.stringify(known.current) !== JSON.stringify(found)) known.current = found;
  return <ValueListsContext.Provider value={known.current}>{children}</ValueListsContext.Provider>;
}
