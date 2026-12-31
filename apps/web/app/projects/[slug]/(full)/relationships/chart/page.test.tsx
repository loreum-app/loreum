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
    levels,
    needs,
    onAddLevel,
    onOpenLevel,
    onMoveLevel,
    onStepLevel,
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
      <ul aria-label="Level lines">
        {levels.map(({ id, level, name, forward }) => (
          <li key={id}>
            {level ?? name} at {forward}
          </li>
        ))}
      </ul>
      <p>Needs more: {[...needs].map((each) => each.join(" ")).join(", ")}</p>
      <button type="button" onClick={() => onAddLevel(200)}>
        Add level line
      </button>
      <button type="button" onClick={() => onMoveLevel(levels[0]!, 400)}>
        Move the first line
      </button>
      <button type="button" onClick={() => onStepLevel(levels[0]!, 1)}>
        Step the first line
      </button>
      <button type="button" onClick={() => onOpenLevel(levels[0]!)}>
        Open the first line
      </button>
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
              // The real dialog shows a failure itself.
            }).then(onCreated, () => {})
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
  levels: [],
  requirements: [],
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
    layouts["?type=spells"] = {
      ...NO_LAYOUT,
      direction: "up",
      places: arranged,
    };
    vi.mocked(apiWithHistoryEntry).mockResolvedValue({
      data: { ...NO_LAYOUT, direction: "up", places: tidy },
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
          levels: [],
          seenLevels: [],
        },
      ],
    ]);
  });

  it("tidies up while a move is still being saved, also when a card has left the tree", async () => {
    address.query = "type=spells";
    const gone = at("gone", 700, 700);
    layouts["?type=spells"] = {
      ...NO_LAYOUT,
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
        data: { ...NO_LAYOUT, places: [] },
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
        data: { ...NO_LAYOUT, places: [...moved, at("blaze", 900, 70)] },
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
      ...NO_LAYOUT,
      direction: null,
      places: Array.from({ length: 5001 }, (_, i) =>
        at(i === 0 ? "ember" : `gone${i}`, 0, i),
      ),
    };
    open();
    await shownPlaces();
    expect(screen.getByRole("button", { name: "Tidy up" })).toBeDisabled();
  });

  it("offers no tidying up of a tree wider than one can be saved", async () => {
    address.query = "type=spells";
    // Blaze and Spark have no place yet, and are shown past the edge.
    relationships = [
      line("Blaze", "needs", "Ember"),
      line("Spark", "needs", "Ember"),
    ];
    layouts["?type=spells"] = {
      ...NO_LAYOUT,
      places: [at("ember", 1_000_000, 0)],
    };
    open();
    await shownPlaces();
    expect(screen.getByRole("button", { name: "Tidy up" })).toBeDisabled();
  });

  describe("when a save fails", () => {
    const saved: TreeLayout = {
      ...NO_LAYOUT,
      places: [at("ember", 0, 0), at("blaze", 20, 250), at("spark", 270, 230)],
    };
    const click = (name: string | RegExp) =>
      fireEvent.click(screen.getByRole("button", { name }));

    beforeEach(() => {
      address.query = "type=spells";
      layouts["?type=spells"] = saved;
    });

    it("keeps saying so when the change after it is saved, until the next click", async () => {
      vi.mocked(apiWithHistoryEntry)
        .mockRejectedValueOnce(new Error("offline"))
        .mockImplementation(async (_path, options) => {
          const { direction } = JSON.parse(
            options!.body as string,
          ) as TreeLayout;
          const data = { ...saved, direction };
          layouts["?type=spells"] = data;
          return { data, historyEntryId: "entry-1" };
        });
      open();
      await shownPlaces();
      click("Add level line");
      fireEvent.change(await screen.findByLabelText("Level or name"), {
        target: { value: "10" },
      });
      click("Add");
      click("Reads down");
      await vi.waitFor(() =>
        expect(apiWithHistoryEntry).toHaveBeenCalledTimes(2),
      );
      await act(async () => undefined);
      expect(screen.getByRole("alert")).toHaveTextContent(/add the line/);
      expect(screen.queryByRole("status")).toBeNull();

      click("Reads across");
      expect(await screen.findByRole("status")).toHaveTextContent(
        "The tree now reads top to bottom.",
      );
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("names both changes when two fail", async () => {
      vi.mocked(apiWithHistoryEntry).mockRejectedValue(new Error("offline"));
      open();
      await shownPlaces();
      click("Move the first card");
      click("Reads down");
      await vi.waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent(
          /save the move.*change the direction/,
        ),
      );
    });

    it.each([
      ["a relationship", () => click(/^Draw between/)],
      [
        "a new record",
        () => {
          click("Drag to empty space");
          click("Create Inferno");
        },
      ],
    ])(
      "puts a card back when %s fails right after its move",
      async (_what, change) => {
        open();
        const before = await shownPlaces();
        // The page reads the tree again after the first failure, and the
        // second change begins before the answer.
        let answer!: () => void;
        const read = vi.mocked(api).getMockImplementation()!;
        const isTree = (path: string) => path.includes("/relationships/tree");
        let reads = 0;
        vi.mocked(api).mockImplementation((path, ...rest) =>
          isTree(path) && reads++ === 0
            ? new Promise((resolve) => {
                answer = () => resolve(saved as never);
              })
            : read(path, ...rest),
        );
        vi.mocked(apiWithHistoryEntry).mockRejectedValue(new Error("offline"));
        click("Move the first card");
        await vi.waitFor(() => expect(reads).toBe(1));
        expect(await shownPlaces()).not.toEqual(before);
        change();
        await act(async () => answer());
        await vi.waitFor(async () =>
          expect(await shownPlaces()).toEqual(before),
        );
      },
    );
  });

  it("works out a change from what the ones before it saved", async () => {
    address.query = "type=spells";
    layouts["?type=spells"] = {
      ...NO_LAYOUT,
      places: [at("ember", 0, 0), at("blaze", 20, 250), at("spark", 270, 230)],
    };
    vi.mocked(apiWithHistoryEntry).mockImplementation(async (path) => {
      if (path.endsWith("/new-entity")) {
        layouts["?type=spells"] = {
          ...NO_LAYOUT,
          places: [...layouts["?type=spells"]!.places, at("inferno", 310, -45)],
        };
        return { data: spell("Inferno"), historyEntryId: "entry-1" };
      }
      return { data: layouts["?type=spells"]!, historyEntryId: "entry-2" };
    });
    open();
    await shownPlaces();
    fireEvent.click(
      screen.getByRole("button", { name: "Drag to empty space" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Create Inferno" }));
    fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
    await vi.waitFor(() =>
      expect(apiWithHistoryEntry).toHaveBeenCalledTimes(2),
    );
    const { seen } = JSON.parse(
      vi.mocked(apiWithHistoryEntry).mock.calls[1]![1]!.body as string,
    ) as { seen: object[] };
    expect(seen).toEqual([
      at("ember", 0, 0),
      at("blaze", 20, 250),
      at("spark", 270, 230),
      at("inferno", 310, -45),
    ]);
  });

  it("turns the same tree when the direction changes, and back", async () => {
    address.query = "type=spells";
    const places = [
      at("ember", 0, 0),
      at("blaze", -200, 250),
      at("spark", 30, 480),
    ];
    layouts["?type=spells"] = { ...NO_LAYOUT, direction: "down", places };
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
    layouts["?type=spells"] = {
      ...NO_LAYOUT,
      direction: "up",
      places: [at("ember", 0, 0)],
    };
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
      ...NO_LAYOUT,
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
    expect(
      await screen.findByText("Nothing connected yet"),
    ).toBeInTheDocument();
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

  describe("with level lines", () => {
    const level = (id: string, at: number | string, forward: number) => ({
      id,
      forward,
      level: typeof at === "number" ? at : null,
      name: typeof at === "number" ? null : at,
    });
    const needs = (entityId: string, needed: number | string) => ({
      entityId,
      level: typeof needed === "number" ? needed : null,
      name: typeof needed === "number" ? null : needed,
    });
    const places = [
      at("ember", 0, 0),
      at("blaze", 0, 228),
      at("spark", 0, 456),
    ];
    const lines = () =>
      within(screen.getByRole("list", { name: "Level lines" }))
        .queryAllByRole("listitem")
        .map((item) => item.textContent);
    const requests = () =>
      vi
        .mocked(apiWithHistoryEntry)
        .mock.calls.map(([path, options]) => [
          options!.method,
          path,
          ...(options!.body ? [JSON.parse(options!.body as string)] : []),
        ]);
    const typeLine = async (text: string, button: string) => {
      fireEvent.change(await screen.findByLabelText("Level or name"), {
        target: { value: text },
      });
      fireEvent.click(screen.getByRole("button", { name: button }));
    };

    beforeEach(() => {
      address.query = "type=spells";
      relationships = [
        line("Blaze", "needs", "Ember"),
        line("Spark", "needs", "Blaze"),
      ];
    });

    it("draws one between two rows of a tree nobody arranged, and says what needs it", async () => {
      vi.mocked(apiWithHistoryEntry).mockResolvedValue({
        data: {
          ...NO_LAYOUT,
          places,
          levels: [level("ten", 10, 186)],
          requirements: [needs("blaze", 10), needs("spark", 10)],
        },
        historyEntryId: "entry-7",
      });
      open();
      fireEvent.click(
        await screen.findByRole("button", { name: "Add level line" }),
      );
      await typeLine(" ", "Add");
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Enter a level or a name.",
      );
      await typeLine("0", "Add");
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Enter a level from 1 to 1,000,000.",
      );
      await typeLine("10", "Add");

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(lines()).toEqual(["10 at 186"]);
      expect(await screen.findByRole("status")).toHaveTextContent(
        "Blaze and Spark now need level 10.",
      );
      const [[method, path, body]] = requests() as [
        [string, string, { others: { entityId: string }[] }],
      ];
      expect([method, path]).toEqual([
        "POST",
        "/projects/reach/relationships/tree/levels",
      ]);
      expect({
        ...body,
        others: body.others.map(({ entityId }) => entityId).sort(),
      }).toEqual({
        type: "spells",
        link: null,
        level: 10,
        name: null,
        forward: 186,
        others: ["blaze", "ember", "spark"],
      });
    });

    it("says what a moved card needs now", async () => {
      layouts["?type=spells"] = {
        ...NO_LAYOUT,
        places,
        levels: [level("ten", 10, 414)],
        requirements: [needs("spark", 10)],
      };
      vi.mocked(apiWithHistoryEntry).mockResolvedValue({
        data: {
          ...layouts["?type=spells"],
          requirements: [needs("spark", 10), needs("blaze", 10)],
        },
        historyEntryId: "entry-8",
      });
      open();
      fireEvent.click(
        await screen.findByRole("button", { name: "Move the first card" }),
      );
      expect(await screen.findByRole("status")).toHaveTextContent(
        "Blaze now needs level 10.Undo",
      );
    });

    it("moves, renames, and removes a line", async () => {
      layouts["?type=spells"] = {
        ...NO_LAYOUT,
        places,
        levels: [level("ten", 10, 186)],
        requirements: [needs("blaze", 10), needs("spark", 10)],
      };
      const answer = (more: Partial<TreeLayout>) =>
        vi.mocked(apiWithHistoryEntry).mockResolvedValueOnce({
          data: { ...layouts["?type=spells"]!, ...more },
          historyEntryId: "entry-9",
        });
      open();
      await shownPlaces();

      answer({
        levels: [level("ten", 10, 414)],
        requirements: [needs("spark", 10)],
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Move the first line" }),
      );
      expect(lines()).toEqual(["10 at 414"]);
      expect(await screen.findByRole("status")).toHaveTextContent(
        "Blaze no longer needs level 10.",
      );

      answer({
        levels: [level("ten", "Bronze Age", 414)],
        requirements: [needs("spark", "Bronze Age")],
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Open the first line" }),
      );
      expect(screen.getByLabelText("Level or name")).toHaveValue("10");
      await typeLine("Bronze Age", "Save");
      expect(await screen.findByRole("status")).toHaveTextContent(
        "Spark now needs Bronze Age.",
      );

      answer({ levels: [], requirements: [] });
      fireEvent.click(
        screen.getByRole("button", { name: "Open the first line" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
      expect(lines()).toEqual([]);
      expect(await screen.findByRole("status")).toHaveTextContent(
        "Spark no longer needs Bronze Age.",
      );
      expect(
        requests().map(([method, path, body]) => [
          method,
          path,
          body && { ...body, others: undefined },
        ]),
      ).toEqual([
        [
          "PATCH",
          "/projects/reach/relationships/tree/levels/ten",
          { type: "spells", link: null, forward: 414 },
        ],
        [
          "PATCH",
          "/projects/reach/relationships/tree/levels/ten",
          { type: "spells", link: null, level: null, name: "Bronze Age" },
        ],
        [
          "DELETE",
          "/projects/reach/relationships/tree/levels/ten?type=spells",
          undefined,
        ],
      ]);
    });

    it("saves nothing for a level that wouldn't rise, and says why", async () => {
      layouts["?type=spells"] = {
        ...NO_LAYOUT,
        places,
        levels: [level("ten", 10, 186), level("twenty", 20, 414)],
      };
      open();
      await shownPlaces();
      fireEvent.click(
        screen.getByRole("button", { name: "Open the first line" }),
      );
      await typeLine("30", "Save");
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Level 20 has to come before level 30.",
      );
      expect(apiWithHistoryEntry).not.toHaveBeenCalled();
    });

    it("tidies up right after a line is added, with the id that the line got", async () => {
      layouts["?type=spells"] = {
        ...NO_LAYOUT,
        places: [at("ember", 0, 0), at("blaze", 0, 300), at("spark", 0, 528)],
      };
      const added = {
        ...layouts["?type=spells"],
        levels: [level("ten", 10, 222)],
        requirements: [needs("blaze", 10), needs("spark", 10)],
      };
      let answer!: () => void;
      vi.mocked(apiWithHistoryEntry)
        .mockReturnValueOnce(
          new Promise((resolve) => {
            answer = () => resolve({ data: added, historyEntryId: "entry-1" });
          }),
        )
        .mockResolvedValueOnce({
          data: { ...added, places, levels: [level("ten", 10, 186)] },
          historyEntryId: "entry-2",
        });
      open();
      await shownPlaces();
      fireEvent.click(screen.getByRole("button", { name: "Add level line" }));
      await typeLine("10", "Add");
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
      expect(lines()).toEqual(["10 at 186"]);
      await act(async () => answer());

      // Its Undo only takes back the tidying up, not the line.
      expect(await screen.findByRole("status")).toHaveTextContent(
        /^Tidied up\.Undo$/,
      );
      const [, [method, path, body]] = requests() as [
        unknown,
        [string, string, object],
      ];
      expect([method, path]).toEqual([
        "PUT",
        "/projects/reach/relationships/tree/places",
      ]);
      expect(body).toMatchObject({
        moved: [at("blaze", 0, 228), at("spark", 0, 456)],
        seen: added.places,
        levels: [{ id: "ten", forward: 186 }],
        seenLevels: [{ id: "ten", forward: 222 }],
      });
    });

    it("steps a line to the next gap with each press of an arrow key", async () => {
      layouts["?type=spells"] = {
        ...NO_LAYOUT,
        places: [at("ember", 0, 0), at("blaze", 0, 228), at("spark", 0, 3000)],
        levels: [level("ten", 10, 186)],
      };
      vi.mocked(apiWithHistoryEntry).mockImplementation(async (_, options) => {
        const { forward } = JSON.parse(options!.body as string) as {
          forward: number;
        };
        return {
          data: {
            ...layouts["?type=spells"]!,
            levels: [level("ten", 10, forward)],
          },
          historyEntryId: "entry-1",
        };
      });
      open();
      await shownPlaces();
      const step = screen.getByRole("button", { name: "Step the first line" });
      fireEvent.click(step);
      expect(lines()).toEqual(["10 at 1686"]);
      fireEvent.click(step);
      expect(lines()).toEqual(["10 at 3186"]);
      await vi.waitFor(() =>
        expect(
          requests().map(([, , body]) => (body as { forward: number }).forward),
        ).toEqual([1686, 3186]),
      );
    });

    it("moves the lines with the rows when it tidies up", async () => {
      layouts["?type=spells"] = {
        ...NO_LAYOUT,
        places: [
          at("ember", 0, 0),
          at("blaze", 0, 300),
          at("spark", 0, 456 + 72),
        ],
        levels: [level("ten", 10, 200)],
      };
      vi.mocked(apiWithHistoryEntry).mockResolvedValue({
        data: { ...NO_LAYOUT, places, levels: [level("ten", 10, 186)] },
        historyEntryId: "entry-9",
      });
      open();
      await shownPlaces();
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
      expect(lines()).toEqual(["10 at 186"]);
      expect(await screen.findByRole("status")).toHaveTextContent("Tidied up.");
      const [[, , body]] = requests() as [[string, string, object]];
      expect(body).toMatchObject({
        moved: [at("blaze", 0, 228), at("spark", 0, 456)],
        levels: [{ id: "ten", forward: 186 }],
        seenLevels: [{ id: "ten", forward: 200 }],
      });
    });

    it("marks a card that needs more than the lines it is past, and lists what each needs", async () => {
      layouts["?type=spells"] = {
        ...NO_LAYOUT,
        places,
        levels: [level("ten", 10, 414)],
        requirements: [needs("ember", 10), needs("spark", 10)],
      };
      const { unmount } = open();
      expect(await screen.findByText(/^Needs more:/)).toHaveTextContent(
        /^Needs more: ember level 10$/,
      );
      unmount();

      address.mobile = true;
      open();
      const list = await screen.findByRole("list", { name: "Skill tree" });
      await within(list).findAllByText("Needs level 10");
      expect(
        within(list)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual([
        "EmberNeeds level 10Needed by Blaze",
        "BlazeNeeds EmberNeeded by Spark",
        "SparkNeeds level 10Needs Blaze",
      ]);
    });

    it("says that a new record past a line needs its level", async () => {
      layouts["?type=spells"] = {
        ...NO_LAYOUT,
        direction: "up",
        places,
        // The new card is dropped 45 above the start of the tree.
        levels: [level("ten", 10, 100)],
      };
      open();
      fireEvent.click(
        await screen.findByRole("button", { name: "Drag to empty space" }),
      );
      expect(screen.getByRole("dialog")).toHaveTextContent(
        "It will need Blaze and level 10.",
      );
    });
  });

  it("shows the card that someone else moves", async () => {
    address.query = "type=spells";
    open();
    await shownPlaces();
    layouts["?type=spells"] = {
      ...NO_LAYOUT,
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
    expect(
      await screen.findByText("Nothing connected yet"),
    ).toBeInTheDocument();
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
