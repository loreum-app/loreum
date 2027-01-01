import { describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { permanentRedirect, redirect } from "next/navigation";
import type {
  RelationshipBound,
  RelationshipCore,
  WikiEntityArticle,
  WikiEntityRef,
  WikiOverview,
} from "@loreum/types";
import { api } from "@/lib/api";
import { hundredDays } from "@/lib/calendar-test-fixtures";
import { wikiGet } from "@/lib/wiki-api";
import { SearchIndexProvider } from "@/components/wiki/search-index";
import EntityArticlePage from "./page";

// Comments are a client island for signed-in members; these tests are
// about the article itself.
vi.mock("@/components/comments/wiki-comments", () => ({
  WikiComments: () => null,
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("not found");
  }),
  // A temporary redirect: undoing a rename can swap which entity a slug
  // leads to, and browsers keep permanent redirects.
  redirect: vi.fn((url: string) => {
    throw new Error(`redirected to ${url}`);
  }),
  permanentRedirect: vi.fn((url: string) => {
    throw new Error(`permanently redirected to ${url}`);
  }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

vi.mock("@/lib/wiki-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/wiki-api")>()),
  wikiGet: vi.fn(),
}));

describe("Wiki entity article", () => {
  it("charts relationships along the months of the world's own calendar", async () => {
    await renderArticle(
      article(leia, {
        sourceRelationships: [
          {
            ...relationship({
              id: "membership",
              label: "Member of",
              start: dateBound("4 ABY", 4),
              end: dateBound("Frostfall 4 ABY", 4.7),
              period: { start: 4, end: 4.7 },
            }),
            targetEntity: alliance,
          },
        ],
      }),
      {
        ...starWars,
        calendar: { ...starWars.calendar, timelineCalendar: hundredDays },
      },
    );

    expect(
      [...document.querySelectorAll("[data-axis-tick]")].map(
        (tick) => tick.textContent,
      ),
    ).toEqual(["Thaw 4 ABY", "Highsun 4 ABY", "Starday 4 ABY"]);
    cleanup();
  });

  it("redirects another address of an entity to its current one temporarily, since the address can lead elsewhere later", async () => {
    // The API answers for an old slug with the entity, which has a new slug.
    vi.mocked(wikiGet).mockImplementation(async (path: string) => {
      if (path === "/worlds/star-wars") return { name: "Star Wars", types: [] };
      if (path === "/worlds/star-wars/entities/darth-vader") {
        return { name: "Anakin Skywalker", slug: "anakin-skywalker" };
      }
      throw new Error(`unexpected request ${path}`);
    });

    await expect(
      EntityArticlePage({
        params: Promise.resolve({
          slug: "star-wars",
          entitySlug: "darth-vader",
        }),
      }),
    ).rejects.toThrow(
      /^redirected to \/worlds\/star-wars\/entities\/anakin-skywalker$/,
    );
    expect(redirect).toHaveBeenCalledTimes(1);
    expect(permanentRedirect).not.toHaveBeenCalled();
  });

  it("percent-encodes a slug in another script when it redirects", async () => {
    vi.mocked(redirect).mockClear();
    vi.mocked(wikiGet).mockImplementation(async (path: string) => {
      if (path === "/worlds/star-wars") return { name: "Star Wars", types: [] };
      if (path === "/worlds/star-wars/entities/fortuna") {
        return { name: "Фортуна", slug: "фортуна" };
      }
      throw new Error(`unexpected request ${path}`);
    });

    await expect(
      EntityArticlePage({
        params: Promise.resolve({ slug: "star-wars", entitySlug: "fortuna" }),
      }),
    ).rejects.toThrow(
      "redirected to /worlds/star-wars/entities/%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0",
    );
  });
});

const starWars = {
  name: "Star Wars",
  slug: "star-wars",
  types: [],
  calendar: {
    mode: "custom",
    prefix: null,
    suffix: " ABY",
    beforeZeroPrefix: null,
    beforeZeroSuffix: " BBY",
    zeroSide: "before",
    start: null,
    end: null,
  },
} as unknown as WikiOverview;

function ref(
  id: string,
  name: string,
  type: WikiEntityRef["type"] = "CHARACTER",
): WikiEntityRef {
  return {
    id,
    name,
    slug: id,
    type,
    summary: null,
    imageUrl: null,
    imageCrop: null,
  };
}

const leia = ref("leia-organa", "Leia Organa");
const anakin = ref("anakin-skywalker", "Anakin Skywalker");
const bail = ref("bail-organa", "Bail Organa");
const han = ref("han-solo", "Han Solo");
const luke = ref("luke-skywalker", "Luke Skywalker");
const alliance = ref("rebel-alliance", "Rebel Alliance", "ORGANIZATION");

function dateBound(date: string, dateValue: number): RelationshipBound {
  return {
    eventId: null,
    eventName: null,
    eventDate: null,
    eventDateWritten: null,
    date,
    dateValue,
    dateWritten: null,
    needsEvent: false,
  };
}

function relationship(
  fields: Partial<RelationshipCore> & Pick<RelationshipCore, "id" | "label">,
): RelationshipCore {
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

function article(
  entity: WikiEntityRef,
  fields: Partial<WikiEntityArticle>,
): WikiEntityArticle {
  return {
    ...entity,
    updatedAt: "2026-12-01T00:00:00.000Z",
    kind: null,
    asOf: null,
    entityTags: [],
    names: [],
    statuses: [],
    description: null,
    backstory: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    fieldSchema: [],
    fieldEntities: [],
    calculated: {},
    gallery: [],
    character: null,
    location: null,
    organization: null,
    item: null,
    sourceRelationships: [],
    targetRelationships: [],
    timelineEventEntities: [],
    loreArticleEntities: [],
    sceneCharacters: [],
    locationScenes: [],
    plotPointEntities: [],
    speciesCharacters: null,
    ...fields,
  };
}

function leiaArticle(pronouns: string | null): WikiEntityArticle {
  return article(leia, {
    character: {
      species: null,
      age: null,
      gender: "Female",
      pronouns,
      role: null,
      customFields: {},
    },
    sourceRelationships: [
      {
        ...relationship({
          id: "marriage",
          label: "Married to",
          targetLabel: "Married to",
          start: dateBound("4 ABY", 4),
          period: { start: 4, end: null },
          sourceAge: {
            kind: "character",
            years: 23,
            ended: false,
            endDate: null,
          },
        }),
        targetEntity: han,
      },
      {
        ...relationship({
          id: "membership",
          kind: "membership",
          label: "Member of",
          targetLabel: "Has member",
          start: dateBound("0 BBY", 0),
          end: dateBound("4 ABY", 4),
          period: { start: 0, end: 4 },
          sourceAge: {
            kind: "character",
            years: 19,
            ended: false,
            endDate: null,
          },
        }),
        targetEntity: alliance,
      },
    ],
    targetRelationships: [
      {
        ...relationship({
          id: "adoption",
          label: "Father of",
          targetLabel: "Daughter of",
        }),
        sourceEntity: bail,
      },
      {
        ...relationship({ id: "fatherhood", label: "Father of" }),
        sourceEntity: anakin,
      },
    ],
  });
}

const allianceArticle = article(alliance, {
  organization: {
    ideology: null,
    territory: null,
    customFields: {},
    parentOrg: null,
    childOrgs: [],
  },
  targetRelationships: [
    {
      ...relationship({
        id: "leia-membership",
        kind: "membership",
        label: "Member of",
        targetLabel: "Has member",
        start: dateBound("0 BBY", 0),
        end: dateBound("4 ABY", 4),
        period: { start: 0, end: 4 },
      }),
      sourceEntity: leia,
    },
    {
      ...relationship({
        id: "luke-membership",
        kind: "membership",
        label: "Member of",
        targetLabel: "Has member",
        start: dateBound("0 BBY", 0),
        period: { start: 0, end: null },
      }),
      sourceEntity: luke,
    },
  ],
});

async function renderArticle(entity: WikiEntityArticle, world = starWars) {
  vi.mocked(wikiGet).mockImplementation(async (path: string) => {
    if (path === "/worlds/star-wars") return world;
    if (path === `/worlds/star-wars/entities/${entity.slug}`) return entity;
    throw new Error(`unexpected request ${path}`);
  });
  render(
    <SearchIndexProvider worldSlug="star-wars">
      {await EntityArticlePage({
        params: Promise.resolve({ slug: "star-wars", entitySlug: entity.slug }),
      })}
    </SearchIndexProvider>,
  );
}

/** Each list of the Relationships section, with the heading above it, if any. */
function relationshipLists() {
  const section = screen.getByRole("region", { name: "Relationships" });
  return within(section)
    .getAllByRole("list")
    .map((list) => ({
      heading:
        list.previousElementSibling?.tagName === "H3"
          ? list.previousElementSibling.textContent
          : null,
      items: within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    }));
}

/** The text of each item of a section's lists, and the "Former" marks. */
function sectionItems(title: string) {
  const section = screen.getByRole("region", { name: title });
  return within(section)
    .getAllByRole("listitem")
    .map((item) => item.textContent);
}

/** The infobox as "label: value" lines. */
function infoboxRows() {
  const infobox = screen.getByRole("complementary");
  return [...infobox.querySelectorAll("dl > div")].map(
    (row) =>
      `${row.querySelector("dt")?.textContent}: ${row.querySelector("dd")?.textContent}`,
  );
}

describe("Wiki entity article relationships", () => {
  it("reads each relationship from this entry's side, with the ones without a period under Throughout the story and one with only the other entity's label under Other connections", async () => {
    await renderArticle(leiaArticle("she/her"));

    expect(relationshipLists()).toEqual([
      { heading: null, items: ["Married to Han Solo, from 4 ABY, age 23"] },
      { heading: "Throughout the story", items: ["Daughter of Bail Organa"] },
      {
        heading: "Other connections",
        items: ["Anakin Skywalker → Father of → Leia Organa"],
      },
    ]);
  });

  it("lists relationships without a heading when none of them, and no membership, has a period", async () => {
    const leia = leiaArticle("she/her");
    await renderArticle({
      ...leia,
      sourceRelationships: [],
    });

    expect(relationshipLists()).toEqual([
      { heading: null, items: ["Daughter of Bail Organa"] },
      {
        heading: "Other connections",
        items: ["Anakin Skywalker → Father of → Leia Organa"],
      },
    ]);
  });

  it("keeps the Throughout the story heading when only a membership has a period", async () => {
    const leia = leiaArticle("she/her");
    await renderArticle({
      ...leia,
      sourceRelationships: leia.sourceRelationships.filter(
        (relationship) => relationship.kind === "membership",
      ),
    });

    expect(relationshipLists()).toEqual([
      { heading: "Throughout the story", items: ["Daughter of Bail Organa"] },
      {
        heading: "Other connections",
        items: ["Anakin Skywalker → Father of → Leia Organa"],
      },
    ]);
  });

  it("charts the relationships with a period below the list, labeled from this entry's side", async () => {
    await renderArticle(leiaArticle("she/her"));

    const chart = screen.getByRole("group", {
      name: "Relationships over time",
    });
    expect(
      within(chart)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Member of Rebel Alliance", "Married to Han Solo"]);
  });

  it("lists a character's memberships with their periods", async () => {
    await renderArticle(leiaArticle("she/her"));

    expect(sectionItems("Memberships")).toEqual([
      "Member of Rebel Alliance, from 0 BBY to 4 ABY, age 19",
    ]);
  });

  it("marks a membership with an end as former on the organization's member list", async () => {
    await renderArticle(allianceArticle);

    expect(sectionItems("Members")).toEqual([
      "Has member Leia Organa, from 0 BBY to 4 ABY Former",
      "Has member Luke Skywalker, from 0 BBY",
    ]);
  });

  it("shows gender and pronouns in the infobox", async () => {
    await renderArticle(leiaArticle("she/her"));

    expect(infoboxRows()).toEqual(["Gender: Female", "Pronouns: she/her"]);
  });

  it("shows no pronouns row while the world doesn't use pronouns", async () => {
    await renderArticle(leiaArticle(null));

    expect(infoboxRows()).toEqual(["Gender: Female"]);
  });
});

describe("Wiki entity article infobox", () => {
  const fighter = article(luke, {
    kind: "Player character",
    fieldSchema: [
      {
        key: "initiative_bonus",
        label: "Initiative bonus",
        type: "number",
        format: "signed",
      },
      { key: "features", label: "Features and traits", type: "textarea" },
    ],
    character: {
      species: null,
      age: null,
      gender: null,
      pronouns: null,
      role: null,
      customFields: {
        initiative_bonus: 2,
        features: "Second Wind.\nAction Surge.",
      },
    },
  });

  it("shows a signed number with its sign and long text under its label with its line breaks", async () => {
    await renderArticle(fighter);

    expect(infoboxRows()).toEqual([
      "Initiative bonus: +2",
      "Features and traits: Second Wind.\nAction Surge.",
    ]);
    const features = screen.getByText(/Second Wind/);
    expect(features.className).toContain("whitespace-pre-line");
  });

  it("names a linked species once, and a written one where there is no link", async () => {
    const tidefolk = ref("tidefolk", "Tidefolk", "ITEM");
    const withSpecies = (customFields: Record<string, unknown>) =>
      article(luke, {
        fieldSchema: [{ key: "species", label: "Species", type: "entity_ref" }],
        fieldEntities: [tidefolk],
        character: {
          species: "Tidefolk",
          age: null,
          gender: null,
          pronouns: null,
          role: null,
          customFields,
        },
      });

    await renderArticle(withSpecies({ species: "tidefolk" }));
    expect(infoboxRows()).toEqual(["Species: Tidefolk"]);
    cleanup();
    await renderArticle(withSpecies({}));
    expect(infoboxRows()).toEqual(["Species: Tidefolk"]);
  });

  it("shows no infobox for an entry with nothing to show beyond its name", async () => {
    await renderArticle(article(han, {}));

    expect(screen.queryByRole("complementary")).toBeNull();
    expect(
      screen.getByText("There's nothing more about Han Solo in this wiki yet."),
    ).toBeTruthy();
  });

  it("shows an infobox for an entry whose only detail is its image", async () => {
    await renderArticle(
      article({ ...han, imageUrl: "https://images.example/han.webp" }, {}),
    );

    expect(
      screen.getByRole("complementary", { name: "Han Solo at a glance" }),
    ).toBeTruthy();
  });

  it("names the type and kind once, under the title", async () => {
    await renderArticle(fighter);

    const labels = screen.getAllByText("Character · Player character");
    expect(labels).toHaveLength(1);
    expect(screen.getByRole("complementary")).not.toContainElement(labels[0]!);
  });
});

describe("Wiki entity article sheet", () => {
  function hero(customFields: Record<string, unknown>) {
    return article(luke, {
      fieldSchema: [
        { key: "class", label: "Class", type: "text" },
        {
          key: "strength",
          label: "Strength",
          type: "number",
          display: "box",
          boxNote: "strength_modifier",
          section: "Ability scores",
          placement: "sheet",
        },
        {
          key: "strength_modifier",
          label: "Strength modifier",
          type: "calculated",
          formula: "floor((strength - 10) / 2)",
          format: "signed",
          section: "Ability scores",
          placement: "sheet",
        },
        {
          key: "armor_class",
          label: "Armor class",
          type: "number",
          section: "Combat",
          placement: "sheet",
        },
        {
          key: "speed",
          label: "Speed",
          type: "number",
          unit: "ft",
          section: "Combat",
          placement: "sheet",
        },
      ],
      character: {
        species: null,
        age: null,
        gender: null,
        pronouns: null,
        role: null,
        customFields,
      },
      calculated:
        typeof customFields.strength === "number"
          ? {
              strength_modifier: {
                value: Math.floor((customFields.strength - 10) / 2),
                display: "+3",
              },
            }
          : { strength_modifier: { value: null, display: "" } },
    });
  }

  it("shows the filled sheet fields in the article column and leaves them out of the infobox", async () => {
    await renderArticle(
      hero({ class: "Fighter", strength: 16, armor_class: 17 }),
    );

    const sheet = screen.getByRole("region", { name: "Character sheet" });
    expect(
      [...sheet.querySelectorAll("dl > div")].map((item) =>
        [...item.querySelectorAll("dt, dd")].map((part) => part.textContent),
      ),
    ).toEqual([
      ["Strength", "16", "+3"],
      ["Armor class", "17"],
    ]);
    expect(within(sheet).queryByText("Speed")).toBeNull();
    expect(infoboxRows()).toEqual(["Class: Fighter"]);
  });

  it("shows no sheet when none of its fields is filled in", async () => {
    await renderArticle(hero({ class: "Fighter" }));

    expect(
      screen.queryByRole("region", { name: "Character sheet" }),
    ).toBeNull();
    expect(screen.queryByText("Strength")).toBeNull();
    expect(infoboxRows()).toEqual(["Class: Fighter"]);
  });
});

describe("The article of a species", () => {
  const show = async (fields: Partial<WikiEntityArticle>) => {
    const droid = ref("droid", "Droid", "ITEM");
    vi.mocked(wikiGet).mockImplementation(async (path: string) =>
      path === "/worlds/star-wars" ? starWars : article(droid, fields),
    );
    render(
      <SearchIndexProvider worldSlug="star-wars">
        {await EntityArticlePage({
          params: Promise.resolve({ slug: "star-wars", entitySlug: "droid" }),
        })}
      </SearchIndexProvider>,
    );
  };
  const listed = () =>
    screen.getAllByRole("link", { name: /-/ }).map((link) => link.textContent);

  it("lists the species' characters, and the rest on request", async () => {
    vi.mocked(api).mockResolvedValue({
      total: 3,
      characters: [ref("ig-88", "IG-88")],
    });
    await show({
      speciesCharacters: {
        total: 3,
        characters: [ref("bb-8", "BB-8"), ref("c-3po", "C-3PO")],
      },
    });

    expect(listed()).toEqual(["BB-8", "C-3PO"]);
    expect(screen.queryByText(/There's nothing more/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("link", { name: "IG-88" })).toHaveAttribute(
      "href",
      "/worlds/star-wars/entities/ig-88",
    );
    expect(listed()).toEqual(["BB-8", "C-3PO", "IG-88"]);
    expect(vi.mocked(api).mock.calls).toEqual([
      ["/worlds/star-wars/entities/droid/species-characters?offset=2"],
    ]);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("has no list for a record that is no character's species", async () => {
    await show({});
    expect(screen.queryByRole("heading", { name: "Characters" })).toBeNull();
  });
});
