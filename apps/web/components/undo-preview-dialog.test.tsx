import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { HistoryEntry } from "@loreum/types";
import { UndoPreviewDialog } from "./undo-preview-dialog";

vi.mock("@/lib/history", () => ({ previewUndo: async () => [] }));

const created: HistoryEntry = {
  id: "h1",
  createdAt: "2026-12-24T00:00:00.000Z",
  lastChangedAt: null,
  operation: "CREATE",
  targetModel: "Entity",
  targetId: "e1",
  operationId: "h1",
  batch: true,
  undoes: 1,
  restore: null,
  canRestoreBefore: false,
  undoing: false,
  import: null,
  undoneByEntryId: null,
  undoOfEntryId: null,
  reversible: true,
  actorType: "user",
  actorId: "u1",
  actorLabel: null,
  person: null,
  contributors: [],
  restorableTexts: [],
  beforeData: null,
  afterData: null,
  record: { kind: "character", name: "Ana Holt" },
  summary: "Created character Ana Holt",
  changes: [],
};

afterEach(() => vi.useRealTimers());

const show = async (undoes: number | null) => {
  render(
    <UndoPreviewDialog
      projectSlug="saltmere"
      entry={{ ...created, undoes }}
      open
      onOpenChange={() => {}}
      onConfirm={() => {}}
      confirming={false}
    />,
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Confirm undo" })).toBeEnabled(),
  );
};

it("says how many records one undo of an action takes back", async () => {
  await show(1_100);
  expect(
    screen.getByText("Undoing this deletes character Ana Holt."),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/These 1,100 records were changed together/),
  ).toBeInTheDocument();
});

it.each([1, null])("says nothing of other records for %s", async (undoes) => {
  await show(undoes);
  expect(screen.queryByText(/One undo takes back/)).toBeNull();
});

it("says after a moment that a long undo goes on, without a number for how far it is", async () => {
  vi.useFakeTimers();
  render(
    <UndoPreviewDialog
      projectSlug="saltmere"
      entry={{ ...created, undoes: 1_100 }}
      open
      onOpenChange={() => {}}
      onConfirm={() => {}}
      confirming
    />,
  );
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(screen.queryByRole("progressbar")).toBeNull();

  await act(() => vi.advanceTimersByTimeAsync(1_000));

  expect(screen.getByRole("status")).toHaveTextContent(
    /^Undoing 1,100 records\.\.\..*single step/,
  );
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
  expect(screen.getByRole("button", { name: "Undoing..." })).toBeDisabled();
});
