import { NotFoundException } from "@nestjs/common";
import { z } from "zod";
import type { SearchResult } from "@loreum/types";
import { searchKinds, SearchService } from "../../search/search.service";
import type { McpSearchLimit } from "../mcp-search-limit";
import { EntitiesService } from "../../entities/entities.service";
import { LoreService } from "../../lore/lore.service";
import { TimelineService } from "../../timeline/timeline.service";
import { StoryboardService } from "../../storyboard/storyboard.service";
import { ReaderStoryService } from "../../storyboard/reader-story.service";
import { ConversationsService } from "../../quests/conversations.service";
import { QuestsService } from "../../quests/quests.service";
import { conversationText, questText } from "./quest-text";
import { wordsOf } from "../../sections/section-reads";
import { composeSections } from "../../sections/section-text";
import { McpAuthContext } from "../../oauth/oauth.types";
import { exactDateText } from "../../timeline/era-calendar";
import { ToolRegistrar, structuredResult } from "../tool-utils";
import { relationshipFromSide, relationshipLine } from "./entity-relationships";

/**
 * A text as one document: for an author, with each secret section named and
 * in its place. Another reader's record has no `sections`, and its text is
 * already as they may read it.
 */
function authorText(
  text: string | null,
  record: { sections?: { id: string; body: string }[] },
): string {
  const words = wordsOf(record.sections ?? []);
  return composeSections(text ?? "", (id) => {
    const body = words(id);
    return body ? `**Secret section:**\n\n${body}` : null;
  });
}

/**
 * ChatGPT connector contract. ChatGPT's regular connectors and deep research
 * only use two tools, named exactly `search` and `fetch`, and require their
 * results as `structuredContent` mirrored in text:
 *   search → { results: [{ id, title, url }] }
 *   fetch  → { id, title, text, url, metadata }
 * Ids are opaque to the client; ours are `<kind>:<slug-or-id>`. `url` is what
 * ChatGPT cites, so public/unlisted worlds link to the wiki and private ones
 * to the app.
 */

/** The kinds of records that fetch returns as a document. */
const DOC_KINDS = [
  "entity",
  "lore",
  "timeline",
  "scene",
  "quest",
  "conversation",
] as const;
type Kind = (typeof DOC_KINDS)[number];

const isDocKind = (kind: string): kind is Kind =>
  (DOC_KINDS as readonly string[]).includes(kind);

const TYPE_SLUGS: Record<string, string> = {
  CHARACTER: "characters",
  LOCATION: "locations",
  ORGANIZATION: "organizations",
};

/** How each kind of document is named in an id. */
const DOC_IDS: Record<Kind, string> = {
  entity: "entity:<slug>",
  lore: "lore:<slug>",
  timeline: "timeline:<id>",
  scene: "scene:<id>",
  quest: "quest:<slug>",
  conversation: "conversation:<slug>",
};

function parseDocId(
  id: string,
  kinds: readonly Kind[],
): { kind: Kind; key: string } {
  const idx = id.indexOf(":");
  const kind = idx === -1 ? "" : id.slice(0, idx);
  const key = idx === -1 ? "" : id.slice(idx + 1);
  if (!(kinds as readonly string[]).includes(kind) || !key) {
    throw new NotFoundException(
      `Unknown document id "${id}". Use an id returned by search (${kinds.map((k) => DOC_IDS[k]).join(", ")}).`,
    );
  }
  return { kind: kind as Kind, key };
}

function section(title: string, body: string | null | undefined): string {
  return body && body.trim() ? `\n## ${title}\n\n${body.trim()}\n` : "";
}

export function registerChatGptTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  deps: {
    search: SearchService;
    searchLimit: McpSearchLimit;
    entities: EntitiesService;
    lore: LoreService;
    timeline: TimelineService;
    storyboard: StoryboardService;
    readerStory: ReaderStoryService;
    quests: QuestsService;
    conversations: ConversationsService;
    webUrl: string;
    questsEnabled: boolean;
  },
) {
  const kinds = searchKinds(deps.questsEnabled).filter(isDocKind);
  const isPublic = ctx.projectVisibility !== "PRIVATE";
  const base = deps.webUrl.replace(/\/+$/, "");
  // Citation URLs are percent-encoded, since slugs can be in any script.
  const worldPath = `${isPublic ? "worlds" : "projects"}/${encodeURIComponent(ctx.projectSlug)}`;
  const urls = {
    entity: (slug: string, type: string, itemTypeSlug?: string | null) =>
      isPublic
        ? `${base}/${worldPath}/entities/${encodeURIComponent(slug)}`
        : `${base}/${worldPath}/entities/${encodeURIComponent(TYPE_SLUGS[type] ?? itemTypeSlug ?? "items")}/${encodeURIComponent(slug)}`,
    lore: (slug: string) =>
      `${base}/${worldPath}/lore/${encodeURIComponent(slug)}`,
    timeline: () => `${base}/${worldPath}/timeline`,
    scene: (workSlug?: string) =>
      isPublic || !workSlug
        ? `${base}/${worldPath}/storyboard`
        : `${base}/${worldPath}/storyboard/works/${encodeURIComponent(workSlug)}`,
    // Quests have no wiki pages, so these lead to the workspace.
    quest: (slug: string) =>
      `${base}/projects/${encodeURIComponent(ctx.projectSlug)}/quests/${encodeURIComponent(slug)}`,
    conversation: (slug: string) =>
      `${base}/projects/${encodeURIComponent(ctx.projectSlug)}/quests/conversations/${encodeURIComponent(slug)}`,
  };

  const hitUrl = (kind: Kind, r: SearchResult): string => {
    switch (kind) {
      case "entity":
        return urls.entity(r.slug!, r.detail ?? "");
      case "lore":
        return urls.lore(r.slug!);
      case "timeline":
        return urls.timeline();
      case "scene":
        return urls.scene(r.parentSlug);
      case "quest":
        return urls.quest(r.slug!);
      case "conversation":
        return urls.conversation(r.slug!);
    }
  };

  const toHit = (r: SearchResult) =>
    isDocKind(r.kind)
      ? [
          {
            id: `${r.kind}:${r.slug ?? r.id}`,
            title: r.detail ? `${r.name} (${r.detail})` : r.name,
            url: hitUrl(r.kind, r),
          },
        ]
      : [];

  reg.tool(
    "search",
    {
      title: "Search the world (ChatGPT connector)",
      description: `Search entities, lore articles, timeline events, ${deps.questsEnabled ? "scenes, quests, and conversations" : "and scenes"}. Returns ids for fetch. Same index as search_project, in the result shape ChatGPT connectors require.`,
      access: "read",
      input: z.object({
        query: z.string().min(1).max(200).describe("Text to search for"),
      }),
    },
    async ({ query }) => {
      await deps.searchLimit.count(ctx.userId);
      const { results } = await deps.search.search(
        ctx.projectId,
        { q: query, types: kinds, limit: 20 },
        await reg.visibility(),
        null,
        ctx.userId,
      );
      return structuredResult({ results: results.flatMap(toHit) });
    },
  );

  reg.tool(
    "fetch",
    {
      title: "Fetch a document (ChatGPT connector)",
      description: `Retrieve the full content of one search result by id (${kinds.map((kind) => DOC_IDS[kind]).join(", ")}) as text with a citation URL.`,
      access: "read",
      input: z.object({
        id: z.string().min(1).max(300).describe("An id returned by search"),
      }),
    },
    async ({ id }) => {
      const { kind, key } = parseDocId(id, kinds);
      // Each record is redacted before its text is written, so the text
      // holds only what the reader may see.
      const visibility = await reg.visibility();

      if (kind === "entity") {
        const e = await visibility.redact(
          await deps.entities.findBySlugWithHub(ctx.projectId, key, visibility),
        );
        const relations = [
          ...e.sourceRelationships.map(({ targetEntity, ...r }) =>
            relationshipFromSide(r, "source", targetEntity),
          ),
          ...e.targetRelationships.map(({ sourceEntity, ...r }) =>
            relationshipFromSide(r, "target", sourceEntity),
          ),
        ]
          // Relationships without this entity's own label come last.
          .sort((a, b) => Number(a.label === null) - Number(b.label === null))
          .map((rel) => relationshipLine(rel, e.name))
          .join("\n");
        const text =
          `# ${e.name}\n\nType: ${e.type}` +
          section(
            "Other names",
            e.names
              .map((n) => `- ${n.name}${n.secret ? " (secret)" : ""}`)
              .join("\n"),
          ) +
          section(
            "Status changes",
            e.statuses
              .map(
                (c) =>
                  `- ${c.status} at ${c.eventName ?? "a deleted event"}${c.eventDate ? ` (${exactDateText(c.eventDate, c.eventDateWritten)})` : ""}${c.secret ? " (secret)" : ""}`,
              )
              .join("\n"),
          ) +
          section("Summary", e.summary) +
          section("Description", authorText(e.description, e)) +
          section("Backstory", authorText(e.backstory, e)) +
          section("Secrets", e.secrets) +
          section("Notes", authorText(e.notes, e)) +
          section("Relationships", relations) +
          section(
            "Timeline",
            e.timelineEventEntities
              .map((t) => `- ${t.timelineEvent.date}: ${t.timelineEvent.name}`)
              .join("\n"),
          ) +
          section(
            "Lore",
            e.loreArticleEntities
              .map((l) => `- ${l.loreArticle.title}`)
              .join("\n"),
          );
        return structuredResult({
          id,
          title: e.name,
          text,
          url: urls.entity(e.slug, e.type, e.item?.itemType?.slug),
          metadata: {
            kind,
            type: e.type,
            tags: e.entityTags.map((t) => t.tag.name),
          },
        });
      }

      if (kind === "lore") {
        const a = await visibility.redact(
          await deps.lore.findBySlug(ctx.projectId, key),
        );
        return structuredResult({
          id,
          title: a.title,
          text: `# ${a.title}\n\n${authorText(a.content, a)}`,
          url: urls.lore(a.slug),
          metadata: {
            kind,
            category: a.category,
            entities: a.entities.map((x) => x.entity.name),
            tags: a.loreArticleTags.map((t) => t.tag.name),
          },
        });
      }

      if (kind === "timeline") {
        const ev = await visibility.redact(
          await deps.timeline.findById(ctx.projectId, key, visibility),
        );
        const date = exactDateText(ev.date, ev.dateWritten);
        const endDate =
          ev.endDate && exactDateText(ev.endDate, ev.endDateWritten);
        const text =
          `# ${ev.name}\n\nDate: ${date}${endDate ? ` – ${endDate}` : ""}\nSignificance: ${ev.significance}` +
          (ev.era ? `\nEra: ${ev.era.name}` : "") +
          section("Description", authorText(ev.description, ev)) +
          section(
            "Involved",
            ev.entities
              .map((x) =>
                x.entity.displayName
                  ? `- ${x.entity.displayName} (${x.entity.name})`
                  : `- ${x.entity.name}`,
              )
              .join("\n"),
          );
        return structuredResult({
          id,
          title: ev.name,
          text,
          url: urls.timeline(),
          metadata: { kind, date, significance: ev.significance },
        });
      }

      if (kind === "quest") {
        const quest = await deps.quests.findBySlug(
          ctx.projectId,
          key,
          visibility,
        );
        return structuredResult({
          id,
          title: quest.name,
          text: questText(quest),
          url: urls.quest(quest.slug),
          metadata: { kind, status: quest.status },
        });
      }

      if (kind === "conversation") {
        // Conversations are the authors' preparation; to a player they are
        // all missing.
        if (visibility.restricted) {
          throw new NotFoundException("Conversation not found");
        }
        const conversation = await deps.conversations.findBySlug(
          ctx.projectId,
          key,
        );
        return structuredResult({
          id,
          title: conversation.name,
          text: conversationText(conversation),
          url: urls.conversation(conversation.slug),
          metadata: {
            kind,
            quests: conversation.quests.map((quest) => quest.name),
          },
        });
      }

      const s = visibility.restricted
        ? await visibility.redact(
            await deps.readerStory.scene(ctx.projectId, key, visibility),
          )
        : await deps.storyboard.findSceneById(ctx.projectId, key);
      const title = s.title ?? `Scene ${s.sequenceNumber}`;
      const text =
        `# ${title}\n\n${s.chapter.work.title} › ${s.chapter.title}` +
        (s.locations.length
          ? `\n${s.locations.length > 1 ? "Locations" : "Location"}: ${s.locations.map((l) => l.name).join(", ")}`
          : "") +
        (s.plotlines.length
          ? `\n${s.plotlines.length > 1 ? "Plotlines" : "Plotline"}: ${s.plotlines.map((p) => p.name).join(", ")}`
          : "") +
        (s.characters.length
          ? `\nCharacters: ${s.characters.map((c) => `${c.entity.name}${c.isPov ? " (POV)" : ""}`).join(", ")}`
          : "") +
        section("Summary", s.description) +
        section("Content", s.content);
      return structuredResult({
        id,
        title,
        text,
        url: urls.scene(s.chapter.work.slug),
        metadata: {
          kind,
          work: s.chapter.work.title,
          chapter: s.chapter.title,
          plotline: s.plotline?.name ?? null,
        },
      });
    },
  );
}
