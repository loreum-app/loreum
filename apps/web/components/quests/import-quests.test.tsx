import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QuestImportItem, QuestImportResult } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { ImportQuests } from "./import-quests";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const canAuthor = vi.hoisted(() => ({ value: true }));
vi.mock("@/lib/project-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-context")>()),
  useCanAuthor: () => canAuthor.value,
}));

function item(overrides: Partial<QuestImportItem>): QuestImportItem {
  return {
    entityId: "e1",
    name: "The Relay",
    questSlug: null,
    status: "ACTIVE",
    shownToPlayers: true,
    ...overrides,
    leftBehind: {
      images: 0,
      tags: [],
      relationships: [],
      otherNames: [],
      statusChanges: [],
      listedIn: [],
      comments: 0,
      fields: [],
      ...overrides.leftBehind,
    },
  };
}

const PREVIEW: QuestImportResult = {
  dryRun: true,
  type: { name: "Quests", slug: "quests" },
  quests: [item({}), item({ entityId: "e2", name: "Storm" })],
  fields: ["Sessions: Quest"],
  changedRecords: 3,
  lostReferences: [],
  brokenFormulas: [],
};

const NOTHING_LEFT: QuestImportResult = {
  ...PREVIEW,
  type: null,
  quests: [],
  fields: [],
  changedRecords: 0,
};

/**
 * Answers the dry run with `preview` until the move, which leaves nothing
 * unless `move` does something else.
 */
function serve(
  preview: QuestImportResult,
  move?: () => Promise<QuestImportResult>,
) {
  let current = preview;
  vi.mocked(api).mockImplementation((async (
    _path: string,
    init?: RequestInit,
  ) => {
    if (JSON.parse(String(init?.body)).dryRun) return current;
    if (move) return move();
    current = NOTHING_LEFT;
    return { ...preview, dryRun: false };
  }) as typeof api);
}

/** What was posted, in order: "dry run" or "move". */
function requests() {
  return vi.mocked(api).mock.calls.map(([path, init]) => {
    expect([path, init?.method]).toEqual([
      "/projects/saltmere/quests/import",
      "POST",
    ]);
    return JSON.parse(String(init?.body)).dryRun ? "dry run" : "move";
  });
}

function renderBanner() {
  const onImported = vi.fn();
  const view = render(
    <ImportQuests projectSlug="saltmere" onImported={onImported} />,
  );
  return { ...view, onImported };
}

async function openDialog() {
  fireEvent.click(
    await screen.findByRole("button", { name: /^Move \d+ quests? here$/ }),
  );
  return checkedDialog();
}

/** The dialog, once it has checked what is there now. */
async function checkedDialog() {
  const dialog = await screen.findByRole("dialog");
  await waitFor(() =>
    expect(within(dialog).queryByText("Checking...")).toBeNull(),
  );
  return dialog;
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  canAuthor.value = true;
});

describe("ImportQuests", () => {
  it("shows nothing in a world with no old quest records", async () => {
    serve({ ...PREVIEW, type: null, quests: [], fields: [] });
    const { container } = renderBanner();

    await waitFor(() => expect(requests()).toEqual(["dry run"]));
    expect(container).toBeEmptyDOMElement();
  });

  it("shows nothing when the world can't have quests", async () => {
    vi.mocked(api).mockRejectedValue(new ApiError(400, null, "A story"));
    const { container } = renderBanner();

    await waitFor(() => expect(requests()).toEqual(["dry run"]));
    expect(container).toBeEmptyDOMElement();
  });

  it("asks nothing for someone who can't edit the world", () => {
    canAuthor.value = false;
    const { container } = renderBanner();

    expect(container).toBeEmptyDOMElement();
    expect(requests()).toEqual([]);
  });

  it("says what stays behind before anything moves", async () => {
    serve({
      ...PREVIEW,
      quests: [
        item({
          shownToPlayers: false,
          leftBehind: {
            images: 2,
            tags: ["Main quest"],
            relationships: ["Offered by: Mira"],
            otherNames: ["Dead Air"],
            statusChanges: ["Closed"],
            listedIn: [{ kind: "event", name: "Landing" }],
            comments: 1,
            fields: [{ label: "Patron god", value: "Umberlee" }],
          },
        }),
        item({ entityId: "e2", name: "Storm" }),
      ],
      lostReferences: ["Mira: Obsession"],
      brokenFormulas: ["Characters: Prize"],
    });
    renderBanner();
    const dialog = await openDialog();

    expect(
      within(dialog)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual([
      "The RelayActive, hidden",
      "StormActive",
      "The Relay2 images1 commentTags: Main questRelationships: Offered by: MiraOther names: Dead AirStatus changes: ClosedListed in: Landing (event)Patron god: Umberlee",
      "Mira: Obsession",
      "Characters: Prize",
    ]);
    expect(requests()).toEqual(["dry run", "dry run"]);
  });

  it("moves the quests once the author confirms, and tells the page", async () => {
    serve(PREVIEW);
    const { container, onImported } = renderBanner();
    const dialog = await openDialog();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Move 2 quests" }),
    );

    await waitFor(() => expect(onImported).toHaveBeenCalledOnce());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(requests()).toEqual(["dry run", "dry run", "move", "dry run"]);
  });

  it("shows what is there when the dialog opens, not when the page did", async () => {
    serve(PREVIEW);
    renderBanner();
    await screen.findByRole("button", { name: "Move 2 quests here" });
    serve({ ...PREVIEW, quests: [item({ name: "Added since" })] });
    const dialog = await openDialog();

    expect(
      within(dialog)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual(["Added sinceActive"]);
    expect(
      within(dialog).getByRole("button", { name: "Move 1 quest" }),
    ).toBeEnabled();
  });

  it("can't move anything until it knows what is there", async () => {
    serve(PREVIEW);
    renderBanner();
    await screen.findByRole("button", { name: "Move 2 quests here" });
    vi.mocked(api).mockRejectedValue(new TypeError("Failed to fetch"));
    const dialog = await openDialog();

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Couldn't check the old records. Close this and try again.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Move 2 quests" }),
    ).toBeDisabled();
  });

  it("offers what is left after a move", async () => {
    const left = { ...PREVIEW, quests: [item({ name: "Added since" })] };
    serve(PREVIEW, async () => {
      serve(left);
      return { ...PREVIEW, dryRun: false };
    });
    const { onImported } = renderBanner();
    const dialog = await openDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Move 2 quests" }),
    );

    await waitFor(() => expect(onImported).toHaveBeenCalledOnce());
    expect(
      await screen.findByRole("button", { name: "Move 1 quest here" }),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers to remove an old type that has no records", async () => {
    serve({ ...PREVIEW, quests: [], changedRecords: 0 });
    const { container, onImported } = renderBanner();
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove the old type" }),
    );
    const dialog = await checkedDialog();

    expect(dialog).toHaveTextContent(
      "These fields will refer to quests: Sessions: Quest.",
    );
    expect(dialog).not.toHaveTextContent("These become quests");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(onImported).toHaveBeenCalledOnce());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("keeps the dialog open with the reason and what is there now when the move is refused", async () => {
    serve(PREVIEW, async () => {
      serve({ ...PREVIEW, quests: [item({ name: "Renamed since" })] });
      throw new ApiError(409, null, "Another change is in progress.");
    });
    const { onImported } = renderBanner();
    const dialog = await openDialog();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Move 2 quests" }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Another change is in progress.",
    );
    expect(await within(dialog).findByText("Renamed since")).toBeVisible();
    expect(onImported).not.toHaveBeenCalled();
  });
});
