import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { wikiGet } from "@/lib/wiki-api";
import { SearchIndexProvider } from "@/components/wiki/search-index";
import TimelinePage from "./page";

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("not found");
  }),
}));

// RichText is an async server component, which the test renderer can't
// await; the stand-in records the world it resolves references in.
vi.mock("@/components/wiki/rich-text", () => ({
  RichText: ({
    children,
    worldSlug,
  }: {
    children: string;
    worldSlug: string;
  }) => <div data-testid={`rich-text-${worldSlug}`}>{children}</div>,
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

const event = {
  id: "event-1",
  name: "Birth of Yoda",
  description: "Foretold in [[Order 66]] and told by [[Yoda]].",
  date: "896 BBY",
  dateValue: null,
  endDate: null,
  endDateValue: null,
  periodStart: null,
  periodEnd: null,
  significance: "major",
  sortOrder: 1,
  era: null,
  entities: [],
  statusChanges: [],
};

describe("Wiki timeline", () => {
  it("renders an event description as rich text in the world, so its [[references]] resolve", async () => {
    vi.mocked(wikiGet).mockImplementation((async (path: string) => {
      if (path === "/worlds/star-wars") return world;
      if (path === "/worlds/star-wars/timeline") return [event];
      if (path === "/worlds/star-wars/eras") return [];
      throw new Error(`unexpected request ${path}`);
    }) as typeof wikiGet);

    render(
      <SearchIndexProvider worldSlug="star-wars">
        {await TimelinePage({ params: Promise.resolve({ slug: "star-wars" }) })}
      </SearchIndexProvider>,
    );

    expect(screen.getByTestId("rich-text-star-wars").textContent).toBe(
      "Foretold in [[Order 66]] and told by [[Yoda]].",
    );
  });
});
