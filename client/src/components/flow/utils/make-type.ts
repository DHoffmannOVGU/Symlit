import { applyTypeStyle, pickElementStyle, sameElementStyle, typeStyle } from "@shared/element-style";
import type { FlowEdgeInput, SyncFlowNodeInput } from "@shared/flow-inputs";
import { isMagicRelationType, isTypeLevelRelationType, magicNodeTypeCatalog, magicNodeTypeNamed, type MagicNodeType } from "@shared/metamodel-setup";
import { isWithoutType } from "@shared/model-validation";
import { remapOwnReferences, type GraphElement, type GraphRelationship } from "@shared/related-formula";
import { missingFrom, withAddedAttributes } from "@/lib/type-attributes";
import { elementKindStyle } from "../nodes/element-kinds";
import type { DiagramNode, NodeAttribute, NodeData } from "../types";
import { attributeLike } from "./attribute-suggestions";

/*
 * "Make a type of this" (#657): an element made by hand, and others like it,
 * become elements of a new type that has the element's attributes. Pure
 * functions, tested in make-type.test.ts.
 */

const nameKey = (name: string | undefined) => (name ?? "").trim().toLowerCase();
const kindOf = (data: NodeData | undefined): MagicNodeType => magicNodeTypeNamed(data?.type) ?? "partdef";

/** An element of the model a type can be made of. */
export const canMakeType = (node: DiagramNode, isExternalNode: (id: string) => boolean) =>
  node.type === "part" && isWithoutType(node.data) && !isExternalNode(node.id);

/** The element's kind in words, which a rule about "every Object" names. */
export const kindOfElement = (node: DiagramNode) => magicNodeTypeCatalog.find(({ id }) => id === kindOf(node.data))!;

/** The other elements without a type that are of the element's kind, as the table groups them. */
export const othersLike = (seed: DiagramNode, nodes: DiagramNode[], isExternalNode: (id: string) => boolean) =>
  nodes.filter((node) => node.id !== seed.id && canMakeType(node, isExternalNode) && kindOf(node.data) === kindOf(seed.data));

const hasOptions = (attribute: NodeAttribute) => attribute.type === "list" || attribute.type === "multiselect";
const standsFor = (own: NodeAttribute, defined: NodeAttribute) => own.type === defined.type && nameKey(own.name) === nameKey(defined.name);

/**
 * The type as it is stored in its metamodel: the element's attributes without
 * their values (a table is its content, so it stays), its kind and its look.
 * A list's options are those of all the elements that become one of the type.
 */
export function typeOfElement(id: string, name: string, seed: DiagramNode, others: DiagramNode[], position: { x: number; y: number }): SyncFlowNodeInput {
  const attributes = (seed.data.attributes ?? [])
    .filter((attribute) => nameKey(attribute.name) !== "")
    .map((attribute): NodeAttribute => {
      const like = attributeLike(attribute, attribute.id);
      if (attribute.type === "table") like.value = attribute.value;
      if (!hasOptions(attribute)) return like;
      const same = others.flatMap((node) => (node.data.attributes ?? []).filter((own) => standsFor(own, attribute)));
      return { ...like, options: Array.from(new Set([attribute, ...same].flatMap(({ options }) => options ?? []))) };
    });
  return {
    id,
    type: kindOf(seed.data),
    position,
    data: {
      label: name,
      type: kindOfElement(seed).label,
      attributes: attributes as unknown as Array<Record<string, unknown>>,
      ...pickElementStyle(seed.data),
    },
  };
}

/**
 * An element as one of the type. It keeps its values; the attributes the type
 * has are marked as the type's, those it lacks are added, and those only it
 * has stay its own. An attribute takes the id the type gives it, so that a
 * formula or rule that names it by id finds it on every element, unless
 * something else names it by the id it has (`isNamed`).
 */
export function asElementOfType(data: NodeData, type: { id: string; data: NodeData }, isNamed: (attributeId: string) => boolean): NodeData {
  const defined = type.data.attributes ?? [];
  const own = data.attributes ?? [];
  const taken = new Set(own.map(({ id }) => id));
  /** By the element's attribute: the type's it stands for. */
  const stands = new Map<string, NodeAttribute>();
  /** New ids of the element's attributes, and of the type's where the element keeps its own. */
  const ids = new Map<string, string>();
  const kept = new Map<string, string>();
  for (const attribute of defined) {
    const match = own.find((candidate) => standsFor(candidate, attribute));
    if (!match) continue;
    stands.set(match.id, attribute);
    if (match.id === attribute.id) continue;
    if (taken.has(attribute.id) || isNamed(match.id)) kept.set(attribute.id, match.id);
    else ids.set(match.id, attribute.id);
  }
  const attributes = own.map((attribute): NodeAttribute => {
    const definition = stands.get(attribute.id);
    return {
      ...attribute,
      ...(attribute.formula && ids.size > 0 ? { formula: remapOwnReferences(attribute.formula, ids) } : {}),
      ...(definition
        ? {
            id: ids.get(attribute.id) ?? attribute.id,
            inheritedFrom: { nodeId: type.id, attrId: definition.id },
            ...(hasOptions(definition) ? { options: [...(definition.options ?? [])] } : {}),
          }
        : {}),
    };
  });
  const missing = missingFrom(attributes, defined).map((attribute) => ({
    ...attribute,
    ...(attribute.formula && kept.size > 0 ? { formula: remapOwnReferences(attribute.formula, kept) } : {}),
    inheritedFrom: { nodeId: type.id, attrId: attribute.id },
  }));
  const kind = elementKindStyle(kindOf(data));
  const look = typeStyle(type.data, kind);
  const typed: NodeData = { ...data, type: type.data.label, typeId: type.id, attributes: withAddedAttributes(attributes, missing) };
  // One that was given a look of its own keeps it.
  return sameElementStyle(typeStyle(data, kind), look) ? applyTypeStyle(typed, look) : { ...typed, inheritStyle: false };
}

/** The ids of attributes that formulas and rules name (`[attr:…]`), in these texts. */
export function namedAttributeIds(texts: Array<string | undefined>): Set<string> {
  return new Set(texts.flatMap((text) => Array.from((text ?? "").matchAll(/\[attr:([^\]]+)\]/g), ([, id]) => id)));
}

/**
 * The relationships the metamodel needs for those the elements have already,
 * between each other and with elements of types it has: without them,
 * Validate would report lines that were fine before. Each name and kind once.
 */
export function relationsOfType(
  typeNodeId: string,
  chosen: ReadonlySet<string>,
  metamodelId: number | null,
  graph: { elements: GraphElement[]; relationships: GraphRelationship[] },
  newId: () => string,
): FlowEdgeInput[] {
  const typeIdOf = new Map(graph.elements.map((element) => [element.id, element.typeId]));
  const prefix = `mm:${metamodelId}:`;
  const endOf = (elementId: string) => {
    if (chosen.has(elementId)) return typeNodeId;
    const typeId = typeIdOf.get(elementId);
    return metamodelId !== null && typeId?.startsWith(prefix) ? typeId.slice(prefix.length) : undefined;
  };
  const relations = new Map<string, FlowEdgeInput>();
  for (const { source, target, kind, name } of graph.relationships) {
    const edgeType = kind ?? "association";
    if ((!chosen.has(source) && !chosen.has(target)) || !isMagicRelationType(edgeType) || isTypeLevelRelationType(edgeType)) continue;
    const [from, to, label] = [endOf(source), endOf(target), name.trim()];
    const key = JSON.stringify([from, to, edgeType, label]);
    if (!from || !to || relations.has(key)) continue;
    relations.set(key, {
      id: newId(),
      source: from,
      target: to,
      edgeType,
      // To itself: out on the right and back in at the top, where the line is seen.
      sourceHandle: "right",
      targetHandle: from === to ? "top" : "left",
      data: { edgeType, ...(label ? { label } : {}) },
    });
  }
  return Array.from(relations.values());
}
