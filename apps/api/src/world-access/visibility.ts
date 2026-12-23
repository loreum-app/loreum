import { NotFoundException } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { resolveEntitySlug } from "../entities/entity-slugs";
import { loadStoryCutoff, type StoryCutoff } from "../projects/story-cutoff";

/*
 * What a reader who isn't an author may see of a world. Players and the
 * public wiki follow the same rules: records marked secret, secret other
 * names and status changes, the `secrets` field, and what the story cutoff
 * hides are left out. A relationship is hidden while either end is, and
 * every reference to a hidden record reads as nothing. A player also sees
 * the characters assigned to them, `secrets` field included, and nothing of
 * the storyboard, which is the GM's preparation. A player sees a quest once
 * it is shown to them, and the public sees none. Authors see everything.
 *
 * The rules are kept as sets of hidden record ids, as the story cutoff
 * already did, so one projection (Visibility.redact) applies them to any
 * response, REST or MCP, and queries that must not even reveal a match
 * (search) add Visibility.where fragments.
 */

/**
 * The one "not found" a restricted reader gets, for a record that is hidden
 * and for one that doesn't exist alike, so the answer can't tell them apart.
 */
export const NOT_FOUND_FOR_READERS = "Not found";

/** A NotFoundException as a restricted reader sees it (see NOT_FOUND_FOR_READERS). */
export function readerNotFound(error: unknown): unknown {
  return error instanceof NotFoundException
    ? new NotFoundException(NOT_FOUND_FOR_READERS)
    : error;
}

/** Who reads: an author sees everything; the other two are restricted. */
export type ReaderAudience = "author" | "player" | "public";

/** Keys that hold text only authors may read, wherever they appear. */
const AUTHOR_ONLY_KEYS = new Set(["voiceNotes", "restoreData"]);

/** Keys whose value names the entity a row belongs to or links. */
const ENTITY_LINK_ID_KEYS = [
  "entityId",
  "sourceEntityId",
  "targetEntityId",
  "characterId",
] as const;
const ENTITY_LINK_KEYS = [
  "entity",
  "sourceEntity",
  "targetEntity",
  "character",
] as const;

/** End fields left open on a record that runs past the story cutoff. */
const END_KEYS = [
  "endDate",
  "endDateValue",
  "periodEnd",
  "endEvent",
  "endEventId",
  "endDetachedEventId",
];

type Json = unknown;

function isPlainObject(value: Json): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

/** Which characters' sheets a tabletop game's GM lets its players see. */
export interface PlayerSheetSettings {
  /** Characters assigned to any player still in the world. */
  partyCharacterIds: ReadonlySet<string>;
  /** Whether players see each other's characters' sheets. */
  party: boolean;
  /** Whether players see the sheets of characters no player has. */
  npcs: boolean;
}

export interface LoadReaderOptions {
  audience: Exclude<ReaderAudience, "author">;
  /** A player's assigned characters: shown even when secret. */
  ownCharacterIds?: readonly string[];
  /** Set for the player audience of a tabletop game; see PlayerSheetSettings. */
  playerSheets?: PlayerSheetSettings | null;
}

/** The options for a signed-out reader of the public wiki. */
export const PUBLIC_READER: LoadReaderOptions = { audience: "public" };

/**
 * What a world hides from every restricted reader, before the reader's own
 * characters and the storyboard rule are applied (see hiddenFor). Loaded
 * from the database once per world version and shared, so it is never
 * changed after it is built.
 */
interface WorldHiding {
  cutoff: StoryCutoff | null;
  secret: {
    entities: ReadonlySet<string>;
    lore: ReadonlySet<string>;
    events: ReadonlySet<string>;
    eras: ReadonlySet<string>;
    relationships: ReadonlySet<string>;
    names: ReadonlySet<string>;
    statuses: ReadonlySet<string>;
  };
  /** Names, status changes, and relationships bounded by a secret event. */
  boundedByHiddenEvents: {
    names: ReadonlySet<string>;
    statuses: ReadonlySet<string>;
    relationships: ReadonlySet<string>;
  };
  /** Each relationship that touches a hidden entity, with its two ends. */
  relationshipEnds: ReadonlyMap<string, readonly [string, string]>;
  storyboard: {
    scenes: ReadonlySet<string>;
    plotPoints: ReadonlySet<string>;
    /** Works, chapters, and plotlines. */
    other: ReadonlySet<string>;
  };
  quests: {
    shown: ReadonlySet<string>;
    /** Quests not shown to players, and every conversation. */
    unshown: ReadonlySet<string>;
  };
}

const ids = (rows: { id: string }[]) => new Set(rows.map((row) => row.id));
const union = (...lists: Iterable<string>[]) => {
  const out = new Set<string>();
  for (const list of lists) for (const id of list) out.add(id);
  return out;
};

async function loadWorldHiding(
  db: Tx,
  projectId: string,
): Promise<WorldHiding> {
  const secretOnly = { projectId, secret: true };
  const [cutoff, entities, lore, events, eras, relationships, names, statuses] =
    await Promise.all([
      loadStoryCutoff(db, projectId),
      db.entity.findMany({ where: secretOnly, select: { id: true } }),
      db.loreArticle.findMany({ where: secretOnly, select: { id: true } }),
      db.timelineEvent.findMany({ where: secretOnly, select: { id: true } }),
      db.era.findMany({ where: secretOnly, select: { id: true } }),
      db.relationship.findMany({ where: secretOnly, select: { id: true } }),
      db.entityName.findMany({
        where: { entity: { projectId }, secret: true },
        select: { id: true },
      }),
      db.entityStatus.findMany({
        where: { entity: { projectId }, secret: true },
        select: { id: true },
      }),
    ]);
  // Other names, status changes, and relationships bounded by a secret
  // event are hidden with it: their periods and positions would give away
  // the event's date. The story cutoff has its own rule for those bounded
  // by an event after it: they read as still running.
  const eventList = [...ids(events)];
  const bounded = (field: "startEventId" | "endEventId") => ({
    [field]: { in: eventList },
  });
  const [eventNames, eventStatuses, eventRelationships] = eventList.length
    ? await Promise.all([
        db.entityName.findMany({
          where: {
            entity: { projectId },
            OR: [bounded("startEventId"), bounded("endEventId")],
          },
          select: { id: true },
        }),
        db.entityStatus.findMany({
          where: { entity: { projectId }, eventId: { in: eventList } },
          select: { id: true },
        }),
        db.relationship.findMany({
          where: {
            projectId,
            OR: [bounded("startEventId"), bounded("endEventId")],
          },
          select: { id: true },
        }),
      ])
    : [[], [], []];
  const hiddenEntityList = [...union(cutoff?.entities ?? [], ids(entities))];
  const [
    ends,
    works,
    chapters,
    scenes,
    plotlines,
    plotPoints,
    quests,
    conversations,
  ] = await Promise.all([
    hiddenEntityList.length
      ? db.relationship.findMany({
          where: {
            projectId,
            OR: [
              { sourceEntityId: { in: hiddenEntityList } },
              { targetEntityId: { in: hiddenEntityList } },
            ],
          },
          select: { id: true, sourceEntityId: true, targetEntityId: true },
        })
      : [],
    db.work.findMany({ where: { projectId }, select: { id: true } }),
    db.chapter.findMany({ where: { projectId }, select: { id: true } }),
    db.scene.findMany({ where: { projectId }, select: { id: true } }),
    db.plotline.findMany({ where: { projectId }, select: { id: true } }),
    db.plotPoint.findMany({ where: { projectId }, select: { id: true } }),
    db.quest.findMany({
      where: { projectId },
      select: { id: true, shownToPlayers: true },
    }),
    db.conversation.findMany({ where: { projectId }, select: { id: true } }),
  ]);
  return {
    cutoff,
    secret: {
      entities: ids(entities),
      lore: ids(lore),
      events: ids(events),
      eras: ids(eras),
      relationships: ids(relationships),
      names: ids(names),
      statuses: ids(statuses),
    },
    boundedByHiddenEvents: {
      names: ids(eventNames),
      statuses: ids(eventStatuses),
      relationships: ids(eventRelationships),
    },
    relationshipEnds: new Map(
      ends.map((row) => [row.id, [row.sourceEntityId, row.targetEntityId]]),
    ),
    storyboard: {
      scenes: ids(scenes),
      plotPoints: ids(plotPoints),
      other: union(ids(works), ids(chapters), ids(plotlines)),
    },
    quests: {
      shown: ids(quests.filter((quest) => quest.shownToPlayers)),
      unshown: union(
        ids(quests.filter((quest) => !quest.shownToPlayers)),
        ids(conversations),
      ),
    },
  };
}

/** A reader's hidden records, derived from the world's (no queries). */
function hiddenFor(
  world: WorldHiding,
  options: LoadReaderOptions,
): StoryCutoff {
  const { cutoff, secret, boundedByHiddenEvents: bounded } = world;
  const own = new Set(options.ownCharacterIds ?? []);
  const entities = union(cutoff?.entities ?? [], secret.entities);
  for (const id of own) entities.delete(id);
  const endsHidden = [...world.relationshipEnds]
    .filter(([, ends]) => ends.some((id) => entities.has(id)))
    .map(([id]) => id);
  // The storyboard is the GM's preparation; players see none of it until
  // works get a "players have got here" marker. Storyboard records other
  // than scenes and plot points join the scenes set, which every check
  // consults.
  const player = options.audience === "player";
  return {
    at: cutoff?.at ?? Number.POSITIVE_INFINITY,
    label: cutoff?.label ?? "",
    events: union(cutoff?.events ?? [], secret.events),
    eras: union(cutoff?.eras ?? [], secret.eras),
    lore: union(cutoff?.lore ?? [], secret.lore),
    scenes: player
      ? union(world.storyboard.scenes, world.storyboard.other)
      : new Set(cutoff?.scenes ?? []),
    plotPoints: player
      ? new Set(world.storyboard.plotPoints)
      : new Set(cutoff?.plotPoints ?? []),
    names: union(cutoff?.names ?? [], secret.names, bounded.names),
    statuses: union(cutoff?.statuses ?? [], secret.statuses, bounded.statuses),
    relationships: union(
      cutoff?.relationships ?? [],
      secret.relationships,
      endsHidden,
      bounded.relationships,
    ),
    // Quests aren't on the public wiki, so the public sees none.
    quests: player
      ? new Set(world.quests.unshown)
      : union(world.quests.unshown, world.quests.shown),
    openNames: new Set(cutoff?.openNames ?? []),
    openRelationships: new Set(cutoff?.openRelationships ?? []),
    openEvents: new Set(cutoff?.openEvents ?? []),
    openEras: new Set(cutoff?.openEras ?? []),
    entities,
    // A hidden entity is reached by no name, so it keeps no cutoff name.
    asOf: new Map(
      [...(cutoff?.asOf ?? [])].filter(
        ([entityId]) => !own.has(entityId) && !entities.has(entityId),
      ),
    ),
  };
}

/**
 * Where a world's version is read: a counter that every committed change to
 * the world moves on (see VisibilityVersions). Null when no version is
 * known, such as while Redis is down; the world's hiding is then loaded
 * afresh.
 */
type WorldVersionSource = (projectId: string) => Promise<string | null>;

let worldVersion: WorldVersionSource = async () => null;
const MAX_CACHED_WORLDS = 200;
/**
 * How long a cached hiding is used at most, even when its version hasn't
 * moved: a bound on staleness should a version bump be lost.
 */
export const MAX_CACHE_AGE_MS = 60_000;
const cachedHiding = new Map<
  string,
  { version: string; at: number; hiding: Promise<WorldHiding> }
>();

/** Installs the world version source; see VisibilityVersions. */
export function useWorldVersions(source: WorldVersionSource): void {
  worldVersion = source;
  cachedHiding.clear();
}

/** Drops this process's cached hiding of a world that just changed. */
export function forgetWorldHiding(projectId: string): void {
  cachedHiding.delete(projectId);
}

/**
 * The world's hiding at its current version: from the cache when the
 * version hasn't moved, otherwise loaded and cached. A load that fails is
 * dropped from the cache, so the next request tries again.
 */
async function worldHiding(db: Tx, projectId: string): Promise<WorldHiding> {
  const version = await worldVersion(projectId).catch(() => null);
  if (version === null) return loadWorldHiding(db, projectId);
  const cached = cachedHiding.get(projectId);
  if (
    cached &&
    cached.version === version &&
    Date.now() - cached.at < MAX_CACHE_AGE_MS
  ) {
    return cached.hiding;
  }
  const hiding = loadWorldHiding(db, projectId);
  cachedHiding.delete(projectId);
  cachedHiding.set(projectId, { version, at: Date.now(), hiding });
  if (cachedHiding.size > MAX_CACHED_WORLDS) {
    cachedHiding.delete(cachedHiding.keys().next().value!);
  }
  hiding.catch(() => {
    if (cachedHiding.get(projectId)?.hiding === hiding) {
      cachedHiding.delete(projectId);
    }
  });
  return hiding;
}

/**
 * The world's hidden records for a restricted reader, in the StoryCutoff
 * shape so the public wiki's existing reads (hides, shownRelationships,
 * showAsOf) apply secret markers with the same code as the cutoff. `at` is
 * Infinity and `label` empty when the world has no cutoff. A new object
 * each call, which the caller may change.
 */
export async function loadHiddenForReader(
  db: Tx,
  projectId: string,
  options: LoadReaderOptions,
  /**
   * Read through `db` without the shared cache, for a caller inside a
   * transaction: what it reads must neither come from nor go into a cache
   * other requests use.
   */
  { uncached = false }: { uncached?: boolean } = {},
): Promise<StoryCutoff> {
  const hiding = uncached
    ? await loadWorldHiding(db, projectId)
    : await worldHiding(db, projectId);
  return hiddenFor(hiding, options);
}

/**
 * The visibility rules for one reader in one world, loaded once per request.
 * `Visibility.all` (authors) hides nothing and costs nothing.
 */
export class Visibility {
  /** Every hidden record id, of any kind; ids are unique across tables. */
  private readonly hiddenIds: ReadonlySet<string>;

  private constructor(
    readonly audience: ReaderAudience,
    /** Null for authors. */
    readonly hidden: StoryCutoff | null,
    /** A player's assigned characters. */
    readonly ownCharacters: ReadonlySet<string>,
    /** Null unless the reader is a player of a tabletop game. */
    readonly playerSheets: PlayerSheetSettings | null = null,
  ) {
    const all = new Set<string>();
    if (hidden) {
      for (const set of [
        hidden.entities,
        hidden.events,
        hidden.eras,
        hidden.lore,
        hidden.scenes,
        hidden.plotPoints,
        hidden.names,
        hidden.statuses,
        hidden.relationships,
        hidden.quests,
      ]) {
        for (const id of set) all.add(id);
      }
    }
    this.hiddenIds = all;
  }

  static all(): Visibility {
    return new Visibility("author", null, new Set());
  }

  /** A reader's visibility from hidden sets already loaded. */
  static of(
    audience: ReaderAudience,
    hidden: StoryCutoff,
    ownCharacterIds: readonly string[] = [],
  ): Visibility {
    return new Visibility(audience, hidden, new Set(ownCharacterIds));
  }

  static async load(
    db: Tx,
    projectId: string,
    options: LoadReaderOptions,
  ): Promise<Visibility> {
    return new Visibility(
      options.audience,
      await loadHiddenForReader(db, projectId, options),
      new Set(options.ownCharacterIds ?? []),
      options.playerSheets ?? null,
    );
  }

  /** Whether this reader sees less than everything. */
  get restricted(): boolean {
    return this.hidden !== null;
  }

  /** Whether the record with this id, of any kind, is hidden. */
  hides(id: string | null | undefined): boolean {
    return !!id && this.hiddenIds.has(id);
  }

  /**
   * Whether the reader may reach the entity at this address. An entity that
   * goes by another name at the story cutoff is reached only by that name's
   * slug: its current slug would confirm the later name.
   */
  reachesEntityAt(entityId: string, slug: string): boolean {
    if (!this.hidden) return true;
    if (this.hides(entityId)) return false;
    const asOf = this.hidden.asOf.get(entityId);
    return !asOf || asOf.slug === slug;
  }

  /**
   * The entity an address leads this reader to, or null: the one rule for
   * entity addresses in the workspace, the public wiki, and MCP. Authors
   * follow every address (see resolveEntitySlug). A restricted reader
   * doesn't follow a secret other name, reaches no hidden entity, reaches
   * an entity that goes by another name at the cutoff only by that name's
   * slug, and doesn't follow the slug of an other name the cutoff hides.
   */
  async resolveEntityAddress(
    db: Tx,
    projectId: string,
    address: string,
  ): Promise<string | null> {
    const id = await resolveEntitySlug(db, projectId, address, {
      includeSecretNames: !this.restricted,
    });
    if (!id || !this.hidden) return id;
    if (this.hides(id)) return null;
    const asOf = this.hidden.asOf.get(id);
    if (asOf) return address === asOf.slug ? id : null;
    const entity = await db.entity.findUniqueOrThrow({
      where: { id },
      select: { slug: true, names: { select: { id: true, slug: true } } },
    });
    if (address === entity.slug) return id;
    const named = entity.names.filter((name) => name.slug === address);
    const shown =
      named.length === 0 || named.some((name) => !this.hides(name.id));
    return shown ? id : null;
  }

  /**
   * Options for names and ages at a moment (see withNamesAndAges): only the
   * names and status changes this reader may see count.
   */
  momentOptions(): { includeSecret: boolean; cutoff: StoryCutoff | null } {
    return { includeSecret: !this.restricted, cutoff: this.hidden };
  }

  /** Whether this reader may read the entity's `secrets` field. */
  readsSecretsOf(entityId: string): boolean {
    return !this.restricted || this.ownCharacters.has(entityId);
  }

  /**
   * Prisma conditions every query of a kind adds, so counts, limits, and
   * text matches only consider what the reader may see. Empty for authors.
   */
  readonly where = {
    entity: (): Prisma.EntityWhereInput => this.notIn(this.hidden?.entities),
    lore: (): Prisma.LoreArticleWhereInput => this.notIn(this.hidden?.lore),
    event: (): Prisma.TimelineEventWhereInput =>
      this.notIn(this.hidden?.events),
    era: (): Prisma.EraWhereInput => this.notIn(this.hidden?.eras),
    relationship: (): Prisma.RelationshipWhereInput =>
      this.notIn(this.hidden?.relationships),
    entityName: (): Prisma.EntityNameWhereInput =>
      this.notIn(this.hidden?.names),
    scene: (): Prisma.SceneWhereInput => this.notIn(this.hidden?.scenes),
    plotPoint: (): Prisma.PlotPointWhereInput =>
      this.notIn(this.hidden?.plotPoints),
    quest: (): Prisma.QuestWhereInput => this.notIn(this.hidden?.quests),
    /**
     * Conditions, any of which matches an entity with a name the reader
     * sees that matches `text`: for a
     * restricted reader, the main name only where no other name applies at
     * the story cutoff, and other names that are neither secret nor hidden.
     * Matching the main name of an entity shown by an earlier name would
     * confirm the later one.
     */
    entityNameMatches: (
      text: Prisma.StringFilter,
    ): Prisma.EntityWhereInput[] => {
      if (!this.hidden) {
        return [{ name: text }, { names: { some: { name: text } } }];
      }
      const renamed = [...this.hidden.asOf.keys()];
      return [
        { name: text, ...(renamed.length && { id: { notIn: renamed } }) },
        {
          names: {
            some: { name: text, secret: false, ...this.where.entityName() },
          },
        },
      ];
    },
    /**
     * The entity the reader reaches at this address (see reachesEntityAt):
     * its current slug, unless it goes by another name at the cutoff, whose
     * slug reaches it instead.
     */
    entityAt: (slug: string): Prisma.EntityWhereInput => {
      if (!this.hidden) return { slug };
      // reachesEntityAt decides: an entity is reached by its current slug
      // when it is neither hidden nor renamed at the cutoff, and by its
      // cutoff name's slug when it isn't hidden.
      const renamedTo = [...this.hidden.asOf.keys()].filter((id) =>
        this.reachesEntityAt(id, slug),
      );
      const unreachable = [...this.hidden.entities, ...this.hidden.asOf.keys()];
      return {
        OR: [
          { slug, ...(unreachable.length && { id: { notIn: unreachable } }) },
          ...(renamedTo.length ? [{ id: { in: renamedTo } }] : []),
        ],
      };
    },
    /** History entries about records the reader may see. */
    ledgerEntry: (): Prisma.LedgerEntryWhereInput =>
      this.hiddenIds.size ? { targetId: { notIn: [...this.hiddenIds] } } : {},
  };

  private notIn(set: ReadonlySet<string> | undefined): { id?: object } {
    return set && set.size ? { id: { notIn: [...set] } } : {};
  }

  /**
   * A response as this reader may see it. Hidden records are dropped from
   * lists, and a single link to one becomes null, as does any `...Id` field
   * that names one. Rows that only join records (no id of their own) are
   * dropped when they join a hidden one, and anything that belongs to or
   * links a hidden entity is dropped. `secrets` is removed except on the
   * reader's own characters, `secret` flags and author-only text are
   * removed, ends past the story cutoff read as open, and entities carry
   * the name they go by at the cutoff. Throws NotFoundException when the
   * response itself is a hidden record. Returns a new value; authors get
   * `value` unchanged.
   */
  redact<T>(value: T): T {
    if (!this.hidden) return value;
    if (this.isHiddenRecord(value)) {
      throw new NotFoundException(NOT_FOUND_FOR_READERS);
    }
    return this.walk(value) as T;
  }

  private isOwn(obj: Record<string, unknown>): boolean {
    return typeof obj.id === "string" && this.ownCharacters.has(obj.id);
  }

  private isHiddenRef(value: Json): boolean {
    if (typeof value === "string") return this.hiddenIds.has(value);
    if (!isPlainObject(value)) return false;
    if (typeof value.id === "string" && this.hiddenIds.has(value.id)) {
      return true;
    }
    return value.secret === true && !this.isOwn(value);
  }

  /** A record, or a row of one, that the reader may not see at all. */
  private isHiddenRecord(value: Json): boolean {
    if (!isPlainObject(value)) return false;
    if (this.isHiddenRef(value)) return true;
    const entities = this.hidden!.entities;
    for (const key of ENTITY_LINK_ID_KEYS) {
      const id = value[key];
      if (typeof id === "string" && entities.has(id)) return true;
    }
    // A history entry or a reference about a hidden record.
    if (
      typeof value.targetId === "string" &&
      this.hiddenIds.has(value.targetId)
    ) {
      return true;
    }
    for (const key of ENTITY_LINK_KEYS) {
      const link = value[key];
      if (isPlainObject(link) && this.isHiddenRef(link)) return true;
    }
    if (typeof value.id === "string") return false;
    // A join row: hidden when anything it joins is.
    return Object.entries(value).some(([key, child]) =>
      key.endsWith("Id")
        ? typeof child === "string" && this.hiddenIds.has(child)
        : isPlainObject(child) && this.isHiddenRef(child),
    );
  }

  private walk(node: Json): Json {
    if (Array.isArray(node)) {
      return node
        .filter((item) => !this.isHiddenRecord(item) && !this.isHiddenRef(item))
        .map((item) => this.walk(item));
    }
    if (!isPlainObject(node)) return node;
    const hidden = this.hidden!;
    const id = typeof node.id === "string" ? node.id : undefined;
    const out: Record<string, unknown> = {};
    // A hidden `eventId` also hides what the row copied from the event,
    // such as `eventName` and `eventDate`.
    const hiddenPrefixes = Object.entries(node).flatMap(([key, child]) =>
      key.endsWith("Id") &&
      key.length > 2 &&
      typeof child === "string" &&
      this.hiddenIds.has(child)
        ? [key.slice(0, -2)]
        : [],
    );
    for (const [key, child] of Object.entries(node)) {
      if (this.hiddenIds.has(key)) continue;
      if (hiddenPrefixes.some((prefix) => key.startsWith(prefix))) {
        out[key] = null;
        continue;
      }
      if (key === "secret" || AUTHOR_ONLY_KEYS.has(key)) continue;
      if (key === "secrets" && !(id && this.ownCharacters.has(id))) continue;
      // A bare id of a hidden record, such as an `...Id` field or an
      // entity_ref custom field's value.
      if (typeof child === "string" && this.hiddenIds.has(child)) {
        out[key] = null;
        continue;
      }
      if (isPlainObject(child) && this.isHiddenRecord(child)) {
        out[key] = null;
        continue;
      }
      out[key] = this.walk(child);
    }
    if (id) {
      if (
        hidden.openEvents.has(id) ||
        hidden.openEras.has(id) ||
        hidden.openRelationships.has(id) ||
        hidden.openNames.has(id)
      ) {
        for (const key of END_KEYS) if (key in out) out[key] = null;
      }
      const renamed = hidden.asOf.get(id);
      if (renamed) {
        if ("name" in node) out.name = renamed.name;
        if (
          "title" in node &&
          (node.kind === "entity" || node.model === "Entity")
        ) {
          out.title = renamed.name;
        }
        if ("slug" in node) out.slug = renamed.slug;
      }
    }
    return out;
  }
}
