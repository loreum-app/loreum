import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { HistoryEntry, HistoryImport } from "@loreum/types";
import HistoryPage from "@/app/projects/[slug]/(standard)/history/page";
import { api, ApiError } from "@/lib/api";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "saltmere" }),
  useRouter: () => router,
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const request = vi.fn();
  return {
    ...(await importOriginal<typeof import("@/lib/api")>()),
    api: request,
    send: request,
  };
});

const entry = (id: string, fields: Partial<HistoryEntry>): HistoryEntry => ({
  id,
  createdAt: "2026-12-01T15:04:00.000Z",
  lastChangedAt: null,
  operation: "CREATE",
  targetModel: "Entity",
  targetId: id,
  operationId: null,
  batch: false,
  undoes: 1,
  import: null,
  restore: null,
  canRestoreBefore: false,
  undoing: false,
  undoneByEntryId: null,
  undoOfEntryId: null,
  reversible: true,
  actorType: "user",
  actorId: "dana",
  actorLabel: null,
  person: { id: "dana", name: "Dana" },
  contributors: [{ id: "dana", name: "Dana" }],
  restorableTexts: [],
  beforeData: null,
  afterData: null,
  record: { kind: "character", name: id },
  summary: `Created ${id}`,
  changes: [],
  ...fields,
});

const imported: HistoryImport = {
  id: "import1",
  isUndo: false,
  records: 2,
  undone: "none",
  canUndo: true,
  left: [],
  hasProgress: false,
};
const importRow = (data: Partial<HistoryImport> = {}) =>
  entry("row", {
    summary: "Imported 2 records",
    record: { kind: "import", name: null },
    reversible: false,
    import: { ...imported, ...data },
  });
const parts = ["Mara", "Oren"].map((name) => entry(name, {}));

let refuseUndo: ApiError | null;
function serve(rows: HistoryEntry[]) {
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === "/me/imports/import1/undo") {
      if (refuseUndo) throw refuseUndo;
      return {};
    }
    if (path === "/me/imports/import1") {
      return {
        result: {
          parts: [
            { historyEntryId: "a", records: 3, undo: "expired" },
            { historyEntryId: "b", records: 2, undo: "possible" },
          ],
        },
      };
    }
    if (path.endsWith("/undo")) {
      return { notices: [] };
    }
    const query = new URLSearchParams(path.split("?")[1]);
    if (query.get("import") !== "import1") {
      return { entries: rows, total: rows.length };
    }
    const offset = Number(query.get("offset"));
    return { entries: parts.slice(offset, offset + 1), total: parts.length };
  });
}
const calls = (part: string) =>
  vi
    .mocked(api)
    .mock.calls.map(([path]) => path)
    .filter((path) => path.includes(part));

beforeEach(() => {
  vi.mocked(api).mockReset();
  router.push.mockReset();
  refuseUndo = null;
});

it("opens an import to its records, more on request, and undoes one of them", async () => {
  serve([importRow()]);
  render(<HistoryPage />);
  const toggle = await screen.findByRole("button", {
    name: "Show the changes",
  });
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();

  fireEvent.click(toggle);
  await screen.findByText("Created Mara");
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  await screen.findByText("Created Oren");

  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  const before = calls("import=import1").length;
  fireEvent.click(screen.getAllByRole("button", { name: "Undo" })[1]!);
  const dialog = await screen.findByRole("dialog");
  const confirm = within(dialog).getByRole("button", { name: "Confirm undo" });
  await waitFor(() => expect(confirm).toBeEnabled());
  fireEvent.click(confirm);

  // The open list is read again.
  await waitFor(() =>
    expect(calls("import=import1").length).toBeGreaterThan(before),
  );
  expect(vi.mocked(api)).toHaveBeenCalledWith(
    "/projects/saltmere/history/Oren/undo",
    { method: "POST" },
  );
  fireEvent.click(screen.getByRole("button", { name: "Hide the changes" }));
  expect(screen.queryByText("Created Mara")).toBeNull();
});

it("undoes the whole import after saying what stays, and shows the progress on its page", async () => {
  serve([importRow()]);
  render(<HistoryPage />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Undo this import" }),
  );
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("3 records will stay as they are");

  refuseUndo = new ApiError(409, null, "Another import of yours is running.");
  fireEvent.click(within(dialog).getByRole("button", { name: "Undo" }));
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "Another import of yours is running.",
  );
  expect(router.push).not.toHaveBeenCalled();

  refuseUndo = null;
  fireEvent.click(within(dialog).getByRole("button", { name: "Undo" }));
  await waitFor(() =>
    expect(router.push.mock.calls).toEqual([["/import/import1"]]),
  );
});

it("undoes the rest of a partly undone import, one part after the other", async () => {
  serve([importRow({ undone: "partly", canUndo: false, left: ["b", "a"] })]);
  render(<HistoryPage />);
  const undoRest = await screen.findByRole("button", { name: "Undo the rest" });
  expect(screen.getByText("Imported 2 records")).toHaveTextContent(
    "(partly undone)",
  );

  fireEvent.click(undoRest);
  const dialog = await screen.findByRole("dialog");
  serve([importRow({ undone: "all", canUndo: false })]);
  const answer = vi.mocked(api).getMockImplementation()!;
  let finishSecond!: () => void;
  vi.mocked(api).mockImplementation(async (path, init) => {
    if (path === "/projects/saltmere/history/a/undo") {
      await new Promise<void>((resolve) => (finishSecond = resolve));
    }
    return answer(path, init);
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Undo" }));

  expect(await within(dialog).findByRole("status")).toHaveTextContent(
    "Undoing part 2 of 2...",
  );
  const bar = within(dialog).getByRole("progressbar");
  expect(bar).toHaveAttribute("aria-valuenow", "1");
  expect(bar).toHaveAttribute("aria-valuemax", "2");
  finishSecond();

  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Undo the rest" })).toBeNull(),
  );
  expect(calls("/history/")).toEqual([
    "/projects/saltmere/history/b/undo",
    "/projects/saltmere/history/a/undo",
  ]);
});

it.each([
  [
    "leads its author to the progress of",
    { canUndo: false, hasProgress: true },
  ],
  ["only says so to others of", { canUndo: false, hasProgress: false }],
])("%s an import that is being undone", async (_what, reader) => {
  serve([
    {
      ...importRow({ undone: "partly", left: ["a"], ...reader }),
      undoing: true,
    },
  ]);
  render(<HistoryPage />);

  expect(await screen.findByText("Imported 2 records")).toHaveTextContent(
    "(being undone)",
  );
  expect(
    screen
      .queryAllByRole("link", { name: "See the progress" })
      .map((link) => link.getAttribute("href")),
  ).toEqual(reader.hasProgress ? ["/import/import1"] : []);
  expect(screen.getByRole("button", { name: "Undo the rest" })).toBeDisabled();
});

it("follows a record of an open import that is being undone, until it is done", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    serve([importRow()]);
    const answer = vi.mocked(api).getMockImplementation()!;
    let mara = entry("Mara", { undoing: true });
    vi.mocked(api).mockImplementation(async (path, init) =>
      path.includes("import=import1")
        ? { entries: [mara], total: 1 }
        : answer(path, init),
    );
    render(<HistoryPage />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Show the changes" }),
    );
    await screen.findByText("(being undone)");

    mara = entry("Mara", { undoneByEntryId: "undo" });
    await act(() => vi.advanceTimersByTimeAsync(1_500));

    expect(await screen.findByText("(undone)")).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

it("offers no undo of an import that the reader can't undo, or of the undo of one", async () => {
  serve([
    entry("undo", {
      summary: "Undid an import of 2 records",
      import: { ...imported, isUndo: true, undone: "all", canUndo: false },
    }),
    importRow({ undone: "all", canUndo: false }),
  ]);
  render(<HistoryPage />);
  await screen.findByText("Undid an import of 2 records");

  expect(screen.getByText("Imported 2 records")).toHaveTextContent("(undone)");
  expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull();
  expect(
    screen.getAllByRole("button", { name: "Show the changes" }),
  ).toHaveLength(1);
});

it("starts a restore of the world to before the import for an admin", async () => {
  serve([{ ...importRow(), canRestoreBefore: true }]);
  render(<HistoryPage />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Restore world to before this" }),
  );

  await waitFor(() =>
    expect(vi.mocked(api)).toHaveBeenCalledWith(
      "/projects/saltmere/restores",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ beforeEntryId: "row" }),
      }),
    ),
  );
});
