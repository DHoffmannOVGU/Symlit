import type { ProjectType } from "@shared/schema";

/*
 * Ways to start a project: an empty metamodel or an empty model. Ready-made
 * metamodels are in the metamodel library.
 */

export const BLANK_METAMODEL = "blank-metamodel";
export const BLANK_MODEL = "blank-instance";

export interface ProjectStartOption {
  id: string;
  name: string;
  description: string;
  projectType: ProjectType;
}

export const BLANK_OPTIONS: ProjectStartOption[] = [
  {
    id: BLANK_METAMODEL,
    name: "Empty metamodel",
    description: "Define the types and relationships of a domain.",
    projectType: "metamodel",
  },
  {
    id: BLANK_MODEL,
    name: "Empty model",
    description: "Model a system, using the types of a metamodel or the built-in ones.",
    projectType: "instance",
  },
];

const NEW_MODEL_PARAM = "newModelOf";

/** The project list with the dialog for a new model of this metamodel open. */
export const newModelHref = (metamodelId: number) => `/projects?${NEW_MODEL_PARAM}=${metamodelId}`;

/** The metamodel that an address of `newModelHref` names, or null. */
export function newModelOf(search: string): number | null {
  const id = Number(new URLSearchParams(search).get(NEW_MODEL_PARAM));
  return Number.isInteger(id) && id > 0 ? id : null;
}
