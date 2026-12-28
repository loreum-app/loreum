import { BadRequestException, Injectable } from "@nestjs/common";
import {
  SEARCH_KINDS,
  type SearchCountKey,
  type SearchKind,
  type SearchResponse,
  type SearchResult,
} from "@loreum/types";
import type { EntityType, Prisma } from "../../generated/prisma/client";
import { AppConfig } from "../config/app.config";
import type { Tx } from "../audit/record-snapshot";
import { secretRowsWhere } from "../entities/shown-secrets";
import { PrismaService } from "../prisma/prisma.service";
import type { Visibility } from "../world-access/visibility";
import type { WorldViewer } from "../world-access/world-viewer";
import {
  isSceneProse,
  publishedScenes,
  readableHits,
  type SearchReader,
} from "./readable-hits";
import {
  findHits,
  findSimilarNames,
  STORYBOARD,
  withSearchTime,
  type SearchHit,
} from "./search-hits";
import { loadSummaries, type RecordSummary } from "./search-records";
import { SearchTurns } from "./search-turns";
import {
  excerptOf,
  isMistyped,
  marksInName,
  NAME_MATCH,
  nameMatch,
  parseQuery,
  type ParsedQuery,
} from "./search-text";

/**
 * The kinds a search finds. While quests are off (QUESTS_ENABLED), a result
 * for a quest or conversation would lead to a page that answers 404.
 */
export function searchKinds(questsEnabled: boolean): SearchKind[] {
  return SEARCH_KINDS.filter(
    (kind) => questsEnabled || (kind !== "quest" && kind !== "conversation"),
  );
}

export interface SearchOptions {
  /** Text to find. An empty query lists records in order, so a picker can browse. */
  q: string;
  types?: readonly SearchKind[];
  /** Only entities of this built-in type. Results of other kinds are unaffected. */
  entityType?: EntityType;
  /**
   * Only items of the custom type with this slug, or "none" for items with no
   * custom type. Implies entityType ITEM. Results of other kinds are unaffected.
   */
  itemType?: string;
  limit?: number;
  /** How many results to leave out first, for the next page. */
  offset?: number;
  /** Fires when nobody waits for the answer any more, which ends the search. */
  signal?: AbortSignal;
}

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
/** The kinds a picker lists when nothing is typed. */
const BROWSABLE = [
  "entity",
  "lore",
  "timeline",
  "scene",
  "quest",
  "conversation",
] as const satisfies readonly SearchKind[];

const COUNT_KEY = {
  CHARACTER: "character",
  LOCATION: "location",
  ORGANIZATION: "organization",
  ITEM: "item",
} as const satisfies Record<EntityType, SearchCountKey>;

/** How a record matches, after the name matches of NAME_MATCH. */
const NAME_AND_TEXT = NAME_MATCH.typo + 1;
const TEXT_ONLY = NAME_AND_TEXT + 1;

/** Fields whose text describes the record; a match elsewhere counts less. */
const DESCRIBING = new Set([
  "status",
  "role",
  "species",
  "label",
  "targetLabel",
  "summary",
  "synopsis",
]);
const LONG_TEXTS = new Set(["content", "body", "backstory", "lineText"]);
const fieldRank = (field: string) =>
  DESCRIBING.has(field) ? 0 : LONG_TEXTS.has(field) ? 2 : 1;

/** Open text that shows what a record is when the query isn't in its text. */
const OPENING_FIELDS = [
  "summary",
  "synopsis",
  "description",
  "content",
  "body",
  "backstory",
];

/** A record that matches, with the rows that say why. */
interface Match {
  kind: SearchKind;
  recordId: string;
  entityType: EntityType | null;
  itemTypeId: string | null;
  /** See NAME_MATCH, NAME_AND_TEXT, and TEXT_ONLY. */
  tier: number;
  /** The name that matched best. */
  name: SearchHit | null;
  /** The text to quote. */
  text: SearchHit | null;
  /** Orders records found by their text alone, best first. */
  textRank: number;
}

/** Search in one world; see docs/superpowers/specs/2026-12-24-workspace-search.md. */
@Injectable()
export class SearchService {
  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private turns: SearchTurns,
  ) {}

  /**
   * Records matching the query that the reader may see, best first. Matches
   * the reader may not see are dropped before anything is ranked, counted,
   * or limited, so no part of the answer shows that they exist. Members'
   * notes are found only when `viewer`, whose notes they are, is given.
   */
  async search(
    projectId: string,
    opts: SearchOptions,
    visibility: Visibility,
    viewer: WorldViewer | null = null,
    /** Whose searches this one counts among; see SearchTurns. */
    person = viewer?.principal.userId ?? "nobody",
  ): Promise<Omit<SearchResponse, "query">> {
    const wanted = this.wantedKinds(opts.types);
    const entityType = entityTypeOf(opts);
    if (entityType && !wanted.has("entity")) {
      throw new BadRequestException(
        "entityType and itemType filter entities, so types must include entity",
      );
    }
    const limit = Math.min(Math.max(opts.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const query = parseQuery(opts.q);
    if (!opts.q.trim()) {
      return this.browse(projectId, opts, wanted, limit, visibility);
    }

    const reader: SearchReader = {
      visibility,
      viewer: this.config.collaboration.enabled ? viewer : null,
    };
    const available = this.wantedKinds();
    const matches = (
      await this.turns.run(
        person,
        () => this.matches(projectId, query, reader, opts.signal),
        opts.signal,
      )
    ).filter((match) => available.has(match.kind));
    const isWanted = await this.filter(projectId, wanted, entityType, opts);
    const chosen = matches.filter(isWanted);
    const offset = Math.max(opts.offset ?? 0, 0);
    const page = chosen.slice(offset, offset + limit);
    const [results, preparing] = await Promise.all([
      this.results(projectId, page, query, reader),
      this.isPreparing(),
    ]);
    return {
      results,
      total: chosen.length,
      counts: countsOf(matches),
      ...(preparing && { preparing }),
    };
  }

  private wantedKinds(types?: readonly SearchKind[]): Set<SearchKind> {
    const available = searchKinds(this.config.quests.enabled);
    return new Set(
      types?.length
        ? available.filter((kind) => types.includes(kind))
        : available,
    );
  }

  private async matches(
    projectId: string,
    query: ParsedQuery,
    reader: SearchReader,
    signal?: AbortSignal,
  ): Promise<Match[]> {
    const found = new Map<string, Match>();
    const readMatches = async (tx: Tx) => {
      const { visibility } = reader;
      const read = (hits: SearchHit[]) =>
        readableHits(tx, projectId, hits, reader);
      for await (const hits of findHits(tx, projectId, query, visibility)) {
        addMatches(found, await read(hits), query);
      }
      // Only visible names decide whether mistakes are looked for.
      for (const match of found.values()) {
        if (match.tier < NAME_MATCH.typo) return;
      }
      const words = query.words.map((word) => word.text);
      for await (const hits of findSimilarNames(
        tx,
        projectId,
        words,
        visibility,
      )) {
        addMistyped(found, await read(hits), words);
      }
    };
    await withSearchTime(this.prisma, readMatches, signal);
    return [...found.values()].sort(byRank);
  }

  /** Whether a match passes the kinds and entity types asked for. */
  private async filter(
    projectId: string,
    wanted: ReadonlySet<SearchKind>,
    entityType: EntityType | null,
    { itemType }: SearchOptions,
  ): Promise<(match: Match) => boolean> {
    const custom =
      itemType && itemType !== "none"
        ? await this.prisma.itemType.findFirst({
            where: { projectId, slug: itemType },
            select: { id: true },
          })
        : null;
    return (match) => {
      if (!wanted.has(match.kind)) return false;
      if (match.kind !== "entity" || !entityType) return true;
      if (match.entityType !== entityType) return false;
      if (!itemType) return true;
      return itemType === "none"
        ? match.itemTypeId === null
        : custom !== null && match.itemTypeId === custom.id;
    };
  }

  /** The records of a page of matches, with the text that matched. */
  private async results(
    projectId: string,
    page: readonly Match[],
    query: ParsedQuery,
    { visibility }: SearchReader,
  ): Promise<SearchResult[]> {
    const words = query.words.map((word) => word.text);
    const [summaries, texts] = await Promise.all([
      this.summaries(projectId, page, visibility),
      this.texts(projectId, page, visibility),
    ]);
    return page.flatMap((match): SearchResult[] => {
      const summary = summaries.get(match.recordId);
      if (!summary) return [];
      const text = texts.get(match.recordId);
      const excerpt = text === undefined ? null : excerptOf(text, words);
      const other = match.name?.source === "entity_names" && match.name.name;
      const matchedName = other && other !== summary.name ? other : undefined;
      const marks = marksOf({
        name: marksInName(summary.name, words),
        matchedName: matchedName ? marksInName(matchedName, words) : [],
        excerpt: excerpt?.marks ?? [],
      });
      return [
        {
          ...summary,
          ...(matchedName !== undefined && { matchedName }),
          excerpt: excerpt?.text || null,
          ...(marks && { marks }),
        },
      ];
    });
  }

  private async summaries(
    projectId: string,
    records: readonly { kind: SearchKind; recordId: string }[],
    reader: Visibility,
  ): Promise<Map<string, RecordSummary>> {
    const ids = new Map<SearchKind, string[]>();
    for (const { kind, recordId } of records) {
      ids.set(kind, [...(ids.get(kind) ?? []), recordId]);
    }
    const loaded = await Promise.all(
      [...ids].map(([kind, ofKind]) =>
        loadSummaries(this.prisma, projectId, kind, ofKind, reader),
      ),
    );
    return new Map(loaded.flat().map((summary) => [summary.id, summary]));
  }

  /**
   * The text to quote for each match: the piece that holds the query, or the
   * beginning of the record's open text when only a name does.
   */
  private async texts(
    projectId: string,
    page: readonly Match[],
    reader: Visibility,
  ): Promise<Map<string, string>> {
    const quoted = page.flatMap(({ text }) => text ?? []);
    const named = page.filter((match) => !match.text).map((m) => m.recordId);
    const [pieces, openings] = await Promise.all([
      quoted.length
        ? this.prisma.searchEntry.findMany({
            where: {
              OR: quoted.map(({ source, partId, field, chunk }) => ({
                source,
                partId,
                field,
                chunk,
              })),
            },
            select: { recordId: true, text: true },
          })
        : [],
      this.openings(projectId, named, reader),
    ]);
    return new Map([
      ...openings,
      ...pieces.map(({ recordId, text }) => [recordId, text] as const),
    ]);
  }

  private async openings(
    projectId: string,
    recordIds: readonly string[],
    reader: Visibility,
  ): Promise<[string, string][]> {
    if (!recordIds.length) return [];
    const rows = await this.prisma.searchEntry.findMany({
      where: {
        projectId,
        // A record's own row, whose open text everyone who sees it reads,
        // except a scene's written text (see below).
        source: { in: [...MAIN_SOURCES] },
        partId: { in: [...recordIds] },
        field: { in: [...OPENING_FIELDS] },
        chunk: 0,
        authorsOnly: false,
      },
      select: { recordId: true, source: true, field: true, text: true },
    });
    const published = reader.restricted
      ? await publishedScenes(
          this.prisma,
          projectId,
          rows.filter(isSceneProse).map((row) => row.recordId),
        )
      : null;
    // The first field in OPENING_FIELDS is set last, so it stays.
    return rows
      .filter(
        (row) =>
          !published || !isSceneProse(row) || published.has(row.recordId),
      )
      .sort(
        (a, b) =>
          OPENING_FIELDS.indexOf(b.field) - OPENING_FIELDS.indexOf(a.field),
      )
      .map(({ recordId, text }) => [recordId, text]);
  }

  /** Whether records from before the index are still being added to it. */
  private async isPreparing(): Promise<true | undefined> {
    const unfinished = await this.prisma.searchFill.findFirst({
      where: { finishedAt: null },
      select: { source: true },
    });
    return unfinished ? true : undefined;
  }

  /** Records in each kind's own order, for a picker nothing is typed in. */
  private async browse(
    projectId: string,
    opts: SearchOptions,
    wanted: ReadonlySet<SearchKind>,
    limit: number,
    reader: Visibility,
  ): Promise<Omit<SearchResponse, "query">> {
    const listed = await Promise.all(
      BROWSABLE.filter((kind) => wanted.has(kind)).map(async (kind) => {
        const records = await this.listed(projectId, kind, opts, limit, reader);
        return records.map(({ id }) => ({ kind, recordId: id }));
      }),
    );
    const records = listed.flat();
    const page = records.slice(0, limit);
    const [summaries, openings] = await Promise.all([
      this.summaries(projectId, page, reader),
      this.openings(
        projectId,
        page.map((record) => record.recordId),
        reader,
      ),
    ]);
    const texts = new Map(openings);
    return {
      results: page.flatMap(({ recordId }) => {
        const summary = summaries.get(recordId);
        if (!summary) return [];
        const text = texts.get(recordId);
        const excerpt = text === undefined ? null : excerptOf(text, []).text;
        return [{ ...summary, excerpt: excerpt || null }];
      }),
      total: records.length,
      counts: {},
    };
  }

  private listed(
    projectId: string,
    kind: (typeof BROWSABLE)[number],
    opts: SearchOptions,
    take: number,
    reader: Visibility,
  ): Promise<{ id: string }[]> {
    const select = { id: true } as const;
    if (STORYBOARD.has(kind) && !reader.readsStoryboard) {
      return Promise.resolve([]);
    }
    // The records' own markers as they are now: the hidden ids can be older.
    const open = markedOpen(reader);
    switch (kind) {
      case "entity":
        return this.prisma.entity.findMany({
          where: {
            projectId,
            ...reader.where.entity(),
            ...entityFilterOf(opts),
            ...open,
          },
          select,
          orderBy: { name: "asc" },
          take,
        });
      case "lore":
        return this.prisma.loreArticle.findMany({
          where: { projectId, ...reader.where.lore(), ...open },
          select,
          orderBy: { title: "asc" },
          take,
        });
      case "timeline":
        return this.prisma.timelineEvent.findMany({
          where: { projectId, ...reader.where.event(), ...open },
          select,
          orderBy: { sortOrder: "asc" },
          take,
        });
      case "scene":
        return this.prisma.scene.findMany({
          where: { projectId, ...reader.where.scene() },
          select,
          orderBy: { sequenceNumber: "asc" },
          take,
        });
      case "quest":
        return this.prisma.quest.findMany({
          where: { projectId, ...reader.where.quest() },
          select,
          orderBy: { name: "asc" },
          take,
        });
      case "conversation":
        return reader.restricted
          ? Promise.resolve([])
          : this.prisma.conversation.findMany({
              where: { projectId },
              select,
              orderBy: { name: "asc" },
              take,
            });
    }
  }
}

/** Visibility.shows, as a condition on records with a `secret` marker. */
function markedOpen({ shownSecrets, ownCharacters }: Visibility) {
  return secretRowsWhere(
    typeof shownSecrets === "boolean"
      ? shownSecrets
      : new Set([...shownSecrets, ...ownCharacters]),
  );
}

/** The tables whose own id is the record's. */
const MAIN_SOURCES = [
  "entities",
  "lore_articles",
  "timeline_events",
  "eras",
  "works",
  "scenes",
  "plotlines",
  "plot_points",
  "plot_structures",
  "quests",
  "relationships",
  "member_notes",
] as const;

/** The built-in type the options ask for, or null for every type. */
function entityTypeOf(opts: SearchOptions): EntityType | null {
  if (!opts.itemType) return opts.entityType ?? null;
  if (opts.entityType && opts.entityType !== "ITEM") {
    throw new BadRequestException(
      "itemType only applies to items, so entityType must be ITEM or left out",
    );
  }
  return "ITEM";
}

function entityFilterOf(opts: SearchOptions): Prisma.EntityWhereInput {
  const type = entityTypeOf(opts);
  if (!type) return {};
  if (!opts.itemType) return { type };
  return {
    type,
    item: {
      is:
        opts.itemType === "none"
          ? { itemTypeId: null }
          : { itemType: { is: { slug: opts.itemType } } },
    },
  };
}

/** Adds the records whose readable rows hold every word of the query. */
function addMatches(
  found: Map<string, Match>,
  hits: readonly SearchHit[],
  query: ParsedQuery,
): void {
  const byRecord = new Map<string, SearchHit[]>();
  for (const hit of hits) {
    const key = recordKey(hit);
    const known = byRecord.get(key);
    if (known) known.push(hit);
    else byRecord.set(key, [hit]);
  }
  const every = 2 ** query.words.length - 1;
  for (const [key, rows] of byRecord) {
    if (rows.reduce((words, row) => words | row.words, 0) === every) {
      found.set(key, matchOf(rows, query, every));
    }
  }
}

const recordKey = (hit: SearchHit) => `${hit.kind} ${hit.recordId}`;
const isMainName = (hit: SearchHit) => hit.source !== "entity_names";

function matchOf(
  rows: readonly SearchHit[],
  query: ParsedQuery,
  every: number,
): Match {
  const [{ kind, recordId, entityType, itemTypeId }] = rows as [SearchHit];
  let tier: number = TEXT_ONLY;
  let name: SearchHit | null = null;
  let mainMatches = false;
  let text: SearchHit | null = null;
  for (const row of rows) {
    if (!row.isName) {
      if (!text || quotesBetter(row, text)) text = row;
      continue;
    }
    const found = nameMatch(row.nameKey ?? "", query);
    if (found !== null && isMainName(row)) mainMatches = true;
    const rowTier = found ?? NAME_AND_TEXT;
    const better =
      !name || rowTier < tier || (rowTier === tier && isBetterName(row, name));
    if (better) [tier, name] = [rowTier, row];
  }
  // The main name is shown as the match whenever it is one.
  if (mainMatches && name && !isMainName(name)) {
    name = rows.find((row) => row.isName && isMainName(row)) ?? name;
  }
  return {
    kind,
    recordId,
    entityType,
    itemTypeId,
    tier,
    name,
    text,
    // Every word in one piece of text says more than words far apart.
    textRank: text
      ? (text.words === every ? 0 : 10) + fieldRank(text.field)
      : 0,
  };
}

const isBetterName = (a: SearchHit, b: SearchHit) =>
  isMainName(a) !== isMainName(b)
    ? isMainName(a)
    : (a.nameKey ?? "").length < (b.nameKey ?? "").length;

function quotesBetter(a: SearchHit, b: SearchHit): boolean {
  const more = bitCount(a.words) - bitCount(b.words);
  if (more !== 0) return more > 0;
  const rank = fieldRank(a.field) - fieldRank(b.field);
  return rank !== 0 ? rank < 0 : a.chunk < b.chunk;
}

function bitCount(words: number): number {
  let count = 0;
  for (let rest = words; rest; rest &= rest - 1) count += 1;
  return count;
}

/**
 * Adds the records whose name has every word of the query, some with small
 * typing mistakes, above those that only have the words in their text.
 */
function addMistyped(
  found: Map<string, Match>,
  similar: readonly SearchHit[],
  words: readonly string[],
): void {
  for (const name of similar) {
    const nameWords = (name.nameKey ?? "").split(" ");
    const isNear = words.every((word) =>
      nameWords.some(
        (nameWord) => nameWord.startsWith(word) || isMistyped(word, nameWord),
      ),
    );
    if (!isNear) continue;
    const match = found.get(recordKey(name));
    if (!match) {
      const { kind, recordId, entityType, itemTypeId } = name;
      found.set(recordKey(name), {
        kind,
        recordId,
        entityType,
        itemTypeId,
        tier: NAME_MATCH.typo,
        name,
        text: null,
        textRank: 0,
      });
    } else if (
      match.tier > NAME_MATCH.typo ||
      (match.name && isBetterName(name, match.name))
    ) {
      match.tier = NAME_MATCH.typo;
      match.name = name;
    }
  }
}

const KIND_ORDER = new Map(SEARCH_KINDS.map((kind, at) => [kind, at]));

function byRank(a: Match, b: Match): number {
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (a.tier === TEXT_ONLY && a.textRank !== b.textRank) {
    return a.textRank - b.textRank;
  }
  if (a.name && b.name) {
    const main = Number(isMainName(b.name)) - Number(isMainName(a.name));
    if (main !== 0) return main;
    const length = a.name.nameKey!.length - b.name.nameKey!.length;
    if (length !== 0) return length;
  }
  const kind = KIND_ORDER.get(a.kind)! - KIND_ORDER.get(b.kind)!;
  if (kind !== 0) return kind;
  const [first, second] = [a.name?.nameKey ?? "", b.name?.nameKey ?? ""];
  if (first !== second) return first < second ? -1 : 1;
  return a.recordId < b.recordId ? -1 : 1;
}

function countsOf(matches: readonly Match[]): SearchResponse["counts"] {
  const counts: SearchResponse["counts"] = {};
  for (const { kind, entityType } of matches) {
    const key = kind === "entity" ? entityType && COUNT_KEY[entityType] : kind;
    if (key) counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

type Marks = NonNullable<SearchResult["marks"]>;

/** The marks of the texts that have any, or null. */
function marksOf(all: Required<Marks>): Marks | null {
  const found = Object.entries(all).filter(([, marks]) => marks.length);
  return found.length ? Object.fromEntries(found) : null;
}
