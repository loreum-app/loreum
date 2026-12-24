import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { HistoryEntry } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { HistorySection } from "@/components/history-section";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const SECTION = "heir".padEnd(24, "0");

const entry: HistoryEntry = {
  id: "entry1",
  createdAt: "2026-12-01T15:04:00.000Z",
  lastChangedAt: "2026-12-01T16:10:00.000Z",
  operation: "UPDATE",
  targetModel: "LoreArticle",
  targetId: "tides",
  operationId: null,
  batch: false,
  undoneByEntryId: null,
  undoOfEntryId: null,
  reversible: true,
  actorType: "user",
  actorId: "dana",
  actorLabel: null,
  person: { id: "dana", name: "Dana" },
  contributors: [
    { id: "dana", name: "Dana" },
    { id: "ravi", name: "Ravi" },
  ],
  restorableTexts: [{ field: "content", label: "Content" }],
  beforeData: { content: "" },
  afterData: {
    content: `The tide comes in.\n\n<!-- loreum:section ${SECTION} -->`,
  },
  record: { kind: "lore article", name: "Tides" },
  summary: "Edited content",
  changes: [],
};

const RESTORE = "/projects/saltmere/history/entry1/restore";
let restore: () => Promise<unknown>;

beforeEach(() => {
  restore = async () => entry;
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (path) =>
      path === RESTORE ? restore() : { entries: [entry], total: 1 },
    );
});

const posts = () =>
  vi.mocked(api).mock.calls.filter(([, init]) => init?.method === "POST");

async function openDialog(onUndone = vi.fn()) {
  render(
    <HistorySection
      projectSlug="saltmere"
      targetModel="LoreArticle"
      targetId="tides"
      onUndone={onUndone}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
  return screen.findByRole("dialog", { name: "Restore this version?" });
}

const confirm = (dialog: HTMLElement) =>
  fireEvent.click(
    [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Restore",
    )!,
  );

it("shows the version and its writers, and restores nothing until confirmed", async () => {
  const dialog = await openDialog();

  expect(dialog).toHaveTextContent("by Dana and Ravi");
  expect(screen.getByRole("region", { name: "Content" })).toHaveTextContent(
    "The tide comes in. [Secret section]",
  );
  expect(dialog).toHaveTextContent("Its secret sections are restored too.");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(posts()).toEqual([]);
});

it("restores the version once confirmed, then reloads the history and the page", async () => {
  const onUndone = vi.fn();
  const dialog = await openDialog(onUndone);

  confirm(dialog);

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(posts()).toEqual([[RESTORE, { method: "POST" }]]);
  expect(onUndone).toHaveBeenCalledOnce();
  await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalledTimes(3));
});

it("keeps the dialog open with the reason when the version can't be restored", async () => {
  restore = async () => {
    throw new ApiError(409, null, "This version is the current text.");
  };
  const dialog = await openDialog();

  confirm(dialog);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This version is the current text.",
  );
  expect(dialog).toBeInTheDocument();
});
