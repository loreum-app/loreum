import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WikiEntityListItem, WikiOverview } from "@loreum/types";
import { wikiGet, wikiGetForVisitor } from "@/lib/wiki-api";
import EntityListPage from "./page";

vi.mock("@/lib/wiki-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/wiki-api")>()),
  wikiGet: vi.fn(),
  wikiGetForVisitor: vi.fn(),
}));

const world = {
  name: "Star Wars",
  slug: "star-wars",
  types: [
    {
      type: "CHARACTER",
      label: "Characters",
      itemTypeSlug: null,
      color: null,
      count: 3,
    },
  ],
} as unknown as WikiOverview;

function character(
  id: string,
  name: string,
  slug: string,
  names: string[],
  updatedAt = "2026-12-01T00:00:00.000Z",
): WikiEntityListItem {
  return {
    id,
    name,
    slug,
    type: "CHARACTER",
    kind: null,
    summary: null,
    imageUrl: `https://example.com/${slug}.png`,
    imageCrop: null,
    updatedAt,
    character: null,
    location: null,
    organization: null,
    item: null,
    entityTags: [],
    names: names.map((name) => ({ name })),
  };
}

const entities = [
  character("e1", "Anakin Skywalker", "anakin-skywalker", ["Darth Vader"]),
  character(
    "e2",
    "Emperor Palpatine",
    "emperor-palpatine",
    ["Darth Sidious", "The Senator"],
    "2026-12-02T00:00:00.000Z",
  ),
  character("e3", "Leia Organa", "leia-organa", []),
];

async function renderList(searchParams: Record<string, string> = {}) {
  render(
    await EntityListPage({
      params: Promise.resolve({ slug: "star-wars" }),
      searchParams: Promise.resolve(searchParams),
    }),
  );
}

/** Each section's heading and its rows: link target, and text per line. */
function sections() {
  return screen.getAllByRole("region").map((section) => ({
    heading: within(section).getByRole("heading").textContent,
    rows: within(section)
      .getAllByRole("link")
      .map((link) => ({
        href: link.getAttribute("href"),
        image: link.querySelector("img")?.getAttribute("src"),
        lines: [...link.querySelectorAll(":scope > div > p")].map(
          (line) => line.textContent,
        ),
      })),
  }));
}

describe("Wiki entity list", () => {
  beforeEach(() => {
    vi.mocked(wikiGet).mockReset();
    vi.mocked(wikiGet).mockImplementation(async (path: string) => {
      if (path === "/worlds/star-wars") return world;
      throw new Error(`unexpected shared request ${path}`);
    });
    vi.mocked(wikiGetForVisitor).mockReset();
    vi.mocked(wikiGetForVisitor).mockImplementation(async (path: string) => {
      if (path.startsWith("/worlds/star-wars/entities?")) return entities;
      throw new Error(`unexpected visitor request ${path}`);
    });
  });

  it("lists other names after the main name and as entries of their own under their initial", async () => {
    await renderList();

    expect(sections()).toEqual([
      {
        heading: "A",
        rows: [
          {
            href: "/worlds/star-wars/entities/anakin-skywalker",
            image: "https://example.com/anakin-skywalker.png",
            lines: ["Anakin Skywalkeraka Darth Vader"],
          },
        ],
      },
      {
        heading: "D",
        rows: [
          {
            href: "/worlds/star-wars/entities/emperor-palpatine",
            image: "https://example.com/emperor-palpatine.png",
            lines: ["Darth Sidious", "See Emperor Palpatine"],
          },
          {
            href: "/worlds/star-wars/entities/anakin-skywalker",
            image: "https://example.com/anakin-skywalker.png",
            lines: ["Darth Vader", "See Anakin Skywalker"],
          },
        ],
      },
      {
        heading: "E",
        rows: [
          {
            href: "/worlds/star-wars/entities/emperor-palpatine",
            image: "https://example.com/emperor-palpatine.png",
            lines: ["Emperor Palpatineaka Darth Sidious, The Senator"],
          },
        ],
      },
      {
        heading: "L",
        rows: [
          {
            href: "/worlds/star-wars/entities/leia-organa",
            image: "https://example.com/leia-organa.png",
            lines: ["Leia Organa"],
          },
        ],
      },
      {
        heading: "T",
        rows: [
          {
            href: "/worlds/star-wars/entities/emperor-palpatine",
            image: "https://example.com/emperor-palpatine.png",
            lines: ["The Senator", "See Emperor Palpatine"],
          },
        ],
      },
    ]);
  });

  it("counts each entity once", async () => {
    await renderList();

    expect(screen.getByText("3 entries.")).toBeInTheDocument();
  });

  it("lists only entities, each once, when sorted by most recent change", async () => {
    await renderList({ sort: "updated" });

    expect(sections()).toEqual([
      {
        heading: "Recently updated",
        rows: [
          {
            href: "/worlds/star-wars/entities/emperor-palpatine",
            image: "https://example.com/emperor-palpatine.png",
            lines: ["Emperor Palpatineaka Darth Sidious, The Senator"],
          },
          {
            href: "/worlds/star-wars/entities/anakin-skywalker",
            image: "https://example.com/anakin-skywalker.png",
            lines: ["Anakin Skywalkeraka Darth Vader"],
          },
          {
            href: "/worlds/star-wars/entities/leia-organa",
            image: "https://example.com/leia-organa.png",
            lines: ["Leia Organa"],
          },
        ],
      },
    ]);
  });
});
