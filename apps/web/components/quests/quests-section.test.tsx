import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ConversationSummary,
  PlayerQuest,
  QuestStatus,
  QuestSummary,
} from "@loreum/types";
import { WorldProvider } from "@/components/quests/test-world";
import { api, ApiError } from "@/lib/api";
import { FENN, questOf } from "@/lib/quests/test-fixtures";
import { QuestsSection } from "./quests-section";

const push = vi.hoisted(() => vi.fn());
const address = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(address.query),
  useRouter: () => ({ replace: vi.fn(), push }),
  usePathname: () => "/projects/reach/quests",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const quest = (name: string, status: QuestStatus): QuestSummary =>
  questOf([], [], {
    id: name,
    name,
    slug: name.toLowerCase().replaceAll(" ", "-"),
    status,
  });

beforeEach(() => {
  address.query = "";
  push.mockReset();
  vi.mocked(api).mockReset();
});

const section = (props: Partial<Parameters<typeof WorldProvider>[0]> = {}) =>
  render(
    <WorldProvider {...props}>
      <QuestsSection tab="quests" />
    </WorldProvider>,
  );

describe("the Quests section", () => {
  it("groups quests by status and says how each finished one ended", async () => {
    vi.mocked(api).mockResolvedValue([
      quest("Salt debts", "FAILED"),
      quest("The Quiet Relay", "PLANNED"),
      quest("Cold harbor", "ACTIVE"),
      quest("Old lights", "COMPLETED"),
      quest("Lost mule", "ABANDONED"),
    ]);
    section();

    await screen.findByRole("heading", { name: /^Active/ });
    const text = document.body.textContent!;
    const order = [
      "Active",
      "Cold harbor",
      "Planned",
      "The Quiet Relay",
      "Finished",
    ].map((part) => text.lastIndexOf(part));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const [name, label] of [
      ["Salt debts", "Failed"],
      ["Old lights", "Completed"],
      ["Lost mule", "Abandoned"],
    ] as const) {
      expect(
        screen.getByRole("link", { name: new RegExp(name) }),
      ).toHaveTextContent(label);
    }
  });

  it("shows only the quests without a giver when the address asks for them", async () => {
    address.query = "missing=giver";
    vi.mocked(api).mockResolvedValue([
      { ...quest("Cold harbor", "ACTIVE"), giver: FENN },
      { ...quest("Old lights", "PLANNED"), giver: null },
    ]);
    section();

    expect(
      await screen.findByRole("link", { name: /Old lights/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Cold harbor/ })).toBeNull();
    expect(
      screen.getByRole("link", { name: "Show all quests" }),
    ).toHaveAttribute("href", "/projects/reach/quests");
  });

  it("creates a quest and opens it", async () => {
    vi.mocked(api).mockImplementation(async (_path, options) =>
      options?.method === "POST"
        ? (quest("Cold harbor", "PLANNED") as never)
        : ([] as never),
    );
    section();
    fireEvent.click(await screen.findByRole("button", { name: "New quest" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Name" }), {
      target: { value: "Cold harbor" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await vi.waitFor(() =>
      expect(push).toHaveBeenCalledWith("/projects/reach/quests/cold-harbor"),
    );
  });

  it("shows players the quests they were given and no conversations", async () => {
    const shown: PlayerQuest = {
      id: "q",
      name: "Cold harbor",
      slug: "cold-harbor",
      summary: "Find the harbor.",
      status: "ACTIVE",
      giver: FENN,
      reward: null,
    };
    vi.mocked(api).mockResolvedValue([shown]);
    section({ role: "PLAYER" });

    expect(
      await screen.findByRole("link", { name: /Cold harbor/ }),
    ).toHaveTextContent("Odo Fenn");
    expect(screen.queryByRole("link", { name: "Conversations" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New quest" })).toBeNull();
  });

  it("tells a player who opens the conversations that only authors read them, and asks the server for nothing", () => {
    render(
      <WorldProvider role="PLAYER">
        <QuestsSection tab="conversations" />
      </WorldProvider>,
    );

    expect(
      screen.getByText("Only authors can read the conversations."),
    ).toBeVisible();
    expect(api).not.toHaveBeenCalled();
  });

  it("offers nothing to create in a read-only world", async () => {
    vi.mocked(api).mockResolvedValue([quest("Cold harbor", "ACTIVE")]);
    section({ readOnly: true });

    await screen.findByRole("link", { name: /Cold harbor/ });
    expect(screen.queryByRole("button", { name: "New quest" })).toBeNull();
  });

  it("says when the server has no quests", async () => {
    vi.mocked(api).mockRejectedValue(new ApiError(404, null, "Not found"));
    section();

    expect(
      await screen.findByText("This world has no Quests section."),
    ).toBeInTheDocument();
  });

  it("moves old quest records and then lists them as quests", async () => {
    let moved = false;
    vi.mocked(api).mockImplementation((async (
      path: string,
      init?: RequestInit,
    ) => {
      if (!path.endsWith("/quests/import"))
        return moved ? [quest("Cold harbor", "ACTIVE")] : [];
      const { dryRun = false } = JSON.parse(String(init?.body));
      if (!dryRun) moved = true;
      return {
        dryRun,
        type: dryRun && moved ? null : { name: "Quests", slug: "quests" },
        quests: [
          {
            entityId: "e1",
            name: "Cold harbor",
            questSlug: null,
            status: "ACTIVE",
            shownToPlayers: true,
            leftBehind: {
              images: 0,
              tags: [],
              relationships: [],
              otherNames: [],
              statusChanges: [],
              listedIn: [],
              comments: 0,
              fields: [],
            },
          },
        ],
        fields: [],
        changedRecords: 0,
        lostReferences: [],
        brokenFormulas: [],
      };
    }) as typeof api);
    section();

    fireEvent.click(
      await screen.findByRole("button", { name: "Move 1 quest here" }),
    );
    fireEvent.click(
      await within(await screen.findByRole("dialog")).findByRole("button", {
        name: /^Move/,
      }),
    );

    expect(
      await screen.findByRole("link", { name: /Cold harbor/ }),
    ).toHaveAttribute("href", "/projects/reach/quests/cold-harbor");
    expect(
      screen.queryByRole("button", { name: "Move 1 quest here" }),
    ).not.toBeInTheDocument();
  });

  it("speaks of the player, not a party, in a video game world", async () => {
    vi.mocked(api).mockResolvedValue([]);
    section({ kind: "VIDEO_GAME" });

    expect(
      await screen.findByText(
        "What the player can be asked to do, and every way it can go.",
      ),
    ).toBeInTheDocument();
  });

  it("lists conversations with who speaks and the quests that use them", async () => {
    const conversation: ConversationSummary = {
      id: "talk",
      name: "Fenn asks for help",
      slug: "fenn-asks-for-help",
      speakers: [FENN],
      lineCount: 9,
      quests: [{ id: "q", name: "The Quiet Relay", slug: "the-quiet-relay" }],
      updatedAt: "2026-12-23T00:00:00.000Z",
    };
    vi.mocked(api).mockResolvedValue([conversation]);
    render(
      <WorldProvider>
        <QuestsSection tab="conversations" />
      </WorldProvider>,
    );

    const link = await screen.findByRole("link", {
      name: /Fenn asks for help/,
    });
    expect(link).toHaveAttribute(
      "href",
      "/projects/reach/quests/conversations/fenn-asks-for-help",
    );
    const row = within(link.closest("li")!);
    expect(row.getByText("Odo Fenn")).toBeInTheDocument();
    expect(row.getByText(/The Quiet Relay/)).toBeInTheDocument();
  });
});
