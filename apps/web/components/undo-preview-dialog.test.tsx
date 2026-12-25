import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { HistoryEntry } from "@loreum/types";
import { UndoPreviewDialog } from "./undo-preview-dialog";

const created: HistoryEntry = {
  id: "h1",
  createdAt: "2026-12-24T00:00:00.000Z",
  operation: "CREATE",
  targetModel: "Entity",
  targetId: "e1",
  operationId: "h1",
  batch: true,
  undoes: 1,
  undoneByEntryId: null,
  undoOfEntryId: null,
  reversible: true,
  actorType: "user",
  actorId: "u1",
  actorLabel: null,
  person: null,
  beforeData: null,
  afterData: null,
  record: { kind: "character", name: "Ana Holt" },
  summary: "Created character Ana Holt",
  changes: [],
};

const show = (undoes: number | null) =>
  render(
    <UndoPreviewDialog
      entry={{ ...created, undoes }}
      open
      onOpenChange={() => {}}
      onConfirm={() => {}}
      confirming={false}
    />,
  );

it("says how many records one undo of an action takes back", () => {
  show(1_100);
  expect(
    screen.getByText("Undoing this deletes character Ana Holt."),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/One undo takes back all 1,100 of them\./),
  ).toBeInTheDocument();
});

it.each([1, null])("says nothing of other records for %s", (undoes) => {
  show(undoes);
  expect(screen.queryByText(/One undo takes back/)).toBeNull();
});
