import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { fetchHistory } from "@/lib/history";
import HistoryPage from "./page";

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "saltmere" }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/lib/history", () => ({
  fetchHistory: vi.fn(),
}));

it("names the buttons that turn the pages", async () => {
  vi.mocked(fetchHistory).mockResolvedValue({
    entries: [
      {
        id: "one",
        createdAt: "2026-12-01T15:04:00.000Z",
        lastChangedAt: null,
        operation: "UPDATE",
        targetModel: "Tag",
        targetId: "tag",
        operationId: null,
        batch: false,
        undoes: 1,
        import: null,
        restore: null,
        canRestoreBefore: false,
        undoing: false,
        undoneByEntryId: null,
        undoOfEntryId: null,
        reversible: false,
        actorType: "user",
        actorId: "dana",
        actorLabel: null,
        person: null,
        contributors: [],
        restorableTexts: [],
        beforeData: null,
        afterData: null,
        record: { kind: "tag", name: "coast" },
        summary: "Renamed the tag",
        changes: [],
      },
    ],
    total: 120,
  });
  render(<HistoryPage />);

  const next = await screen.findByRole("button", { name: "Next page" });
  expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
  fireEvent.click(next);

  await waitFor(() =>
    expect(vi.mocked(fetchHistory).mock.lastCall?.[1].offset).toBe(50),
  );
  expect(screen.getByRole("button", { name: "Previous page" })).toBeEnabled();
});
