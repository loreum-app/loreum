import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryEntry } from "@loreum/types";
import { api } from "@/lib/api";
import { historyLinks } from "./history-links";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

let entries = 0;
function entry(
  targetModel: string,
  targetId: string,
  afterData: Record<string, unknown> | null,
  extra: Partial<HistoryEntry> = {},
): HistoryEntry {
  return {
    id: `entry-${++entries}`,
    targetModel,
    targetId,
    afterData,
    import: null,
    ...extra,
  } as HistoryEntry;
}

/** The links of the entries, in their order. */
async function linksOf(...list: HistoryEntry[]) {
  const links = await historyLinks("reach", list);
  return list.map(({ id }) => links.get(id));
}

describe("historyLinks", () => {
  beforeEach(() => {
    vi.mocked(api).mockReset();
    vi.mocked(api).mockImplementation((async (path: string) => {
      switch (path) {
        case "/projects/reach/entity-types":
          return [{ id: "type-1", slug: "weapons" }];
        case "/projects/reach/storyboard/works":
          return [{ id: "work-1", slug: "the-tide" }];
        case "/projects/reach/storyboard/plotlines":
          return [{ id: "line-1", slug: "the-heist" }];
        case "/projects/reach/storyboard/scenes/scene-1":
          return { chapter: { work: { slug: "the-tide" } } };
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof api);
  });

  it("links each entry to the page of the record it changed", async () => {
    expect(
      await linksOf(
        entry("Entity", "e1", { type: "CHARACTER", slug: "mara" }),
        entry("Entity", "e2", {
          type: "ITEM",
          slug: "harpoon",
          itemTypeId: "type-1",
        }),
        entry("Entity", "e3", { type: "ITEM", slug: "lamp", itemTypeId: null }),
        entry("LoreArticle", "l1", { slug: "tides" }),
        entry("TimelineEvent", "ev1", { name: "The flood" }),
        entry("Quest", "q1", { slug: "cold-harbor" }),
        entry("Map", "m1", { slug: "the-coast" }),
        entry("StyleGuide", "s1", { tone: "wry" }),
        entry("TreeLayout", "t1", { itemTypeId: null }),
        entry("TreeLayout", "t2", {
          itemTypeId: "type-1",
          linkField: "maker",
          linkEntityId: "e1",
        }),
      ),
    ).toEqual([
      "/projects/reach/entities/characters/mara",
      "/projects/reach/entities/weapons/harpoon",
      "/projects/reach/entities/items/lamp",
      "/projects/reach/lore/tides",
      "/projects/reach/timeline?event=ev1",
      "/projects/reach/quests/cold-harbor",
      "/projects/reach/maps/the-coast",
      "/projects/reach/style-guide",
      "/projects/reach/relationships/chart",
      "/projects/reach/relationships/chart?type=weapons&link=maker%3Ae1",
    ]);
  });

  it("finds the work or plotline that a scene, chapter, or plot point is in", async () => {
    expect(
      await linksOf(
        entry("Scene", "scene-1", { title: "Low water", chapterId: "ch-1" }),
        entry("Chapter", "ch-1", { title: "One", workId: "work-1" }),
        entry("PlotPoint", "p1", { plotlineId: "line-1" }),
      ),
    ).toEqual([
      "/projects/reach/storyboard/works/the-tide/scenes/scene-1",
      "/projects/reach/storyboard/works/the-tide/manuscript?chapter=ch-1",
      "/projects/reach/storyboard/plotlines/the-heist",
    ]);
  });

  it("links a renamed record by its new address in every entry", async () => {
    expect(
      await linksOf(
        entry("LoreArticle", "l1", { slug: "spring-tides" }),
        entry("LoreArticle", "l1", { slug: "tides" }),
      ),
    ).toEqual([
      "/projects/reach/lore/spring-tides",
      "/projects/reach/lore/spring-tides",
    ]);
  });

  it("links to the history when the record is gone or the entry is an import", async () => {
    expect(
      await linksOf(
        entry("LoreArticle", "l1", null),
        entry("LoreArticle", "l1", { slug: "tides" }),
        entry("Scene", "deleted-since", { title: "Low water" }),
        entry(
          "Entity",
          "e1",
          { type: "CHARACTER", slug: "mara" },
          {
            import: {
              id: "i1",
              isUndo: false,
              records: 12,
              undone: "none",
              canUndo: true,
              left: [],
              hasProgress: false,
            },
          },
        ),
      ),
    ).toEqual(Array(4).fill("/projects/reach/history"));
  });
});
