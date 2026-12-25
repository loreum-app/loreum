import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { api } from "@/lib/api";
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

it("gives a label its meaning everywhere it is used, in requests the API takes", async () => {
  vi.mocked(api).mockImplementation((async (
    _path: string,
    init?: RequestInit,
  ) => (init ? [] : sired(130))) as typeof api);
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
  expect(screen.getByText("130 relationships")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

  fireEvent.click(
    screen.getByRole("combobox", { name: "What Sire of / Scion of means" }),
  );
  const option = await screen.findByRole("option", { name: "Parent" });
  // The list takes a mouse click only when it began on the option.
  fireEvent.pointerDown(option);
  fireEvent.click(option);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  });

  const sent = vi
    .mocked(api)
    .mock.calls.filter(([, init]) => init?.method === "PATCH")
    .map(([path, init]) => ({ path, ...JSON.parse(String(init!.body)) }));
  expect(sent.map(({ path, changes }) => [path, changes.length])).toEqual([
    ["/projects/reach/relationships/family", 100],
    ["/projects/reach/relationships/family", 30],
  ]);
  expect(sent[0].changes[0]).toEqual({ id: "rel-0", family: "parent" });
  expect(onSaved).toHaveBeenCalledWith(["entry-1", "entry-2"]);
});
