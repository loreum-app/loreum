import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { api } from "@/lib/api";
import { RestoredRecords } from "./restored-records";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const entry = (id: string, name: string) => ({
  id,
  createdAt: "2026-12-01T15:04:00.000Z",
  operation: "DELETE",
  targetModel: "Entity",
  actorType: "user",
  person: null,
  record: { kind: "character", name },
  summary: `Deleted character ${name}`,
  changes: [],
});

it("reads the records of a restore a page at a time", async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ entries: [entry("one", "Kael")], total: 2 })
    .mockResolvedValueOnce({ entries: [entry("two", "Mira")], total: 2 });
  render(<RestoredRecords projectSlug="saltmere" restoreId="restore1" />);
  expect(api).not.toHaveBeenCalled();

  fireEvent.click(
    screen.getByRole("button", { name: "Show the restored records" }),
  );
  await screen.findByText("Deleted character Kael");
  fireEvent.click(screen.getByRole("button", { name: "Show more records" }));
  await screen.findByText("Deleted character Mira");

  expect(vi.mocked(api).mock.calls.map(([path]) => path)).toEqual([
    "/projects/saltmere/history?restore=restore1&limit=50&offset=0",
    "/projects/saltmere/history?restore=restore1&limit=50&offset=1",
  ]);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
