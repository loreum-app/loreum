import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Entity,
  ItemTypeWithCount,
  Relationship,
  RelationshipMeaning,
} from "@loreum/types";
import type { ChartCanvasProps } from "@/components/relationships/chart/chart-canvas";
import { api, apiWithHistoryEntry } from "@/lib/api";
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
  default: ({ chart, onAddLine }: ChartCanvasProps) => (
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
  ),
}));
vi.mock("@/components/dialogs/create-entity-dialog", () => ({
  CreateEntityDialog: () => null,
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

const spell = (name: string) =>
  ({
    id: name.toLowerCase(),
    name,
    slug: name.toLowerCase(),
    type: "ITEM",
    secret: false,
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
  relationships = [];
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith("/entities")
      ? ["Ember", "Blaze", "Spark"].map(spell)
      : path.endsWith("/undo")
        ? {}
        : relationships,
  );
});

function open() {
  const nothing = () => undefined;
  render(
    <WorldProvider liveUpdates>
      <CustomTypesValueProvider
        value={{
          types: [SPELLS],
          error: null,
          reload: nothing,
          upsert: nothing,
          remove: nothing,
        }}
      >
        <RelationshipChartPage />
      </CustomTypesValueProvider>
    </WorldProvider>,
  );
}

describe("the relationship chart", () => {
  it("explains an empty chart", async () => {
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

  it("names records that need each other in a circle", async () => {
    relationships = [
      line("Blaze", "needs", "Ember"),
      line("Ember", "needs", "Blaze"),
    ];
    open();
    expect(
      await screen.findByText(/Blaze and Ember need each other in a circle/),
    ).toBeInTheDocument();
  });

  it("lists what is needed before what needs it on a narrow screen", async () => {
    address.mobile = true;
    relationships = [
      line("Blaze", "needs", "Ember"),
      line("Blaze", "strong_against", "Spark"),
    ];
    open();
    const list = await screen.findByRole("list", { name: "Chart" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "EmberNeeded by Blaze",
      "BlazeNeeds EmberStrong against Spark",
      "SparkWeak against Blaze",
    ]);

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
      within(await screen.findByRole("list", { name: "Chart" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["EmberNeeded by Blaze", "BlazeNeeds Ember"]);
  });
});
