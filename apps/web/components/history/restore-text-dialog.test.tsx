import { beforeEach, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
  undoes: 1,
  restore: null,
  canRestoreBefore: false,
  undoing: false,
  import: null,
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
let preview: () => Promise<unknown>;

const sections = (removed: number, staying = 0) => ({
  notices: [] as string[],
  sections: { removed, staying },
  otherTexts: [] as { field: string; label: string }[],
  exposed: [] as string[],
});

beforeEach(() => {
  restore = async () => ({ ...entry, id: "restored", notices: [] });
  preview = async () => sections(0);
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (path, init) => {
      if (path !== RESTORE) return { entries: [entry], total: 1 };
      return init?.method === "POST" ? restore() : preview();
    });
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

const restoreButton = (dialog: HTMLElement) =>
  within(dialog).getByRole("button", { name: "Restore" });

async function confirm(dialog: HTMLElement) {
  await waitFor(() => expect(restoreButton(dialog)).toBeEnabled());
  fireEvent.click(restoreButton(dialog));
}

it("shows the version and its writers, and restores nothing until confirmed", async () => {
  const dialog = await openDialog();

  expect(dialog).toHaveTextContent("by Dana and Ravi");
  expect(screen.getByRole("region", { name: "Content" })).toHaveTextContent(
    "The tide comes in. [Secret section]",
  );
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(posts()).toEqual([]);
});

it("restores the version once confirmed, then reloads the history and the page", async () => {
  const onUndone = vi.fn();
  const dialog = await openDialog(onUndone);

  await confirm(dialog);

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(posts()).toEqual([[RESTORE, { method: "POST" }]]);
  expect(onUndone).toHaveBeenCalledOnce();
  await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalledTimes(4));
});

it("keeps the dialog open with the reason when the version can't be restored", async () => {
  restore = async () => {
    throw new ApiError(409, null, "This version is the current text.");
  };
  const dialog = await openDialog();

  await confirm(dialog);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This version is the current text.",
  );
  expect(dialog).toBeInTheDocument();
});

it("says what happens to the secret sections before it can be confirmed", async () => {
  const notice =
    "This section gets its earlier words back and will be shared with nobody until you share it again.";
  let answer!: (value: unknown) => void;
  preview = () => new Promise((resolve) => (answer = resolve));
  const dialog = await openDialog();
  expect(restoreButton(dialog)).toBeDisabled();

  answer({ ...sections(1), notices: [notice] });

  await waitFor(() => expect(restoreButton(dialog)).toBeEnabled());
  expect(dialog).toHaveTextContent(notice);
  const list = within(dialog).getByRole("list", { name: "Secret sections" });
  expect(
    within(list)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["1 secret section added since then is removed from the text."]);
});

it("says nothing about secret sections when the restore changes none", async () => {
  const dialog = await openDialog();

  await waitFor(() => expect(restoreButton(dialog)).toBeEnabled());

  expect(within(dialog).queryByRole("list")).toBeNull();
  expect(dialog).not.toHaveTextContent("shared with nobody");
});

it("doesn't offer to restore a version the server says it can't", async () => {
  preview = async () => {
    throw new ApiError(409, null, "This version can't be restored.");
  };
  const dialog = await openDialog();

  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "This version can't be restored.",
  );
  expect(restoreButton(dialog)).toBeDisabled();
});

it("names another text that changes too, and a section that stays", async () => {
  preview = async () => ({
    ...sections(0, 1),
    otherTexts: [{ field: "backstory", label: "Backstory" }],
  });
  const dialog = await openDialog();

  const list = await within(dialog).findByRole("list", {
    name: "Secret sections",
  });
  expect(
    within(list)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual([
    "1 secret section stays in this text, because that version had it in another one.",
    "Backstory changes too, because a secret section moves back from it.",
  ]);
});

it("warns about each passage that is secret now and would be open again", async () => {
  preview = async () => ({
    ...sections(0),
    exposed: ["Vela betrayed Kael."],
  });
  const dialog = await openDialog();

  const warning = await within(dialog).findByRole("region", {
    name: "Secret now",
  });
  expect(warning).toHaveTextContent(
    "This passage is in a secret section now. After the restore, everyone who can read this record will see it.",
  );
  expect(warning).toHaveTextContent("Vela betrayed Kael.");
  expect(restoreButton(dialog)).toBeEnabled();
});

it("says after a restore what is shared with nobody, until dismissed", async () => {
  const notice =
    'A secret section of the lore article "Tides" got its earlier words back and is shared with nobody until you share it again.';
  restore = async () => ({ ...entry, id: "restored", notices: [notice] });

  await confirm(await openDialog());

  expect(await screen.findByText(notice)).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByText(notice)).toBeNull();
});
