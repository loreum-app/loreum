import { describe, expect, it, vi } from "vitest";
import { within } from "@testing-library/react";
import { wikiGet } from "@/lib/wiki-api";
import { renderServer } from "@/lib/testing/render-server";
import StoryboardPage from "./page";
import PlotlinePage from "./plotlines/[plotlineSlug]/page";
import WorkPage from "./works/[workSlug]/page";

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("not found");
  }),
}));

vi.mock("@/lib/wiki-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/wiki-api")>()),
  wikiGet: vi.fn(),
}));

function serve(path: string, answer: unknown) {
  vi.mocked(wikiGet).mockImplementation((async (requested: string) => {
    if (requested === "/worlds/reach") return { name: "Reach", types: [] };
    if (requested === path) return answer;
    throw new Error(`unexpected request ${requested}`);
  }) as typeof wikiGet);
}

const season = {
  id: "work-1",
  title: "Season One",
  slug: "season-one",
  synopsis: null,
  status: "drafting",
  format: "TV_SEASON",
  chronologicalOrder: 1,
  releaseOrder: 1,
  publishManuscript: false,
  chapters: [
    { id: "chapter-1", title: "Pilot", sequenceNumber: 1, scenes: [] },
  ],
};

describe("A TV season on the wiki", () => {
  it("has episodes on its own page", async () => {
    serve("/worlds/reach/works/season-one", season);

    const page = await renderServer(
      await WorkPage({
        params: Promise.resolve({ slug: "reach", workSlug: "season-one" }),
      }),
    );

    expect(
      within(page).getByRole("heading", { name: "Episode 1: Pilot" }),
    ).toBeTruthy();
    expect(within(page).getByText("TV season")).toBeTruthy();
    expect(page.textContent).toContain("1 episode, 0 scenes");
    expect(page.textContent).not.toMatch(/chapter/i);
  });

  it("says it has no episodes yet when it is empty", async () => {
    serve("/worlds/reach/works/season-one", { ...season, chapters: [] });

    const page = await renderServer(
      await WorkPage({
        params: Promise.resolve({ slug: "reach", workSlug: "season-one" }),
      }),
    );

    expect(within(page).getByText("No episodes yet.")).toBeTruthy();
  });

  it("has episodes on the storyboard", async () => {
    serve("/worlds/reach/storyboard", { plotlines: [], works: [season] });

    const page = await renderServer(
      await StoryboardPage({ params: Promise.resolve({ slug: "reach" }) }),
    );

    // The address keeps its form, so links shared before still work.
    expect(
      within(page)
        .getByRole("link", { name: /^Episode 1\s*Pilot$/ })
        .getAttribute("href"),
    ).toBe("/worlds/reach/storyboard/works/season-one#chapter-1");
  });

  it("places a plot point's scene in its episode", async () => {
    serve("/worlds/reach/plotlines/the-fall", {
      id: "plotline-1",
      name: "The Fall",
      slug: "the-fall",
      description: null,
      thematicStatement: null,
      parentPlotline: null,
      childPlotlines: [],
      plotPoints: [
        {
          id: "point-1",
          title: "The oath",
          label: null,
          description: null,
          sequenceNumber: 1,
          entities: [],
          location: null,
          timelineEvent: null,
          scene: {
            id: "scene-1",
            title: "The airlock",
            sequenceNumber: 1,
            chapter: {
              title: "Pilot",
              sequenceNumber: 1,
              work: {
                title: "Season One",
                slug: "season-one",
                format: "TV_SEASON",
              },
            },
          },
        },
      ],
    });

    const page = await renderServer(
      await PlotlinePage({
        params: Promise.resolve({ slug: "reach", plotlineSlug: "the-fall" }),
      }),
    );

    expect(page.textContent).toContain("in Season One, episode 1");
  });
});
