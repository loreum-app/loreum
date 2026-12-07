import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type {
  RelationshipCore,
  WikiEntityRef,
  WikiOverview,
  WikiRelationship,
} from "@loreum/types";
import { wikiGet } from "@/lib/wiki-api";
import { SearchIndexProvider } from "@/components/wiki/search-index";
import RelationshipsPage from "./page";

vi.mock("@/lib/wiki-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/wiki-api")>()),
  wikiGet: vi.fn(),
}));

function ref(id: string, name: string): WikiEntityRef {
  return {
    id,
    name,
    slug: id,
    type: "CHARACTER",
    summary: null,
    imageUrl: null,
    imageCrop: null,
  };
}

const anakin = ref("anakin-skywalker", "Anakin Skywalker");
const luke = ref("luke-skywalker", "Luke Skywalker");
const leia = ref("leia-organa", "Leia Organa");
const han = ref("han-solo", "Han Solo");
const obiWan = ref("obi-wan-kenobi", "Obi-Wan Kenobi");

function relationship(
  fields: Partial<RelationshipCore> &
    Pick<RelationshipCore, "id" | "label"> &
    Pick<WikiRelationship, "sourceEntity" | "targetEntity">,
): WikiRelationship {
  return {
    kind: "general",
    targetLabel: null,
    bidirectional: false,
    description: null,
    start: null,
    end: null,
    period: { start: null, end: null },
    sourceAge: null,
    targetAge: null,
    ...fields,
  };
}

const relationships = [
  relationship({
    id: "luke",
    label: "Father of",
    targetLabel: "Son of",
    sourceEntity: anakin,
    targetEntity: luke,
    start: {
      eventId: null,
      eventName: null,
      eventDate: null,
      date: "19 BBY",
      dateValue: -19,
      needsEvent: false,
    },
    period: { start: -19, end: null },
  }),
  relationship({
    id: "marriage",
    label: "Married to",
    targetLabel: "Married to",
    bidirectional: true,
    sourceEntity: han,
    targetEntity: leia,
  }),
  relationship({
    id: "leia",
    label: "Father of",
    sourceEntity: anakin,
    targetEntity: leia,
  }),
  relationship({
    id: "mentor",
    label: "Mentor of",
    sourceEntity: obiWan,
    targetEntity: anakin,
  }),
];

describe("Wiki relationships list", () => {
  it("groups relationships by the source label and shows both labels and the period on each row", async () => {
    vi.mocked(wikiGet).mockImplementation(async (path: string) => {
      if (path === "/worlds/star-wars") {
        return { name: "Star Wars", slug: "star-wars" } as WikiOverview;
      }
      if (path === "/worlds/star-wars/relationships") return relationships;
      throw new Error(`unexpected request ${path}`);
    });

    render(
      <SearchIndexProvider worldSlug="star-wars">
        {await RelationshipsPage({
          params: Promise.resolve({ slug: "star-wars" }),
        })}
      </SearchIndexProvider>,
    );

    expect(
      screen.getAllByRole("region").map((section) => ({
        heading: within(section).getByRole("heading").textContent,
        rows: within(section)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      })),
    ).toEqual([
      {
        heading: "Father of",
        rows: [
          "Anakin Skywalker Father of / Son of Luke Skywalker, from 19 BBY",
          "Anakin Skywalker Father of Leia Organa",
        ],
      },
      {
        heading: "Married to",
        rows: ["Han Solo Married to Leia Organa"],
      },
      {
        heading: "Mentor of",
        rows: ["Obi-Wan Kenobi Mentor of Anakin Skywalker"],
      },
    ]);
  });
});
