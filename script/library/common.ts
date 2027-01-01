import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { z } from "zod";
import type { ElementStyle } from "../../shared/element-style";
import type { LineNotation } from "../../shared/line-notation";
import type { sheetSchema } from "../../shared/sheets";
import { symbolIconName, type ProjectSymbol } from "../../shared/symbols";

/*
 * Helpers for writing the metamodel library (server/templates/library/): each
 * entry is a project file whose main project is an example model and whose one
 * referenced metamodel is the library metamodel. Its rules and
 * sheets sit in the metamodel, so a copy of the metamodel alone brings them along.
 */

export const MM = 1;
export const MODEL = 2;

export interface Attribute {
  id: string;
  name: string;
  type: string;
  unit: string;
  value: string;
  description: string;
  formula?: string;
  options?: string[];
}

export const attribute = (name: string, type: string, description: string, extra: Partial<Attribute> = {}): Attribute => ({
  id: `attr-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
  name,
  type,
  unit: "",
  value: "",
  description,
  ...extra,
});

export interface TypeDef {
  name: string;
  nodeType: string;
  kind: string;
  icon: string;
  color: string;
  description: string;
  position: { x: number; y: number };
  attributes: Attribute[];
  /** Only there for other types to specialize: a model cannot use it. */
  abstract?: true;
  /** How its elements are drawn, where the plain card is not the method's own notation. */
  style?: Pick<ElementStyle, "shape" | "fill" | "borderStyle" | "borderWidth" | "showTypeLabel">;
}

/** A symbol of the method's notation, drawn in the type's colour; a type uses it as its icon: `symbolIconName(id)`. */
export const notationSymbol = (id: string, name: string, paths: string): ProjectSymbol => ({
  id,
  name,
  kind: "svg",
  data: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" stroke="#000" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`,
  followColour: true,
});
export { symbolIconName };

export interface RelationDef {
  label: string;
  source: string;
  target: string;
  edgeType?: "association" | "generalization";
  sourceHandle?: string;
  targetHandle?: string;
  attributes?: Attribute[];
  /** How its line is drawn, where a solid line with an arrow head and its name is not the method's own notation. */
  notation?: LineNotation;
  strokeColor?: string;
  strokeWidth?: number;
}

export interface RuleDef {
  id: string;
  name: string;
  /** The type's name. */
  type: string;
  expression: string;
  outcome: Record<string, unknown>;
}

/** A sheet as it is written in a project file (shared/sheets.ts). */
export type SheetDef = z.input<typeof sheetSchema>;

interface FileNode {
  id: string;
  projectId: number;
  type: string;
  data: Record<string, unknown>;
  position: { x: number; y: number };
  parentId: null;
}

interface FileEdge {
  id: string;
  source: string;
  target: string;
  edgeType: string;
  sourceHandle: string;
  targetHandle: string;
  data: Record<string, unknown>;
}

export interface LibraryDef {
  id: string;
  name: string;
  description: string;
  version: number;
  metamodel: { name: string; description: string; types: TypeDef[]; relations: RelationDef[]; rules: RuleDef[]; sheets?: SheetDef[]; symbols?: ProjectSymbol[] };
  example: { name: string; description: string };
}

/** Ids stay the same from one run to the next, so a new version changes only what changed. */
export function libraryIds(key: string) {
  const idOf = (prefix: string, value: string) => {
    const hex = createHash("sha1").update(`library-${key}:${value}`).digest("hex");
    return `${prefix}_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  };
  const relationName = (relation: RelationDef) =>
    relation.edgeType === "generalization" ? `${relation.source} is a ${relation.target}` : relation.label;
  return {
    idOf,
    typeId: (name: string) => idOf("node", `type:${name}`),
    relationId: (relation: RelationDef) => idOf("edge", `relation:${relationName(relation)}`),
  };
}

/** Builds the elements and relationships of an example model's diagram. */
export class ExampleDiagram {
  readonly nodes = new Map<string, FileNode>();
  readonly edges: FileEdge[] = [];

  constructor(private readonly library: Pick<LibraryDef, "id" | "metamodel">) {}

  private get ids() {
    return libraryIds(this.library.id);
  }

  /** Gives an element a formula of its own, in place of its type's. */
  setFormula(node: FileNode, name: string, formula: string) {
    const attributes = node.data.attributes as Attribute[];
    node.data.attributes = attributes.map((definition) => (definition.name === name ? { ...definition, formula } : definition));
  }

  /** Gives an element attributes its type does not have. */
  addAttributes(node: FileNode, more: Attribute[]) {
    node.data.attributes = [...(node.data.attributes as Attribute[]), ...more];
  }

  /** The attributes of a type with those of the types it specializes, which come first. */
  private attributesOf(typeName: string): Attribute[] {
    const own = this.library.metamodel.types.find((candidate) => candidate.name === typeName)?.attributes ?? [];
    const inherited = this.library.metamodel.relations
      .filter((relation) => relation.edgeType === "generalization" && relation.source === typeName)
      .flatMap((relation) => this.attributesOf(relation.target));
    return [...inherited.filter(({ name }) => !own.some((attribute) => attribute.name === name)), ...own];
  }

  /** An element of the same type and name is the same element. */
  element(typeName: string, name: string, values: Record<string, string>, position: { x: number; y: number }, description = "") {
    const type = this.library.metamodel.types.find((candidate) => candidate.name === typeName);
    if (!type) throw new Error(`${this.library.id}: no type ${typeName}`);
    const id = this.ids.idOf("node", `element:${typeName}:${name}`);
    const existing = this.nodes.get(id);
    if (existing) return existing;
    const attributes = this.attributesOf(typeName);
    const unknown = Object.keys(values).filter((key) => !attributes.some((definition) => definition.name === key));
    if (unknown.length > 0) throw new Error(`${this.library.id}: ${typeName} has no ${unknown.join(", ")}`);
    const node: FileNode = {
      id,
      projectId: MODEL,
      type: "part",
      data: {
        icon: type.icon,
        type: type.name,
        color: type.color,
        label: name,
        typeId: `mm:${MM}:${this.ids.typeId(type.name)}`,
        ...(description ? { description } : {}),
        ...type.style,
        inheritStyle: true,
        attributes: attributes.map((definition) => ({ ...definition, value: values[definition.name] ?? definition.value })),
      },
      position,
      parentId: null,
    };
    this.nodes.set(id, node);
    return node;
  }

  link(label: string, source: FileNode, target: FileNode, values: Record<string, string> = {}, handles: [string, string] = ["right", "left"]) {
    const relation = this.library.metamodel.relations.find((candidate) => candidate.label === label && candidate.edgeType !== "generalization");
    if (!relation) throw new Error(`${this.library.id}: no relationship ${label}`);
    const attributes = relation.attributes ?? [];
    this.edges.push({
      id: this.ids.idOf("edge", `${label}:${source.id}:${target.id}`),
      source: source.id,
      target: target.id,
      edgeType: "association",
      sourceHandle: handles[0],
      targetHandle: handles[1],
      data: {
        edgeType: "association",
        label,
        relationId: `mm:${MM}:${this.ids.relationId(relation)}`,
        ...(attributes.length > 0
          ? { attributes: attributes.map((definition) => ({ ...definition, value: values[definition.name] ?? "" })) }
          : {}),
      },
    });
  }

  view(id: number, name: string, description: string) {
    return {
      id,
      projectId: MODEL,
      name,
      description,
      viewType: "view",
      modelRules: [],
      nodes: Array.from(this.nodes.values()),
      edges: this.edges,
    };
  }
}

export function libraryFile(library: LibraryDef, exampleViews: ReturnType<ExampleDiagram["view"]>[]) {
  const { typeId, relationId } = libraryIds(library.id);
  const { metamodel } = library;
  const typeNames = new Set(metamodel.types.map((type) => type.name));
  for (const relation of metamodel.relations) {
    if (!typeNames.has(relation.source) || !typeNames.has(relation.target)) {
      throw new Error(`${library.id}: relationship ${relation.label} joins an unknown type`);
    }
  }
  return {
    template: {
      id: library.id,
      name: library.name,
      description: library.description,
      library: { version: library.version },
    },
    export: { version: 1, kind: "instance-model" },
    project: {
      id: MODEL,
      name: library.example.name,
      description: library.example.description,
      projectType: "instance",
      referencedMetamodels: [MM],
      metamodelSetup: null,
    },
    views: exampleViews,
    patterns: [],
    referencedMetamodels: [
      {
        project: {
          id: MM,
          name: metamodel.name,
          description: metamodel.description,
          projectType: "metamodel",
          referencedMetamodels: [],
          metamodelSetup: null,
          ...(metamodel.symbols ? { symbols: metamodel.symbols } : {}),
          ...(metamodel.sheets ? { sheets: metamodel.sheets } : {}),
        },
        views: [
          {
            id: 1,
            projectId: MM,
            name: "Types",
            description: `The types of ${metamodel.name} and how they relate.`,
            viewType: "view",
            modelRules: metamodel.rules.map((rule) => {
              if (!typeNames.has(rule.type)) throw new Error(`${library.id}: rule ${rule.name} names an unknown type`);
              // A rule in a metamodel names its type as node:<element>.
              return { id: rule.id, name: rule.name, enabled: true, targetType: `node:${typeId(rule.type)}`, expression: rule.expression, outcome: rule.outcome };
            }),
            nodes: metamodel.types.map((type) => ({
              id: typeId(type.name),
              projectId: MM,
              type: type.nodeType,
              data: {
                icon: type.icon,
                type: type.kind,
                color: type.color,
                ...type.style,
                ...(type.abstract ? { abstract: true } : {}),
                label: type.name,
                description: type.description,
                ...(type.attributes.length > 0 ? { attributes: type.attributes } : {}),
              },
              position: type.position,
              parentId: null,
            })),
            edges: metamodel.relations.map((relation) => {
              const edgeType = relation.edgeType ?? "association";
              const attributes = relation.attributes ?? [];
              return {
                id: relationId(relation),
                source: typeId(relation.source),
                target: typeId(relation.target),
                edgeType,
                sourceHandle: relation.sourceHandle ?? "right",
                targetHandle: relation.targetHandle ?? "left",
                data: {
                  edgeType,
                  ...(edgeType === "generalization" ? {} : { label: relation.label }),
                  ...(relation.notation ? { notation: relation.notation } : {}),
                  ...(relation.strokeColor ? { strokeColor: relation.strokeColor } : {}),
                  ...(relation.strokeWidth ? { strokeWidth: relation.strokeWidth } : {}),
                  ...(attributes.length > 0 ? { attributes } : {}),
                },
              };
            }),
          },
        ],
        patterns: [],
      },
    ],
  };
}

export function writeLibraryFile(id: string, file: unknown) {
  const target = path.join(path.dirname(fileURLToPath(import.meta.url)), `../../server/templates/library/${id}.json`);
  writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`);
  console.log(`Wrote ${target}`);
}
