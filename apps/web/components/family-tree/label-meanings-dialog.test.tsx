import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";
import { LabelMeaningsDialog } from "./label-meanings-dialog";

vi.mock("@/lib/api", async (importOriginal) => {
  const mocked = vi.fn();
  return {
    ...(await importOriginal<typeof import("@/lib/api")>()),
    api: mocked,
    apiWithHistoryEntry: async (...args: unknown[]) => ({
      data: await mocked(...args),
      historyEntryId: `entry-${mocked.mock.calls.length - 1}`,
    }),
  };
});

const sired = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `rel-${index}`,
    kind: "general",
    label: "Sire of",
    targetLabel: "Scion of",
    family: null,
    sourceEntity: { name: "Ada", type: "CHARACTER" },
    targetEntity: { name: "Cleo", type: "CHARACTER" },
  }));

async function show(
  relationships: object[],
  fail?: (attempt: number) => boolean,
) {
  let attempts = 0;
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation((async (
    _path: string,
    init?: RequestInit,
  ) => {
    if (!init) return relationships;
    attempts += 1;
    if (fail?.(attempts)) throw new ApiError(500, {}, "Try later.");
    return [];
  }) as typeof api);
  const onSaved = vi.fn();
  await act(async () => {
    render(
      <LabelMeaningsDialog
        open
        onOpenChange={vi.fn()}
        projectSlug="reach"
        onSaved={onSaved}
      />,
    );
  });
  return onSaved;
}

async function choose(words: string, meaning: string) {
  fireEvent.click(screen.getByRole("combobox", { name: words }));
  const option = await screen.findByRole("option", { name: meaning });
  // The list takes a mouse click only when it began on the option.
  fireEvent.pointerDown(option);
  fireEvent.click(option);
}

const save = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  });

const sent = () =>
  vi
    .mocked(api)
    .mock.calls.filter(([, init]) => init?.method === "PATCH")
    .map(([path, init]) => ({
      path,
      changes: JSON.parse(String(init!.body)).changes as {
        id: string;
        family: string | null;
      }[],
    }));

it("gives a label its meaning everywhere it is used, in requests the API takes", async () => {
  const onSaved = await show(sired(130));
  expect(
    screen.getByText("130 relationships, left out of the tree"),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

  await choose("What Sire of / Scion of means", "Parent");
  await save();

  expect(sent().map(({ path, changes }) => [path, changes.length])).toEqual([
    ["/projects/reach/relationships/family", 100],
    ["/projects/reach/relationships/family", 30],
  ]);
  expect(sent()[0]!.changes[0]).toEqual({ id: "rel-0", family: "parent" });
  expect(onSaved).toHaveBeenCalledWith(["entry-1", "entry-2"]);
});

it("sends only what a failed save left out, and keeps every change undoable", async () => {
  const onSaved = await show(sired(130), (attempt) => attempt === 2);
  await choose("What Sire of / Scion of means", "Parent");
  await save();
  expect(screen.getByRole("alert")).toHaveTextContent("Try later.");
  expect(onSaved).toHaveBeenLastCalledWith(["entry-1"]);

  await save();
  expect(sent().map(({ changes }) => [changes[0]!.id, changes.length])).toEqual(
    [
      ["rel-0", 100],
      ["rel-100", 30],
      ["rel-100", 30],
    ],
  );
  expect(onSaved).toHaveBeenLastCalledWith(["entry-1", "entry-3"]);
});

it("sets a group back to what its labels say", async () => {
  await show(sired(1).map((rel) => ({ ...rel, family: "parent" })));
  await choose("What Sire of / Scion of means", "Leave it to the labels");
  await save();
  expect(sent().map(({ changes }) => changes)).toEqual([
    [{ id: "rel-0", family: null }],
  ]);
});

it("takes labels as not family once the author says so", async () => {
  await show(sired(1));
  await choose("What Sire of / Scion of means", "Not family");
  await save();
  expect(sent().map(({ changes }) => changes)).toEqual([
    [{ id: "rel-0", family: "none" }],
  ]);
});
