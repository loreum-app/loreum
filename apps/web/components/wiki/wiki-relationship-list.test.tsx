import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type {
  RelationshipCore,
  WikiEntityRef,
  WikiRelationship,
} from "@loreum/types";
import { SearchIndexProvider } from "./search-index";
import { WikiRelationshipList } from "./wiki-relationship-list";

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
    secret: false,
    kind: "general",
    meaning: null,
    targetLabel: null,
    bidirectional: false,
    family: null,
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
      eventDateWritten: null,
      date: "19 BBY",
      dateValue: -19,
      dateWritten: null,
      needsEvent: false,
    },
    period: { start: -19, end: null },
  }),
  relationship({
    id: "marriage",
    label: "Married to",
    targetLabel: "Married to",
    bidirectional: true,
    family: null,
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

describe("WikiRelationshipList", () => {
  it("groups relationships by the source label and shows both labels and the period on each row", () => {
    render(
      <SearchIndexProvider worldSlug="star-wars">
        <WikiRelationshipList relationships={relationships} />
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

  it("says so when the world has no relationships", () => {
    render(
      <SearchIndexProvider worldSlug="star-wars">
        <WikiRelationshipList relationships={[]} />
      </SearchIndexProvider>,
    );

    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.getByText("No relationships yet.")).toBeInTheDocument();
  });
});
