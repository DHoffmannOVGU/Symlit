/**
 * EXPERIMENT (creative experiment 7): who relates to whom, as a matrix.
 *
 * A model's elements as the rows and the columns of one square, a mark where
 * the row's element has a relationship to the column's (what systems
 * engineering calls a design structure matrix or N² chart). What the square
 * shows depends on the order of its rows, and there are three here:
 *
 * - "type": grouped by type, so that each block is "these types relate";
 * - "clusters": elements that mostly relate among themselves stand together
 *   (groups found by modularity, the elements related to many groups taken
 *   out first as hubs);
 * - "sequence": every relationship points down the list where that is
 *   possible; what cannot be ordered (a circle) stands together as a loop.
 *
 * Pure: reads a graph, returns the ordered square and what it shows.
 */

export interface MatrixElement {
  id: string;
  name: string;
  type: string;
  /** The diagrams the element is drawn in. */
  views?: number[];
}

export interface MatrixRelationship {
  source: string;
  target: string;
  name: string;
}

export type MatrixOrder = "type" | "clusters" | "sequence";

export interface MatrixOptions {
  order: MatrixOrder;
  /** The relationship names that count (as `relationshipNameKey` gives them); all when left out. */
  relationships?: ReadonlySet<string>;
}

export type MatrixGroupKind = "type" | "cluster" | "hubs" | "loop" | "single" | "alone";

export interface MatrixGroup {
  kind: MatrixGroupKind;
  /** Position of its first element in `elements`, and how many it has. */
  start: number;
  size: number;
  /** A name for it: the type, or its most related element. */
  label: string;
  /** The types of its elements, the most frequent first. */
  types: Array<{ type: string; count: number }>;
  /** Relationships between two of its elements, and those to or from elements outside. */
  inside: number;
  outside: number;
  /** The diagram that holds most of its elements, with how many of them. */
  view?: { id: number; shared: number };
}

export interface MatrixCell {
  /** Positions in `elements`: the row's element has the relationship(s) to the column's. */
  row: number;
  col: number;
  names: string[];
  count: number;
}

/** Relationships between two groups, both directions together. */
export interface MatrixCrossing {
  a: number;
  b: number;
  count: number;
  examples: Array<{ source: string; name: string; target: string }>;
}

export interface Matrix {
  order: MatrixOrder;
  elements: MatrixElement[];
  /** The group of each element, by position. */
  groupOf: number[];
  groups: MatrixGroup[];
  cells: MatrixCell[];
  crossings: MatrixCrossing[];
  /** Relationships counted (between two different elements of the model). */
  relationships: number;
  /** Of those, how many stay inside a group. */
  inside: number;
  /** Marks below the diagonal: the relationship points back up the list. */
  back: number;
  /** Sequence only: the longest way along the relationships, in elements. */
  longest?: number;
}

export const relationshipNameKey = (name: string) => name.trim().toLowerCase();

interface Graph {
  n: number;
  /** Undirected weights: neighbours[i] = Map(j → number of relationships between i and j). */
  neighbours: Array<Map<number, number>>;
  /** Directed: out[i] = targets of i. */
  out: Array<Set<number>>;
  degree: number[];
}

function graphOf(elements: MatrixElement[], links: Array<{ s: number; t: number }>): Graph {
  const n = elements.length;
  const neighbours = Array.from({ length: n }, () => new Map<number, number>());
  const out = Array.from({ length: n }, () => new Set<number>());
  const degree = new Array<number>(n).fill(0);
  for (const { s, t } of links) {
    neighbours[s].set(t, (neighbours[s].get(t) ?? 0) + 1);
    neighbours[t].set(s, (neighbours[t].get(s) ?? 0) + 1);
    out[s].add(t);
    degree[s] += 1;
    degree[t] += 1;
  }
  return { n, neighbours, out, degree };
}

/**
 * Groups by modularity (Louvain: move single elements to the neighbouring
 * group that gains most, then treat groups as elements and repeat). Only the
 * elements in `active` take part. Returns a group number per element (-1 for
 * the others). Deterministic: elements are visited in their given order.
 */
export function modularityGroups(neighbours: Array<Map<number, number>>, active: boolean[]): number[] {
  const n = neighbours.length;
  // The working graph: at first one node per active element.
  let members: number[][] = [];
  let weights: Array<Map<number, number>> = [];
  const nodeOf = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i += 1) {
    if (!active[i]) continue;
    nodeOf[i] = members.length;
    members.push([i]);
  }
  weights = members.map(([i]) => {
    const row = new Map<number, number>();
    for (const [j, w] of neighbours[i]) if (active[j] && j !== i) row.set(nodeOf[j], w);
    return row;
  });
  let self = members.map(() => 0);

  for (let round = 0; round < 12; round += 1) {
    const size = members.length;
    const strength = weights.map((row, i) => self[i] * 2 + [...row.values()].reduce((a, b) => a + b, 0));
    const total = strength.reduce((a, b) => a + b, 0);
    if (total === 0) break;
    const community = Array.from({ length: size }, (_, i) => i);
    const communityStrength = [...strength];
    let movedAny = false;
    for (let pass = 0; pass < 20; pass += 1) {
      let moved = false;
      for (let i = 0; i < size; i += 1) {
        const from = community[i];
        const to = new Map<number, number>();
        for (const [j, w] of weights[i]) to.set(community[j], (to.get(community[j]) ?? 0) + w);
        communityStrength[from] -= strength[i];
        let best = from;
        let bestGain = (to.get(from) ?? 0) - (communityStrength[from] * strength[i]) / total;
        for (const [candidate, w] of to) {
          const gain = w - (communityStrength[candidate] * strength[i]) / total;
          if (gain > bestGain + 1e-9) {
            best = candidate;
            bestGain = gain;
          }
        }
        communityStrength[best] += strength[i];
        if (best !== from) {
          community[i] = best;
          moved = true;
          movedAny = true;
        }
      }
      if (!moved) break;
    }
    if (!movedAny) break;
    // Groups become the nodes of the next round.
    const renumber = new Map<number, number>();
    for (const c of community) if (!renumber.has(c)) renumber.set(c, renumber.size);
    const nextMembers: number[][] = Array.from({ length: renumber.size }, () => []);
    const nextWeights: Array<Map<number, number>> = Array.from({ length: renumber.size }, () => new Map());
    const nextSelf = new Array<number>(renumber.size).fill(0);
    for (let i = 0; i < size; i += 1) {
      const c = renumber.get(community[i])!;
      nextMembers[c].push(...members[i]);
      nextSelf[c] += self[i];
      for (const [j, w] of weights[i]) {
        const d = renumber.get(community[j])!;
        if (d === c) nextSelf[c] += w / 2;
        else nextWeights[c].set(d, (nextWeights[c].get(d) ?? 0) + w);
      }
    }
    members = nextMembers;
    weights = nextWeights;
    self = nextSelf;
  }

  const groupOf = new Array<number>(n).fill(-1);
  members.forEach((list, group) => list.forEach((i) => (groupOf[i] = group)));
  return groupOf;
}

/**
 * Strongly connected parts (Tarjan), in an order in which every relationship
 * between two parts points from an earlier part to a later one.
 */
export function orderedLoops(out: Array<Set<number>>, active: boolean[]): number[][] {
  const n = out.length;
  const index = new Array<number>(n).fill(-1);
  const low = new Array<number>(n).fill(0);
  const onStack = new Array<boolean>(n).fill(false);
  const stack: number[] = [];
  const parts: number[][] = [];
  let counter = 0;
  // Iterative, so that a long chain does not run out of call stack.
  for (let root = 0; root < n; root += 1) {
    if (!active[root] || index[root] !== -1) continue;
    const work: Array<{ node: number; targets: number[]; at: number }> = [];
    const enter = (node: number) => {
      index[node] = low[node] = counter;
      counter += 1;
      stack.push(node);
      onStack[node] = true;
      // The last target is walked first, so that the first one ends up next in the order.
      work.push({ node, targets: [...out[node]].filter((target) => active[target]).reverse(), at: 0 });
    };
    enter(root);
    while (work.length > 0) {
      const frame = work[work.length - 1];
      if (frame.at < frame.targets.length) {
        const target = frame.targets[frame.at];
        frame.at += 1;
        if (index[target] === -1) enter(target);
        else if (onStack[target]) low[frame.node] = Math.min(low[frame.node], index[target]);
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low[parent.node] = Math.min(low[parent.node], low[frame.node]);
      if (low[frame.node] === index[frame.node]) {
        const part: number[] = [];
        for (;;) {
          const node = stack.pop()!;
          onStack[node] = false;
          part.push(node);
          if (node === frame.node) break;
        }
        parts.push(part.reverse());
      }
    }
  }
  // Tarjan finishes a part only after everything it points at.
  return parts.reverse();
}

/** The members of a group, so that related ones stand near each other: breadth first from the least related. */
function nearOrder(members: number[], graph: Graph): number[] {
  if (members.length < 3) return members;
  const inside = new Set(members);
  const insideDegree = (i: number) => [...graph.neighbours[i].keys()].filter((j) => inside.has(j)).length;
  const left = new Set(members);
  const result: number[] = [];
  while (left.size > 0) {
    let start = -1;
    for (const i of left) if (start === -1 || insideDegree(i) < insideDegree(start)) start = i;
    const queue = [start];
    left.delete(start);
    while (queue.length > 0) {
      const i = queue.shift()!;
      result.push(i);
      const next = [...graph.neighbours[i].keys()].filter((j) => left.has(j)).sort((a, b) => insideDegree(a) - insideDegree(b) || a - b);
      for (const j of next) {
        left.delete(j);
        queue.push(j);
      }
    }
  }
  return result;
}

/** Which elements are hubs: related to several groups, with most of their relationships leaving their own. */
function hubsOf(graph: Graph, groupOf: number[]): boolean[] {
  const related = graph.degree.filter((degree) => degree > 0).sort((a, b) => a - b);
  const median = related.length > 0 ? related[Math.floor(related.length / 2)] : 0;
  return graph.degree.map((_, i) => {
    const reached = new Map<number, number>();
    let all = 0;
    for (const [j, w] of graph.neighbours[i]) {
      reached.set(groupOf[j], (reached.get(groupOf[j]) ?? 0) + w);
      all += w;
    }
    const own = reached.get(groupOf[i]) ?? 0;
    const others = [...reached.keys()].filter((group) => group !== groupOf[i]).length;
    // Related to a quarter of the model: a hub whatever the groups say (it would pull everything into one).
    if (graph.neighbours[i].size >= Math.max(8, related.length / 4)) return true;
    return graph.neighbours[i].size >= Math.max(6, median * 3) && others >= 2 && (own < all / 2 || others >= 4);
  });
}

interface Draft {
  kind: MatrixGroupKind;
  members: number[];
}

/** Elements with nothing to tell them apart here: the most frequent type first, then by name. */
function byTypeThenName(members: number[], elements: MatrixElement[]): number[] {
  const counts = new Map<string, number>();
  for (const i of members) counts.set(elements[i].type, (counts.get(elements[i].type) ?? 0) + 1);
  return [...members].sort(
    (a, b) =>
      counts.get(elements[b].type)! - counts.get(elements[a].type)! ||
      elements[a].type.localeCompare(elements[b].type) ||
      elements[a].name.localeCompare(elements[b].name, undefined, { numeric: true }),
  );
}

function clusterDrafts(graph: Graph, elements: MatrixElement[]): Draft[] {
  const related = graph.degree.map((degree) => degree > 0);
  const first = modularityGroups(graph.neighbours, related);
  const hub = hubsOf(graph, first).map((isHub, i) => isHub && related[i]);
  const rest = related.map((isRelated, i) => isRelated && !hub[i]);
  const groupOf = modularityGroups(graph.neighbours, rest);
  const clusters = new Map<number, number[]>();
  groupOf.forEach((group, i) => {
    if (group < 0) return;
    clusters.set(group, [...(clusters.get(group) ?? []), i]);
  });
  // Without the hubs, some elements relate to nothing else: they hang on a hub alone.
  const onHubOnly: number[] = [];
  const real: number[][] = [];
  for (const members of clusters.values()) {
    if (members.length === 1) onHubOnly.push(members[0]);
    else real.push(members);
  }
  // The largest group first, then always the one most related to those already placed.
  const placed: number[][] = [];
  const left = [...real].sort((a, b) => b.length - a.length);
  const where = new Map<number, number>();
  while (left.length > 0) {
    let best = 0;
    let bestLinks = -1;
    left.forEach((members, at) => {
      let links = 0;
      for (const i of members) for (const [j, w] of graph.neighbours[i]) if (where.has(j) && !hub[j]) links += w / (placed.length - where.get(j)!);
      if (links > bestLinks) {
        best = at;
        bestLinks = links;
      }
    });
    const [members] = left.splice(best, 1);
    members.forEach((i) => where.set(i, placed.length));
    placed.push(members);
  }
  const hubs = hub.flatMap((isHub, i) => (isHub ? [i] : [])).sort((a, b) => graph.degree[b] - graph.degree[a]);
  const alone = related.flatMap((isRelated, i) => (isRelated ? [] : [i]));
  return [
    ...(hubs.length > 0 ? [{ kind: "hubs" as const, members: hubs }] : []),
    ...placed.map((members) => ({ kind: "cluster" as const, members: nearOrder(members, graph) })),
    ...(onHubOnly.length > 0 ? [{ kind: "single" as const, members: byTypeThenName(onHubOnly, elements) }] : []),
    ...(alone.length > 0 ? [{ kind: "alone" as const, members: byTypeThenName(alone, elements) }] : []),
  ];
}

function typeDrafts(elements: MatrixElement[], graph: Graph): Draft[] {
  const byType = new Map<string, number[]>();
  elements.forEach((element, i) => byType.set(element.type, [...(byType.get(element.type) ?? []), i]));
  // Types in the order their elements point at each other, so that most marks stand above the diagonal.
  const types = [...byType.keys()];
  const typeIndex = new Map(types.map((type, i) => [type, i]));
  const out = types.map(() => new Set<number>());
  elements.forEach((element, i) => {
    for (const j of graph.out[i]) {
      const a = typeIndex.get(element.type)!;
      const b = typeIndex.get(elements[j].type)!;
      if (a !== b) out[a].add(b);
    }
  });
  const order = orderedLoops(out, types.map(() => true)).flat();
  return order.map((t) => ({
    kind: "type" as const,
    members: byType.get(types[t])!.sort((a, b) => elements[a].name.localeCompare(elements[b].name, undefined, { numeric: true })),
  }));
}

function sequenceDrafts(graph: Graph, elements: MatrixElement[]): { drafts: Draft[]; longest: number } {
  const related = graph.degree.map((degree) => degree > 0);
  const parts = orderedLoops(graph.out, related);
  // The longest way through the parts, counted in elements.
  const partOf = new Array<number>(graph.n).fill(-1);
  parts.forEach((part, p) => part.forEach((i) => (partOf[i] = p)));
  const reach = parts.map((part) => part.length);
  for (let p = parts.length - 1; p >= 0; p -= 1) {
    let beyond = 0;
    for (const i of parts[p]) for (const j of graph.out[i]) if (partOf[j] > p) beyond = Math.max(beyond, reach[partOf[j]]);
    reach[p] = parts[p].length + beyond;
  }
  const alone = related.flatMap((isRelated, i) => (isRelated ? [] : [i]));
  return {
    drafts: [
      ...parts.map((part) => ({ kind: part.length > 1 ? ("loop" as const) : ("single" as const), members: part.length > 1 ? nearOrder(part, graph) : part })),
      ...(alone.length > 0 ? [{ kind: "alone" as const, members: byTypeThenName(alone, elements) }] : []),
    ],
    longest: Math.max(0, ...reach),
  };
}

/** The matrix of a model's elements in the asked order. */
export function relationMatrix(allElements: MatrixElement[], allRelationships: MatrixRelationship[], options: MatrixOptions): Matrix {
  const indexOf = new Map(allElements.map((element, i) => [element.id, i]));
  const links: Array<{ s: number; t: number; name: string }> = [];
  for (const relationship of allRelationships) {
    const s = indexOf.get(relationship.source);
    const t = indexOf.get(relationship.target);
    if (s === undefined || t === undefined || s === t) continue;
    if (options.relationships && !options.relationships.has(relationshipNameKey(relationship.name))) continue;
    links.push({ s, t, name: relationship.name.trim() });
  }
  const graph = graphOf(allElements, links);

  let drafts: Draft[];
  let longest: number | undefined;
  if (options.order === "type") drafts = typeDrafts(allElements, graph);
  else if (options.order === "clusters") drafts = clusterDrafts(graph, allElements);
  else ({ drafts, longest } = sequenceDrafts(graph, allElements));

  const position = new Array<number>(allElements.length).fill(-1);
  const elements: MatrixElement[] = [];
  const groupOf: number[] = [];
  const groups: MatrixGroup[] = drafts.map((draft, g) => {
    const start = elements.length;
    for (const i of draft.members) {
      position[i] = elements.length;
      elements.push(allElements[i]);
      groupOf.push(g);
    }
    const types = new Map<string, number>();
    const views = new Map<number, number>();
    for (const i of draft.members) {
      types.set(allElements[i].type, (types.get(allElements[i].type) ?? 0) + 1);
      for (const view of allElements[i].views ?? []) views.set(view, (views.get(view) ?? 0) + 1);
    }
    const main = [...draft.members].sort((a, b) => graph.degree[b] - graph.degree[a])[0];
    const view = [...views.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    const label =
      draft.kind === "type"
        ? allElements[main].type || "No type"
        : draft.kind === "hubs"
          ? "Related to many groups"
          : draft.kind === "alone"
            ? "Related to nothing"
            : draft.kind === "single" && options.order === "clusters"
              ? "Related to a hub only"
              : allElements[main].name;
    return {
      kind: draft.kind,
      start,
      size: draft.members.length,
      label,
      types: [...types.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
      inside: 0,
      outside: 0,
      ...(view ? { view: { id: view[0], shared: view[1] } } : {}),
    };
  });

  const cells = new Map<string, MatrixCell>();
  const crossings = new Map<string, MatrixCrossing>();
  let inside = 0;
  let back = 0;
  for (const link of links) {
    const row = position[link.s];
    const col = position[link.t];
    const key = `${row}:${col}`;
    const cell = cells.get(key) ?? { row, col, names: [], count: 0 };
    if (!cells.has(key) && row > col) back += 1;
    cells.set(key, cell);
    cell.count += 1;
    if (link.name && !cell.names.includes(link.name)) cell.names.push(link.name);
    const a = groupOf[row];
    const b = groupOf[col];
    if (a === b) {
      groups[a].inside += 1;
      inside += 1;
      continue;
    }
    groups[a].outside += 1;
    groups[b].outside += 1;
    const pair = `${Math.min(a, b)}:${Math.max(a, b)}`;
    const crossing = crossings.get(pair) ?? { a: Math.min(a, b), b: Math.max(a, b), count: 0, examples: [] };
    crossings.set(pair, crossing);
    crossing.count += 1;
    if (crossing.examples.length < 12) crossing.examples.push({ source: allElements[link.s].name, name: link.name, target: allElements[link.t].name });
  }

  return {
    order: options.order,
    elements,
    groupOf,
    groups,
    cells: [...cells.values()],
    crossings: [...crossings.values()].sort((x, y) => y.count - x.count || x.a - y.a || x.b - y.b),
    relationships: links.length,
    inside,
    back,
    ...(longest !== undefined ? { longest } : {}),
  };
}

export interface MatrixRow {
  label: string;
  /** Its type, or what the row stands for. */
  detail: string;
  /** Positions in `matrix.elements` the row stands for: one, or several folded into it. */
  from: number;
  count: number;
  group: number;
}

export interface MatrixRows {
  rows: MatrixRow[];
  /** The row of each element, by position. */
  rowOf: number[];
  /** The cells between rows; `sum` where a row stands for several elements (its count is then what to show). */
  cells: Array<MatrixCell & { sum: boolean }>;
  /** Each group's first row and how many rows it has. */
  spans: Array<{ start: number; size: number }>;
}

/** A group with nothing to tell its elements apart is folded by type from this size on, and a type from this many elements on. */
const FOLD_GROUP = 12;
const FOLD_TYPE = 4;

const typesWords = (group: MatrixGroup) =>
  group.types
    .slice(0, 3)
    .map((entry) => `${entry.count} ${entry.type || "without a type"}`)
    .join(", ") + (group.types.length > 3 ? " …" : "");

/**
 * The rows to draw. `all` folds every group into one row (how many
 * relationships go from group to group). Otherwise only what would be a long
 * run of the same thing is folded: in a group whose elements relate to
 * nothing but a hub (or to nothing), the elements of one type become one row
 * ("164 × Wind turbine").
 */
export function matrixRows(matrix: Matrix, all: boolean): MatrixRows {
  const rows: MatrixRow[] = [];
  const rowOf: number[] = [];
  const spans: MatrixRows["spans"] = [];
  matrix.groups.forEach((group, g) => {
    const start = rows.length;
    const dull = group.kind === "alone" || (group.kind === "single" && matrix.order === "clusters");
    if (all) {
      rows.push({ label: group.size > 1 ? `${group.label} (${group.size})` : group.label, detail: group.kind === "type" ? `${group.size} elements` : typesWords(group), from: group.start, count: group.size, group: g });
      for (let i = 0; i < group.size; i += 1) rowOf.push(start);
    } else {
      const typeCount = new Map(group.types.map((entry) => [entry.type, entry.count]));
      for (let i = group.start; i < group.start + group.size; i += 1) {
        const element = matrix.elements[i];
        const sameType = typeCount.get(element.type) ?? 1;
        const last = rows[rows.length - 1];
        if (dull && group.size >= FOLD_GROUP && sameType >= FOLD_TYPE) {
          // The elements of a type stand together in such a group: the first of them makes the row.
          const begun = last && last.group === g && last.count > 1 && matrix.elements[last.from].type === element.type;
          if (!begun) rows.push({ label: `${sameType} × ${element.type || "without a type"}`, detail: group.label.toLowerCase(), from: i, count: sameType, group: g });
        } else {
          rows.push({ label: element.name || "(no name)", detail: element.type, from: i, count: 1, group: g });
        }
        rowOf.push(rows.length - 1);
      }
    }
    spans.push({ start, size: rows.length - start });
  });
  const cells = new Map<string, MatrixCell & { sum: boolean }>();
  for (const cell of matrix.cells) {
    const row = rowOf[cell.row];
    const col = rowOf[cell.col];
    const key = `${row}:${col}`;
    const sum = cells.get(key) ?? { row, col, names: [], count: 0, sum: rows[row].count > 1 || rows[col].count > 1 };
    cells.set(key, sum);
    sum.count += cell.count;
    for (const name of cell.names) if (!sum.names.includes(name)) sum.names.push(name);
  }
  return { rows, rowOf, cells: [...cells.values()], spans };
}

/** The relationship names of a model with how often each is used, the most used first. */
export function relationshipNames(elements: MatrixElement[], relationships: MatrixRelationship[]): Array<{ key: string; name: string; count: number }> {
  const known = new Set(elements.map((element) => element.id));
  const names = new Map<string, { key: string; name: string; count: number }>();
  for (const relationship of relationships) {
    if (!known.has(relationship.source) || !known.has(relationship.target) || relationship.source === relationship.target) continue;
    const key = relationshipNameKey(relationship.name);
    const entry = names.get(key) ?? { key, name: relationship.name.trim(), count: 0 };
    names.set(key, entry);
    entry.count += 1;
  }
  return [...names.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
