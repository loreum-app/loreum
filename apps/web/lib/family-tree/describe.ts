import {
  childrenOf,
  type FamilyGraph,
  relativesOf,
  siblingLinks,
} from "./graph";
import type { FamilyPerson, RelationshipBound } from "@loreum/types";
import { eventDateText, exactDateText } from "../timeline-dates";
import { CHILD_WORDS, countOf, PARENT_WORDS, SIBLING_WORDS } from "./words";

/** "1180 to 1230", "Born 1180", "Died 1230", or null without dates. */
export function lifeText({ born, died }: FamilyPerson): string | null {
  if (born && died) return `${born} to ${died}`;
  if (born) return `Born ${born}`;
  if (died) return `Died ${died}`;
  return null;
}

/** A calendar date's year on its own, and any other date as written. */
function yearOf(date: string): string {
  const iso = /^(\d{4,})(?:-\d{2}){1,2}$/.exec(date);
  return iso ? String(Number(iso[1])) : date;
}

/** lifeText short enough for a card. */
export function shortLifeText(person: FamilyPerson): string | null {
  const [born, died] = [person.born, person.died].map(
    (date) => date && yearOf(date),
  );
  return born && died
    ? `${born} – ${died}`
    : lifeText({ ...person, born: born ?? null, died: died ?? null });
}

/** What a person's card says about how they came to their parents. */
export function childNote(graph: FamilyGraph, id: string): string | null {
  const words = (graph.parentsOf.get(id) ?? []).flatMap(
    ({ kind }) => CHILD_WORDS[kind] ?? [],
  );
  return words.length === 0 ? null : [...new Set(words)].join(", ");
}

/** A person's card in words, for a screen reader. */
export function describePerson(graph: FamilyGraph, id: string): string {
  const person = graph.people.get(id)!;
  const relatives = [
    [graph.parentsOf.get(id)?.length ?? 0, "parent", "parents"],
    [graph.partnersOf.get(id)?.length ?? 0, "partner", "partners"],
    [childrenOf(graph, id).length, "child", "children"],
  ] as const;
  return [
    person.name,
    person.secret ? "secret" : null,
    lifeText(person),
    childNote(graph, id),
    ...relatives.flatMap(([count, one, many]) =>
      count === 0 ? [] : [countOf(count, one, many)],
    ),
  ]
    .filter((part) => part !== null)
    .join(", ");
}

export interface RelativeRow {
  id: string;
  /** How they are related when it isn't the usual way, such as "Adoptive". */
  note: string | null;
  /** The relationships to show or edit. None for a sibling through a parent. */
  tieIds: string[];
  secret: boolean;
}

export interface RelativeGroup {
  title: "Parents" | "Partners" | "Children" | "Siblings";
  /** The first of them, up to the limit asked for. */
  rows: RelativeRow[];
  total: number;
}

function periodText(start: string | null, end: string | null): string | null {
  if (start && end) return `${start} to ${end}`;
  if (start) return `From ${start}`;
  if (end) return `Until ${end}`;
  return null;
}

function boundText(bound: RelationshipBound | null): string | null {
  if (!bound) return null;
  return bound.date === null
    ? eventDateText(bound)
    : exactDateText(bound.date, bound.dateWritten);
}

/**
 * A person's close relatives, in the order the panel and the list show, or
 * only the first `limit` of each group.
 */
export function relativeGroups(
  graph: FamilyGraph,
  id: string,
  limit = Infinity,
): RelativeGroup[] {
  const parentLinks = graph.parentsOf.get(id) ?? [];
  const partnerships = graph.partnersOf.get(id) ?? [];
  const childIds = childrenOf(graph, id);
  const parents = parentLinks
    .slice(0, limit)
    .map(({ parentId, kind, tie }): RelativeRow => ({
      id: parentId,
      note: PARENT_WORDS[kind],
      tieIds: [tie.id],
      secret: tie.secret === true,
    }));
  const partners = partnerships
    .slice(0, limit)
    .map(({ partnerId, ended, ties }): RelativeRow => {
      const periods = ties.flatMap(
        (tie) => periodText(boundText(tie.start), boundText(tie.end)) ?? [],
      );
      return {
        id: partnerId,
        note: periods.length > 0 ? periods.join(", ") : ended ? "Ended" : null,
        tieIds: ties.map((tie) => tie.id),
        secret: ties.every((tie) => tie.secret === true),
      };
    });
  const children = childIds.slice(0, limit).map((childId): RelativeRow => {
    const link = graph.parentsOf
      .get(childId)!
      .find(({ parentId }) => parentId === id)!;
    return {
      id: childId,
      note: CHILD_WORDS[link.kind],
      tieIds: [link.tie.id],
      secret: link.tie.secret === true,
    };
  });
  const siblings = siblingLinks(graph, id, limit).map(
    ({ id: siblingId, kind, tie }): RelativeRow => ({
      id: siblingId,
      note: SIBLING_WORDS[kind],
      tieIds: tie ? [tie.id] : [],
      secret: tie?.secret === true,
    }),
  );
  return [
    { title: "Parents", rows: parents, total: parentLinks.length },
    { title: "Partners", rows: partners, total: partnerships.length },
    { title: "Children", rows: children, total: childIds.length },
    {
      title: "Siblings",
      rows: siblings,
      total: graph.siblingCounts.get(id) ?? 0,
    },
  ];
}

export interface Generation {
  title: string;
  ids: string[];
}

/** Everyone connected to a person, the earliest generation first. */
export function generations(graph: FamilyGraph, focus: string): Generation[] {
  const depth = new Map([[focus, 0]]);
  // A Map visits what is added while it is iterated, so the shortest way to
  // each person says which generation they are listed in.
  for (const [id, row] of depth) {
    const add = (other: string, step: number) => {
      if (!depth.has(other)) depth.set(other, row + step);
    };
    for (const { parentId } of graph.parentsOf.get(id) ?? []) add(parentId, -1);
    for (const { partnerId } of graph.partnersOf.get(id) ?? []) {
      add(partnerId, 0);
    }
    for (const sibling of graph.siblingsOf.get(id) ?? []) add(sibling, 0);
    for (const child of childrenOf(graph, id)) add(child, 1);
  }
  const rows = new Map<number, string[]>();
  for (const { id } of graph.sorted) {
    const row = depth.get(id);
    if (row === undefined) continue;
    const ids = rows.get(row) ?? [];
    ids.push(id);
    rows.set(row, ids);
  }
  const { name } = graph.people.get(focus)!;
  return [...rows]
    .sort(([a], [b]) => a - b)
    .map(([row, ids]) => ({ title: generationTitle(row, name), ids }));
}

function generationTitle(row: number, name: string): string {
  if (row === 0) return `${name} and the same generation`;
  const count = countOf(Math.abs(row), "generation");
  return `${count} ${row < 0 ? "before" : "after"}`;
}

/** The families a person isn't in: whom to open each from, and its size. */
export function otherFamilies(
  graph: FamilyGraph,
  focus: string,
): { id: string; size: number }[] {
  const seen = relativesOf(graph, focus);
  const families: { id: string; size: number }[] = [];
  for (const { id } of graph.sorted) {
    if (seen.has(id)) continue;
    const members = relativesOf(graph, id);
    for (const member of members) seen.add(member);
    families.push({ id: founderOf(graph, members), size: members.size });
  }
  return families.sort((a, b) => b.size - a.size);
}

/** The first of a family by birth and name whose parents aren't recorded. */
function founderOf(graph: FamilyGraph, members: ReadonlySet<string>): string {
  const inOrder = graph.sorted.filter(({ id }) => members.has(id));
  return (
    inOrder.find(
      ({ id }) => !graph.parentsOf.has(id) && childrenOf(graph, id).length > 0,
    ) ?? inOrder[0]!
  ).id;
}
