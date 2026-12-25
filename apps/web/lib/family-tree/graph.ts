import {
  type FamilyMeaning,
  familyMeaning,
  type ParentKind,
} from "@loreum/references";
import type {
  FamilyPerson,
  FamilyTie,
  FamilyTreePayload,
  RelationshipFamily,
  RelationshipKind,
} from "@loreum/types";

/**
 * The families in a payload. Everything here comes from the people and ties
 * the reader was sent, so it says nothing about what they weren't.
 */
export interface FamilyGraph {
  people: ReadonlyMap<string, FamilyPerson>;
  /** By name. */
  sorted: readonly FamilyPerson[];
  parentsOf: ReadonlyMap<string, readonly ParentLink[]>;
  partnersOf: ReadonlyMap<string, readonly Partnership[]>;
  childrenOf: ReadonlyMap<string, readonly string[]>;
  /** People with a sibling relationship, without those who share a parent. */
  siblingsOf: ReadonlyMap<string, readonly string[]>;
  /** Each person's sibling relationships, by the other person. */
  siblingTies: ReadonlyMap<string, ReadonlyMap<string, FamilyTie>>;
  /** How many siblings each person has, through a parent or a relationship. */
  siblingCounts: ReadonlyMap<string, number>;
  /** Where each person comes when people are listed from the oldest. */
  birthOrder: ReadonlyMap<string, number>;
  /** The families each person is a parent in, and a child in. */
  familiesAsParent: ReadonlyMap<string, readonly Family[]>;
  familiesAsChild: ReadonlyMap<string, readonly Family[]>;
}

export interface ParentLink {
  parentId: string;
  kind: ParentKind;
  tie: FamilyTie;
}

export interface Partnership {
  partnerId: string;
  /** Whether every period of it has ended. */
  ended: boolean;
  ties: readonly FamilyTie[];
}

/** Some parents and the children they have together. */
export interface Family {
  id: string;
  /** Empty for siblings without a recorded parent in common. */
  parents: readonly string[];
  children: readonly { id: string; kind: ParentKind }[];
}

const KIND_OF: Record<
  Exclude<FamilyMeaning, "partner" | "sibling">,
  { kind: ParentKind; sourceIsParent: boolean }
> = {
  parent: { kind: "birth", sourceIsParent: true },
  adoptive_parent: { kind: "adoptive", sourceIsParent: true },
  step_parent: { kind: "step", sourceIsParent: true },
  foster_parent: { kind: "foster", sourceIsParent: true },
  other_parent: { kind: "other", sourceIsParent: true },
  child: { kind: "birth", sourceIsParent: false },
  adoptive_child: { kind: "adoptive", sourceIsParent: false },
  step_child: { kind: "step", sourceIsParent: false },
  foster_child: { kind: "foster", sourceIsParent: false },
  other_child: { kind: "other", sourceIsParent: false },
};

/** Birth first, so a person with several kinds of parent hangs from those. */
const KIND_ORDER: readonly ParentKind[] = [
  "birth",
  "adoptive",
  "step",
  "foster",
  "other",
];

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** The oldest first, then people without a birth date, by name. */
export function byBirth(a: FamilyPerson, b: FamilyPerson): number {
  return (
    // Two unknown births give NaN, which || passes over like a tie.
    (a.bornAt ?? Infinity) - (b.bornAt ?? Infinity) ||
    a.name.localeCompare(b.name) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

export function buildFamilyGraph(payload: FamilyTreePayload): FamilyGraph {
  const people = new Map(payload.people.map((person) => [person.id, person]));
  const birthOrder = new Map(
    [...payload.people].sort(byBirth).map(({ id }, index) => [id, index]),
  );
  const compareIds = (a: string, b: string) =>
    birthOrder.get(a)! - birthOrder.get(b)!;
  const sortIds = (ids: Iterable<string>) => [...ids].sort(compareIds);

  const parentLinks = new Map<string, Map<string, ParentLink>>();
  const partnerTies = new Map<string, Map<string, FamilyTie[]>>();
  const siblingTies = new Map<string, Map<string, FamilyTie>>();
  for (const tie of payload.ties) {
    const { sourceEntityId: source, targetEntityId: target, family } = tie;
    // Someone who is their own relative can't be drawn as a line; their page
    // still lists the relationship.
    if (source === target || !people.has(source) || !people.has(target)) {
      continue;
    }
    if (family === "partner") {
      for (const [one, other] of [
        [source, target],
        [target, source],
      ] as const) {
        const partners = partnerTies.get(one) ?? new Map<string, FamilyTie[]>();
        partnerTies.set(one, partners);
        push(partners, other, tie);
      }
    } else if (family === "sibling") {
      for (const [one, other] of [
        [source, target],
        [target, source],
      ] as const) {
        const ties = siblingTies.get(one) ?? new Map<string, FamilyTie>();
        siblingTies.set(one, ties.set(other, tie));
      }
    } else {
      const { kind, sourceIsParent } = KIND_OF[family];
      const [parentId, childId] = sourceIsParent
        ? [source, target]
        : [target, source];
      const links = parentLinks.get(childId) ?? new Map<string, ParentLink>();
      parentLinks.set(childId, links);
      const known = links.get(parentId);
      // One parent recorded twice counts once, as the closest kind.
      if (!known || KIND_ORDER.indexOf(kind) < KIND_ORDER.indexOf(known.kind)) {
        links.set(parentId, { parentId, kind, tie });
      }
    }
  }

  const parentsOf = new Map<string, ParentLink[]>();
  for (const [childId, links] of parentLinks) {
    parentsOf.set(
      childId,
      [...links.values()].sort(
        (a, b) =>
          KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
          compareIds(a.parentId, b.parentId),
      ),
    );
  }
  const partnersOf = new Map<string, Partnership[]>();
  for (const [id, partners] of partnerTies) {
    const started = (ties: readonly FamilyTie[]) =>
      Math.min(...ties.map((tie) => tie.period.start ?? Infinity));
    partnersOf.set(
      id,
      [...partners]
        .map(([partnerId, ties]) => ({
          partnerId,
          ended: ties.every((tie) => tie.end !== null),
          ties,
        }))
        .sort((a, b) => {
          const [first, second] = [started(a.ties), started(b.ties)];
          return first !== second
            ? first - second
            : compareIds(a.partnerId, b.partnerId);
        }),
    );
  }

  const families = new Map<
    string,
    { parents: string[]; children: { id: string; kind: ParentKind }[] }
  >();
  const addToFamily = (parents: string[], id: string, kind: ParentKind) => {
    const key = parents.join(" ");
    const family = families.get(key) ?? { parents, children: [] };
    families.set(key, family);
    family.children.push({ id, kind });
  };
  for (const [childId, links] of parentsOf) {
    for (const kind of KIND_ORDER) {
      const ids = links
        .filter((link) => link.kind === kind)
        .map((link) => link.parentId);
      if (ids.length === 0) continue;
      const together = kind === "birth" || kind === "adoptive";
      // Two stepparents are usually partners of different parents, so they
      // make one family only when they are each other's partner.
      const groups = together
        ? [ids]
        : partnerGroups(ids, (a, b) => partnerTies.get(a)?.has(b) ?? false);
      for (const group of groups) {
        addToFamily(sortIds(group), childId, kind);
      }
    }
  }

  const childrenOf = new Map<string, string[]>();
  // In birth order, so each list of children is too.
  for (const childId of sortIds(parentLinks.keys())) {
    for (const parentId of parentLinks.get(childId)!.keys()) {
      push(childrenOf, parentId, childId);
    }
  }
  const siblingsOf = new Map<string, string[]>();
  for (const [id, ties] of siblingTies) {
    const parents = [...(parentLinks.get(id)?.keys() ?? [])];
    const others = sortIds(ties.keys()).filter((other) => {
      const links = parentLinks.get(other);
      return !parents.some((parentId) => links?.has(parentId));
    });
    if (others.length > 0) siblingsOf.set(id, others);
  }
  const siblingCounts = new Map<string, number>();
  // People with the same parents have the same siblings through them, so
  // those are counted once for each set of parents.
  const bySameParents = new Map<string, string[]>();
  for (const [childId, links] of parentLinks) {
    push(bySameParents, [...links.keys()].sort().join(" "), childId);
  }
  for (const children of bySameParents.values()) {
    const parents = [...parentLinks.get(children[0]!)!.keys()].sort(
      (a, b) => childrenOf.get(b)!.length - childrenOf.get(a)!.length,
    );
    const count = parents.reduce((sum, parentId, index) => {
      const ofParent = childrenOf.get(parentId)!;
      if (index === 0) return ofParent.length;
      const counted = parents.slice(0, index);
      return (
        sum +
        ofParent.filter((id) => {
          const links = parentLinks.get(id)!;
          return !counted.some((other) => links.has(other));
        }).length
      );
    }, 0);
    // All but the person themselves.
    for (const id of children) siblingCounts.set(id, count - 1);
  }
  for (const [id, others] of siblingsOf) {
    siblingCounts.set(id, (siblingCounts.get(id) ?? 0) + others.length);
  }
  const all: Family[] = [...families].map(
    ([key, { parents, children }]): Family => ({
      id: key,
      parents,
      children: children.sort((a, b) => compareIds(a.id, b.id)),
    }),
  );
  const grouped = new Set<string>();
  for (const id of siblingsOf.keys()) {
    if (grouped.has(id)) continue;
    const group = reachable([id], (one) => siblingsOf.get(one) ?? []);
    for (const member of group) grouped.add(member);
    const children = sortIds(group);
    all.push({
      id: `siblings ${children[0]!}`,
      parents: [],
      children: children.map((child) => ({ id: child, kind: "birth" })),
    });
  }

  const familiesAsParent = new Map<string, Family[]>();
  const placesAsChild = new Map<string, { family: Family; order: number }[]>();
  for (const family of all) {
    for (const id of family.parents) push(familiesAsParent, id, family);
    for (const { id, kind } of family.children) {
      const order =
        family.parents.length === 0
          ? KIND_ORDER.length
          : KIND_ORDER.indexOf(kind);
      push(placesAsChild, id, { family, order });
    }
  }
  const familiesAsChild = new Map(
    [...placesAsChild].map(([id, places]) => [
      id,
      places.sort((a, b) => a.order - b.order).map(({ family }) => family),
    ]),
  );

  return {
    people,
    sorted: payload.people,
    parentsOf,
    partnersOf,
    childrenOf,
    siblingsOf,
    siblingTies,
    siblingCounts,
    birthOrder,
    familiesAsParent,
    familiesAsChild,
  };
}

function partnerGroups(
  ids: readonly string[],
  arePartners: (a: string, b: string) => boolean,
): string[][] {
  const groups: string[][] = [];
  for (const id of ids) {
    const group = groups.find((members) =>
      members.some((member) => arePartners(member, id)),
    );
    if (group) group.push(id);
    else groups.push([id]);
  }
  return groups;
}

/** Everyone reached from `start`, themselves included, nearest first. */
export function reachable(
  start: Iterable<string>,
  next: (id: string) => Iterable<string>,
): Set<string> {
  const found = new Set(start);
  // A Set visits what is added while it is iterated.
  for (const id of found) for (const other of next(id)) found.add(other);
  return found;
}

/** Someone's children, from the oldest. */
export function childrenOf(graph: FamilyGraph, id: string): readonly string[] {
  return graph.childrenOf.get(id) ?? [];
}

/** How two people who share a parent, or are recorded as siblings, relate. */
export interface SiblingLink {
  id: string;
  /**
   * "half" only when each has a recorded birth parent the other lacks. With
   * a parent missing from the record, nothing says they are half-siblings.
   */
  kind: "sibling" | "half" | Exclude<ParentKind, "birth">;
  /** The relationship that says so, when there is one. */
  tie: FamilyTie | null;
}

/** Someone's siblings from the oldest, or only the first `limit` of them. */
export function siblingLinks(
  graph: FamilyGraph,
  id: string,
  limit = Infinity,
): SiblingLink[] {
  const own = graph.parentsOf.get(id) ?? [];
  const ties = graph.siblingTies.get(id);
  const links: SiblingLink[] = [];
  const lists = [
    ...own.map(({ parentId }) => childrenOf(graph, parentId)),
    graph.siblingsOf.get(id) ?? [],
  ];
  for (const other of inBirthOrder(graph, lists)) {
    if (other === id) continue;
    if (links.length >= limit) break;
    links.push({
      id: other,
      kind: siblingKind(own, graph.parentsOf.get(other) ?? []),
      tie: ties?.get(other) ?? null,
    });
  }
  return links;
}

/**
 * Everyone in some lists that are each in birth order, once and in that
 * order. It reads only as far as its caller does: a list for each of
 * thousands of siblings would otherwise go through all of them every time.
 */
function* inBirthOrder(
  graph: FamilyGraph,
  lists: readonly (readonly string[])[],
): Generator<string> {
  const at = lists.map(() => 0);
  for (;;) {
    let next: string | null = null;
    for (const [index, list] of lists.entries()) {
      const id = list[at[index]!];
      if (id === undefined) continue;
      if (
        next === null ||
        graph.birthOrder.get(id)! < graph.birthOrder.get(next)!
      ) {
        next = id;
      }
    }
    if (next === null) return;
    for (const [index, list] of lists.entries()) {
      if (list[at[index]!] === next) at[index]! += 1;
    }
    yield next;
  }
}

function siblingKind(
  own: readonly ParentLink[],
  other: readonly ParentLink[],
): SiblingLink["kind"] {
  let kind: SiblingLink["kind"] | null = null;
  for (const link of own) {
    const shared = other.find(({ parentId }) => parentId === link.parentId);
    if (!shared) continue;
    const through = link.kind === "birth" ? shared.kind : link.kind;
    // Sharing a birth parent counts before sharing any other.
    if (through === "birth") {
      return areHalfSiblings(own, other) ? "half" : "sibling";
    }
    kind ??= through;
  }
  return kind ?? "sibling";
}

function areHalfSiblings(
  a: readonly ParentLink[],
  b: readonly ParentLink[],
): boolean {
  const birth = (links: readonly ParentLink[]) =>
    links.filter((link) => link.kind === "birth").map((link) => link.parentId);
  const [first, second] = [birth(a), birth(b)];
  return (
    first.some((id) => !second.includes(id)) &&
    second.some((id) => !first.includes(id))
  );
}

/** Everyone connected to a person, however distantly. */
export function relativesOf(graph: FamilyGraph, id: string): Set<string> {
  return reachable([id], (one) => [
    ...(graph.parentsOf.get(one) ?? []).map((link) => link.parentId),
    ...childrenOf(graph, one),
    ...(graph.partnersOf.get(one) ?? []).map((link) => link.partnerId),
    ...(graph.siblingsOf.get(one) ?? []),
  ]);
}

/**
 * Whom to start from when the address names no one: whoever has the most
 * descendants, and the first by name of those.
 */
export function defaultPerson(graph: FamilyGraph): string | null {
  const counts = descendantCounts(graph);
  let best: string | null = null;
  for (const { id } of graph.sorted) {
    if (best === null || counts.get(id)! > counts.get(best)!) best = id;
  }
  return best;
}

/**
 * How many descendants each person has. Everyone is visited once, after
 * their children, and combines their children's sets, so someone descended
 * from a person in two ways counts once. The sets are bits, one for each
 * person, because in a deep family they would hold millions of ids.
 *
 * In a loop, where people are their own ancestors, whoever is reached second
 * counts only the part of it below them.
 */
function descendantCounts(graph: FamilyGraph): Map<string, number> {
  const counts = new Map<string, number>();
  const words = Math.ceil(graph.birthOrder.size / 32);
  const below = new Map<string, Uint32Array>();
  const finish = (id: string) => {
    const children = childrenOf(graph, id);
    if (children.length === 0) {
      counts.set(id, 0);
      return;
    }
    const bits = new Uint32Array(words);
    for (const child of children) {
      const place = graph.birthOrder.get(child)!;
      bits[place >>> 5]! |= 1 << (place & 31);
      below.get(child)?.forEach((word, index) => {
        bits[index]! |= word;
      });
    }
    below.set(id, bits);
    counts.set(
      id,
      bits.reduce((sum, word) => sum + bitCount(word), 0),
    );
  };

  // A stack instead of recursion, which a long line of descent would
  // overflow. Founders come first, so a loop below them is entered from there.
  const visited = new Set<string>();
  const founders = graph.sorted.filter(({ id }) => !graph.parentsOf.has(id));
  for (const { id: start } of [...founders, ...graph.sorted]) {
    if (visited.has(start)) continue;
    visited.add(start);
    const stack = [{ id: start, next: 0 }];
    while (stack.length > 0) {
      const top = stack.at(-1)!;
      const child = childrenOf(graph, top.id)[top.next];
      if (child === undefined) {
        finish(top.id);
        stack.pop();
      } else {
        top.next += 1;
        if (!visited.has(child)) {
          visited.add(child);
          stack.push({ id: child, next: 0 });
        }
      }
    }
  }
  return counts;
}

/** How many bits of a 32-bit number are set. */
function bitCount(word: number): number {
  let bits = word - ((word >>> 1) & 0x55555555);
  bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333);
  return Math.imul((bits + (bits >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/** Whether a relationship is in the family tree, as the API decides it. */
export function isFamilyTie(rel: {
  kind: RelationshipKind;
  label: string;
  targetLabel: string | null;
  family: RelationshipFamily | null;
  sourceType: string;
  targetType: string;
}): boolean {
  return (
    rel.kind === "general" &&
    rel.sourceType === "CHARACTER" &&
    rel.targetType === "CHARACTER" &&
    familyMeaning(rel) !== null
  );
}

/** The address of the tree around a person, or of the default one. */
export function familyTreePath(base: string, person?: string): string {
  const path = `${base}/relationships/family`;
  return person ? `${path}?${new URLSearchParams({ person })}` : path;
}
