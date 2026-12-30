import { isCalculatedKind, isCheckKind } from "./attribute-kinds";
import { cleanMetadata, type AttributeMetadataEntry } from "./attribute-metadata";
import { canHaveRange, cleanRange, rangeWithUnit, sameBounds, type AttributeRange } from "./attribute-range";
import { givenRelationship, type CheckRelationship } from "./requirement-check";
import { readProjectSymbols } from "./symbols";
import { relationshipKey } from "./relationship-copies";
import type { ModelRule } from "./contracts";
import { displayRuleCondition, type RuleTextContext } from "./rule-text";
import { parseMultiselectValue } from "./attribute-values";
import { metaRelationIdOf } from "./relationships";
import { parseMultiplicityRange, parseRelationshipMultiplicity, type MultiplicityRange } from "./multiplicity";

/*
 * Exports a metamodel as an Ecore model (EMOF as implemented by EMF), and a
 * model as an XMI file whose elements are instances of that Ecore model.
 * Browser-safe: no database imports.
 *
 * What maps onto Ecore directly:
 *   metamodel project            -> EPackage (referenced metamodels -> sub-packages)
 *   type                         -> EClass (abstract flag; Generalization -> eSuperTypes)
 *   text / number / yes-no / date -> EAttribute of EString / EDouble / EBoolean / EDate
 *   list / multiselect           -> EAttribute typed by a generated EEnum, upper bound 1 / *
 *   Derived / Related Formula    -> derived, volatile, transient, unchangeable EAttribute
 *   Check                        -> EString attribute that holds the check's text
 *   relationship                 -> EReference on the source type; Composition is containment;
 *                                   multiplicity -> lower/upper bounds; role names -> reference names;
 *                                   a source role or source multiplicity adds the opposite reference
 *   relationship with attributes -> also a link EClass (association class, reified) with
 *                                   `source`, `target` and the attributes
 *   description                  -> GenModel documentation annotation, as EMF tools show it
 * What Ecore has no place for goes into EAnnotations whose source starts with
 * `urn:symlit:` (kinds, style, units, formulas, rules, relationship kinds,
 * Same as), so that nothing is lost and EMF tools still load the file.
 *
 * Every class specializes a generated root class `Element` (name, description),
 * the two features every Symlit element has.
 */

export const ECORE_NS = "http://www.eclipse.org/emf/2002/Ecore";
const GENMODEL_SOURCE = "http://www.eclipse.org/emf/2002/GenModel";
export const SYMLIT_SOURCE = {
  metamodel: "urn:symlit:metamodel",
  type: "urn:symlit:type",
  attribute: "urn:symlit:attribute",
  relationship: "urn:symlit:relationship",
  rule: "urn:symlit:rule",
  sameAs: "urn:symlit:same-as",
  link: "urn:symlit:link",
  symbol: "urn:symlit:symbol",
} as const;
/** The class every exported class specializes. */
export const ROOT_CLASS = "Element";

// --- input ------------------------------------------------------------------

export interface EcoreSourceNode {
  id: string;
  /** The project the element belongs to (a type placed from another metamodel keeps its own). */
  projectId?: number | null;
  type?: string | null;
  position?: { x: number; y: number } | null;
  data?: unknown;
}

export interface EcoreSourceEdge {
  id: string;
  source: string;
  target: string;
  edgeType?: string | null;
  data?: unknown;
}

export interface EcoreSourceView {
  name: string;
  modelRules?: ModelRule[] | null;
  nodes: EcoreSourceNode[];
  edges: EcoreSourceEdge[];
}

export interface EcoreSourceProject {
  project: {
    id: number;
    name: string;
    description?: string | null;
    projectType?: string;
    referencedMetamodels?: number[] | null;
    /** Custom symbols (shared/symbols.ts), written once per package. */
    symbols?: unknown;
    /** What neither file has a place for: counted at its top, so that nothing goes without a word (#388). */
    sheets?: unknown;
    balanceSpaces?: unknown;
    valueLists?: unknown;
  };
  views: EcoreSourceView[];
}

// --- small helpers ----------------------------------------------------------

type Rec = Record<string, unknown>;
const recordOf = (value: unknown): Rec =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : {};
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const words = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);

/** A Java-style identifier: `PascalCase` for classifiers, `camelCase` for features. */
export function identifier(value: string, style: "class" | "feature" | "literal", fallback: string): string {
  const parts = words(value);
  if (parts.length === 0) return fallback;
  let name: string;
  if (style === "literal") {
    name = parts.join("_");
  } else {
    // Words keep their inner capitals ("PPR element" -> PPRElement / pprElement).
    const joined = parts.map((part) => part[0].toUpperCase() + part.slice(1)).join("");
    name = style === "class" ? joined : lowerFirst(joined);
  }
  return /^[0-9]/.test(name) ? `_${name}` : name;
}

const lowerFirst = (value: string) => {
  // "PPRElement" -> "pprElement", "Product" -> "product".
  const leadingCaps = /^[A-Z]+/.exec(value)?.[0] ?? "";
  if (leadingCaps.length <= 1) return value.charAt(0).toLowerCase() + value.slice(1);
  const keep = leadingCaps.length === value.length ? leadingCaps.length : leadingCaps.length - 1;
  return value.slice(0, keep).toLowerCase() + value.slice(keep);
};

/** Gives `wanted` a number when it is taken (`name`, `name2`, ...), and takes it. */
const claim = (wanted: string, taken: Set<string>) => {
  let name = wanted;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${wanted}${n}`;
  taken.add(name.toLowerCase());
  return name;
};

const countOf = (value: unknown) => (Array.isArray(value) ? value.length : 0);

/** "3 sheets", "1 sheet". */
const counted = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What of a project no Ecore or XMI file has a place for, a sentence for each kind. */
const notWritten = ({ name, sheets, balanceSpaces, valueLists }: EcoreSourceProject["project"]): string[] => [
  ...(countOf(sheets) ? [`${counted(countOf(sheets), "sheet")} of "${name}" left out.`] : []),
  ...(countOf(balanceSpaces) ? [`${counted(countOf(balanceSpaces), "balance space")} of "${name}" left out.`] : []),
  ...(countOf(valueLists) ? [`${counted(countOf(valueLists), "list")} of "${name}" left out: a value for each entry is an attribute of its own.`] : []),
];

const comment = (value: string) => `<!-- ${value.replace(/--/g, "–")} -->\n`;

export const xmlEscape = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\r?\n/g, "&#10;")
    .replace(/\t/g, "&#9;")
    // Characters XML 1.0 does not allow at all.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

const attrs = (values: Record<string, string | number | boolean | undefined | null>) =>
  Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => ` ${key}="${xmlEscape(String(value))}"`)
    .join("");

// --- multiplicities -----------------------------------------------------------

export interface Bounds {
  lower: number;
  /** -1: unbounded, as in Ecore. */
  upper: number;
}

const toBounds = (range: MultiplicityRange | undefined): Bounds | undefined =>
  range ? { lower: range.min, upper: range.max ?? -1 } : undefined;

/** `1`, `0..1`, `2..*`, `*` (the notation of the relationship's Multiplicity field, shared/multiplicity.ts). */
export function parseRange(value: string): Bounds | undefined {
  return toBounds(parseMultiplicityRange(value));
}

/** One range (the target end) or `<source end> : <target end>`; text that is neither gives nothing. */
export function parseMultiplicity(value: unknown): { source?: Bounds; target?: Bounds } {
  if (typeof value !== "string") return {};
  const parsed = parseRelationshipMultiplicity(value);
  const source = toBounds(parsed.source);
  const target = toBounds(parsed.target);
  return { ...(source ? { source } : {}), ...(target ? { target } : {}) };
}

// --- the plan: what each Symlit thing is called in Ecore ------------------------

interface AttributePlan {
  id: string;
  name: string;
  original: string;
  type: string;
  ecoreType: string;
  enumName?: string;
  literals?: Array<{ name: string; original: string }>;
  many: boolean;
  derived: boolean;
  defaultValue?: string;
  unit?: string;
  formula?: string;
  /** The relationship a check is read over, when it is not one of the usual ones. */
  checks?: CheckRelationship;
  /** What the element starts with, of a kind Ecore has no default value for: a date, a lookup table. */
  start?: string;
  unique?: boolean;
  range?: AttributeRange;
  metadata: AttributeMetadataEntry[];
  description?: string;
}

interface ReferencePlan {
  name: string;
  edgeId: string;
  kind: string;
  label: string;
  /** The class it points to (a node id). */
  targetNode: string;
  bounds: Bounds;
  containment: boolean;
  opposite?: string;
  /** This reference is the opposite end that a relationship adds; it carries no annotation of its own. */
  isOpposite?: boolean;
  description?: string;
  details: Record<string, string>;
}

interface ClassPlan {
  nodeId: string;
  name: string;
  original: string;
  packageKey: number;
  abstract: boolean;
  supers: string[];
  description?: string;
  details: Record<string, string>;
  attributes: AttributePlan[];
  /** The names, in lower case, of the inherited attributes that it redefines with a value to start with. */
  redefinedStarts: Set<string>;
  references: ReferencePlan[];
  annotations: string[];
}

interface LinkPlan {
  name: string;
  packageKey: number;
  edgeId: string;
  sourceNode: string;
  targetNode: string;
  referenceName: string;
  attributes: AttributePlan[];
}

interface EnumPlan {
  name: string;
  packageKey: number;
  literals: Array<{ name: string; original: string }>;
}

interface PackagePlan {
  key: number;
  name: string;
  nsURI: string;
  nsPrefix: string;
  original: string;
  description?: string;
  classifierNames: Set<string>;
  annotations: string[];
}

export interface EcorePlan {
  root: PackagePlan;
  packages: Map<number, PackagePlan>;
  classes: Map<string, ClassPlan>;
  links: LinkPlan[];
  enums: EnumPlan[];
  /** The metamodel relationship (edge id) each reference was made from. */
  referenceByEdge: Map<string, { owner: string; name: string; containment: boolean; edgeId: string }>;
  /** Relationships of the metamodels, for matching a model's relationships by label. */
  relationships: Array<{ edgeId: string; kind: string; label: string; source: string; target: string }>;
  notes: string[];
}

const TYPE_NODE = /def$/;
/** A type's style settings (client/src/lib/element-style.ts) and the numeric ones among them. */
export const STYLE_KEYS = ["icon", "color", "borderWidth", "borderStyle", "shape", "fill", "showTypeLabel", "descriptionOnCard"] as const;
const isTypeNode = (node: EcoreSourceNode) => typeof node.type === "string" && TYPE_NODE.test(node.type);

const nsSlug = (value: string, fallback: string) => identifier(value, "feature", fallback).toLowerCase();

/** The namespace URI a metamodel of this name exports with: how an XMI file names the metamodel it is an instance of. */
export const metamodelNsURI = (name: string) => `urn:symlit:metamodel:${nsSlug(name, "metamodel")}`;

const ecoreType = (name: string) => `ecore:EDataType ${ECORE_NS}#//${name}`;

const dataTypeOf = (type: string) => {
  switch (type) {
    case "number":
    case "derived":
    case "related":
    case "stock":
      return ecoreType("EDouble");
    case "boolean":
      return ecoreType("EBoolean");
    case "date":
      return ecoreType("EDate");
    default:
      return ecoreType("EString");
  }
};

const edgeKindOf = (edge: EcoreSourceEdge) => text(edge.edgeType) || text(recordOf(edge.data).edgeType) || "association";

/**
 * Decides every name of the export: packages, classes, features, enums. The
 * model export uses the same plan, so its elements fit the metamodel export.
 */
export function planEcore(main: EcoreSourceProject, referenced: EcoreSourceProject[] = []): EcorePlan {
  const notes: string[] = [];
  const projects = [main, ...referenced.filter((entry) => entry.project.id !== main.project.id)];
  const projectById = new Map(projects.map((entry) => [entry.project.id, entry]));

  // Packages: the main metamodel is the root, every other one a sub-package.
  const packages = new Map<number, PackagePlan>();
  const rootSlug = nsSlug(main.project.name, "metamodel");
  const makePackage = (key: number, name: string, description: string | undefined, isRoot: boolean, taken: Set<string>): PackagePlan => {
    const packageName = claim(identifier(name, "feature", `metamodel${key}`), taken);
    const slug = packageName.toLowerCase();
    return {
      key,
      name: packageName,
      nsURI: isRoot ? `urn:symlit:metamodel:${rootSlug}` : `urn:symlit:metamodel:${rootSlug}:${slug}`,
      nsPrefix: isRoot ? slug : `${rootSlug}.${slug}`,
      original: name,
      description,
      classifierNames: new Set(),
      annotations: [],
    };
  };
  const subPackageNames = new Set<string>();
  const root = makePackage(main.project.id, main.project.name, text(main.project.description) || undefined, true, new Set());
  subPackageNames.add(root.name.toLowerCase());
  packages.set(main.project.id, root);
  root.classifierNames.add(ROOT_CLASS.toLowerCase());
  const packageOf = (key: number) => {
    let found = packages.get(key);
    if (!found) {
      const entry = projectById.get(key);
      found = makePackage(key, entry?.project.name ?? `metamodel ${key}`, text(entry?.project.description) || undefined, false, subPackageNames);
      if (!entry) notes.push(`Types of metamodel ${key} are placed in this metamodel, but that metamodel was not included; only what this metamodel shows of them is exported.`);
      packages.set(key, found);
    }
    return found;
  };

  // Types, each once, in the package of the project that owns it.
  const typeNodes = new Map<string, { node: EcoreSourceNode; owner: number; diagram: string; fromOwner: boolean }>();
  for (const entry of projects) {
    for (const view of entry.views) {
      for (const node of view.nodes) {
        if (!isTypeNode(node)) continue;
        const owner = node.projectId ?? entry.project.id;
        const fromOwner = owner === entry.project.id;
        const known = typeNodes.get(node.id);
        // The owner's own copy wins over one placed in another metamodel.
        if (!known || (!known.fromOwner && fromOwner)) typeNodes.set(node.id, { node, owner, diagram: view.name, fromOwner });
      }
    }
  }

  const classes = new Map<string, ClassPlan>();
  // Owner first so packages are created in the order of the input.
  const ordered = Array.from(typeNodes.values()).sort(
    (a, b) => projects.findIndex((entry) => entry.project.id === a.owner) - projects.findIndex((entry) => entry.project.id === b.owner),
  );
  for (const { node, owner, diagram } of ordered) {
    const data = recordOf(node.data);
    const pkg = packageOf(owner);
    const original = text(data.label) || node.id;
    const name = claim(identifier(original, "class", "Type"), pkg.classifierNames);
    const details: Record<string, string> = { id: node.id };
    if (name !== original) details.name = original;
    if (text(data.type)) details.kind = text(data.type);
    if (node.type) details.nodeType = node.type;
    for (const key of STYLE_KEYS) {
      const value = data[key];
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") details[key] = String(value);
    }
    // Where it is drawn: Symlit's diagram, kept so an import draws it there again.
    details.diagram = diagram;
    if (node.position && Number.isFinite(node.position.x) && Number.isFinite(node.position.y)) {
      details.x = String(Math.round(node.position.x));
      details.y = String(Math.round(node.position.y));
    }
    classes.set(node.id, {
      nodeId: node.id,
      name,
      original,
      packageKey: owner,
      abstract: data.abstract === true,
      supers: [],
      description: text(data.description) || undefined,
      details,
      attributes: [],
      redefinedStarts: new Set(),
      references: [],
      annotations: [],
    });
  }

  // Generalizations: edges and a type's own `typeId` (a type specializing one of a referenced metamodel).
  const relationships: EcorePlan["relationships"] = [];
  const allEdges: Array<{ edge: EcoreSourceEdge; project: EcoreSourceProject; diagram: string }> = [];
  const seenEdges = new Set<string>();
  for (const entry of projects) {
    for (const view of entry.views) {
      for (const edge of view.edges) {
        // A relationship shown in several diagrams is one relationship (#130).
        if (seenEdges.has(relationshipKey(edge))) continue;
        seenEdges.add(relationshipKey(edge));
        if (!classes.has(edge.source) || !classes.has(edge.target)) continue;
        allEdges.push({ edge, project: entry, diagram: view.name });
      }
    }
  }
  const addSuper = (child: string, parent: string) => {
    const plan = classes.get(child);
    if (!plan || !classes.has(parent) || child === parent || plan.supers.includes(parent)) return;
    plan.supers.push(parent);
  };
  for (const { edge } of allEdges) if (edgeKindOf(edge) === "generalization") addSuper(edge.source, edge.target);
  for (const { node } of typeNodes.values()) {
    const parent = text(recordOf(node.data).typeId);
    if (parent) addSuper(node.id, parent.replace(/^mm:\d+:(\d+:)?/, ""));
  }
  // Ecore does not allow a class to be its own ancestor: a cycle loses its last link.
  const ancestorsOf = (nodeId: string) => {
    const result = new Set<string>();
    const stack = [...(classes.get(nodeId)?.supers ?? [])];
    while (stack.length > 0) {
      const next = stack.pop()!;
      if (result.has(next)) continue;
      result.add(next);
      stack.push(...(classes.get(next)?.supers ?? []));
    }
    return result;
  };
  for (const plan of classes.values()) {
    plan.supers = plan.supers.filter((parent) => {
      const cyclic = ancestorsOf(parent).has(plan.nodeId) || parent === plan.nodeId;
      if (cyclic) notes.push(`"${plan.original}" and "${classes.get(parent)?.original}" specialize each other; Ecore allows no cycle, so "${plan.original}" does not specialize "${classes.get(parent)?.original}" in the export.`);
      return !cyclic;
    });
  }

  // Classes in order: general ones first, so feature names can avoid the inherited ones.
  const topo: ClassPlan[] = [];
  const visited = new Set<string>();
  const visit = (plan: ClassPlan) => {
    if (visited.has(plan.nodeId)) return;
    visited.add(plan.nodeId);
    for (const parent of plan.supers) visit(classes.get(parent)!);
    topo.push(plan);
  };
  for (const plan of classes.values()) visit(plan);

  const featureNames = new Map<string, Set<string>>();
  const namesFor = (plan: ClassPlan) => {
    let names = featureNames.get(plan.nodeId);
    if (!names) {
      names = new Set(["name", "description"]);
      for (const ancestor of ancestorsOf(plan.nodeId)) for (const name of featureNames.get(ancestor) ?? []) names.add(name);
      featureNames.set(plan.nodeId, names);
    }
    return names;
  };

  const enums: EnumPlan[] = [];
  const attributePlan = (raw: Rec, owner: ClassPlan | LinkPlan, taken: Set<string>): AttributePlan | null => {
    const original = text(raw.name);
    if (!original) return null;
    const type = text(raw.type) || "string";
    const plan: AttributePlan = {
      id: text(raw.id) || original,
      name: claim(identifier(original, "feature", "attribute"), taken),
      original,
      type,
      ecoreType: dataTypeOf(type),
      many: type === "multiselect",
      // What a check holds is its text, which each requirement has its own of; whether it is met is not exported.
      derived: isCalculatedKind(type) && !isCheckKind(type),
      checks: isCheckKind(type) ? (givenRelationship(raw) ?? undefined) : undefined,
      unit: text(raw.unit) || undefined,
      formula: text(raw.formula) || undefined,
      unique: raw.unique === true,
      range: canHaveRange(type) ? cleanRange(raw.range) : undefined,
      metadata: cleanMetadata(raw.metadata),
      description: text(raw.description) || undefined,
    };
    if (type === "list" || type === "multiselect") {
      const pkg = packages.get(owner.packageKey)!;
      const options = Array.isArray(raw.options) ? raw.options.filter((option): option is string => typeof option === "string" && !!option.trim()) : [];
      const literalNames = new Set<string>();
      const literals = options.map((option) => ({ name: claim(identifier(option, "literal", "value"), literalNames), original: option }));
      const enumName = claim(`${owner.name}${identifier(original, "class", "Value")}`, pkg.classifierNames);
      enums.push({ name: enumName, packageKey: owner.packageKey, literals });
      plan.enumName = enumName;
      plan.literals = literals;
    }
    if (isCheckKind(type)) plan.defaultValue = plan.formula;
    const value = text(raw.value);
    if (value && !plan.derived) {
      if (type === "number" && Number.isFinite(Number(value))) plan.defaultValue = String(Number(value));
      else if (type === "boolean") plan.defaultValue = /^(true|yes|ja|1)$/i.test(value) ? "true" : "false";
      else if (type === "list") plan.defaultValue = plan.literals?.find((literal) => literal.original === value)?.name;
      else if (type === "string") plan.defaultValue = value;
      else if (type === "date" || type === "table") plan.start = value;
    }
    return plan;
  };

  for (const plan of topo) {
    const data = recordOf(typeNodes.get(plan.nodeId)?.node.data);
    const names = namesFor(plan);
    const inherited = new Set(Array.from(names));
    const attributes = Array.isArray(data.attributes) ? data.attributes.map(recordOf) : [];
    const redefined: string[] = [];
    const redefinedRaw: Array<{ index: number; attribute: Rec }> = [];
    for (const [index, raw] of attributes.entries()) {
      const name = identifier(text(raw.name), "feature", "attribute");
      // An attribute copied from a general type, or one that redefines it, is the general type's attribute in Ecore.
      const fromAncestor = recordOf(raw.inheritedFrom).nodeId;
      if ((typeof fromAncestor === "string" && ancestorsOf(plan.nodeId).has(fromAncestor)) || (inherited.has(name.toLowerCase()) && name !== "name" && name !== "description")) {
        redefined.push(text(raw.name));
        redefinedRaw.push({ index, attribute: raw });
        if (text(raw.value)) plan.redefinedStarts.add(name.toLowerCase());
        continue;
      }
      const attribute = attributePlan(raw, plan, names);
      if (attribute) plan.attributes.push(attribute);
    }
    if (redefined.length > 0) {
      plan.details.inheritedAttributes = redefined.join(", ");
      // Kept whole, so an import gives the type its own copy (and default value) again.
      plan.details.redefinedAttributes = JSON.stringify(redefinedRaw);
    }
  }

  // Relationships between types.
  const referenceByEdge: EcorePlan["referenceByEdge"] = new Map();
  const links: LinkPlan[] = [];
  for (const { edge, project, diagram } of allEdges) {
    const kind = edgeKindOf(edge);
    if (kind === "generalization") continue;
    const data = recordOf(edge.data);
    const source = classes.get(edge.source)!;
    const target = classes.get(edge.target)!;
    const label = text(data.label);
    if (kind === "equivalence") {
      const correspondences = Array.isArray(data.correspondences) ? data.correspondences : [];
      const relationCorrespondences = Array.isArray(data.relationCorrespondences) ? data.relationCorrespondences : [];
      source.annotations.push(
        annotation(SYMLIT_SOURCE.sameAs, { id: edge.id, ...(label ? { label } : {}), ...(correspondences.length ? { correspondences: JSON.stringify(correspondences) } : {}), ...(relationCorrespondences.length ? { relationCorrespondences: JSON.stringify(relationCorrespondences) } : {}), diagram, ...(project.project.id !== source.packageKey ? { definedIn: String(project.project.id) } : {}) }, [
          classRefPlaceholder(target.nodeId),
        ]),
      );
      continue;
    }
    relationships.push({ edgeId: edge.id, kind, label, source: edge.source, target: edge.target });
    const multiplicity = parseMultiplicity(data.multiplicity);
    const containment = kind === "composition";
    const sourceNames = namesFor(source);
    const wanted = text(data.targetRole) || label || target.original;
    const name = claim(identifier(wanted, "feature", "reference"), sourceNames);
    const details: Record<string, string> = { id: edge.id, kind };
    if (label) details.label = label;
    if (text(data.multiplicity)) details.multiplicity = text(data.multiplicity);
    if (text(data.variability)) details.variability = text(data.variability);
    if (text(data.sourceRole)) details.sourceRole = text(data.sourceRole);
    if (text(data.targetRole)) details.targetRole = text(data.targetRole);
    if (project.project.id !== source.packageKey) details.definedIn = String(project.project.id);
    details.diagram = diagram;
    const reference: ReferencePlan = {
      name,
      edgeId: edge.id,
      kind,
      label,
      targetNode: target.nodeId,
      bounds: multiplicity.target ?? { lower: 0, upper: -1 },
      containment,
      description: text(data.description) || undefined,
      details,
    };
    source.references.push(reference);
    referenceByEdge.set(edge.id, { owner: source.nodeId, name, containment, edgeId: edge.id });

    const sourceRole = text(data.sourceRole);
    if (sourceRole || multiplicity.source || containment) {
      // The other end, navigable from the target: a container reference for a composition.
      if (!(containment && !sourceRole && !multiplicity.source)) {
        const oppositeName = claim(identifier(sourceRole || `${label || "related"} ${source.original}`, "feature", "reference"), namesFor(target));
        let bounds = multiplicity.source ?? { lower: 0, upper: -1 };
        if (containment && (bounds.upper === -1 || bounds.upper > 1)) {
          // A part has at most one whole in Ecore.
          bounds = { lower: Math.min(bounds.lower, 1), upper: 1 };
          details.containerBounds = "Ecore allows one container: the opposite end is limited to 1.";
        }
        reference.opposite = oppositeName;
        target.references.push({
          name: oppositeName,
          edgeId: edge.id,
          kind,
          label,
          targetNode: source.nodeId,
          bounds,
          containment: false,
          opposite: name,
          isOpposite: true,
          details: {},
        });
      }
    }

    // Relationship attributes: the relationship reified as a link class.
    const linkAttributes = Array.isArray(data.attributes) ? data.attributes.map(recordOf) : [];
    if (linkAttributes.length > 0) {
      const pkg = packages.get(source.packageKey)!;
      const link: LinkPlan = {
        name: claim(`${source.name}${identifier(label || name, "class", "Link")}Link`, pkg.classifierNames),
        packageKey: source.packageKey,
        edgeId: edge.id,
        sourceNode: source.nodeId,
        targetNode: target.nodeId,
        referenceName: name,
        attributes: [],
      };
      const taken = new Set(["name", "description", "source", "target"]);
      for (const raw of linkAttributes) {
        const attribute = attributePlan(raw, link, taken);
        if (attribute) link.attributes.push(attribute);
      }
      links.push(link);
    }
  }

  return { root, packages, classes, links, enums, referenceByEdge, relationships, notes };
}

// --- writing Ecore ------------------------------------------------------------

const CLASS_REF = "\u0000class:";
const classRefPlaceholder = (nodeId: string) => `${CLASS_REF}${nodeId}`;

function annotation(source: string, details: Record<string, string | undefined>, references: string[] = []) {
  const entries = Object.entries(details).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== "");
  if (entries.length === 0 && references.length === 0) return "";
  const body = entries.map(([key, value]) => `<details${attrs({ key, value })}/>`).join("");
  const refs = references.length ? ` references="${references.join(" ")}"` : "";
  return `<eAnnotations${attrs({ source })}${refs}>${body}</eAnnotations>`;
}

const documentation = (description?: string) => (description ? annotation(GENMODEL_SOURCE, { documentation: description }) : "");

function packagePath(plan: EcorePlan, key: number) {
  return key === plan.root.key ? "#/" : `#//${plan.packages.get(key)!.name}`;
}

function classifierRef(plan: EcorePlan, key: number, name: string) {
  return `${packagePath(plan, key)}/${name}`;
}

function classRef(plan: EcorePlan, nodeId: string) {
  const target = plan.classes.get(nodeId)!;
  return classifierRef(plan, target.packageKey, target.name);
}

const resolveClassRefs = (plan: EcorePlan, xml: string) =>
  // eslint-disable-next-line no-control-regex
  xml.replace(/\u0000class:([^\s"]+)/g, (_match, nodeId: string) => classRef(plan, nodeId));

function writeAttribute(plan: EcorePlan, owner: { packageKey: number }, attribute: AttributePlan) {
  const type = attribute.enumName ? classifierRef(plan, owner.packageKey, attribute.enumName) : attribute.ecoreType;
  const details: Record<string, string | undefined> = {
    id: attribute.id,
    kind: attribute.type,
    name: attribute.name !== attribute.original ? attribute.original : undefined,
    unit: attribute.unit,
    formula: attribute.formula,
    checkRelationship: attribute.checks?.relationship,
    checkDirection: attribute.checks?.direction,
    start: attribute.start,
    unique: attribute.unique ? "true" : undefined,
    range: attribute.range ? JSON.stringify(attribute.range) : undefined,
    metadata: attribute.metadata.length > 0 ? JSON.stringify(attribute.metadata) : undefined,
  };
  return (
    `<eStructuralFeatures xsi:type="ecore:EAttribute"${attrs({
      name: attribute.name,
      upperBound: attribute.many ? -1 : undefined,
      eType: type,
      defaultValueLiteral: attribute.defaultValue,
      changeable: attribute.derived ? "false" : undefined,
      volatile: attribute.derived ? "true" : undefined,
      transient: attribute.derived ? "true" : undefined,
      derived: attribute.derived ? "true" : undefined,
    })}>` +
    documentation(attribute.description) +
    annotation(SYMLIT_SOURCE.attribute, details) +
    `</eStructuralFeatures>`
  );
}

function writeReference(plan: EcorePlan, owner: ClassPlan, reference: ReferencePlan) {
  const opposite = reference.opposite ? `${classRef(plan, reference.targetNode)}/${reference.opposite}` : undefined;
  return (
    `<eStructuralFeatures xsi:type="ecore:EReference"${attrs({
      name: reference.name,
      lowerBound: reference.bounds.lower || undefined,
      upperBound: reference.bounds.upper === 1 ? undefined : reference.bounds.upper,
      eType: classRef(plan, reference.targetNode),
      containment: reference.containment ? "true" : undefined,
      eOpposite: opposite,
    })}>` +
    (reference.isOpposite ? "" : documentation(reference.description) + annotation(SYMLIT_SOURCE.relationship, reference.details)) +
    `</eStructuralFeatures>`
  );
}

function ruleText(rule: ModelRule, context: RuleTextContext) {
  if (rule.expression !== undefined) {
    try {
      return displayRuleCondition(rule.expression, context);
    } catch {
      return rule.expression;
    }
  }
  if (rule.condition) return JSON.stringify(rule.condition);
  return rule.check ?? "";
}

function ruleAnnotations(plan: EcorePlan, main: EcoreSourceProject, referenced: EcoreSourceProject[]) {
  const allAttributes = Array.from(plan.classes.values()).flatMap((entry) => entry.attributes.map((attribute) => ({ id: attribute.id, name: attribute.original })));
  const context: RuleTextContext = {
    types: Array.from(plan.classes.values()).map((entry) => ({ value: entry.nodeId, label: entry.original, preferred: true })),
    ownAttributes: allAttributes,
    relatedAttributes: allAttributes,
    relationCandidates: () => [],
    relationName: (id) => plan.relationships.find((relationship) => relationship.edgeId === metaRelationIdOf(id))?.label || undefined,
  };
  for (const entry of [main, ...referenced]) {
    const pkg = plan.packages.get(entry.project.id);
    if (!pkg) continue;
    for (const view of entry.views) {
      for (const rule of view.modelRules ?? []) {
        const targetId = rule.targetType.replace(/^node:/, "").replace(/^mm:\d+:(\d+:)?/, "");
        const targetClass = plan.classes.get(targetId);
        const outcome = rule.outcome
          ? rule.outcome.kind === "tag"
            ? `tag: ${rule.outcome.label}`
            : `issue (${rule.outcome.severity}): ${rule.outcome.message ?? ""}`.trim()
          : rule.severity
            ? `issue (${rule.severity})`
            : undefined;
        const xml = annotation(SYMLIT_SOURCE.rule, {
          id: rule.id,
          name: rule.name,
          target: targetClass ? targetClass.name : rule.targetType,
          condition: ruleText(rule, context),
          outcome,
          colour: rule.outcome?.kind === "tag" ? rule.outcome.color : undefined,
          enabled: rule.enabled === false ? "false" : undefined,
          diagram: view.name,
        });
        // A rule about one type belongs to its class, as a constraint does; other rules to the package.
        if (targetClass) targetClass.annotations.push(xml);
        else pkg.annotations.push(xml);
      }
    }
  }
}

function writeClassifiers(plan: EcorePlan, key: number) {
  const parts: string[] = [];
  if (key === plan.root.key) {
    parts.push(
      `<eClassifiers xsi:type="ecore:EClass" name="${ROOT_CLASS}">` +
        documentation("What every Symlit element has: a name and a description. Every type of this metamodel specializes it.") +
        `<eStructuralFeatures xsi:type="ecore:EAttribute" name="name" eType="${ecoreType("EString")}"/>` +
        `<eStructuralFeatures xsi:type="ecore:EAttribute" name="description" eType="${ecoreType("EString")}"/>` +
        `</eClassifiers>`,
    );
  }
  for (const entry of plan.classes.values()) {
    if (entry.packageKey !== key) continue;
    const supers = entry.supers.length > 0 ? entry.supers.map((parent) => classRef(plan, parent)) : [`#//${ROOT_CLASS}`];
    parts.push(
      `<eClassifiers xsi:type="ecore:EClass"${attrs({ name: entry.name, abstract: entry.abstract ? "true" : undefined, eSuperTypes: supers.join(" ") })}>` +
        documentation(entry.description) +
        annotation(SYMLIT_SOURCE.type, entry.details) +
        entry.annotations.join("") +
        entry.attributes.map((attribute) => writeAttribute(plan, entry, attribute)).join("") +
        // The class's own relationships first, then the ends other relationships add to it.
        [...entry.references.filter((reference) => !reference.isOpposite), ...entry.references.filter((reference) => reference.isOpposite)]
          .map((reference) => writeReference(plan, entry, reference))
          .join("") +
        `</eClassifiers>`,
    );
  }
  for (const link of plan.links) {
    if (link.packageKey !== key) continue;
    parts.push(
      `<eClassifiers xsi:type="ecore:EClass"${attrs({ name: link.name, eSuperTypes: `#//${ROOT_CLASS}` })}>` +
        documentation(`A "${plan.classes.get(link.sourceNode)!.original}" relationship with its attributes (association class).`) +
        annotation(SYMLIT_SOURCE.link, { relationship: link.edgeId, reference: link.referenceName }) +
        `<eStructuralFeatures xsi:type="ecore:EReference" name="source" lowerBound="1" eType="${classRef(plan, link.sourceNode)}"/>` +
        `<eStructuralFeatures xsi:type="ecore:EReference" name="target" lowerBound="1" eType="${classRef(plan, link.targetNode)}"/>` +
        link.attributes.map((attribute) => writeAttribute(plan, link, attribute)).join("") +
        `</eClassifiers>`,
    );
  }
  for (const entry of plan.enums) {
    if (entry.packageKey !== key) continue;
    parts.push(
      `<eClassifiers xsi:type="ecore:EEnum"${attrs({ name: entry.name })}>` +
        entry.literals
          .map(
            (literal, index) =>
              `<eLiterals${attrs({ name: literal.name, value: index || undefined })}>` +
              (literal.name !== literal.original ? annotation(SYMLIT_SOURCE.attribute, { name: literal.original }) : "") +
              `</eLiterals>`,
          )
          .join("") +
        `</eClassifiers>`,
    );
  }
  return parts.join("");
}

/** The metamodel as an Ecore file (XMI 2.0), with the metamodels it builds on as sub-packages. */
export function metamodelToEcore(main: EcoreSourceProject, referenced: EcoreSourceProject[] = []): string {
  const plan = planEcore(main, referenced);
  ruleAnnotations(plan, main, referenced);
  for (const entry of [main, ...referenced]) {
    const pkg = plan.packages.get(entry.project.id);
    for (const symbol of pkg ? readProjectSymbols(entry.project.symbols) : []) {
      pkg!.annotations.push(
        annotation(SYMLIT_SOURCE.symbol, {
          id: symbol.id,
          name: symbol.name,
          kind: symbol.kind,
          followColour: String(symbol.followColour),
          data: symbol.data,
        }),
      );
    }
  }
  const root = plan.root;
  const subPackages = Array.from(plan.packages.values()).filter((pkg) => pkg.key !== root.key);
  const packageBody = (pkg: PackagePlan) =>
    documentation(pkg.description) +
    annotation(SYMLIT_SOURCE.metamodel, { name: pkg.original, project: String(pkg.key) }) +
    pkg.annotations.join("") +
    writeClassifiers(plan, pkg.key);
  const written = [main, ...referenced].filter((entry) => plan.packages.has(entry.project.id));
  const notes = [...plan.notes, ...written.flatMap((entry) => notWritten(entry.project))].map(comment).join("");
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<!-- Exported from Symlit: the metamodel "${root.original.replace(/--/g, "–")}" as an Ecore model. -->\n` +
    notes +
    `<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"` +
    ` xmlns:ecore="${ECORE_NS}"${attrs({ name: root.name, nsURI: root.nsURI, nsPrefix: root.nsPrefix })}>` +
    packageBody(root) +
    subPackages
      .map((pkg) => `<eSubpackages${attrs({ name: pkg.name, nsURI: pkg.nsURI, nsPrefix: pkg.nsPrefix })}>${packageBody(pkg)}</eSubpackages>`)
      .join("") +
    `</ecore:EPackage>\n`;
  return prettyPrint(resolveClassRefs(plan, xml));
}

// --- writing a model as XMI ---------------------------------------------------

/**
 * A model as an XMI file whose elements are instances of the metamodel export
 * (`metamodelToEcore` of the same metamodels). An element contained by a
 * Composition is written inside its whole, as XMI requires. Values that have
 * no attribute in the metamodel, and relationships the metamodel does not
 * define, are left out and counted in a comment at the top.
 */
export function modelToXmi(model: EcoreSourceProject, metamodels: EcoreSourceProject[]): string {
  const [first, ...rest] = metamodels;
  if (!first) throw new Error("A model can only be exported as XMI with the metamodel it uses.");
  const plan = planEcore(first, rest);
  const prefixOf = (key: number) => (key === plan.root.key ? plan.root.nsPrefix : plan.packages.get(key)!.nsPrefix);
  const used = new Set<number>([plan.root.key]);
  const skipped = { values: 0, relationships: 0, untyped: 0, containers: 0, repeated: 0, metadata: 0, ranges: 0, calculations: 0 };

  type Element = { node: EcoreSourceNode; cls?: ClassPlan };
  const elements = new Map<string, Element>();
  for (const view of model.views) {
    for (const node of view.nodes) {
      if (node.type !== "part" || elements.has(node.id)) continue;
      const typeId = text(recordOf(node.data).typeId).replace(/^mm:\d+:(\d+:)?/, "");
      const cls = plan.classes.get(typeId);
      if (!cls) skipped.untyped += 1;
      else used.add(cls.packageKey);
      elements.set(node.id, { node, cls });
    }
  }

  const ancestorsOf = (nodeId: string) => {
    const result = new Set<string>([nodeId]);
    const stack = [nodeId];
    while (stack.length > 0) for (const parent of plan.classes.get(stack.pop()!)?.supers ?? []) if (!result.has(parent)) { result.add(parent); stack.push(parent); }
    return result;
  };

  // Relationships -> references (by the metamodel relationship they were made from, else by label and types).
  const linkByEdge = new Map(plan.links.map((link) => [link.edgeId, link]));
  const linkValues: Array<{ id: string; link: LinkPlan; source: string; target: string; values: unknown[] }> = [];
  /** Per element, per reference name: the elements it points to, and the parts it contains. */
  const refs = new Map<string, Map<string, Set<string>>>();
  const contained = new Map<string, Map<string, Set<string>>>();
  const targetsOf = (index: Map<string, Map<string, Set<string>>>, owner: string, name: string) => {
    let byName = index.get(owner);
    if (!byName) index.set(owner, (byName = new Map()));
    let targets = byName.get(name);
    if (!targets) byName.set(name, (targets = new Set()));
    return targets;
  };
  const containerOf = new Map<string, string>();
  const seen = new Set<string>();
  for (const view of model.views) {
    for (const edge of view.edges) {
      if (seen.has(relationshipKey(edge))) continue;
      seen.add(relationshipKey(edge));
      const source = elements.get(edge.source);
      const target = elements.get(edge.target);
      if (!source?.cls || !target?.cls) continue;
      const data = recordOf(edge.data);
      const kind = edgeKindOf(edge);
      const relationId = text(data.relationId) ? metaRelationIdOf(text(data.relationId)) : "";
      let reference = relationId ? plan.referenceByEdge.get(relationId) : undefined;
      if (!reference) {
        const sourceTypes = ancestorsOf(source.cls.nodeId);
        const targetTypes = ancestorsOf(target.cls.nodeId);
        const label = text(data.label).toLowerCase();
        const match = plan.relationships.find(
          (relationship) =>
            relationship.kind === kind &&
            relationship.label.toLowerCase() === label &&
            sourceTypes.has(relationship.source) &&
            targetTypes.has(relationship.target),
        );
        reference = match ? plan.referenceByEdge.get(match.edgeId) : undefined;
      }
      if (!reference) {
        skipped.relationships += 1;
        continue;
      }
      // Its values, as an instance of the relationship's link class (#64).
      const link = linkByEdge.get(reference.edgeId);
      const linked = link !== undefined && Array.isArray(data.attributes) && data.attributes.length > 0;
      if (linked) {
        linkValues.push({ id: text(edge.id) || `${edge.source}-${edge.target}`, link, source: edge.source, target: edge.target, values: data.attributes as unknown[] });
      }
      if (reference.containment) {
        if (containerOf.has(edge.target) || edge.target === edge.source) {
          skipped.containers += 1;
          continue;
        }
        containerOf.set(edge.target, edge.source);
        targetsOf(contained, edge.source, reference.name).add(edge.target);
        continue;
      }
      // An Ecore reference names a target once. A second relationship to it is still told by its values, if it has any.
      const targets = targetsOf(refs, edge.source, reference.name);
      if (targets.has(edge.target) && !linked) skipped.repeated += 1;
      targets.add(edge.target);
    }
  }
  // A containment cycle would nest an element inside itself: break it.
  for (const start of Array.from(containerOf.keys())) {
    const path = new Set<string>([start]);
    let current = containerOf.get(start);
    while (current) {
      if (path.has(current)) {
        // Only its own whole lists it as a part.
        for (const parts of contained.get(containerOf.get(start)!)!.values()) parts.delete(start);
        containerOf.delete(start);
        skipped.containers += 1;
        break;
      }
      path.add(current);
      current = containerOf.get(current);
    }
  }

  /**
   * An element's (or a relationship's) values as XMI: attributes in `scalar`, a multiselect's options as `children`.
   * An empty value is not written, which means the value the type starts with. Where there is one, `xsi:nil` says empty.
   */
  const writeValues = (values: unknown, plans: AttributePlan[], scalar: Record<string, string>, children: string[], redefinedStarts = new Set<string>()) => {
    const attributesById = new Map<string, AttributePlan>();
    const attributesByName = new Map<string, AttributePlan>();
    for (const attribute of plans) {
      attributesById.set(attribute.id, attribute);
      attributesByName.set(attribute.original.toLowerCase(), attribute);
    }
    const given = (Array.isArray(values) ? values : []).map(recordOf);
    // An element's formula names its own copies of the type's attributes.
    const typeIds = new Map(given.map((raw) => [text(raw.id), text(recordOf(raw.inheritedFrom).attrId)]));
    const typeFormula = (raw: Rec) => text(raw.formula).replace(/\[attr:([^\]]+)(?:\]|$)/g, (reference, id: string) => (reference.endsWith("]") && typeIds.get(id) ? `[attr:${typeIds.get(id)}]` : reference));
    for (const raw of given) {
      const inheritedId = text(recordOf(raw.inheritedFrom).attrId);
      const attribute =
        (inheritedId && attributesById.get(inheritedId)) || attributesById.get(text(raw.id)) || attributesByName.get(text(raw.name).toLowerCase());
      const value = typeof raw.value === "string" ? raw.value.trim() : raw.value === undefined || raw.value === null ? "" : String(raw.value);
      if (!attribute) {
        if (value) skipped.values += 1;
        continue;
      }
      // The element's own, which the metamodel's file does not have.
      const metadata = cleanMetadata(raw.metadata);
      if (metadata.length > 0 && JSON.stringify(metadata) !== JSON.stringify(attribute.metadata)) skipped.metadata += 1;
      if (canHaveRange(raw.type as string) && !sameBounds(rangeWithUnit(raw), rangeWithUnit(attribute))) skipped.ranges += 1;
      const ownCalculation = isCalculatedKind(raw.type) && !isCheckKind(raw.type) && (raw.type !== attribute.type || typeFormula(raw) !== (attribute.formula ?? ""));
      if (ownCalculation) skipped.calculations += 1;
      if (isCheckKind(attribute.type)) {
        const check = text(raw.formula);
        if (check) scalar[attribute.name] = check;
        else if (attribute.formula) children.push(`<${attribute.name} xsi:nil="true"/>`);
        continue;
      }
      // A type can redefine a calculated attribute as an entered one, and the other way round.
      if (isCalculatedKind(raw.type)) continue;
      if (attribute.derived) {
        if (value) skipped.values += 1;
        continue;
      }
      if (!value) {
        const starts = attribute.defaultValue !== undefined || attribute.start !== undefined || redefinedStarts.has(attribute.name.toLowerCase());
        if (starts && !attribute.many) children.push(`<${attribute.name} xsi:nil="true"/>`);
        continue;
      }
      if (attribute.many) {
        for (const option of parseMultiselectValue(raw.value)) {
          const literal = attribute.literals?.find((entry) => entry.original === option);
          if (literal) children.push(`<${attribute.name}>${xmlEscape(literal.name)}</${attribute.name}>`);
          else skipped.values += 1;
        }
        continue;
      }
      if (attribute.type === "number") {
        if (Number.isFinite(Number(value))) scalar[attribute.name] = String(Number(value));
        else skipped.values += 1;
      } else if (attribute.type === "boolean") {
        scalar[attribute.name] = /^(true|yes|ja|1)$/i.test(value) ? "true" : "false";
      } else if (attribute.type === "list") {
        const literal = attribute.literals?.find((entry) => entry.original === value);
        if (literal) scalar[attribute.name] = literal.name;
        else skipped.values += 1;
      } else {
        scalar[attribute.name] = value;
      }
    }
  };

  // Several ids in one attribute are separated by spaces, so an id has none.
  const xmiId = (id: string) => id.replace(/\s/g, encodeURIComponent);
  const write = (id: string, tag: string): string => {
    const { node, cls } = elements.get(id)!;
    const data = recordOf(node.data);
    const typeAttr = cls ? `${prefixOf(cls.packageKey)}:${cls.name}` : `${plan.root.nsPrefix}:${ROOT_CLASS}`;
    const scalar: Record<string, string> = {};
    const children: string[] = [];
    if (text(data.label)) scalar.name = text(data.label);
    if (text(data.description)) scalar.description = text(data.description);
    if (cls) {
      const plans: AttributePlan[] = [];
      const redefinedStarts = new Set<string>();
      for (const id of ancestorsOf(cls.nodeId)) {
        const general = plan.classes.get(id)!;
        plans.push(...general.attributes);
        for (const name of general.redefinedStarts) redefinedStarts.add(name);
      }
      writeValues(data.attributes, plans, scalar, children, redefinedStarts);
    }
    const referenceAttrs: Record<string, string> = {};
    for (const [name, targets] of refs.get(id) ?? []) referenceAttrs[name] = Array.from(targets, xmiId).join(" ");
    for (const [name, parts] of contained.get(id) ?? []) for (const part of parts) children.push(write(part, name));
    // A root element's tag names its class already; a contained one names its feature.
    const typeDeclaration = tag === typeAttr ? "" : ` xsi:type="${typeAttr}"`;
    const open = `<${tag}${typeDeclaration} xmi:id="${xmlEscape(xmiId(id))}"${attrs(scalar)}${attrs(referenceAttrs)}`;
    return children.length > 0 ? `${open}>${children.join("")}</${tag}>` : `${open}/>`;
  };

  const roots = Array.from(elements.keys()).filter((id) => !containerOf.has(id));
  // Written first: writing counts the values that are left out.
  const body =
    roots
      .map((id) => {
        const cls = elements.get(id)!.cls;
        return write(id, cls ? `${prefixOf(cls.packageKey)}:${cls.name}` : `${plan.root.nsPrefix}:${ROOT_CLASS}`);
      })
      .join("") +
    // A relationship's values: an object of its link class, after the elements (#64).
    linkValues
      .map(({ id, link, source, target, values }) => {
        const scalar: Record<string, string> = {};
        const children: string[] = [];
        writeValues(values, link.attributes, scalar, children);
        if (Object.keys(scalar).length === 0 && children.length === 0) return "";
        used.add(link.packageKey);
        const tag = `${prefixOf(link.packageKey)}:${link.name}`;
        const open = `<${tag} xmi:id="${xmlEscape(xmiId(id))}"${attrs({ source: xmiId(source), target: xmiId(target) })}${attrs(scalar)}`;
        return children.length > 0 ? `${open}>${children.join("")}</${tag}>` : `${open}/>`;
      })
      .join("");
  const namespaces = Array.from(used)
    .map((key) => {
      const pkg = key === plan.root.key ? plan.root : plan.packages.get(key)!;
      return ` xmlns:${pkg.nsPrefix}="${xmlEscape(pkg.nsURI)}"`;
    })
    .join("");
  const comments = [
    skipped.untyped ? `${skipped.untyped} element(s) without a type of the metamodel are written as ${ROOT_CLASS}.` : "",
    skipped.values ? `${skipped.values} value(s) without an attribute in the metamodel (or where it calculates one, or not one of its options) were left out.` : "",
    skipped.relationships ? `${skipped.relationships} relationship(s) that the metamodel does not define were left out.` : "",
    skipped.repeated ? `${skipped.repeated} relationship(s) were left out: a reference names each element once.` : "",
    skipped.containers ? `${skipped.containers} composition(s) were left out: an element can have only one whole, and none can contain itself.` : "",
    skipped.metadata ? `The metadata (such as the source) of ${counted(skipped.metadata, "value")} left out.` : "",
    skipped.ranges ? `The range of ${counted(skipped.ranges, "attribute")} left out: it is not the one its type gives.` : "",
    skipped.calculations ? `The formula of ${counted(skipped.calculations, "attribute")} left out: it is not the one its type gives.` : "",
    model.views.length > 1 ? `${model.views.length} diagrams become one: their names and which elements each shows left out.` : "",
    ...notWritten(model.project),
  ].filter(Boolean);
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<!-- Exported from Symlit: the model "${model.project.name.replace(/--/g, "–")}", an instance of ${plan.root.nsURI}. -->\n` +
    comments.map(comment).join("") +
    `<xmi:XMI xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"${namespaces}>` +
    body +
    `</xmi:XMI>\n`;
  return prettyPrint(xml);
}

// --- formatting ---------------------------------------------------------------

/** Indents the XML written above: one element per line. Text content stays on its line. */
function prettyPrint(raw: string): string {
  // An element with nothing inside is written as an empty-element tag. The tag
  // must not already be one (`<a …/></a>` closes a parent of the same name).
  const xml = raw.replace(/<([\w:.-]+)((?:\s[^<>]*)?)(?<!\/)><\/\1>/g, "<$1$2/>");
  const lines: string[] = [];
  let depth = 0;
  const tokens = xml.match(/<[^>]+>[^<]*/g) ?? [];
  const head = xml.slice(0, xml.indexOf("<"));
  for (const token of tokens) {
    const tag = token.slice(0, token.indexOf(">") + 1);
    const rest = token.slice(tag.length);
    if (tag.startsWith("<?") || tag.startsWith("<!--")) {
      lines.push(tag);
    } else if (tag.startsWith("</")) {
      depth -= 1;
      if (lines.length > 0 && lines[lines.length - 1].endsWith("\u0001")) {
        // `<a>text` followed by `</a>`: keep it on one line.
        lines[lines.length - 1] = lines[lines.length - 1].slice(0, -1) + tag;
      } else {
        lines.push("  ".repeat(depth) + tag);
      }
    } else if (tag.endsWith("/>")) {
      lines.push("  ".repeat(depth) + tag);
    } else {
      lines.push("  ".repeat(depth) + tag + (rest.trim() ? `${rest}\u0001` : ""));
      depth += 1;
    }
  }
  return head + lines.join("\n").split("\u0001").join("") + "\n";
}
