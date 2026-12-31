import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Entity,
  ItemTypeWithCount,
  Relationship,
  RelationshipMeaning,
  TreeLayout,
} from "@loreum/types";
import type { ChartCanvasProps } from "@/components/relationships/chart/chart-canvas";
import type { CreateEntityDialog } from "@/components/dialogs/create-entity-dialog";
import { api, apiWithHistoryEntry } from "@/lib/api";
import { BuiltInTypeColorsValueProvider } from "@/lib/built-in-type-colors-context";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { WorldProvider } from "@/components/quests/test-world";
import { tellChanged } from "@/lib/testing/live-connection";
import RelationshipChartPage from "./page";

const address = vi.hoisted(() => ({ query: "", mobile: false }));
const replace = vi.hoisted(() => vi.fn());
const world = vi.hoisted(() => ({ readOnly: false }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "reach" }),
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams(address.query),
  usePathname: () => "/projects/reach/relationships/chart",
}));
vi.mock(
  "@/lib/live/live-connection",
  () => import("@/lib/testing/live-connection"),
);
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => address.mobile }));
vi.mock("@/lib/project-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-context")>()),
  useWorldReadOnly: () => world.readOnly,
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const api = vi.fn();
  return {
    ...(await importOriginal<typeof import("@/lib/api")>()),
    api,
    send: api,
    apiWithHistoryEntry: vi.fn(),
  };
});

// jsdom has no layout, so the flowchart is a stand-in that draws one line.
vi.mock("@/components/relationships/chart/chart-canvas", () => ({
  default: ({
    chart,
    direction,
    places,
    readOnly,
    onDirectionChange,
    onMoveCards,
    canTidy,
    onTidyUp,
    onAddLine,
    onAddCard,
    onChoosePicture,
  }: ChartCanvasProps) => (
    <>
      <button
        type="button"
        onClick={() =>
          onAddLine({
            meaning: "needs",
            source: chart.cards[0]!,
            target: chart.cards[1]!,
          })
        }
      >
        Draw between {chart.cards.map((card) => card.entity.name).join(" and ")}
      </button>
      <button
        type="button"
        onClick={() =>
          onAddCard({ card: chart.cards[0]!, newIs: "needing", x: 310, y: -45 })
        }
      >
        Drag to empty space
      </button>
      <button
        type="button"
        onClick={() =>
          onAddCard({ card: chart.cards[0]!, newIs: "needed", x: 310, y: -45 })
        }
      >
        Drag to empty space from the start
      </button>
      <button
        type="button"
        onClick={() =>
          onDirectionChange(direction === "down" ? "across" : "down")
        }
      >
        Reads {direction}
      </button>
      <ul aria-label="Places">
        {chart.cards.map(({ entity }) => {
          const { x, y } = places.get(entity.id)!;
          return (
            <li key={entity.id}>
              {entity.name} {x},{y}
            </li>
          );
        })}
      </ul>
      {readOnly && <p>Read only</p>}
      <button
        type="button"
        onClick={() =>
          onMoveCards([{ entityId: chart.cards[0]!.entity.id, x: 900, y: 70 }])
        }
      >
        Move the first card
      </button>
      <button type="button" disabled={!canTidy} onClick={onTidyUp}>
        Tidy up
      </button>
      <button
        type="button"
        onClick={() =>
          onChoosePicture({ entity: chart.cards[0]!.entity, choosing: "icon" })
        }
      >
        Choose icon
      </button>
      <button
        type="button"
        onClick={() =>
          onChoosePicture({ entity: chart.cards[0]!.entity, choosing: "image" })
        }
      >
        Choose image
      </button>
    </>
  ),
}));
vi.mock("@/components/dialogs/create-entity-dialog", () => ({
  CreateEntityDialog: ({
    open,
    defaultType,
    itemTypeId,
    initialFields,
    description,
    create,
    onCreated,
    onOpenChange,
  }: ComponentProps<typeof CreateEntityDialog>) =>
    open && (
      <div role="dialog">
        <p>{description}</p>
        <button
          type="button"
          onClick={() =>
            void create!({
              type: defaultType!,
              name: "Inferno",
              ...(itemTypeId && {
                item: {
                  itemTypeId,
                  ...(initialFields && { fields: initialFields }),
                },
              }),
            }).then(onCreated)
          }
        >
          Create Inferno
        </button>
        <button type="button" onClick={() => onOpenChange(false)}>
          Cancel
        </button>
      </div>
    ),
}));
vi.mock("@/components/dialogs/create-relationship-dialog", () => ({
  CreateRelationshipDialog: () => null,
}));
vi.mock("@/components/edit-relationship-dialog", () => ({
  EditRelationshipDialog: ({
    relationship,
  }: {
    relationship: Relationship | null;
  }) => relationship && <p>Editing {relationship.id}</p>,
}));

const SPELLS = {
  id: "t1",
  name: "Spells",
  slug: "spells",
  fieldSchema: [],
} as unknown as ItemTypeWithCount;
const TECHNOLOGIES = {
  ...SPELLS,
  id: "t2",
  name: "Inventions",
  slug: "inventions",
  readyMade: "technology",
} as ItemTypeWithCount;

const spell = (name: string) =>
  ({
    id: name.toLowerCase(),
    name,
    slug: name.toLowerCase(),
    type: "ITEM",
    secret: false,
    imageUrl: name === "Ember" ? "https://example.com/ember.png" : null,
    imageCrop: null,
    item: {
      fields: {},
      itemType: { id: "t1", name: "Spells", slug: "spells" },
    },
  }) as unknown as Entity;

const line = (source: string, meaning: RelationshipMeaning, target: string) =>
  ({
    id: `${source}-${target}`,
    meaning,
    sourceEntityId: source.toLowerCase(),
    targetEntityId: target.toLowerCase(),
    sourceEntity: { name: source },
    targetEntity: { name: target },
  }) as Relationship;

let relationships: Relationship[];
/** The layouts the server has, by what follows "/tree" in the address. */
let layouts: Record<string, TreeLayout>;

const NO_LAYOUT: TreeLayout = {
  direction: null,
  places: [],
};
/** A place in a tree that reads from top to bottom. */
const at = (entityId: string, side: number, forward: number) => ({
  entityId,
  forward,
  side,
});

/** Answers a page's requests; `records` and `lines` are read each time. */
const answers =
  (records: () => Entity[], lines: () => Relationship[]) =>
  async (path: string): Promise<unknown> => {
    if (path.endsWith("/entities")) return records();
    const [, query] = /\/relationships\/tree(.*)$/.exec(path) ?? [];
    if (query !== undefined) return layouts[query] ?? NO_LAYOUT;
    return path.endsWith("/undo") ? {} : lines();
  };

const shownPlaces = async () =>
  within(await screen.findByRole("list", { name: "Places" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);

beforeEach(() => {
  address.query = "";
  address.mobile = false;
  world.readOnly = false;
  layouts = {};
  vi.mocked(apiWithHistoryEntry).mockReset();
  relationships = [];
  vi.mocked(api).mockImplementation(
    answers(
      () => ["Ember", "Blaze", "Spark"].map(spell),
      () => relationships,
    ),
  );
});

function open(types = [SPELLS, TECHNOLOGIES]) {
  const nothing = () => undefined;
  return render(
    <WorldProvider liveUpdates>
      <CustomTypesValueProvider
        value={{
          types,
          error: null,
          reload: nothing,
          upsert: nothing,
          remove: nothing,
        }}
      >
        <BuiltInTypeColorsValueProvider
          value={{
            colors: { CHARACTER: null, LOCATION: null, ORGANIZATION: null },
            error: null,
            setColor: nothing,
          }}
        >
          <RelationshipChartPage />
        </BuiltInTypeColorsValueProvider>
      </CustomTypesValueProvider>
    </WorldProvider>,
  );
}

describe("the skill tree page", () => {
  it.each([
    ["", "Skill and tech trees", "Reads down"],
    ["type=spells", "Skill tree", "Reads down"],
    ["type=inventions", "Tech tree", "Reads across"],
  ])("with ?%s is called %s", async (query, title, reads) => {
    address.query = query;
    vi.mocked(api).mockImplementation(
      answers(
        () => [
          ...["Ember", "Blaze"].map(spell),
          {
            ...spell("Forge"),
            item: { itemType: TECHNOLOGIES },
          } as unknown as Entity,
        ],
        () => [line("Blaze", "needs", "Ember")],
      ),
    );
    open();
    expect(
      await screen.findByRole("heading", { level: 1, name: title }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: reads })).toBeVisible();
  });

  it("saves the direction for everyone and offers to undo it", async () => {
    address.query = "type=spells";
    const chosen = { ...NO_LAYOUT, direction: "across" as const };
    vi.mocked(apiWithHistoryEntry).mockImplementation(async () => {
      layouts["?type=spells"] = chosen;
      return { data: chosen, historyEntryId: "entry-3" };
    });
    const { unmount } = open();
    fireEvent.click(await screen.findByRole("button", { name: "Reads down" }));
    expect(screen.getByRole("button", { name: "Reads across" })).toBeVisible();
    expect(await screen.findByRole("status")).toHaveTextContent(
      "The tree now reads left to right.",
    );
    const [path, options] = vi.mocked(apiWithHistoryEntry).mock.calls[0]!;
    expect([
      path,
      options!.method,
      JSON.parse(options!.body as string),
    ]).toEqual([
      "/projects/reach/relationships/tree/direction",
      "PUT",
      { type: "spells", link: null, direction: "across" },
    ]);
    unmount();

    // Everyone else gets it from the server, and it can be undone.
    open();
    expect(
      await screen.findByRole("button", { name: "Reads across" }),
    ).toBeVisible();
  });

  it("saves a moved card with the places the others are shown at", async () => {
    address.query = "type=spells";
    relationships = [line("Blaze", "needs", "Ember")];
    const saved: TreeLayout = {
      ...NO_LAYOUT,
      places: [at("blaze", 900, 70)],
    };
    vi.mocked(apiWithHistoryEntry).mockImplementation(
      async (_path, options) => {
        const { moved, others } = JSON.parse(options!.body as string);
        saved.places = [...moved, ...others];
        layouts["?type=spells"] = saved;
        return { data: saved, historyEntryId: "entry-4" };
      },
    );
    open();
    const [, ember, spark] = await shownPlaces();
    fireEvent.click(
      screen.getByRole("button", { name: "Move the first card" }),
    );

    expect(await shownPlaces()).toEqual(["Blaze 900,70", ember, spark]);
    expect(await screen.findByRole("status")).toHaveTextContent("Moved Blaze.");
    expect(screen.getByRole("button", { name: "Undo" })).toBeVisible();
    const [path, options] = vi.mocked(apiWithHistoryEntry).mock.calls[0]!;
    const body = JSON.parse(options!.body as string);
    expect([path, options!.method, body.moved]).toEqual([
      "/projects/reach/relationships/tree/places",
      "PUT",
      [at("blaze", 900, 70)],
    ]);
    expect(
      body.others.map((place: { entityId: string }) => place.entityId),
    ).toEqual(expect.arrayContaining(["ember", "spark"]));
  });

  it("puts a card back when its move isn't saved", async () => {
    address.query = "type=spells";
    vi.mocked(apiWithHistoryEntry).mockRejectedValue(new Error("offline"));
    open();
    const before = await shownPlaces();
    fireEvent.click(
      screen.getByRole("button", { name: "Move the first card" }),
    );
    expect(await screen.findByRole("alert")).toBeVisible();
    await vi.waitFor(async () => expect(await shownPlaces()).toEqual(before));
  });

  it("tidies up an arranged tree as one change, and says so when it is tidy", async () => {
    address.query = "type=spells";
    relationships = [
      line("Blaze", "needs", "Ember"),
      line("Spark", "needs", "Blaze"),
    ];
    const { unmount } = open();
    // Nobody arranged it yet.
    await shownPlaces();
    expect(screen.getByRole("button", { name: "Tidy up" })).toBeDisabled();
    unmount();

    // Spark is beside Blaze, and stays there.
    const arranged = [
      at("ember", 0, 0),
      at("blaze", 20, 250),
      at("spark", 270, 230),
    ];
    const tidy = [
      at("ember", 0, 0),
      at("blaze", 0, 228),
      at("spark", 228, 228),
    ];
    layouts["?type=spells"] = { direction: "up", places: arranged };
    vi.mocked(apiWithHistoryEntry).mockResolvedValue({
      data: { direction: "up", places: tidy },
      historyEntryId: "entry-5",
    });
    open();
    expect(await shownPlaces()).toEqual([
      "Blaze 20,-250",
      "Ember 0,0",
      "Spark 270,-230",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
    expect(await shownPlaces()).toEqual([
      "Blaze 0,-228",
      "Ember 0,0",
      "Spark 228,-228",
    ]);
    expect(await screen.findByRole("status")).toHaveTextContent("Tidied up.");
    fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
    expect(screen.getByRole("status")).toHaveTextContent("The tree is tidy.");
    expect(
      vi
        .mocked(apiWithHistoryEntry)
        .mock.calls.map(([path, options]) => [
          path,
          options!.method,
          JSON.parse(options!.body as string),
        ]),
    ).toEqual([
      [
        "/projects/reach/relationships/tree/places",
        "PUT",
        {
          type: "spells",
          link: null,
          moved: [at("blaze", 0, 228), at("spark", 228, 228)],
          others: [at("ember", 0, 0)],
          seen: arranged,
        },
      ],
    ]);
  });

  it("tidies up while a move is still being saved, also when a card has left the tree", async () => {
    address.query = "type=spells";
    const gone = at("gone", 700, 700);
    layouts["?type=spells"] = {
      direction: null,
      places: [
        at("ember", 0, 0),
        at("blaze", 20, 250),
        at("spark", 270, 230),
        gone,
      ],
    };
    let answer!: (
      saved: Awaited<ReturnType<typeof apiWithHistoryEntry>>,
    ) => void;
    vi.mocked(apiWithHistoryEntry)
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      .mockResolvedValue({
        data: { direction: null, places: [] },
        historyEntryId: null,
      });
    open();
    await shownPlaces();
    fireEvent.click(
      screen.getByRole("button", { name: "Move the first card" }),
    );
    expect(await shownPlaces()).toContain("Blaze 900,70");
    fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
    const moved = [at("ember", 0, 0), at("spark", 270, 230), gone];
    await act(async () =>
      answer({
        data: { direction: null, places: [...moved, at("blaze", 900, 70)] },
        historyEntryId: null,
      }),
    );
    const { seen } = JSON.parse(
      vi.mocked(apiWithHistoryEntry).mock.calls[1]![1]!.body as string,
    ) as { seen: { entityId: string }[] };
    expect(seen.sort((a, b) => a.entityId.localeCompare(b.entityId))).toEqual([
      at("blaze", 900, 70),
      at("ember", 0, 0),
      gone,
      at("spark", 270, 230),
    ]);
  });

  it("offers no tidying up of more cards than one change can place", async () => {
    address.query = "type=spells";
    layouts["?type=spells"] = {
      direction: null,
      places: Array.from({ length: 5001 }, (_, i) =>
        at(i === 0 ? "ember" : `gone${i}`, 0, i),
      ),
    };
    open();
    await shownPlaces();
    expect(screen.getByRole("button", { name: "Tidy up" })).toBeDisabled();
  });

  it("turns the same tree when the direction changes, and back", async () => {
    address.query = "type=spells";
    const places = [
      at("ember", 0, 0),
      at("blaze", -200, 250),
      at("spark", 30, 480),
    ];
    layouts["?type=spells"] = { direction: "down", places };
    vi.mocked(apiWithHistoryEntry).mockImplementation(
      async (_path, options) => ({
        data: {
          direction: JSON.parse(options!.body as string).direction,
          places,
        },
        historyEntryId: null,
      }),
    );
    open();
    const down = ["Blaze -200,250", "Ember 0,0", "Spark 30,480"];
    expect(await shownPlaces()).toEqual(down);
    fireEvent.click(screen.getByRole("button", { name: "Reads down" }));
    expect(await shownPlaces()).toEqual([
      "Blaze 250,-200",
      "Ember 0,0",
      "Spark 480,30",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Reads across" }));
    expect(await shownPlaces()).toEqual(down);
    // Only the direction is sent.
    await vi.waitFor(() =>
      expect(
        vi
          .mocked(apiWithHistoryEntry)
          .mock.calls.map(([, options]) => JSON.parse(options!.body as string)),
      ).toEqual([
        { type: "spells", link: null, direction: "across" },
        { type: "spells", link: null, direction: "down" },
      ]),
    );
  });

  it("saves a card moved in a tree that reads up by how far forward it is", async () => {
    address.query = "type=spells";
    layouts["?type=spells"] = { direction: "up", places: [at("ember", 0, 0)] };
    vi.mocked(apiWithHistoryEntry).mockResolvedValue({
      data: NO_LAYOUT,
      historyEntryId: null,
    });
    open();
    await shownPlaces();
    fireEvent.click(
      screen.getByRole("button", { name: "Move the first card" }),
    );
    await vi.waitFor(() => expect(apiWithHistoryEntry).toHaveBeenCalled());
    const [, options] = vi.mocked(apiWithHistoryEntry).mock.calls[0]!;
    // It was dropped at 900,70 of the canvas, below where the tree starts.
    expect(JSON.parse(options!.body as string).moved).toEqual([
      at("blaze", 900, -70),
    ]);
  });

  it("shows a reader the author's direction and places", async () => {
    world.readOnly = true;
    address.query = "type=spells";
    layouts["?type=spells"] = {
      direction: "up",
      places: [at("blaze", 5, 6), at("ember", 700, 8), at("spark", 9, 900)],
    };
    open();
    expect(await shownPlaces()).toEqual([
      "Blaze 5,-6",
      "Ember 700,-8",
      "Spark 9,-900",
    ]);
    expect(screen.getByRole("button", { name: "Reads up" })).toBeVisible();
    expect(screen.getByText("Read only")).toBeVisible();
  });

  it.each([
    [
      "Drag to empty space",
      "It will need Blaze.",
      "source",
      "Inferno needs Blaze.",
    ],
    [
      "Drag to empty space from the start",
      "Blaze will need it.",
      "target",
      "Blaze needs Inferno.",
    ],
  ])(
    "%s saves a new record of the type with its line",
    async (drag, says, newEntityIs, done) => {
      address.query = "type=spells";
      relationships = [line("Spark", "needs", "Blaze")];
      layouts["?type=spells"] = {
        ...NO_LAYOUT,
        places: [at("blaze", 0, 0), at("ember", 700, 20)],
      };
      vi.mocked(apiWithHistoryEntry).mockResolvedValue({
        data: spell("Inferno"),
        historyEntryId: "entry-2",
      });
      open();
      fireEvent.click(await screen.findByRole("button", { name: drag }));
      expect(screen.getByRole("dialog")).toHaveTextContent(says);
      fireEvent.click(screen.getByRole("button", { name: "Create Inferno" }));

      expect(await screen.findByRole("status")).toHaveTextContent(done);
      expect(screen.queryByRole("dialog")).toBeNull();
      const [path, options] = vi.mocked(apiWithHistoryEntry).mock.calls[0]!;
      expect([path, JSON.parse(options!.body as string)]).toEqual([
        "/projects/reach/relationships/new-entity",
        {
          entity: { type: "ITEM", name: "Inferno", item: { itemTypeId: "t1" } },
          otherEntitySlug: "blaze",
          newEntityIs,
          label: "Needs",
          targetLabel: "Needed by",
          meaning: "needs",
          place: {
            type: "spells",
            link: null,
            forward: -45,
            side: 310,
            others: [
              at("blaze", 0, 0),
              at("ember", 700, 20),
              at("spark", 0, 228),
            ],
          },
        },
      ]);
    },
  );

  it("gives a record dragged into a tree of one school that school", async () => {
    const types = [
      {
        ...SPELLS,
        fieldSchema: [
          {
            key: "school",
            label: "School",
            type: "entity_ref",
            entityTypeId: "t3",
          },
        ],
      } as ItemTypeWithCount,
    ];
    const fire = { ...spell("Fire"), item: null } as Entity;
    const blaze = spell("Blaze");
    blaze.item!.fields = { school: "fire" };
    vi.mocked(api).mockImplementation(
      answers(
        () => [fire, blaze],
        () => [],
      ),
    );
    vi.mocked(apiWithHistoryEntry).mockResolvedValue({
      data: spell("Inferno"),
      historyEntryId: null,
    });
    address.query = "type=spells&link=school:fire";
    open(types);
    fireEvent.click(
      await screen.findByRole("button", { name: "Drag to empty space" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Create Inferno" }));

    expect(await screen.findByRole("status")).toBeInTheDocument();
    const [, options] = vi.mocked(apiWithHistoryEntry).mock.calls[0]!;
    expect(JSON.parse(options!.body as string)).toMatchObject({
      entity: {
        type: "ITEM",
        name: "Inferno",
        item: { itemTypeId: "t1", fields: { school: "fire" } },
      },
      place: {
        type: "spells",
        link: { field: "school", entityId: "fire" },
        others: [at("blaze", 0, 0)],
      },
    });
    // The arrangement of one school is its own.
    expect(api).toHaveBeenCalledWith(
      "/projects/reach/relationships/tree?type=spells&linkField=school&linkEntityId=fire",
    );
  });

  it("uses the dragged card's type when no type is chosen, and saves nothing on cancel", async () => {
    vi.mocked(api).mockImplementation(
      answers(
        () => [
          { ...spell("Aria"), type: "CHARACTER", item: null } as Entity,
          spell("Blaze"),
        ],
        () => [line("Blaze", "needs", "Aria")],
      ),
    );
    vi.mocked(apiWithHistoryEntry).mockResolvedValue({
      data: spell("Inferno"),
      historyEntryId: null,
    });
    open();
    const drag = await screen.findByRole("button", {
      name: "Drag to empty space",
    });
    fireEvent.click(drag);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(apiWithHistoryEntry).not.toHaveBeenCalled();

    fireEvent.click(drag);
    fireEvent.click(screen.getByRole("button", { name: "Create Inferno" }));
    await screen.findByRole("status");
    const [, options] = vi.mocked(apiWithHistoryEntry).mock.calls[0]!;
    expect(JSON.parse(options!.body as string).entity).toEqual({
      type: "CHARACTER",
      name: "Inferno",
    });
  });

  it("explains an empty tree", async () => {
    open();
    expect(await screen.findByText("No lines yet")).toBeInTheDocument();
  });

  it("saves a drawn line and offers to undo it", async () => {
    address.query = "type=spells";
    vi.mocked(apiWithHistoryEntry).mockResolvedValue({
      data: {},
      historyEntryId: "entry-1",
    });
    open();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Draw between Blaze and Ember and Spark",
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Blaze needs Ember.",
    );
    const [path, options] = vi.mocked(apiWithHistoryEntry).mock.calls[0]!;
    expect([path, JSON.parse(options!.body as string)]).toEqual([
      "/projects/reach/relationships",
      {
        sourceEntitySlug: "blaze",
        targetEntitySlug: "ember",
        meaning: "needs",
        label: "Needs",
        targetLabel: "Needed by",
      },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await vi.waitFor(() =>
      expect(api).toHaveBeenCalledWith("/projects/reach/history/entry-1/undo", {
        method: "POST",
      }),
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("saves the icon chosen for a card and offers to undo it", async () => {
    address.query = "type=spells";
    vi.mocked(apiWithHistoryEntry).mockResolvedValue({
      data: {},
      historyEntryId: "entry-2",
    });
    open();

    fireEvent.click(await screen.findByRole("button", { name: "Choose icon" }));
    fireEvent.click(await screen.findByRole("button", { name: "flame" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Blaze has a new icon.",
    );
    expect(vi.mocked(apiWithHistoryEntry).mock.calls).toEqual([
      [
        "/projects/reach/entities/blaze",
        { method: "PATCH", body: JSON.stringify({ icon: "flame" }) },
      ],
    ]);
    expect(screen.getByRole("button", { name: "Undo" })).toBeVisible();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("opens a card's gallery to choose its image", async () => {
    address.query = "type=spells";
    const answer = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(async (path) =>
      path.endsWith("/images") ? [] : answer(path),
    );
    open();

    fireEvent.click(
      await screen.findByRole("button", { name: "Choose image" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Images of Blaze",
    });
    expect(await within(dialog).findByTestId("entity-gallery")).toBeVisible();
    expect(api).toHaveBeenCalledWith("/projects/reach/entities/blaze/images");
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("names records that need each other in a circle", async () => {
    relationships = [
      line("Blaze", "needs", "Ember"),
      line("Ember", "needs", "Blaze"),
    ];
    open();
    expect(
      await screen.findByText(/Blaze and Ember need each other, so/),
    ).toBeInTheDocument();
  });

  it("lists what is needed before what needs it on a narrow screen", async () => {
    address.mobile = true;
    relationships = [
      line("Blaze", "needs", "Ember"),
      line("Blaze", "strong_against", "Spark"),
    ];
    open();
    const list = await screen.findByRole("list", {
      name: "Skill and tech trees",
    });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "EmberNeeded by Blaze",
      "BlazeNeeds EmberStrong against Spark",
      "SparkWeak against Blaze",
    ]);

    // Ember has a profile image; the others show their type's icon.
    expect(
      Array.from(list.querySelectorAll("li"), (item) =>
        item.querySelector("img")?.getAttribute("src"),
      ),
    ).toEqual(["https://example.com/ember.png", undefined, undefined]);

    fireEvent.click(within(list).getByRole("button", { name: /^Needs Ember/ }));
    expect(screen.getByText("Editing Blaze-Ember")).toBeInTheDocument();
  });

  it("shows the card that someone else moves", async () => {
    address.query = "type=spells";
    open();
    await shownPlaces();
    layouts["?type=spells"] = {
      direction: "up",
      places: [at("blaze", 1, 2), at("ember", 300, 4), at("spark", 600, 6)],
    };
    await act(async () => tellChanged());
    await vi.waitFor(async () =>
      expect(await shownPlaces()).toEqual([
        "Blaze 1,-2",
        "Ember 300,-4",
        "Spark 600,-6",
      ]),
    );
  });

  it("shows a line that someone else adds", async () => {
    address.mobile = true;
    open();
    expect(await screen.findByText("No lines yet")).toBeInTheDocument();
    // The page hears of changes once it has loaded.
    await vi.waitFor(() =>
      expect(api).toHaveBeenCalledWith("/projects/reach/relationships/tree"),
    );
    await act(async () => undefined);

    relationships = [line("Blaze", "needs", "Ember")];
    await act(async () => tellChanged());

    expect(
      within(await screen.findByRole("list", { name: "Skill and tech trees" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["EmberNeeded by Blaze", "BlazeNeeds Ember"]);
  });
});
