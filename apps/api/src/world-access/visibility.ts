import { NotFoundException } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { loadStoryCutoff, type StoryCutoff } from "../projects/story-cutoff";

/*
 * What a reader who isn't an author may see of a world. Players and the
 * public wiki follow the same rules: records marked secret, secret other
 * names and status changes, the `secrets` field, and what the story cutoff
 * hides are left out. A relationship is hidden while either end is, and
 * every reference to a hidden record reads as nothing. A player also sees
 * the characters assigned to them, `secrets` field included, and nothing of
 * the storyboard, which is the GM's preparation. Authors see everything.
 *
 * The rules are kept as sets of hidden record ids, as the story cutoff
 * already did, so one projection (Visibility.redact) applies them to any
 * response, REST or MCP, and queries that must not even reveal a match
 * (search) add Visibility.where fragments.
 */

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

export interface LoadReaderOptions {
  audience: Exclude<ReaderAudience, "author">;
  /** A player's assigned characters: shown even when secret. */
  ownCharacterIds?: readonly string[];
}

/** The options for a signed-out reader of the public wiki. */
export const PUBLIC_READER: LoadReaderOptions = { audience: "public" };

/**
 * The world's hidden records for a restricted reader, in the StoryCutoff
 * shape so the public wiki's existing reads (hides, shownRelationships,
 * showAsOf) apply secret markers with the same code as the cutoff. `at` is
 * Infinity and `label` empty when the world has no cutoff.
 */
export async function loadHiddenForReader(
  db: Tx,
  projectId: string,
  options: LoadReaderOptions,
): Promise<StoryCutoff> {
  const own = new Set(options.ownCharacterIds ?? []);
  const [cutoff, entities, lore, events, eras, relationships, names, statuses] =
    await Promise.all([
      loadStoryCutoff(db, projectId),
      db.entity.findMany({
        where: { projectId, secret: true },
        select: { id: true },
      }),
      db.loreArticle.findMany({
        where: { projectId, secret: true },
        select: { id: true },
      }),
      db.timelineEvent.findMany({
        where: { projectId, secret: true },
        select: { id: true },
      }),
      db.era.findMany({
        where: { projectId, secret: true },
        select: { id: true },
      }),
      db.relationship.findMany({
        where: { projectId, secret: true },
        select: { id: true },
      }),
      db.entityName.findMany({
        where: { entity: { projectId }, secret: true },
        select: { id: true },
      }),
      db.entityStatus.findMany({
        where: { entity: { projectId }, secret: true },
        select: { id: true },
      }),
    ]);
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
  const union = (...lists: Iterable<string>[]) => {
    const out = new Set<string>();
    for (const list of lists) for (const id of list) out.add(id);
    return out;
  };

  const hiddenEntities = union(cutoff?.entities ?? [], ids(entities));
  for (const id of own) hiddenEntities.delete(id);
  const hiddenEntityList = [...hiddenEntities];
  const endsHidden = hiddenEntityList.length
    ? await db.relationship.findMany({
        where: {
          projectId,
          OR: [
            { sourceEntityId: { in: hiddenEntityList } },
            { targetEntityId: { in: hiddenEntityList } },
          ],
        },
        select: { id: true },
      })
    : [];

  let scenes = cutoff?.scenes ?? new Set<string>();
  let plotPoints = cutoff?.plotPoints ?? new Set<string>();
  const storyboard = new Set<string>();
  if (options.audience === "player") {
    // The storyboard is the GM's preparation; players see none of it until
    // works get a "players have got here" marker.
    const [works, chapters, sceneRows, plotlines, points] = await Promise.all([
      db.work.findMany({ where: { projectId }, select: { id: true } }),
      db.chapter.findMany({ where: { projectId }, select: { id: true } }),
      db.scene.findMany({ where: { projectId }, select: { id: true } }),
      db.plotline.findMany({ where: { projectId }, select: { id: true } }),
      db.plotPoint.findMany({ where: { projectId }, select: { id: true } }),
    ]);
    scenes = new Set(ids(sceneRows));
    plotPoints = new Set(ids(points));
    for (const id of [...ids(works), ...ids(chapters), ...ids(plotlines)]) {
      storyboard.add(id);
    }
  }

  const hidden: StoryCutoff = {
    at: cutoff?.at ?? Number.POSITIVE_INFINITY,
    label: cutoff?.label ?? "",
    events: union(cutoff?.events ?? [], ids(events)),
    eras: union(cutoff?.eras ?? [], ids(eras)),
    lore: union(cutoff?.lore ?? [], ids(lore)),
    scenes,
    plotPoints,
    names: union(cutoff?.names ?? [], ids(names)),
    statuses: union(cutoff?.statuses ?? [], ids(statuses)),
    relationships: union(
      cutoff?.relationships ?? [],
      ids(relationships),
      ids(endsHidden),
    ),
    openNames: cutoff?.openNames ?? new Set(),
    openRelationships: cutoff?.openRelationships ?? new Set(),
    openEvents: cutoff?.openEvents ?? new Set(),
    openEras: cutoff?.openEras ?? new Set(),
    entities: hiddenEntities,
    // A hidden entity is reached by no name, so it keeps no cutoff name.
    asOf: new Map(
      [...(cutoff?.asOf ?? [])].filter(
        ([entityId]) => !own.has(entityId) && !hiddenEntities.has(entityId),
      ),
    ),
  };
  // Storyboard records other than scenes and plot points have no set of
  // their own; they join the scenes set, which every check consults.
  for (const id of storyboard) hidden.scenes.add(id);
  return hidden;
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
      ]) {
        for (const id of set) all.add(id);
      }
    }
    this.hiddenIds = all;
  }

  static all(): Visibility {
    return new Visibility("author", null, new Set());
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
      throw new NotFoundException("Not found");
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
