import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Entity,
  ItemTypeWithCount,
  Relationship,
  RelationshipMeaning,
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
  useWorldReadOnly: () => false,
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
    onDirectionChange,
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
        onClick={() => onAddCard({ card: chart.cards[0]!, newIs: "needing" })}
      >
        Drag to empty space
      </button>
      <button
        type="button"
        onClick={() => onAddCard({ card: chart.cards[0]!, newIs: "needed" })}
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

beforeEach(() => {
  address.query = "";
  address.mobile = false;
  window.localStorage.clear();
  vi.mocked(apiWithHistoryEntry).mockReset();
  relationships = [];
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith("/entities")
      ? ["Ember", "Blaze", "Spark"].map(spell)
      : path.endsWith("/undo")
        ? {}
        : relationships,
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
    vi.mocked(api).mockImplementation(async (path) =>
      path.endsWith("/entities")
        ? [
            ...["Ember", "Blaze"].map(spell),
            { ...spell("Forge"), item: { itemType: TECHNOLOGIES } },
          ]
        : [line("Blaze", "needs", "Ember")],
    );
    open();
    expect(
      await screen.findByRole("heading", { level: 1, name: title }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: reads })).toBeVisible();
  });

  it("remembers the direction chosen for a type", async () => {
    address.query = "type=spells";
    const { unmount } = open();
    fireEvent.click(await screen.findByRole("button", { name: "Reads down" }));
    expect(screen.getByRole("button", { name: "Reads across" })).toBeVisible();
    unmount();
    open();
    expect(
      await screen.findByRole("button", { name: "Reads across" }),
    ).toBeVisible();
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
    vi.mocked(api).mockImplementation(async (path) =>
      path.endsWith("/entities") ? [fire, blaze] : [],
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
    expect(JSON.parse(options!.body as string).entity).toEqual({
      type: "ITEM",
      name: "Inferno",
      item: { itemTypeId: "t1", fields: { school: "fire" } },
    });
  });

  it("uses the dragged card's type when no type is chosen, and saves nothing on cancel", async () => {
    vi.mocked(api).mockImplementation(async (path) =>
      path.endsWith("/entities")
        ? [{ ...spell("Aria"), type: "CHARACTER", item: null }, spell("Blaze")]
        : [line("Blaze", "needs", "Aria")],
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

  it("shows a line that someone else adds", async () => {
    address.mobile = true;
    open();
    expect(await screen.findByText("No lines yet")).toBeInTheDocument();

    relationships = [line("Blaze", "needs", "Ember")];
    await act(async () => tellChanged());

    expect(
      within(await screen.findByRole("list", { name: "Skill and tech trees" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["EmberNeeded by Blaze", "BlazeNeeds Ember"]);
  });
});
