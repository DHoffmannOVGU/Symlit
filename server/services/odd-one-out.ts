/*
 * Experiment: the server side of "which one is different?"
 * (shared/odd-one-out.ts). It reads a model with its calculated values, and,
 * when told to, keeps distinctions: each becomes a List attribute of the
 * type, in its metamodel, with the elements' answers as values.
 */
import { randomUUID } from "node:crypto";
import type { SyncFlowNodeInput } from "@shared/flow-inputs";
import { readBalanceSpaces } from "@shared/balance-spaces";
import { graphFromFlows, withCalculatedValues } from "@shared/related-formula";
import type { Project } from "@shared/schema";
import { storage } from "../storage";
import { metamodelKnowledge } from "./relationship-links";

type Raw = Record<string, unknown>;
const recordOf = (value: unknown): Raw => (value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {});
const textOf = (value: unknown) => (typeof value === "string" ? value : "");
const attributesOf = (data: unknown): Raw[] => {
  const { attributes } = recordOf(data);
  return Array.isArray(attributes) ? attributes.map(recordOf) : [];
};
const plain = (value: unknown) => textOf(value).trim().toLowerCase();
/** `mm:<metamodel>:<element>`, the id of a type as a model's elements name it. */
const typeRef = (typeId: string) => {
  const found = /^mm:(\d+):(.+)$/.exec(typeId);
  return found ? { metamodelId: Number(found[1]), nodeId: found[2] } : null;
};

/** The diagrams of a project; a pattern's elements are templates, not part of it. */
const diagramsOf = async (projectId: number) => (await storage.getViews(projectId)).filter((view) => view.viewType !== "pattern");

export async function oddOneOutModel(project: Project) {
  const { views } = await storage.getProjectExportData(project.id);
  // A pattern's elements are templates, not part of the model.
  const flows = views.filter((view) => view.viewType !== "pattern");
  const looks: Record<string, { icon?: string; color?: string }> = {};
  flows.forEach(({ nodes }) =>
    nodes.forEach((node) => {
      const { icon, color } = recordOf(node.data);
      looks[node.id] ??= { ...(textOf(icon) ? { icon: textOf(icon) } : {}), ...(textOf(color) ? { color: textOf(color) } : {}) };
    }),
  );
  const knowledge = await metamodelKnowledge((project.referencedMetamodels as number[] | null) ?? []);
  const graph = graphFromFlows(withCalculatedValues(flows, knowledge, readBalanceSpaces(project.balanceSpaces)));
  return {
    // Types shown from a metamodel have a look too, but no type of their own.
    elements: graph.elements.filter(({ id, typeId }) => looks[id] && typeId),
    relationships: graph.relationships.map(({ source, target, name }) => ({ source, target, name })),
    looks,
  };
}
export type OddOneOutModel = Awaited<ReturnType<typeof oddOneOutModel>>;

export class KeepError extends Error {
  readonly status = 400;
}

export interface KeptDistinction {
  name: string;
  /** The two poles, as the options of the List. */
  options: [string, string];
  /** The option each element has; one that is at neither pole is left out. */
  values: Record<string, string>;
}

/** Gives the type its new attributes, then the elements theirs. The other models built on the metamodel keep their elements as they are. */
export async function keepDistinctions(project: Project, typeId: string, distinctions: KeptDistinction[]) {
  const ref = typeRef(typeId);
  const type = ref ? await storage.getNodeById(ref.nodeId) : undefined;
  const metamodel = ref ? await storage.getProject(ref.metamodelId) : undefined;
  if (!ref || !type || !metamodel || type.projectId !== metamodel.id || metamodel.userId !== project.userId) {
    throw new KeepError("The type of these elements is not in a metamodel of yours, so there is nowhere to keep it.");
  }

  const views = await diagramsOf(project.id);
  const taken = new Set(attributesOf(type.data).map(({ name }) => plain(name)));
  (await storage.getFlows(views.map(({ id }) => id))).forEach(({ nodes }) =>
    // What the type inherits, its elements have too.
    nodes.forEach((node) => recordOf(node.data).typeId === typeId && attributesOf(node.data).forEach(({ name }) => taken.add(plain(name)))),
  );
  for (const { name } of distinctions) {
    if (taken.has(plain(name))) throw new KeepError(`There is an attribute called “${name}” already. Give the difference another name.`);
    taken.add(plain(name));
  }
  const added = distinctions.map(({ name, options, values }) => ({
    attribute: { id: `attr-${randomUUID()}`, name, type: "list", value: "", unit: "", options, description: `${options[0]}, or ${options[1]}. Said in a comparison of three.` },
    values,
  }));

  let home: { viewId: number; viewName: string } | null = null;
  for (const view of await diagramsOf(metamodel.id)) {
    const flow = await storage.getFlow(view.id);
    if (!flow.nodes.some((node) => node.id === type.id)) continue;
    const nodes = flow.nodes.map((node) =>
      node.id === type.id ? { ...node, data: { ...recordOf(node.data), attributes: [...attributesOf(node.data), ...added.map(({ attribute }) => attribute)] } } : node,
    );
    await storage.syncFlow(view.id, nodes as SyncFlowNodeInput[], flow.edges as Parameters<typeof storage.syncFlow>[2]);
    home = { viewId: view.id, viewName: view.name };
    break;
  }
  if (!home) throw new KeepError("The type is in none of its metamodel's diagrams, so there is nowhere to keep it.");

  const done = new Set<string>();
  for (const view of views) {
    const flow = await storage.getFlow(view.id);
    let changed = false;
    const nodes = flow.nodes.map((node) => {
      const data = recordOf(node.data);
      if (data.typeId !== typeId || done.has(node.id)) return node;
      done.add(node.id);
      changed = true;
      const own = attributesOf(data);
      const attributes = added.map(({ attribute, values }) => ({ ...attribute, value: values[node.id] ?? "", inheritedFrom: { nodeId: typeId, attrId: attribute.id } }));
      const names = new Set(attributes.map(({ name }) => plain(name)));
      return { ...node, data: { ...data, attributes: [...own.filter(({ name }) => !names.has(plain(name))), ...attributes] } };
    });
    if (changed) await storage.syncFlow(view.id, nodes as SyncFlowNodeInput[], flow.edges as Parameters<typeof storage.syncFlow>[2]);
  }
  return { metamodelId: metamodel.id, metamodelName: metamodel.name, ...home, elements: done.size };
}
