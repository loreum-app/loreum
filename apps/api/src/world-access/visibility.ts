import { NotFoundException } from "@nestjs/common";
import { isPlotPointWritten } from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { resolveEntitySlug } from "../entities/entity-slugs";
import { secretRowsWhere, type SecretsShown } from "../entities/shown-secrets";
import {
  calendarUpTo,
  reachUpTo,
  loadStoryCutoff,
  namesAsOf,
  type CalendarReach,
  type StoryCutoff,
  type WorldCutoff,
} from "../projects/story-cutoff";
import {
  isActive,
  loadWorldKnowledge,
  revealedTo,
  type StoryMoment,
  type WorldKnowledge,
} from "./world-knowledge";
import {
  readableSections,
  type ReadableSection,
} from "../sections/section-reads";
import {
  composeSections,
  markerIds,
  mentionsSection,
  withoutMarkers,
  type SectionWords,
} from "../sections/section-text";

/*
 * What a reader who isn't an author may see of a world. Players and the
 * public wiki follow the same rules: records marked secret, secret other
 * names and status changes, the `secrets` and `notes` fields, and what the
 * story cutoff hides are left out. A relationship is hidden while either end
 * is, and every reference to a hidden record reads as nothing. A player also
 * sees the characters assigned to them, `secrets` field included, and
 * nothing of the storyboard, which is the GM's preparation. Notes are the
 * authors' own, so no reader gets them, on their own character either, and a
 * secret section in them is shown to nobody (see readableSections). A player
 * sees a quest once it is shown to them, and the public sees none. Authors
 * see everything.
 * A secret section of a text is read only by those it was granted to, and
 * its marker by authors alone.
 *
 * A grant (see world-knowledge.ts) shows a player a record that is secret,
 * or a quest not shown to players. It lifts nothing else: the story cutoff
 * still hides what it hides, the `secrets` field stays with the authors, and
 * the public never sees more for a grant.
 *
 * The public sees the storyboard without the plot points that nothing has
 * been written in (see bareBeats).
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

/** Keys whose values only authors may read, wherever they appear. */
const AUTHOR_ONLY_KEYS = new Set([
  "voiceNotes",
  "restoreData",
  "replacedRows",
  // The players' present says that prepared reveals are waiting, and may name
  // a hidden event.
  "playersNowSet",
  "playersNowEventId",
  "playersNowDate",
  "playersNowValue",
  "playersNowWritten",
]);

/** The ledger's models of the storyboard. */
const STORYBOARD_MODELS = [
  "Work",
  "Chapter",
  "Scene",
  "Plotline",
  "PlotPoint",
  "PlotStructure",
];

/** Text that is null when empty, so one with only hidden sections is too. */
const OPTIONAL_TEXT_KEYS = new Set(["description", "backstory", "notes"]);

/**
 * Keys whose value is a map of a record's custom field values by field key.
 * A world names those keys, so `notes` there is a field of a sheet or a
 * table column, and is read like any other value.
 */
const CUSTOM_VALUE_KEYS = new Set(["customFields", "fields", "cells"]);

/** Whether a value is text the authors keep for themselves under `notes`. */
function isAuthorNotes(key: string, value: Json, under: string | undefined) {
  return (
    key === "notes" &&
    (value === null || typeof value === "string") &&
    !(under !== undefined && CUSTOM_VALUE_KEYS.has(under))
  );
}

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

/**
 * Stored end fields left open on a record that runs past the story cutoff.
 * An era's numeric `endDate` is the exception (see walk).
 */
const END_KEYS = [
  "endDate",
  "endDateValue",
  "endDateWritten",
  "endWritten",
  "periodEnd",
  "endEvent",
  "endEventId",
  "endDetachedEventId",
];

type Json = unknown;

type ReadSections = (
  ids: readonly string[],
  mentioning?: readonly string[],
  db?: Tx,
) => Promise<ReadableSection[]>;

function isPlainObject(value: Json): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

/** Whether a response object holds a world's calendar settings as stored. */
function isCalendarReach(
  value: Record<string, unknown>,
): value is Record<string, unknown> & CalendarReach {
  return (
    ["timelineEnd", "mapRangeStart", "mapRangeEnd"] satisfies Array<
      keyof CalendarReach
    >
  ).every((key) => value[key] === null || typeof value[key] === "number");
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
  /** The player's member row, for grants made to them. */
  memberId?: string | null;
  /** A player's assigned characters: shown even when secret. */
  ownCharacterIds?: readonly string[];
  /**
   * Stands in for the world's players' present, while an author views the
   * world as a player at a point in the story.
   */
  at?: StoryMoment;
  /** Set for the player audience of a tabletop game; see PlayerSheetSettings. */
  playerSheets?: PlayerSheetSettings | null;
  /**
   * Whether the world lets its players open the storyboard. They then read
   * of it what the public wiki shows. The public always does.
   */
  storyboard?: boolean;
}

/** The options for a signed-out reader of the public wiki. */
export const PUBLIC_READER = { audience: "public" } as const;

/** Records by id, each with the secret events that hide it. */
type BoundingEvents = ReadonlyMap<string, readonly string[]>;

/**
 * What a world hides from every restricted reader, before the reader's own
 * characters and the storyboard rule are applied (see hiddenFor). Loaded
 * from the database once per world version and shared, so it is never
 * changed after it is built.
 */
interface WorldHiding {
  cutoff: WorldCutoff | null;
  secret: {
    entities: ReadonlySet<string>;
    lore: ReadonlySet<string>;
    events: ReadonlySet<string>;
    eras: ReadonlySet<string>;
    relationships: ReadonlySet<string>;
    names: ReadonlySet<string>;
    statuses: ReadonlySet<string>;
  };
  /**
   * Names, status changes, and relationships bounded by a secret event, each
   * with the secret events that bound it.
   */
  boundedByHiddenEvents: {
    names: BoundingEvents;
    statuses: BoundingEvents;
    relationships: BoundingEvents;
  };
  /** Each relationship that touches a hidden entity, with its two ends. */
  relationshipEnds: ReadonlyMap<string, readonly [string, string]>;
  storyboard: {
    scenes: ReadonlySet<string>;
    plotPoints: ReadonlySet<string>;
    /**
     * Plot points with nothing written in them besides links (see
     * isPlotPointWritten), each with the ids of the scene, event, place, and
     * entities it links to. The public sees one only while it sees one of
     * those: an unwritten point would show the author's plan.
     */
    bareBeats: ReadonlyMap<string, readonly string[]>;
    /** Works, chapters, plotlines, and plot structures. */
    other: ReadonlySet<string>;
    /** Each work's chapters in order, each with its scenes in order. */
    chapters: readonly (readonly StoredChapter[])[];
    /** Also in `other`. Never on the wiki, so no player sees them. */
    plotStructures: ReadonlySet<string>;
  };
  quests: {
    shown: ReadonlySet<string>;
    /** Quests not shown to players, and every conversation. */
    unshown: ReadonlySet<string>;
  };
  /** The records that authors put in an order of their own. */
  ordered: {
    events: readonly OrderedRecord[];
    eras: readonly OrderedRecord[];
    categories: readonly (OrderedRecord & { loreIds: readonly string[] })[];
  };
}

interface StoredChapter {
  id: string;
  sceneIds: readonly string[];
}

interface OrderedRecord {
  id: string;
  sortOrder: number;
}

const ids = (rows: { id: string }[]) => new Set(rows.map((row) => row.id));
/** The secret events each period starts or ends at. */
const boundingEvents = (
  rows: {
    id: string;
    startEventId: string | null;
    endEventId: string | null;
  }[],
  secretEvents: ReadonlySet<string>,
): BoundingEvents =>
  new Map(
    rows.map((row) => [
      row.id,
      [row.startEventId, row.endEventId].filter(
        (id): id is string => id !== null && secretEvents.has(id),
      ),
    ]),
  );
const union = (...lists: Iterable<string>[]) => {
  const out = new Set<string>();
  for (const list of lists) for (const id of list) out.add(id);
  return out;
};

/** See WorldHiding's bareBeats. A deleted event leaves no link behind. */
async function loadBareBeats(
  db: Tx,
  projectId: string,
  withoutEventId: string | undefined,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const beats = await db.plotPoint.findMany({
    // A point without a label has a title of the writer's own.
    where: { projectId, label: { not: null } },
    select: {
      id: true,
      title: true,
      label: true,
      description: true,
      sceneId: true,
      timelineEventId: true,
      locationId: true,
      entities: { select: { entityId: true } },
    },
  });
  return new Map(
    beats
      .filter((beat) => !isPlotPointWritten({ ...beat, linked: false }))
      .map((beat) => [
        beat.id,
        [
          beat.sceneId,
          beat.timelineEventId,
          beat.locationId,
          ...beat.entities.map(({ entityId }) => entityId),
        ].filter((id): id is string => id !== null && id !== withoutEventId),
      ]),
  );
}

/** With `withoutEventId`, what the world would hide without that event. */
async function loadWorldHiding(
  db: Tx,
  projectId: string,
  { withoutEventId }: { withoutEventId?: string } = {},
): Promise<WorldHiding> {
  const secretOnly = { projectId, secret: true };
  const [cutoff, entities, lore, events, eras, relationships, names, statuses] =
    await Promise.all([
      loadStoryCutoff(db, projectId, { withoutEventId }),
      db.entity.findMany({ where: secretOnly, select: { id: true } }),
      db.loreArticle.findMany({ where: secretOnly, select: { id: true } }),
      db.timelineEvent.findMany({
        where: { ...secretOnly, id: { not: withoutEventId } },
        select: { id: true },
      }),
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
  const secretEvents = ids(events);
  const eventList = [...secretEvents];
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
          select: { id: true, startEventId: true, endEventId: true },
        }),
        db.entityStatus.findMany({
          where: { entity: { projectId }, eventId: { in: eventList } },
          select: { id: true, eventId: true },
        }),
        db.relationship.findMany({
          where: {
            projectId,
            OR: [bounded("startEventId"), bounded("endEventId")],
          },
          select: { id: true, startEventId: true, endEventId: true },
        }),
      ])
    : [[], [], []];
  // Being told of an event only gives a reader more names, so no reader has
  // an unnamed entity that isn't among these.
  const unnamed = cutoff
    ? namesAsOf(cutoff, (id) => secretEvents.has(id)).unnamed
    : [];
  const hiddenEntityList = [
    ...union(cutoff?.entities ?? [], ids(entities), unnamed),
  ];
  const [
    ends,
    works,
    scenes,
    plotlines,
    plotStructures,
    plotPoints,
    bareBeats,
    quests,
    conversations,
    storyFacts,
    scriptTracks,
    orderedEvents,
    orderedEras,
    categories,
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
    db.work.findMany({
      where: { projectId },
      select: {
        id: true,
        chapters: {
          orderBy: inStoryOrder,
          select: {
            id: true,
            scenes: { orderBy: inStoryOrder, select: { id: true } },
          },
        },
      },
    }),
    db.scene.findMany({ where: { projectId }, select: { id: true } }),
    db.plotline.findMany({ where: { projectId }, select: { id: true } }),
    db.plotStructure.findMany({ where: { projectId }, select: { id: true } }),
    db.plotPoint.findMany({ where: { projectId }, select: { id: true } }),
    loadBareBeats(db, projectId, withoutEventId),
    db.quest.findMany({
      where: { projectId },
      select: { id: true, shownToPlayers: true },
    }),
    db.conversation.findMany({ where: { projectId }, select: { id: true } }),
    db.storyFact.findMany({ where: { projectId }, select: { id: true } }),
    db.scriptTrack.findMany({ where: { projectId }, select: { id: true } }),
    db.timelineEvent.findMany({
      where: { projectId, id: { not: withoutEventId } },
      select: { id: true, sortOrder: true },
    }),
    db.era.findMany({
      where: { projectId },
      select: { id: true, sortOrder: true },
    }),
    db.loreCategory.findMany({
      where: { projectId },
      select: { id: true, sortOrder: true, articles: { select: { id: true } } },
    }),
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
      names: boundingEvents(eventNames, secretEvents),
      statuses: new Map(eventStatuses.map((row) => [row.id, [row.eventId!]])),
      relationships: boundingEvents(eventRelationships, secretEvents),
    },
    relationshipEnds: new Map(
      ends.map((row) => [row.id, [row.sourceEntityId, row.targetEntityId]]),
    ),
    storyboard: {
      scenes: ids(scenes),
      plotPoints: ids(plotPoints),
      bareBeats,
      other: union(
        ids(works),
        ids(works.flatMap((work) => work.chapters)),
        ids(plotlines),
        ids(plotStructures),
      ),
      chapters: works.map((work) =>
        work.chapters.map((chapter) => ({
          id: chapter.id,
          sceneIds: chapter.scenes.map((scene) => scene.id),
        })),
      ),
      plotStructures: ids(plotStructures),
    },
    quests: {
      shown: ids(quests.filter((quest) => quest.shownToPlayers)),
      unshown: union(
        ids(quests.filter((quest) => !quest.shownToPlayers)),
        ids(conversations),
        ids(storyFacts),
        ids(scriptTracks),
      ),
    },
    ordered: {
      events: orderedEvents,
      eras: orderedEras,
      categories: categories.map(({ id, sortOrder, articles }) => ({
        id,
        sortOrder,
        loreIds: articles.map((article) => article.id),
      })),
    },
  };
}

const inStoryOrder = [
  { sequenceNumber: "asc" as const },
  { id: "asc" as const },
];

/**
 * The numbers a reader sees on what authors put in order (see
 * StoryCutoff.numberOf), worked out when the first is asked for. Chapters and
 * scenes are counted from 1, and only in a world with a cutoff, since nothing
 * else hides a scene alone. Events, eras, and lore categories are counted
 * from 0; those an author gave the same place keep the same number.
 */
function numbersFor(
  world: WorldHiding,
  hidden: Pick<StoryCutoff, "scenes" | "chapters" | "events" | "eras" | "lore">,
): StoryCutoff["numberOf"] {
  const count = () => {
    const numbers = new Map<string, number>();
    const number = (shown: readonly string[]) =>
      shown.forEach((id, index) => numbers.set(id, index + 1));
    if (world.cutoff) {
      for (const work of world.storyboard.chapters) {
        const chapters = work.filter(({ id }) => !hidden.chapters.has(id));
        number(chapters.map(({ id }) => id));
        for (const { sceneIds } of chapters) {
          number(sceneIds.filter((id) => !hidden.scenes.has(id)));
        }
      }
    }
    const rank = (shown: readonly OrderedRecord[]) => {
      const places = [...new Set(shown.map((row) => row.sortOrder))].sort(
        (a, b) => a - b,
      );
      const placeOf = new Map(places.map((place, index) => [place, index]));
      for (const row of shown) numbers.set(row.id, placeOf.get(row.sortOrder)!);
    };
    const { events, eras, categories } = world.ordered;
    rank(events.filter(({ id }) => !hidden.events.has(id)));
    rank(eras.filter(({ id }) => !hidden.eras.has(id)));
    // A reader gets the categories that hold an article they may see.
    rank(
      categories.filter(({ loreIds }) =>
        loreIds.some((id) => !hidden.lore.has(id)),
      ),
    );
    return numbers;
  };
  let counted: Map<string, number> | undefined;
  return (id) => (counted ??= count()).get(id);
}

/** What one reader may not see, and the secret records they may. */
interface ReaderHiding {
  hidden: StoryCutoff;
  /**
   * Records marked secret, and quests not shown to players, that a grant
   * shows this reader. Reads that check the marker itself need them by id.
   */
  revealed: ReadonlySet<string>;
  /**
   * The ids of everything the reader's active grants are about, secret
   * sections included; empty for the public. Loaded with the reader's hidden
   * records, so a section's words are read with their own check of its
   * grants (see readableSections).
   */
  granted: ReadonlySet<string>;
}

/**
 * A reader's hidden records, derived from the world's (no queries). `lifted`
 * holds the ids a player's grants reveal, and is empty for the public.
 */
function hiddenFor(
  world: WorldHiding,
  options: LoadReaderOptions,
  lifted: ReadonlySet<string>,
): ReaderHiding {
  const { cutoff, boundedByHiddenEvents: bounded } = world;
  const notLifted = (marked: Iterable<string>) =>
    [...marked].filter((id) => !lifted.has(id));
  const secret = {
    entities: notLifted(world.secret.entities),
    lore: notLifted(world.secret.lore),
    events: notLifted(world.secret.events),
    eras: notLifted(world.secret.eras),
    relationships: notLifted(world.secret.relationships),
    names: notLifted(world.secret.names),
    statuses: notLifted(world.secret.statuses),
  };
  // A record stays hidden while any secret event that bounds it does.
  const stillBounded = (records: BoundingEvents) =>
    [...records]
      .filter(([, events]) => events.some((id) => !lifted.has(id)))
      .map(([id]) => id);
  const own = new Set(options.ownCharacterIds ?? []);
  const events = union(cutoff?.events ?? [], secret.events);
  const goesBy = cutoff && namesAsOf(cutoff, (id) => events.has(id));
  const entities = union(
    cutoff?.entities ?? [],
    secret.entities,
    goesBy?.unnamed ?? [],
  );
  for (const id of own) entities.delete(id);
  const endsHidden = [...world.relationshipEnds]
    .filter(([, ends]) => ends.some((id) => entities.has(id)))
    .map(([id]) => id);
  // The storyboard is the GM's preparation: players see none of it, or with
  // the world's setting on, exactly what the public does, whatever has been
  // revealed to them. Storyboard records other than scenes and plot points
  // join the scenes set, which every check consults.
  const player = options.audience === "player";
  const { storyboard } = world;
  const hiddenStory = !player
    ? null
    : options.storyboard
      ? publicStory(world)
      : {
          scenes: union(storyboard.scenes, storyboard.other),
          chapters: new Set<string>(),
          plotPoints: new Set(storyboard.plotPoints),
        };
  const scenes = hiddenStory?.scenes ?? new Set(cutoff?.scenes ?? []);
  const chapters =
    hiddenStory?.chapters ??
    new Set(
      cutoff
        ? storyboard.chapters
            .flat()
            .filter(({ sceneIds }) => sceneIds.every((id) => scenes.has(id)))
            .map(({ id }) => id)
        : [],
    );
  const eras = union(cutoff?.eras ?? [], secret.eras);
  const lore = union(cutoff?.lore ?? [], secret.lore);
  const linkHidden = (id: string) =>
    entities.has(id) || events.has(id) || !!cutoff?.scenes.has(id);
  const unwrittenBeats = [...storyboard.bareBeats]
    .filter(([, links]) => links.every(linkHidden))
    .map(([id]) => id);
  // A hidden entity is reached by no name, so it keeps no cutoff name.
  const asOf = [...(goesBy?.names ?? [])].filter(
    ([entityId]) => !own.has(entityId) && !entities.has(entityId),
  );
  const hidden: StoryCutoff = {
    at: cutoff?.at ?? Number.POSITIVE_INFINITY,
    mode: cutoff?.mode ?? "standard",
    hidesDate: cutoff?.hidesDate ?? (() => false),
    hidesPosition: cutoff?.hidesPosition ?? (() => false),
    label: cutoff?.label ?? "",
    events,
    eras,
    lore,
    scenes,
    chapters,
    plotPoints:
      hiddenStory?.plotPoints ??
      union(cutoff?.plotPoints ?? [], unwrittenBeats),
    names: union(
      cutoff?.names ?? [],
      secret.names,
      stillBounded(bounded.names),
    ),
    statuses: union(
      cutoff?.statuses ?? [],
      secret.statuses,
      stillBounded(bounded.statuses),
    ),
    relationships: union(
      cutoff?.relationships ?? [],
      secret.relationships,
      endsHidden,
      stillBounded(bounded.relationships),
    ),
    // Quests aren't on the public wiki, so the public sees none.
    quests: player
      ? new Set(notLifted(world.quests.unshown))
      : union(world.quests.unshown, world.quests.shown),
    openNames: new Set(cutoff?.openNames ?? []),
    openRelationships: new Set(cutoff?.openRelationships ?? []),
    openEvents: new Set(cutoff?.openEvents ?? []),
    openEras: new Set(cutoff?.openEras ?? []),
    entities,
    asOf: new Map(
      asOf.map(([entityId, { name, slug }]) => [entityId, { name, slug }]),
    ),
    asOfNames: new Set(asOf.map(([, { id }]) => id)),
    numberOf: numbersFor(world, { scenes, chapters, events, eras, lore }),
  };
  const kinds = [
    [world.secret.entities, hidden.entities],
    [world.secret.lore, hidden.lore],
    [world.secret.events, hidden.events],
    [world.secret.eras, hidden.eras],
    [world.secret.relationships, hidden.relationships],
    [world.secret.names, hidden.names],
    [world.secret.statuses, hidden.statuses],
    [world.quests.unshown, hidden.quests],
  ] as const;
  const revealed = new Set(
    kinds.flatMap(([marked, stillHidden]) =>
      [...lifted].filter((id) => marked.has(id) && !stillHidden.has(id)),
    ),
  );
  return { hidden, revealed, granted: lifted };
}

/** What a player who may open the storyboard doesn't see of it. */
function publicStory(
  world: WorldHiding,
): Pick<StoryCutoff, "scenes" | "chapters" | "plotPoints"> {
  const { hidden } = hiddenFor(world, PUBLIC_READER, NOTHING_LIFTED);
  return {
    scenes: union(hidden.scenes, world.storyboard.plotStructures),
    chapters: hidden.chapters,
    plotPoints: hidden.plotPoints,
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
/** What a world hides, and who knows it anyway. */
interface CachedWorld {
  hiding: Promise<WorldHiding>;
  /** Loaded when the first player reads; the public never needs it. */
  knowledge: Promise<WorldKnowledge> | null;
}
const cachedWorlds = new Map<
  string,
  CachedWorld & { version: string; at: number }
>();

/** Installs the world version source; see VisibilityVersions. */
export function useWorldVersions(source: WorldVersionSource): void {
  worldVersion = source;
  cachedWorlds.clear();
}

/** Drops this process's cached hiding of a world that just changed. */
export function forgetWorldHiding(projectId: string): void {
  cachedWorlds.delete(projectId);
}

/**
 * The world at its current version: from the cache when the version hasn't
 * moved, otherwise loaded and cached. A load that fails is dropped from the
 * cache, so the next request tries again.
 */
async function cachedWorld(db: Tx, projectId: string): Promise<CachedWorld> {
  const version = await worldVersion(projectId).catch(() => null);
  if (version === null) {
    return { hiding: loadWorldHiding(db, projectId), knowledge: null };
  }
  const cached = cachedWorlds.get(projectId);
  if (
    cached &&
    cached.version === version &&
    Date.now() - cached.at < MAX_CACHE_AGE_MS
  ) {
    return cached;
  }
  const world = {
    version,
    at: Date.now(),
    hiding: loadWorldHiding(db, projectId),
    knowledge: null,
  };
  cachedWorlds.delete(projectId);
  cachedWorlds.set(projectId, world);
  if (cachedWorlds.size > MAX_CACHED_WORLDS) {
    cachedWorlds.delete(cachedWorlds.keys().next().value!);
  }
  world.hiding.catch(() => forgetFailed(projectId, world));
  return world;
}

function forgetFailed(projectId: string, world: CachedWorld): void {
  if (cachedWorlds.get(projectId) === world) cachedWorlds.delete(projectId);
}

/**
 * What a reader may not see, from the world's shared copy, or with
 * `uncached` as `db` sees the world now.
 */
async function readerHiding(
  db: Tx,
  projectId: string,
  options: LoadReaderOptions,
  uncached = false,
): Promise<ReaderHiding> {
  const world: CachedWorld = uncached
    ? { hiding: loadWorldHiding(db, projectId), knowledge: null }
    : await cachedWorld(db, projectId);
  if (options.audience !== "player") {
    return hiddenFor(await world.hiding, options, NOTHING_LIFTED);
  }
  if (!world.knowledge) {
    world.knowledge = loadWorldKnowledge(db, projectId);
    if (!uncached) {
      world.knowledge.catch(() => forgetFailed(projectId, world));
    }
  }
  const [hiding, knowledge] = await Promise.all([
    world.hiding,
    world.knowledge,
  ]);
  return hiddenFor(
    hiding,
    options,
    revealedTo(knowledge, {
      memberId: options.memberId ?? null,
      characterIds: new Set(options.ownCharacterIds ?? []),
      at: options.at,
    }),
  );
}

const NOTHING_LIFTED: ReadonlySet<string> = new Set();

/** What one player can't read at one time, to compare with another time. */
export interface PlayerReading {
  hides(id: string): boolean;
  /**
   * What is hidden for its own sake: marked secret, not shown to players, or
   * past the story cutoff. Leaves out what is hidden only along with
   * something else, such as a relationship of a hidden character.
   */
  withheld: ReadonlySet<string>;
  /** What the player's active grants show them, secret sections included. */
  granted: ReadonlySet<string>;
}

/**
 * How each player of a world reads it, as `db` sees the world now. Reads
 * past the shared cache, for a caller inside a transaction (see
 * loadHiddenForReader's `uncached`).
 */
export async function loadPlayerReadings(
  db: Tx,
  projectId: string,
): Promise<
  (player: {
    memberId: string;
    characterIds: readonly string[];
  }) => PlayerReading
> {
  const [world, knowledge] = await Promise.all([
    loadWorldHiding(db, projectId),
    loadWorldKnowledge(db, projectId),
  ]);
  const { cutoff, secret, quests } = world;
  const marked = union(...Object.values(secret), quests.unshown);
  const pastCutoff = union(
    cutoff?.entities ?? [],
    cutoff?.lore ?? [],
    cutoff?.events ?? [],
    cutoff?.eras ?? [],
    cutoff?.relationships ?? [],
    cutoff?.names ?? [],
    cutoff?.statuses ?? [],
  );
  return ({ memberId, characterIds }) => {
    const own = new Set(characterIds);
    const { hidden, granted } = hiddenFor(
      world,
      { audience: "player", memberId, ownCharacterIds: characterIds },
      revealedTo(knowledge, { memberId, characterIds: own }),
    );
    const visibility = Visibility.of("player", hidden, characterIds);
    return {
      hides: (id) => visibility.hides(id),
      withheld: new Set(
        [...marked, ...pastCutoff].filter((id) => visibility.hides(id)),
      ),
      granted,
    };
  };
}

/**
 * What the public can't read, and what the players can't, as `db` sees the
 * world now, uncached. The players have one set of hidden records that counts
 * every active grant, whichever player it is for, and one more for each player
 * with characters of their own. So a record that some player can read is never
 * hidden in all of them, but a record that needs the grants of two players is
 * shown too.
 */
export async function loadHiddenByAudience(
  db: Tx,
  projectId: string,
  knowledge: WorldKnowledge,
): Promise<{ public: StoryCutoff; players: StoryCutoff[] }> {
  const [world, members] = await Promise.all([
    loadWorldHiding(db, projectId),
    db.worldMember.findMany({
      where: {
        projectId,
        role: "PLAYER",
        status: { not: "REMOVED" },
        characters: { some: {} },
      },
      select: { characters: { select: { entityId: true } } },
      orderBy: { id: "asc" },
    }),
  ]);
  const granted = new Set(
    knowledge.grants
      .filter((grant) => isActive(grant.from, knowledge.playersNow))
      .map((grant) => grant.targetId),
  );
  const ownCharacters = [
    [],
    ...members.map(({ characters }) =>
      characters.map(({ entityId }) => entityId),
    ),
  ];
  return {
    public: hiddenFor(world, PUBLIC_READER, NOTHING_LIFTED).hidden,
    players: ownCharacters.map(
      (ownCharacterIds) =>
        hiddenFor(world, { audience: "player", ownCharacterIds }, granted)
          .hidden,
    ),
  };
}

/** How one restricted reader reads a world now, and after a change. */
export interface ReadingChange {
  audience: LoadReaderOptions["audience"];
  before: Visibility;
  after: Visibility;
}

/**
 * How each restricted reader reads a world now, and how they would once an
 * event was deleted. What it bounds keeps its date, so another secret event
 * or the story cutoff can still hide it. What is only linked to it has no
 * date then. Grants from the event stay as active as they were.
 *
 * The readers are the public, unless the world is private, and the world's
 * players. A world without players is read as someone who joins it would.
 */
export async function loadReadingsWithoutEvent(
  db: Tx,
  projectId: string,
  eventId: string,
): Promise<ReadingChange[]> {
  const [project, members, world, worldAfter, knowledge] = await Promise.all([
    db.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { visibility: true, playersSeeStoryboard: true },
    }),
    db.worldMember.findMany({
      where: { projectId, role: "PLAYER", status: { not: "REMOVED" } },
      select: { id: true, characters: { select: { entityId: true } } },
    }),
    loadWorldHiding(db, projectId),
    loadWorldHiding(db, projectId, { withoutEventId: eventId }),
    loadWorldKnowledge(db, projectId),
  ]);
  const players = members.map(({ id, characters }) => ({
    memberId: id as string | null,
    ownCharacterIds: characters.map(({ entityId }) => entityId),
  }));
  if (!players.length) players.push({ memberId: null, ownCharacterIds: [] });

  const readingChange = (
    options: LoadReaderOptions,
    lifted: ReadonlySet<string>,
  ): ReadingChange => {
    const reading = (hiding: WorldHiding) =>
      Visibility.of(
        options.audience,
        hiddenFor(hiding, options, lifted).hidden,
        options.ownCharacterIds,
      );
    return {
      audience: options.audience,
      before: reading(world),
      after: reading(worldAfter),
    };
  };
  return [
    ...(project.visibility === "PRIVATE"
      ? []
      : [readingChange(PUBLIC_READER, NOTHING_LIFTED)]),
    ...players.map((player) =>
      readingChange(
        {
          audience: "player",
          ...player,
          storyboard: project.playersSeeStoryboard,
        },
        revealedTo(knowledge, {
          memberId: player.memberId,
          characterIds: new Set(player.ownCharacterIds),
        }),
      ),
    ),
  ];
}

/**
 * The world's hidden records for a signed-out reader, in the StoryCutoff
 * shape so the public wiki's existing reads (hides, shownRelationships,
 * showAsOf) apply secret markers with the same code as the cutoff. `at` is
 * Infinity and `label` empty when the world has no cutoff. A new object
 * each call, which the caller may change. A player's hidden records come
 * with what is revealed to them; see Visibility.load.
 */
export async function loadHiddenForReader(
  db: Tx,
  projectId: string,
  options: LoadReaderOptions & { audience: "public" },
  /**
   * Read through `db` without the shared cache, for a caller inside a
   * transaction: what it reads must neither come from nor go into a cache
   * other requests use.
   */
  { uncached = false }: { uncached?: boolean } = {},
): Promise<StoryCutoff> {
  const { hidden } = uncached
    ? hiddenFor(await loadWorldHiding(db, projectId), options, NOTHING_LIFTED)
    : await readerHiding(db, projectId, options);
  return hidden;
}

/**
 * The words of the sections found for a restricted reader in some texts, by
 * the record and field a marker is in. A marker copied from another record or
 * field names a section that isn't there, so it shows nothing.
 */
export type SectionsShown = (
  recordId: string | undefined,
  field: string,
) => SectionWords;

const NO_SECTIONS: SectionsShown = () => () => null;

/** Every string in a value that holds a marker. */
function textsWithMarkers(value: Json, found: string[] = []): string[] {
  if (typeof value === "string") {
    if (mentionsSection(value)) found.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) textsWithMarkers(item, found);
  } else if (isPlainObject(value)) {
    for (const child of Object.values(value)) textsWithMarkers(child, found);
  }
  return found;
}

/**
 * The visibility rules for one reader in one world, loaded once per request.
 * `Visibility.all` (authors) hides nothing and costs nothing.
 */
export class Visibility {
  /** Every hidden record id, of any kind; ids are unique across tables. */
  private readonly hiddenIds: ReadonlySet<string>;
  /** See refreshed. */
  private latest: Visibility | null = null;

  private constructor(
    readonly audience: ReaderAudience,
    /** Null for authors. */
    readonly hidden: StoryCutoff | null,
    /** A player's assigned characters. */
    readonly ownCharacters: ReadonlySet<string>,
    /** Null unless the reader is a player of a tabletop game. */
    readonly playerSheets: PlayerSheetSettings | null = null,
    /** See ReaderHiding. */
    private readonly revealed: ReadonlySet<string> = NOTHING_LIFTED,
    /** See ReaderHiding; empty for authors. */
    readonly granted: ReadonlySet<string> = NOTHING_LIFTED,
    /** Reads sections for a loaded player; null for everyone else. */
    private readonly readSections: ReadSections | null = null,
    /** Loads this reader's visibility again; null unless it was loaded. */
    private readonly reload: ((db: Tx) => Promise<Visibility>) | null = null,
    /**
     * Whether the reader may open the storyboard at all: authors and the
     * public always, players while the world lets them. A read that finds
     * records by other means than their ids checks this too: a record that
     * was just written isn't among the hidden ids yet.
     */
    readonly readsStoryboard: boolean = audience !== "player",
  ) {
    const all = new Set<string>();
    if (hidden) {
      for (const set of [
        hidden.entities,
        hidden.events,
        hidden.eras,
        hidden.lore,
        hidden.scenes,
        hidden.chapters,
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
    return Visibility.loadFrom(db, db, projectId, options, false);
  }

  /**
   * load, with what is hidden read through `hidingDb`, past the shared cache
   * when `uncached`, and sections read through `db` unless a call names
   * another.
   */
  private static async loadFrom(
    hidingDb: Tx,
    db: Tx,
    projectId: string,
    options: LoadReaderOptions,
    uncached: boolean,
  ): Promise<Visibility> {
    const own = options.ownCharacterIds ?? [];
    const { hidden, revealed, granted } = await readerHiding(
      hidingDb,
      projectId,
      options,
      uncached,
    );
    const records = Visibility.of(options.audience, hidden, own);
    const reader = {
      projectId,
      memberId: options.memberId ?? null,
      characterIds: new Set(own),
      at: options.at,
      hides: (recordId: string) => records.hides(recordId),
    };
    return new Visibility(
      options.audience,
      hidden,
      new Set(own),
      options.playerSheets ?? null,
      revealed,
      granted,
      options.audience === "player"
        ? (ids, mentioning, tx = db) =>
            readableSections(tx, reader, ids, mentioning)
        : null,
      (now) => Visibility.loadFrom(now, db, projectId, options, true),
      options.audience !== "player" || !!options.storyboard,
    );
  }

  /**
   * Loads this reader's visibility again as `tx`, the transaction of their
   * own write, sees the world, past the shared cache, and makes it the one
   * `current` returns. The answer to the write is built and redacted with
   * it: the visibility loaded before the write still holds what the write
   * changed, such as a name whose hidden end the reader replaced. A write
   * calls this only when it can change what the reader sees, since it loads
   * the whole world's hiding. A load that fails rejects, which rolls the
   * write back, so no saved write is answered with an error. The result
   * reads sections through the connection this visibility was loaded with
   * unless a call names another, so it stays usable after `tx` ends.
   * Authors, who see everything, get the same visibility back.
   */
  async refreshed(tx: Tx): Promise<Visibility> {
    if (!this.reload) return this;
    this.latest = await this.reload(tx);
    return this.latest;
  }

  /**
   * This reader's visibility after their write in this request, when the
   * write loaded it again (see refreshed), otherwise this one. Every answer
   * is redacted with it. A later write can load the latest one again in turn.
   */
  current(): Visibility {
    return this.latest?.current() ?? this;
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
      includeSecretNames: this.shownSecrets,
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
   * The rows marked secret that this reader sees: all of them for an author,
   * none for the public, and for a player those revealed to them. Every read
   * that filters on a `secret` column passes it to secretRowsWhere.
   */
  get shownSecrets(): SecretsShown {
    return this.hidden ? this.revealed : true;
  }

  /**
   * Whether the reader sees a record, name, or status change, by its row. It
   * checks the row's own marker, read with the row, as well as the hidden ids.
   */
  shows(row: { id: string; secret: boolean }): boolean {
    if (!this.hidden) return true;
    if (this.hides(row.id)) return false;
    return (
      !row.secret || this.revealed.has(row.id) || this.ownCharacters.has(row.id)
    );
  }

  /**
   * Options for names and ages at a moment (see withNamesAndAges): only the
   * names and status changes this reader may see count.
   */
  momentOptions(): {
    includeSecret: SecretsShown;
    cutoff: StoryCutoff | null;
  } {
    return { includeSecret: this.shownSecrets, cutoff: this.hidden };
  }

  /** Whether this reader may read the entity's `secrets` field. */
  readsSecretsOf(entityId: string): boolean {
    return !this.restricted || this.ownCharacters.has(entityId);
  }

  /**
   * Those of these sections that this restricted reader may see now, with
   * their words. `mentioning` keeps only the sections whose words hold one
   * of its strings. Reads through `db`, or the client this was loaded with.
   */
  async sectionsNow(
    ids: Iterable<string>,
    { mentioning, db }: { mentioning?: readonly string[]; db?: Tx } = {},
  ): Promise<ReadableSection[]> {
    const granted = [...new Set(ids)].filter((id) => this.granted.has(id));
    return granted.length && this.readSections
      ? this.readSections(granted, mentioning, db)
      : [];
  }

  /**
   * What this restricted reader may see now of the sections these texts have
   * markers for (no query when that can be none).
   */
  async sectionsIn(
    texts: Iterable<string | null | undefined>,
    db?: Tx,
  ): Promise<SectionsShown> {
    if (!this.granted.size) return NO_SECTIONS;
    const sections = await this.sectionsNow(
      [...texts].flatMap((text) => markerIds(text)),
      { db },
    );
    if (!sections.length) return NO_SECTIONS;
    const byId = new Map(sections.map((section) => [section.id, section]));
    return (recordId, field) => (id) => {
      const section = byId.get(id);
      return section?.recordId === recordId && section?.field === field
        ? section.body
        : null;
    };
  }

  /**
   * A field's text as this restricted reader reads it, for code that uses
   * text before redact does, such as search. `shown` comes from sectionsIn.
   * Null when an optional text holds only sections they may not see, as it is
   * when nothing was written.
   */
  readText(
    recordId: string | undefined,
    field: string,
    text: string,
    shown: SectionsShown,
  ): string | null {
    if (!mentionsSection(text)) return text;
    const read = composeSections(text, shown(recordId, field));
    return read === "" && OPTIONAL_TEXT_KEYS.has(field) ? null : read;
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
    entityName: (): Prisma.EntityNameWhereInput => ({
      ...this.notIn(this.hidden?.names),
      ...secretRowsWhere(this.shownSecrets),
    }),
    /**
     * entityName, and the names entities go by at the cutoff: for matching
     * a name only. Such a name can be hidden because of its period, so a
     * response must not list what this finds.
     */
    knownName: (): Prisma.EntityNameWhereInput =>
      this.hidden?.asOfNames.size
        ? {
            OR: [
              this.where.entityName(),
              { id: { in: [...this.hidden.asOfNames] } },
            ],
          }
        : this.where.entityName(),
    scene: (): Prisma.SceneWhereInput => this.notIn(this.hidden?.scenes),
    plotPoint: (): Prisma.PlotPointWhereInput =>
      this.notIn(this.hidden?.plotPoints),
    /** Checks the flag as well as the hidden ids. */
    quest: (): Prisma.QuestWhereInput =>
      this.hidden
        ? {
            ...this.notIn(this.hidden.quests),
            AND: {
              OR: [
                { shownToPlayers: true },
                { id: { in: [...this.revealed] } },
              ],
            },
          }
        : {},
    /**
     * Conditions, any of which matches an entity with a name the reader
     * sees that matches `text`: for a
     * restricted reader, the main name only where no other name applies at
     * the story cutoff, and other names they may see or see it by.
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
            some: { name: text, ...this.where.knownName() },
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
      this.hidden
        ? {
            targetId: { notIn: [...this.hiddenIds] },
            // An entry holds the whole record, with the notes and the text
            // that a reader of the storyboard doesn't get.
            targetModel: { notIn: STORYBOARD_MODELS },
          }
        : {},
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
   * reader's own characters, `notes` text, `secret` flags and author-only
   * text are removed, ends past the story cutoff read as open, a world's
   * calendar settings stop at the cutoff, entities carry the name they go by
   * at the cutoff, and numbers have no gaps where a record was left out. An
   * entity is known by its `id`, or by a `<link>Id` beside `<link>Name` or
   * `<link>Slug`; code that copies a name anywhere else uses showAsOf or
   * shownName first. Each secret section's marker becomes its words when the
   * reader may see it, and nothing when not, and the authors' `sections`
   * lists are removed. Throws NotFoundException when the
   * response itself is a hidden record. Returns a new value; authors get
   * `value` unchanged.
   */
  async redact<T>(value: T): Promise<T> {
    return (await this.redactor([value]))(value);
  }

  /** redact for several values, whose sections are read together. */
  async redactor(values: readonly unknown[]): Promise<<T>(value: T) => T> {
    if (!this.hidden) return (value) => value;
    const shown = await this.sectionsIn(
      this.granted.size ? textsWithMarkers(values) : [],
    );
    return <T>(value: T) => {
      if (this.isHiddenRecord(value)) {
        throw new NotFoundException(NOT_FOUND_FOR_READERS);
      }
      return this.walk(value, shown) as T;
    };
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
    return (
      value.secret === true &&
      !this.isOwn(value) &&
      !(typeof value.id === "string" && this.revealed.has(value.id))
    );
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

  /** `under` is the key the node is the value of, through any lists. */
  private walk(node: Json, shown: SectionsShown, under?: string): Json {
    if (Array.isArray(node)) {
      return node
        .filter((item) => !this.isHiddenRecord(item) && !this.isHiddenRef(item))
        .map((item) => this.walk(item, shown, under));
    }
    if (typeof node === "string") return withoutMarkers(node);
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
      if (isAuthorNotes(key, child, under)) continue;
      if (key === "sections" && id) continue;
      if (typeof child === "string" && mentionsSection(child)) {
        out[key] = this.readText(id, key, child, shown);
        continue;
      }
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
      out[key] = this.walk(child, shown, key);
    }
    if (isCalendarReach(out)) Object.assign(out, calendarUpTo(out, hidden));
    if (hidden.asOf.size) {
      for (const [key, value] of Object.entries(node)) {
        if (typeof value !== "string" || !/.Id$/.test(key)) continue;
        const known = hidden.asOf.get(value);
        if (!known) continue;
        const link = key.slice(0, -2);
        if (`${link}Name` in node) out[`${link}Name`] = known.name;
        if (`${link}Slug` in node) out[`${link}Slug`] = known.slug;
      }
    }
    if (id) {
      for (const key of ["sequenceNumber", "sortOrder"]) {
        if (typeof node[key] !== "number") continue;
        out[key] = hidden.numberOf(id) ?? node[key];
      }
      if (
        hidden.openEvents.has(id) ||
        hidden.openEras.has(id) ||
        hidden.openRelationships.has(id) ||
        hidden.openNames.has(id)
      ) {
        for (const key of END_KEYS) if (key in out) out[key] = null;
      }
      // An era's end is a position the workspace draws its band to, so one
      // that runs past the cutoff ends where the reader's timeline does.
      // `ongoing` tells a client that the era hasn't ended there.
      if (hidden.openEras.has(id) && typeof node.endDate === "number") {
        out.endDate = reachUpTo(hidden);
        out.ongoing = true;
      }
      // The API's shape of a name or relationship. The events and eras of
      // maps have an `end` too, which already stops at the cutoff.
      if (hidden.openRelationships.has(id) || hidden.openNames.has(id)) {
        if ("end" in out) out.end = null;
        if (isPlainObject(out.period)) {
          out.period = { ...out.period, end: null };
        }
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
