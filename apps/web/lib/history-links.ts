import type {
  HistoryEntry,
  ItemTypeWithCount,
  Plotline,
  Work,
} from "@loreum/types";
import { api } from "@/lib/api";
import { entityPath } from "@/lib/references";
import { chartHref } from "@/lib/relationship-chart";

/**
 * Looks up what an entry doesn't say: the slugs of the records that the
 * record's address goes through. Each list is asked for at most once.
 */
function slugLookups(projectSlug: string) {
  const base = `/projects/${projectSlug}/storyboard`;
  let types: Promise<ItemTypeWithCount[]> | undefined;
  let works: Promise<Work[]> | undefined;
  let plotlines: Promise<Plotline[]> | undefined;
  return {
    async itemTypeSlug(id: string) {
      types ??= api<ItemTypeWithCount[]>(
        `/projects/${projectSlug}/entity-types`,
      );
      return (await types).find((type) => type.id === id)?.slug ?? null;
    },
    async workSlug(id: string) {
      works ??= api<Work[]>(`${base}/works`);
      return (await works).find((work) => work.id === id)?.slug ?? null;
    },
    async plotlineSlug(id: string) {
      plotlines ??= api<Plotline[]>(`${base}/plotlines`);
      return (await plotlines).find((line) => line.id === id)?.slug ?? null;
    },
    async workSlugOfScene(id: string) {
      const scene = await api<{ chapter: { work: { slug: string } } }>(
        `${base}/scenes/${encodeURIComponent(id)}`,
      );
      return scene.chapter.work.slug;
    },
  };
}

/**
 * The page of the record that an entry is about, or null when the record was
 * deleted or has no page. `state` is how the record was left.
 */
async function recordPage(
  projectSlug: string,
  { targetModel, targetId }: HistoryEntry,
  state: Record<string, unknown> | null,
  lookups: ReturnType<typeof slugLookups>,
): Promise<string | null> {
  if (state === null) return null;
  const base = `/projects/${projectSlug}`;
  const text = (key: string) => {
    const value = state[key];
    return typeof value === "string" ? value : "";
  };
  const id = encodeURIComponent(targetId);
  const slug = text("slug");

  switch (targetModel) {
    case "Entity":
      return entityPath(
        projectSlug,
        text("type"),
        // Items without a custom type have none to look up.
        text("itemTypeId")
          ? await lookups.itemTypeSlug(text("itemTypeId"))
          : null,
        slug,
      );
    case "ItemType":
      return `${base}/entities/${slug}`;
    case "BuiltInTypeAppearance":
    case "EntityFieldSchema":
      return `${base}/entities`;
    case "Relationship":
      return `${base}/relationships?view=list`;
    case "TreeLayout": {
      const typeId = text("itemTypeId");
      const type = typeId && (await lookups.itemTypeSlug(typeId));
      if (typeId && !type) return null;
      const field = text("linkField");
      const link = field && `${field}:${text("linkEntityId")}`;
      return chartHref(projectSlug, type, link);
    }
    case "LoreArticle":
      return `${base}/lore/${slug}`;
    case "LoreCategory":
    case "LoreCategoryOrder":
      return `${base}/lore`;
    case "TimelineEvent":
      return `${base}/timeline?event=${id}`;
    case "Era":
      return `${base}/timeline?era=${id}`;
    case "Map":
      return `${base}/maps/${slug}`;
    case "Quest":
      return `${base}/quests/${slug}`;
    case "Conversation":
      return `${base}/quests/conversations/${slug}`;
    case "StoryFact":
      return `${base}/story-facts`;
    case "ScriptTrack":
      return `${base}/script-sheets`;
    case "Plotline":
      return `${base}/storyboard/plotlines/${slug}`;
    case "PlotPoint":
    case "PlotlineOutline": {
      const plotline = await lookups.plotlineSlug(
        targetModel === "PlotPoint" ? text("plotlineId") : targetId,
      );
      return plotline && `${base}/storyboard/plotlines/${plotline}`;
    }
    case "PlotStructure":
      return `${base}/storyboard/structures`;
    case "Work":
      return `${base}/storyboard/works/${slug}`;
    case "WorkOutline": {
      const work = await lookups.workSlug(targetId);
      return work && `${base}/storyboard/works/${work}`;
    }
    case "Chapter": {
      const work = await lookups.workSlug(text("workId"));
      return (
        work && `${base}/storyboard/works/${work}/manuscript?chapter=${id}`
      );
    }
    case "Scene": {
      const work = await lookups.workSlugOfScene(targetId);
      return work && `${base}/storyboard/works/${work}/scenes/${id}`;
    }
    case "Tag":
      return `${base}/tags`;
    case "StyleGuide":
      return `${base}/style-guide`;
    case "Project":
      return `${base}/settings`;
    default:
      return null;
  }
}

/**
 * Where each entry of the newest page of a world's history leads: the page of
 * its record, or the history when the record has none. A record that a newer
 * entry renamed or deleted is linked as that entry left it.
 */
export async function historyLinks(
  projectSlug: string,
  entries: HistoryEntry[],
): Promise<Map<string, string>> {
  const lookups = slugLookups(projectSlug);
  const links = await Promise.all(
    entries.map(async (entry): Promise<[string, string]> => {
      const newest = entries.find(
        ({ targetModel, targetId }) =>
          targetModel === entry.targetModel && targetId === entry.targetId,
      )!;
      const page = entry.import
        ? null
        : // Someone may have deleted the record since the history was read.
          await recordPage(projectSlug, entry, newest.afterData, lookups).catch(
            () => null,
          );
      return [entry.id, page ?? `/projects/${projectSlug}/history`];
    }),
  );
  return new Map(links);
}
