import type { EntityType } from "@loreum/types";
import { databaseNameFromUrl, unreadDatabaseReason } from "../test/db-guard";

/*
 * A seeded plan for an enlarged test world, used to tune the relationship
 * galaxy's large-world thresholds. The plan is pure; the script
 * scripts/galaxy-stress-world.ts writes it into a database named *_galaxy.
 */

const STRESS_DB_SUFFIX = "_galaxy";

/**
 * Throws unless `url` names a database ending in "_galaxy". The stress world
 * fills a world with generated entities and writes rows directly, so it must
 * never run against a development, test, or production database.
 */
export function assertGalaxyStressDatabase(url: string | undefined): void {
  const name = url ? databaseNameFromUrl(url) : null;
  if (name !== null && name.endsWith(STRESS_DB_SUFFIX)) return;
  throw new Error(
    `Refusing to build the stress world in ${name !== null ? `"${name}"` : url ? `the database of ${unreadDatabaseReason(url)}` : "an unset DATABASE_URL"}: ` +
      `the database name must end in "${STRESS_DB_SUFFIX}".`,
  );
}

export interface StressEntity {
  key: string;
  type: EntityType;
  name: string;
  /** Where the entity's life starts, null when it has none. */
  born: number | null;
  /** Where it ends; only set when `born` is. */
  ended: number | null;
}

export interface StressRelationship {
  /** A new entity's key or an anchor's id. */
  source: string;
  target: string;
  kind: "general" | "membership";
  label: string;
  /** Null for a one-way relationship. */
  targetLabel: string | null;
  start: number | null;
  end: number | null;
}

export interface StressPlanInput {
  seed: number;
  counts: { characters: number; locations: number; organizations: number };
  /** The world's timeline range; every life and period stays inside it. */
  range: { start: number; end: number };
  /** The world's existing entities, which a third of the new ones connect to. */
  anchors: { id: string; type: EntityType }[];
}

/** A small, fast, seedable generator (mulberry32), returning [0, 1). */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Labels by the pair of types, written from the source's side. Gendered rows use the neutral words. */
const LABELS: Record<
  string,
  {
    kind: "general" | "membership";
    label: string;
    targetLabel: string | null;
  }[]
> = {
  "CHARACTER>CHARACTER": [
    { kind: "general", label: "Parent of", targetLabel: "Child of" },
    { kind: "general", label: "Grandparent of", targetLabel: "Grandchild of" },
    {
      kind: "general",
      label: "Aunt or uncle of",
      targetLabel: "Niece or nephew of",
    },
    { kind: "general", label: "Sibling of", targetLabel: "Sibling of" },
    { kind: "general", label: "Spouse of", targetLabel: "Spouse of" },
    { kind: "general", label: "Married to", targetLabel: "Married to" },
    { kind: "general", label: "Master of", targetLabel: "Apprentice of" },
    { kind: "general", label: "Mentor of", targetLabel: "Mentored by" },
    { kind: "general", label: "Friends with", targetLabel: "Friends with" },
    { kind: "general", label: "Friends with", targetLabel: "Friends with" },
    { kind: "general", label: "Rival of", targetLabel: "Rival of" },
    { kind: "general", label: "Rival of", targetLabel: "Rival of" },
  ],
  "CHARACTER>ORGANIZATION": [
    { kind: "membership", label: "Member of", targetLabel: "Has member" },
    { kind: "membership", label: "Member of", targetLabel: "Has member" },
    { kind: "membership", label: "Member of", targetLabel: "Has member" },
    { kind: "membership", label: "Leader of", targetLabel: "Led by" },
  ],
  "CHARACTER>LOCATION": [
    { kind: "general", label: "Born on", targetLabel: null },
    { kind: "general", label: "Served on", targetLabel: null },
    { kind: "general", label: "Ruler of", targetLabel: "Ruled by" },
  ],
  "ORGANIZATION>ORGANIZATION": [
    { kind: "general", label: "Rival of", targetLabel: "Rival of" },
    { kind: "general", label: "Leader of", targetLabel: "Led by" },
  ],
  "ORGANIZATION>LOCATION": [
    { kind: "general", label: "Ruler of", targetLabel: "Ruled by" },
  ],
};

/** Sources come first in this order, so memberships run character to organization and locations are always targets. */
const SOURCE_ORDER: Record<EntityType, number> = {
  CHARACTER: 0,
  ORGANIZATION: 1,
  LOCATION: 2,
  ITEM: 3,
};

const SYLLABLES = [
  "ka",
  "ra",
  "zen",
  "dor",
  "vel",
  "tha",
  "mir",
  "os",
  "qui",
  "lan",
  "bre",
  "sko",
  "na",
  "tor",
  "ix",
  "el",
  "jas",
  "ur",
  "pho",
  "dan",
  "sa",
  "ri",
  "gal",
  "vo",
  "nek",
  "ash",
  "ter",
  "bin",
  "cy",
  "mo",
];

const PLACE_WORDS = ["Prime", "Station", "Outpost", "Minor", "Reach", "Deep"];
const ORG_WORDS = [
  "Syndicate",
  "Fleet",
  "Guild",
  "Order",
  "Cartel",
  "Legion",
  "Collective",
  "Assembly",
];

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

interface Node {
  key: string;
  type: EntityType;
  born: number | null;
  ended: number | null;
}

/**
 * Plans a world of generated characters, locations, and organizations around
 * the anchors. Every new entity relates to one to three entities planned
 * before it, picked with preferential attachment, so a few hubs collect many
 * relationships as in real worlds. About a third of the new entities also
 * relate to an anchor. Each pair of entities is related at most once, which
 * keeps memberships from overlapping. Positions are whole years.
 */
export function planStressWorld(input: StressPlanInput): {
  entities: StressEntity[];
  relationships: StressRelationship[];
} {
  const random = seededRandom(input.seed);
  const between = (low: number, high: number) =>
    low + Math.floor(random() * (high - low + 1));
  const pick = <T>(items: readonly T[]): T => {
    const item = items[Math.floor(random() * items.length)];
    if (item === undefined) throw new Error("Cannot pick from an empty list");
    return item;
  };
  const { start: first, end: last } = input.range;

  const usedNames = new Set<string>();
  const uniqueName = (make: () => string) => {
    for (;;) {
      const name = make();
      if (!usedNames.has(name)) {
        usedNames.add(name);
        return name;
      }
    }
  };
  const word = (syllables: number) =>
    capitalize(
      Array.from({ length: syllables }, () => pick(SYLLABLES)).join(""),
    );
  const nameFor: Record<EntityType, () => string> = {
    CHARACTER: () => `${word(between(2, 3))} ${word(between(2, 3))}`,
    LOCATION: () => `${word(between(2, 3))} ${pick(PLACE_WORDS)}`,
    ORGANIZATION: () => `${word(2)} ${pick(ORG_WORDS)}`,
    ITEM: () => word(3),
  };
  // Characters mostly have lives; most places have none.
  const lifeChance: Record<EntityType, number> = {
    CHARACTER: 0.8,
    ORGANIZATION: 0.7,
    LOCATION: 0.15,
    ITEM: 0,
  };

  const types: EntityType[] = [
    ...Array<EntityType>(input.counts.characters).fill("CHARACTER"),
    ...Array<EntityType>(input.counts.locations).fill("LOCATION"),
    ...Array<EntityType>(input.counts.organizations).fill("ORGANIZATION"),
  ];
  // Interleave the types so each kind of entity can attach to every other.
  for (let i = types.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const swapped = types[j]!;
    types[j] = types[i]!;
    types[i] = swapped;
  }

  const counters: Record<EntityType, number> = {
    CHARACTER: 0,
    LOCATION: 0,
    ORGANIZATION: 0,
    ITEM: 0,
  };
  const entities: StressEntity[] = types.map((type) => {
    counters[type] += 1;
    const born =
      random() < lifeChance[type]
        ? // Skewed early, so most of the world exists for most of the range.
          first + Math.floor(random() ** 2 * (last - first) * 0.8)
        : null;
    const ended =
      born !== null && born < last && random() < 0.25
        ? between(born + 1, last)
        : null;
    return {
      key: `${type.toLowerCase()}-${counters[type]}`,
      type,
      name: uniqueName(nameFor[type]),
      born,
      ended,
    };
  });

  const relationships: StressRelationship[] = [];
  const related = new Set<string>();
  const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  // One entry per relationship end plus one per entity: sampling from it
  // picks an entity with probability proportional to its degree plus one.
  const newEnds: Node[] = [];
  const anchorNodes: Node[] = input.anchors.map((a) => ({
    key: a.id,
    type: a.type,
    born: null,
    ended: null,
  }));
  const anchorEnds: Node[] = [...anchorNodes];

  const relate = (a: Node, b: Node): boolean => {
    if (a.key === b.key || related.has(pairKey(a.key, b.key))) return false;
    const [source, target] =
      SOURCE_ORDER[a.type] < SOURCE_ORDER[b.type] ||
      (a.type === b.type && random() < 0.5)
        ? [a, b]
        : [b, a];
    const options = LABELS[`${source.type}>${target.type}`];
    if (!options) return false;
    const earliest = Math.max(
      first,
      source.born ?? first,
      target.born ?? first,
    );
    const latest = Math.min(last, source.ended ?? last, target.ended ?? last);
    if (earliest > latest) return false;

    const words = pick(options);
    const roll = random();
    // A quarter are open on both ends, as family ties usually are.
    const start = roll < 0.25 ? null : between(earliest, latest);
    const end =
      roll < 0.25 || random() < 0.5 ? null : between(start ?? earliest, latest);
    related.add(pairKey(a.key, b.key));
    relationships.push({
      source: source.key,
      target: target.key,
      ...words,
      start,
      end,
    });
    return true;
  };

  const ATTEMPTS = 12;
  const attach = (node: Node, pool: Node[]): Node | null => {
    if (pool.length === 0) return null;
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const other = pick(pool);
      if (relate(node, other)) return other;
    }
    return null;
  };

  for (const entity of entities) {
    const node: Node = entity;
    const links = 1 + (random() < 0.5 ? 1 : 0) + (random() < 0.25 ? 1 : 0);
    for (let link = 0; link < links; link += 1) {
      const other = attach(node, newEnds);
      if (other) newEnds.push(other, node);
    }
    if (random() < 1 / 3) {
      const anchor = attach(node, anchorEnds);
      if (anchor) anchorEnds.push(anchor);
    }
    newEnds.push(node);
  }

  return { entities, relationships };
}
