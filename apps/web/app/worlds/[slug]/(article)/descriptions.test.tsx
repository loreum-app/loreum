import { describe, expect, it, vi } from "vitest";
import { within } from "@testing-library/react";
import { wikiGet } from "@/lib/wiki-api";
import { renderServer } from "@/lib/testing/render-server";
import TimelinePage from "./timeline/page";
import StoryboardPage from "./storyboard/page";
import PlotlinePage, {
  generateMetadata as plotlineMetadata,
} from "./storyboard/plotlines/[plotlineSlug]/page";
import WorkPage from "./storyboard/works/[workSlug]/page";

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("not found");
  }),
}));

vi.mock("@/lib/wiki-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/wiki-api")>()),
  wikiGet: vi.fn(),
}));

/** Text with one reference that names a lore article and one that names nothing. */
const TEXT = "Sworn by [[Yoda]] before [[Order 66]].";

const world = {
  name: "Star Wars",
  types: [],
  calendar: {
    mode: "standard",
    prefix: null,
    suffix: null,
    beforeZeroPrefix: null,
    beforeZeroSuffix: null,
    zeroSide: "after",
    start: null,
    end: null,
  },
};

const resolutions = {
  Yoda: {
    status: "resolved",
    target: {
      model: "LoreArticle",
      id: "lore-1",
      name: "Yoda",
      slug: "yoda",
      kind: "LORE",
      itemTypeId: null,
      itemTypeSlug: null,
      itemTypeName: null,
      summary: null,
      imageUrl: null,
      imageCrop: null,
    },
  },
  "Order 66": { status: "unresolved" },
};

const plotPoint = {
  id: "point-1",
  title: "The oath",
  label: null,
  description: TEXT,
  sequenceNumber: 1,
  entities: [],
  location: null,
  scene: null,
  timelineEvent: null,
};

/** Serves the world, `extra` by path, and the reference resolutions. */
function serve(extra: Record<string, unknown>) {
  vi.mocked(wikiGet).mockImplementation((async (path: string) => {
    if (path === "/worlds/star-wars") return world;
    if (path.startsWith("/worlds/star-wars/references/resolve?")) {
      return resolutions;
    }
    if (path in extra) return extra[path];
    throw new Error(`unexpected request ${path}`);
  }) as typeof wikiGet);
}

/** Every element whose own text is TEXT read with its references resolved. */
function expectResolved(page: HTMLElement, count: number) {
  const links = within(page).getAllByRole("link", { name: "Yoda" });
  expect(links.map((link) => link.getAttribute("href"))).toEqual(
    Array(count).fill("/worlds/star-wars/lore/yoda"),
  );
  expect(within(page).queryByRole("link", { name: "Order 66" })).toBeNull();
  expect(
    within(page).getAllByText(
      (_, el) => el?.textContent === "Sworn by Yoda before Order 66.",
    ),
  ).not.toHaveLength(0);
  expect(page.textContent).not.toContain("[[");
}

describe("Descriptions on wiki pages", () => {
  it("resolve references in timeline event and era descriptions", async () => {
    serve({
      "/worlds/star-wars/timeline": [
        {
          id: "event-1",
          name: "The oath",
          description: TEXT,
          date: "Year 1",
          dateValue: null,
          endDate: null,
          endDateValue: null,
          periodStart: null,
          periodEnd: null,
          significance: "major",
          sortOrder: 1,
          era: { id: "era-1", name: "Old Republic", slug: "old", color: null },
          entities: [],
          statusChanges: [],
          loreArticles: [],
        },
      ],
      "/worlds/star-wars/eras": [
        {
          id: "era-1",
          name: "Old Republic",
          slug: "old",
          description: TEXT,
          color: null,
          startDate: 0,
          endDate: 10,
          sortOrder: 1,
          loreArticles: [],
        },
      ],
    });

    const page = await renderServer(
      await TimelinePage({ params: Promise.resolve({ slug: "star-wars" }) }),
    );

    expectResolved(page, 2);
  });

  it("resolve references in plotline and plot point descriptions on the storyboard", async () => {
    serve({
      "/worlds/star-wars/storyboard": {
        plotlines: [
          {
            id: "plotline-1",
            name: "The Fall",
            slug: "the-fall",
            description: TEXT,
            thematicStatement: null,
            plotPoints: [{ ...plotPoint, entities: [] }],
          },
        ],
        works: [],
      },
    });

    const page = await renderServer(
      await StoryboardPage({ params: Promise.resolve({ slug: "star-wars" }) }),
    );

    expectResolved(page, 2);
  });

  it("resolve references in a plotline's lede and plot points", async () => {
    serve({
      "/worlds/star-wars/plotlines/the-fall": {
        id: "plotline-1",
        name: "The Fall",
        slug: "the-fall",
        description: TEXT,
        thematicStatement: null,
        parentPlotline: null,
        childPlotlines: [],
        plotPoints: [plotPoint],
      },
    });

    const page = await renderServer(
      await PlotlinePage({
        params: Promise.resolve({
          slug: "star-wars",
          plotlineSlug: "the-fall",
        }),
      }),
    );

    expectResolved(page, 2);
  });

  it("resolve references in a work's synopsis and scene descriptions", async () => {
    serve({
      "/worlds/star-wars/works/episode-iii": {
        id: "work-1",
        title: "Episode III",
        slug: "episode-iii",
        synopsis: TEXT,
        status: "published",
        format: "FILM",
        chronologicalOrder: 3,
        releaseOrder: 3,
        publishManuscript: false,
        chapters: [
          {
            id: "chapter-1",
            title: "Coruscant",
            sequenceNumber: 1,
            scenes: [
              {
                id: "scene-1",
                title: "The oath",
                sequenceNumber: 1,
                description: TEXT,
                characters: [],
                location: null,
                locations: [],
                timelineEvent: null,
                plotline: null,
                plotlines: [],
              },
            ],
          },
        ],
      },
    });

    const page = await renderServer(
      await WorkPage({
        params: Promise.resolve({ slug: "star-wars", workSlug: "episode-iii" }),
      }),
    );

    expectResolved(page, 2);
  });

  it("give a plotline's page description its references as plain words", async () => {
    serve({
      "/worlds/star-wars/plotlines/the-fall": {
        id: "plotline-1",
        name: "The Fall",
        slug: "the-fall",
        description: TEXT,
        thematicStatement: null,
        parentPlotline: null,
        childPlotlines: [],
        plotPoints: [],
      },
    });

    const metadata = await plotlineMetadata({
      params: Promise.resolve({ slug: "star-wars", plotlineSlug: "the-fall" }),
    });

    expect(metadata).toEqual({
      title: "The Fall",
      description: "Sworn by Yoda before Order 66.",
      openGraph: {
        title: "The Fall · Star Wars",
        description: "Sworn by Yoda before Order 66.",
        type: "article",
      },
    });
  });
});
