import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { wikiGet } from "@/lib/wiki-api";
import { SearchIndexProvider } from "@/components/wiki/search-index";
import TimelinePage from "./page";

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("not found");
  }),
}));

vi.mock("@/lib/wiki-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/wiki-api")>()),
  wikiGet: vi.fn(),
}));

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

const era = {
  id: "era-1",
  name: "Galactic Civil War",
  slug: "galactic-civil-war",
  description: null,
  color: null,
  startDate: 0,
  endDate: 100,
  sortOrder: 1,
  loreArticles: [
    { id: "lore-2", title: "The Rebellion", slug: "the-rebellion" },
  ],
};

const event = {
  id: "event-1",
  name: "Battle of Yavin",
  description: null,
  date: "0 ABY",
  dateValue: null,
  endDate: null,
  endDateValue: null,
  periodStart: null,
  periodEnd: null,
  significance: "major",
  sortOrder: 1,
  era: { id: "era-1", name: era.name, slug: era.slug, color: null },
  entities: [],
  statusChanges: [],
  loreArticles: [
    { id: "lore-1", title: "The Death Star Run", slug: "the-death-star-run" },
  ],
};

describe("Wiki timeline", () => {
  it("links the lore articles about each event and era", async () => {
    vi.mocked(wikiGet).mockImplementation((async (path: string) => {
      if (path === "/worlds/star-wars") return world;
      if (path === "/worlds/star-wars/timeline") return [event];
      if (path === "/worlds/star-wars/eras") return [era];
      throw new Error(`unexpected request ${path}`);
    }) as typeof wikiGet);

    render(
      <SearchIndexProvider worldSlug="star-wars">
        {await TimelinePage({ params: Promise.resolve({ slug: "star-wars" }) })}
      </SearchIndexProvider>,
    );

    expect(
      ["The Rebellion", "The Death Star Run"].map((name) =>
        screen.getByRole("link", { name }).getAttribute("href"),
      ),
    ).toEqual([
      "/worlds/star-wars/lore/the-rebellion",
      "/worlds/star-wars/lore/the-death-star-run",
    ]);
  });

  it("marks an era in its color, and ignores a stored color that isn't a hex color", async () => {
    const pageWith = async (color: string) => {
      vi.mocked(wikiGet).mockImplementation((async (path: string) => {
        if (path === "/worlds/star-wars") return world;
        if (path === "/worlds/star-wars/timeline") return [event];
        return [{ ...era, color }];
      }) as typeof wikiGet);
      return renderToStaticMarkup(
        <SearchIndexProvider worldSlug="star-wars">
          {await TimelinePage({
            params: Promise.resolve({ slug: "star-wars" }),
          })}
        </SearchIndexProvider>,
      );
    };

    expect(await pageWith("#3366cc")).toContain(
      "color-mix(in oklch, #3366cc 55%, transparent)",
    );
    const ignored = await pageWith("red;position:fixed");
    expect(ignored).toContain(era.name);
    expect(ignored).not.toContain("position:fixed");
  });
});
