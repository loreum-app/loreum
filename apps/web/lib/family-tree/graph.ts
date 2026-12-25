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
  /** People with a sibling relationship, without those who share a parent. */
  siblingsOf: ReadonlyMap<string, readonly string[]>;
  siblingTies: readonly FamilyTie[];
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
  const sortIds = (ids: Iterable<string>) =>
    [...ids].sort((a, b) => byBirth(people.get(a)!, people.get(b)!));

  const parentLinks = new Map<string, Map<string, ParentLink>>();
  const partnerTies = new Map<string, Map<string, FamilyTie[]>>();
  const siblingTies: FamilyTie[] = [];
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
      siblingTies.push(tie);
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
          byBirth(people.get(a.parentId)!, people.get(b.parentId)!),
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
            : byBirth(people.get(a.partnerId)!, people.get(b.partnerId)!);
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

  const siblingsOf = new Map<string, string[]>();
  const shareParent = (a: string, b: string) => {
    const links = parentLinks.get(b);
    return [...(parentLinks.get(a)?.keys() ?? [])].some((id) => links?.has(id));
  };
  for (const { sourceEntityId: a, targetEntityId: b } of siblingTies) {
    if (shareParent(a, b) || siblingsOf.get(a)?.includes(b)) continue;
    push(siblingsOf, a, b);
    push(siblingsOf, b, a);
  }
  const all: Family[] = [...families].map(
    ([key, { parents, children }]): Family => ({
      id: key,
      parents,
      children: children.sort((a, b) =>
        byBirth(people.get(a.id)!, people.get(b.id)!),
      ),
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
  const familiesAsChild = new Map<string, Family[]>();
  for (const family of all) {
    for (const id of family.parents) push(familiesAsParent, id, family);
    for (const { id } of family.children) push(familiesAsChild, id, family);
  }
  const kindIn = (family: Family, childId: string) =>
    family.parents.length === 0
      ? KIND_ORDER.length
      : KIND_ORDER.indexOf(
          family.children.find((child) => child.id === childId)!.kind,
        );
  for (const [childId, list] of familiesAsChild) {
    list.sort((a, b) => kindIn(a, childId) - kindIn(b, childId));
  }

  return {
    people,
    sorted: payload.people,
    parentsOf,
    partnersOf,
    siblingsOf,
    siblingTies,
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

export function childrenOf(graph: FamilyGraph, id: string): string[] {
  const families = graph.familiesAsParent.get(id) ?? [];
  return [
    ...new Set(
      families.flatMap((family) => family.children.map((child) => child.id)),
    ),
  ].sort((a, b) => byBirth(graph.people.get(a)!, graph.people.get(b)!));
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

export function siblingLinks(graph: FamilyGraph, id: string): SiblingLink[] {
  const own = graph.parentsOf.get(id) ?? [];
  const ties = new Map(
    graph.siblingTies.flatMap((tie): [string, FamilyTie][] =>
      tie.sourceEntityId === id
        ? [[tie.targetEntityId, tie]]
        : tie.targetEntityId === id
          ? [[tie.sourceEntityId, tie]]
          : [],
    ),
  );
  const found = new Map<string, SiblingLink>();
  for (const { parentId, kind } of own) {
    for (const family of graph.familiesAsParent.get(parentId) ?? []) {
      for (const child of family.children) {
        if (child.id === id) continue;
        const through = [kind, child.kind].find((one) => one !== "birth");
        const known = found.get(child.id);
        // Sharing a birth parent counts before sharing any other.
        if (known && (through !== undefined || known.kind === "sibling")) {
          continue;
        }
        found.set(child.id, {
          id: child.id,
          kind:
            through ??
            (areHalfSiblings(own, graph.parentsOf.get(child.id) ?? [])
              ? "half"
              : "sibling"),
          tie: ties.get(child.id) ?? null,
        });
      }
    }
  }
  for (const [other, tie] of ties) {
    if (!found.has(other))
      found.set(other, { id: other, kind: "sibling", tie });
  }
  return [...found.values()].sort((a, b) =>
    byBirth(graph.people.get(a.id)!, graph.people.get(b.id)!),
  );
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
  let best: { id: string; count: number } | null = null;
  // Someone without parents has at least as many descendants as anyone below
  // them, except in a loop, where everyone has a parent.
  const founders = graph.sorted.filter(({ id }) => !graph.parentsOf.has(id));
  for (const { id } of founders.length > 0 ? founders : graph.sorted) {
    const count = reachable([id], (one) => childrenOf(graph, one)).size;
    if (best === null || count > best.count) best = { id, count };
  }
  return best?.id ?? null;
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
