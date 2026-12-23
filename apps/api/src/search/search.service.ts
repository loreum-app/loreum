import { BadRequestException, Injectable } from "@nestjs/common";
import type { EntityType, Prisma } from "../../generated/prisma/client";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import type { Visibility } from "../world-access/visibility";

export const SEARCH_KINDS = [
  "entity",
  "lore",
  "timeline",
  "scene",
  "quest",
  "conversation",
] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

/**
 * The kinds a search finds. While quests are off (QUESTS_ENABLED), a result
 * for a quest or conversation would lead to a page that answers 404.
 */
export function searchKinds(questsEnabled: boolean): SearchKind[] {
  return SEARCH_KINDS.filter(
    (kind) => questsEnabled || (kind !== "quest" && kind !== "conversation"),
  );
}

/** An item's custom type, as search results describe it. */
export interface SearchItemType {
  slug: string;
  name: string;
  icon: string | null;
  color: string | null;
}

export interface SearchResult {
  kind: SearchKind;
  id: string;
  /** Absent for scenes and events, which are addressed by id. */
  slug?: string;
  name: string;
  /** Sub-classification: entity type, lore category, event significance, work title, quest status. */
  detail?: string | null;
  /** Entities only: the item's custom type, or null when it has none. */
  itemType?: SearchItemType | null;
  /**
   * Entities only: the other name the query matched, when it did not match
   * the main name.
   */
  matchedName?: string;
  excerpt: string | null;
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
}

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

/** Short window of text around the first case-insensitive match. */
export function excerpt(
  text: string | null | undefined,
  q: string,
  radius = 120,
): string | null {
  if (!text) return null;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1)
    return text.length > radius * 2 ? text.slice(0, radius * 2) + "…" : text;
  const start = Math.max(0, idx - radius);
  const end = Math.min(text.length, idx + q.length + radius);
  return (
    (start > 0 ? "…" : "") +
    text.slice(start, end) +
    (end < text.length ? "…" : "")
  );
}

/**
 * The entity conditions for the entityType and itemType options, or null when
 * neither is set. Throws BadRequestException when they contradict each other.
 */
function entityFilterOf(opts: SearchOptions): Prisma.EntityWhereInput | null {
  if (opts.itemType) {
    if (opts.entityType && opts.entityType !== "ITEM") {
      throw new BadRequestException(
        "itemType only applies to items, so entityType must be ITEM or left out",
      );
    }
    return {
      type: "ITEM",
      item: {
        is:
          opts.itemType === "none"
            ? { itemTypeId: null }
            : { itemType: { is: { slug: opts.itemType } } },
      },
    };
  }
  return opts.entityType ? { type: opts.entityType } : null;
}

/**
 * Cross-content search within one project. Uses case-insensitive substring
 * matching via Prisma; OpenSearch-backed full-text search can replace the
 * internals later without changing the result shape.
 */
@Injectable()
export class SearchService {
  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
  ) {}

  /**
   * Records matching the query that the reader may see. For a restricted
   * reader the visibility rules are part of each query, and text matches
   * only fields and names they may read, so a result never reveals that a
   * hidden record or a secret word matched.
   */
  async search(
    projectId: string,
    opts: SearchOptions,
    reader: Visibility,
  ): Promise<{ results: SearchResult[]; total: number }> {
    const restricted = reader.restricted;
    // Names a restricted reader may see: not secret, not hidden by the cutoff.
    const shownNames: Prisma.EntityNameWhereInput = restricted
      ? { secret: false, ...reader.where.entityName() }
      : {};
    const q = opts.q.trim();
    const limit = Math.min(Math.max(opts.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

    const available = searchKinds(this.config.quests.enabled);
    const wants = (k: SearchKind) =>
      available.includes(k) && (!opts.types?.length || opts.types.includes(k));
    const entityFilter = entityFilterOf(opts);
    if (entityFilter && !wants("entity")) {
      throw new BadRequestException(
        "entityType and itemType filter entities, so types must include entity",
      );
    }
    const contains = { contains: q, mode: "insensitive" as const };
    // Without a query every record matches, listed in each kind's own order.
    const matching = <Where>(fields: Where[]) => (q ? { OR: fields } : {});

    // Only authors read conversations, and the rest of a quest's text.
    const authorOnly = <T>(fields: T[]) => (restricted ? [] : fields);

    const [entities, lore, events, scenes, quests, conversations] =
      await Promise.all([
        wants("entity")
          ? this.prisma.entity.findMany({
              where: {
                projectId,
                ...reader.where.entity(),
                ...entityFilter,
                ...matching<Prisma.EntityWhereInput>([
                  ...reader.where.entityNameMatches(contains),
                  { summary: contains },
                  { description: contains },
                  { backstory: contains },
                ]),
              },
              select: {
                id: true,
                name: true,
                slug: true,
                type: true,
                summary: true,
                description: true,
                backstory: true,
                names: {
                  where: shownNames,
                  orderBy: { position: "asc" },
                  select: { name: true },
                },
                item: {
                  select: {
                    itemType: {
                      select: {
                        slug: true,
                        name: true,
                        icon: true,
                        color: true,
                      },
                    },
                  },
                },
              },
              orderBy: { name: "asc" },
              take: limit,
            })
          : [],
        wants("lore")
          ? this.prisma.loreArticle.findMany({
              where: {
                projectId,
                ...reader.where.lore(),
                ...matching<Prisma.LoreArticleWhereInput>([
                  { title: contains },
                  { content: contains },
                ]),
              },
              select: {
                id: true,
                title: true,
                slug: true,
                category: { select: { name: true } },
                content: true,
              },
              orderBy: { title: "asc" },
              take: limit,
            })
          : [],
        wants("timeline")
          ? this.prisma.timelineEvent.findMany({
              where: {
                projectId,
                ...reader.where.event(),
                ...matching<Prisma.TimelineEventWhereInput>([
                  { name: contains },
                  { description: contains },
                ]),
              },
              select: {
                id: true,
                name: true,
                date: true,
                significance: true,
                description: true,
              },
              orderBy: { sortOrder: "asc" },
              take: limit,
            })
          : [],
        wants("scene")
          ? this.prisma.scene.findMany({
              where: {
                chapter: { work: { projectId } },
                ...reader.where.scene(),
                ...matching<Prisma.SceneWhereInput>([
                  { title: contains },
                  { description: contains },
                  { content: contains },
                ]),
              },
              select: {
                id: true,
                title: true,
                description: true,
                content: true,
                sequenceNumber: true,
                chapter: {
                  select: {
                    id: true,
                    title: true,
                    work: { select: { title: true, slug: true } },
                  },
                },
              },
              orderBy: { sequenceNumber: "asc" },
              take: limit,
            })
          : [],
        wants("quest")
          ? this.prisma.quest.findMany({
              where: {
                projectId,
                ...reader.where.quest(),
                ...matching<Prisma.QuestWhereInput>([
                  { name: contains },
                  { summary: contains },
                  { reward: contains },
                  ...authorOnly<Prisma.QuestWhereInput>([
                    { notes: contains },
                    {
                      nodes: {
                        some: {
                          OR: [{ title: contains }, { description: contains }],
                        },
                      },
                    },
                  ]),
                ]),
              },
              select: {
                id: true,
                name: true,
                slug: true,
                status: true,
                summary: true,
              },
              orderBy: { name: "asc" },
              take: limit,
            })
          : [],
        wants("conversation") && !restricted
          ? this.prisma.conversation.findMany({
              where: {
                projectId,
                ...matching<Prisma.ConversationWhereInput>([
                  { name: contains },
                  { notes: contains },
                  { lines: { some: { text: contains } } },
                ]),
              },
              select: {
                id: true,
                name: true,
                slug: true,
                notes: true,
                lines: {
                  where: { text: contains },
                  orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
                  take: 1,
                  select: { text: true },
                },
              },
              orderBy: { name: "asc" },
              take: limit,
            })
          : [],
      ]);

    const lower = q.toLowerCase();
    const results: SearchResult[] = [
      ...entities.map((e) => {
        const matchedName =
          q && !e.name.toLowerCase().includes(lower)
            ? e.names.find((n) => n.name.toLowerCase().includes(lower))?.name
            : undefined;
        return {
          kind: "entity" as const,
          id: e.id,
          slug: e.slug,
          name: e.name,
          detail: e.type,
          itemType: e.item?.itemType ?? null,
          ...(matchedName !== undefined && { matchedName }),
          excerpt: excerpt(e.summary ?? e.description ?? e.backstory, q),
        };
      }),
      ...lore.map((a) => ({
        kind: "lore" as const,
        id: a.id,
        slug: a.slug,
        name: a.title,
        detail: a.category?.name ?? null,
        excerpt: excerpt(a.content, q),
      })),
      ...events.map((ev) => ({
        kind: "timeline" as const,
        id: ev.id,
        name: ev.name,
        detail: `${ev.date} · ${ev.significance}`,
        excerpt: excerpt(ev.description, q),
      })),
      ...scenes.map((s) => ({
        kind: "scene" as const,
        id: s.id,
        name: s.title ?? `Scene ${s.sequenceNumber}`,
        detail: `${s.chapter.work.title} › ${s.chapter.title}`,
        excerpt: excerpt(s.content ?? s.description, q),
      })),
      ...quests.map((quest) => ({
        kind: "quest" as const,
        id: quest.id,
        slug: quest.slug,
        name: quest.name,
        detail: quest.status,
        excerpt: excerpt(quest.summary, q),
      })),
      ...conversations.map((conversation) => ({
        kind: "conversation" as const,
        id: conversation.id,
        slug: conversation.slug,
        name: conversation.name,
        detail: null,
        excerpt: excerpt(conversation.lines[0]?.text ?? conversation.notes, q),
      })),
    ];

    // Name/title hits first, other names included, then everything else,
    // stable within groups.
    const nameHit = (r: SearchResult) =>
      r.name.toLowerCase().includes(lower) || r.matchedName !== undefined;
    results.sort((a, b) => (nameHit(a) ? 0 : 1) - (nameHit(b) ? 0 : 1));

    return { results: results.slice(0, limit), total: results.length };
  }
}
