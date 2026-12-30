import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryEntry } from "@loreum/types";
import HistoryPage from "@/app/projects/[slug]/history/page";
import { HistorySection } from "@/components/history-section";
import { api, ApiError } from "@/lib/api";

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "saltmere" }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const request = vi.fn();
  return {
    ...(await importOriginal<typeof import("@/lib/api")>()),
    api: request,
    send: request,
  };
});

const UNDO = "/projects/saltmere/history/entry1/undo";
const BEFORE =
  "This section gets its earlier words back and will be shared with nobody until you share it again.";
const AFTER =
  'A secret section of the lore article "Tides" got its earlier words back and is shared with nobody until you share it again.';

const entry: HistoryEntry = {
  id: "entry1",
  createdAt: "2026-12-01T15:04:00.000Z",
  lastChangedAt: null,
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
  person: null,
  contributors: [],
  restorableTexts: [],
  beforeData: null,
  afterData: null,
  record: { kind: "lore article", name: "Tides" },
  summary: "Edited a secret section",
  changes: [],
};

/** Answers the routes the history uses; `preview` answers the undo's preview. */
function serve(preview: () => unknown) {
  vi.mocked(api).mockImplementation(async (path, init) => {
    if (path !== UNDO) return { entries: [entry], total: 1 };
    return init?.method === "POST"
      ? { ...entry, id: "undo", notices: [AFTER] }
      : preview();
  });
}

const confirm = (dialog: HTMLElement) =>
  within(dialog).getByRole("button", { name: "Confirm undo" });

async function openUndo() {
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  return screen.findByRole("dialog");
}

beforeEach(() => vi.mocked(api).mockReset());

describe.each([
  ["the history page", () => <HistoryPage />],
  [
    "a record's history",
    () => (
      <HistorySection
        projectSlug="saltmere"
        targetModel="LoreArticle"
        targetId="tides"
      />
    ),
  ],
])("on %s", (_where, page) => {
  it("says before and after an undo that a section is shared with nobody, until dismissed", async () => {
    serve(() => ({ notices: [BEFORE] }));
    render(page());

    const dialog = await openUndo();
    expect(await within(dialog).findByText(BEFORE)).toBeInTheDocument();
    fireEvent.click(confirm(dialog));

    expect(await screen.findByText(AFTER)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(AFTER)).toBeNull();
  });
});

it("doesn't undo before the server has said what the undo stops sharing", async () => {
  serve(() => {
    throw new ApiError(500, null, "Try later");
  });
  render(<HistoryPage />);

  const dialog = await openUndo();

  expect(confirm(dialog)).toBeDisabled();
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "Try later",
  );
  expect(confirm(dialog)).toBeDisabled();
});

describe.each([
  ["the history page", () => <HistoryPage />],
  [
    "a record's history",
    (onUndone?: () => void) => (
      <HistorySection
        projectSlug="saltmere"
        targetModel="LoreArticle"
        targetId="tides"
        onUndone={onUndone}
      />
    ),
  ],
])("an undo that takes a while, on %s", (_where, page) => {
  /** The entry as the API lists it now. */
  let listed: HistoryEntry;
  let rows: () => HistoryEntry[];
  const undos = () =>
    vi
      .mocked(api)
      .mock.calls.filter(
        ([path, init]) => path === UNDO && init?.method === "POST",
      );
  const pollOnce = () => act(() => vi.advanceTimersByTimeAsync(1_500));

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    listed = entry;
    rows = () => [listed];
    vi.mocked(api).mockImplementation(async (path, init) => {
      if (path !== UNDO) return { entries: rows(), total: 1 };
      if (init?.method !== "POST") return { notices: [] };
      listed = { ...entry, undoing: true };
      // The proxy gave up on the request; the server goes on.
      throw new TypeError("Failed to fetch");
    });
  });
  afterEach(() => vi.useRealTimers());

  it("is shown when the page is opened meanwhile, until it is done", async () => {
    listed = { ...entry, undoing: true };
    const onUndone = vi.fn();
    render(page(onUndone));

    expect(await screen.findByText("(being undone)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    await pollOnce();
    expect(screen.getByText("(being undone)")).toBeInTheDocument();
    expect(onUndone).not.toHaveBeenCalled();

    listed = { ...entry, undoneByEntryId: "undo" };
    await pollOnce();

    expect(await screen.findByText("(undone)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    const reads = vi.mocked(api).mock.calls.length;
    await pollOnce();
    expect(vi.mocked(api).mock.calls).toHaveLength(reads);
  });

  it("can't be started again after its answer was lost, and closes the dialog once it is done", async () => {
    render(page());
    const dialog = await openUndo();
    await waitFor(() => expect(confirm(dialog)).toBeEnabled());
    fireEvent.click(confirm(dialog));

    expect(await screen.findByText("(being undone)")).toBeInTheDocument();
    await pollOnce();
    expect(
      within(dialog).getByRole("button", { name: "Undoing..." }),
    ).toBeDisabled();
    expect(within(dialog).queryByRole("alert")).toBeNull();

    listed = { ...entry, undoneByEntryId: "undo" };
    await pollOnce();

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(undos()).toHaveLength(1);
  });

  /** Confirms the undo, whose answer is lost, and waits for the list. */
  async function loseTheAnswer() {
    const dialog = await openUndo();
    await waitFor(() => expect(confirm(dialog)).toBeEnabled());
    fireEvent.click(confirm(dialog));
    await screen.findByText("(being undone)");
    return dialog;
  }

  it("stays closed when the entry can be undone again later", async () => {
    render(page());
    await loseTheAnswer();
    // Something else is being undone too, so the list is read on.
    const other = { ...entry, id: "entry2", undoing: true };
    rows = () => [listed, other];
    listed = { ...entry, undoneByEntryId: "undo" };
    await pollOnce();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    listed = entry;
    await pollOnce();

    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Undo" })[0]).toBeEnabled(),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes the dialog when the entry has left the page meanwhile", async () => {
    render(page());
    await loseTheAnswer();

    rows = () => [{ ...entry, id: "entry2", summary: "Edited the tides" }];
    await pollOnce();

    expect(await screen.findByText("Edited the tides")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("(undone)")).toBeNull();
  });

  it("can't be started again while the list can't be read either", async () => {
    render(page());
    const dialog = await openUndo();
    await waitFor(() => expect(confirm(dialog)).toBeEnabled());
    rows = () => {
      throw new TypeError("Failed to fetch");
    };
    fireEvent.click(confirm(dialog));
    await pollOnce();
    expect(
      within(dialog).getByRole("button", { name: "Undoing..." }),
    ).toBeDisabled();

    rows = () => [{ ...entry, undoneByEntryId: "undo" }];
    await pollOnce();

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("is followed to its end when the list takes longer to read than the pause between two reads", async () => {
    listed = { ...entry, undoing: true };
    const answer = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(async (path, init) => {
      const now = await answer(path, init);
      await new Promise((resolve) => setTimeout(resolve, 4_000));
      return now;
    });
    render(page());
    await act(() => vi.advanceTimersByTimeAsync(4_000));
    expect(screen.getByText("(being undone)")).toBeInTheDocument();

    listed = { ...entry, undoneByEntryId: "undo" };
    // In small steps, because React renders at the end of each.
    for (let step = 0; step < 24; step += 1) {
      await act(() => vi.advanceTimersByTimeAsync(500));
    }

    expect(screen.getByText("(undone)")).toBeInTheDocument();
  });
});

it("reads the record again when its undo was done although the answer was lost", async () => {
  let listed = entry;
  vi.mocked(api).mockImplementation(async (path, init) => {
    if (path !== UNDO) return { entries: [listed], total: 1 };
    if (init?.method !== "POST") return { notices: [] };
    listed = { ...entry, undoneByEntryId: "undo" };
    throw new TypeError("Failed to fetch");
  });
  const onUndone = vi.fn();
  render(
    <HistorySection
      projectSlug="saltmere"
      targetModel="LoreArticle"
      targetId="tides"
      onUndone={onUndone}
    />,
  );
  const dialog = await openUndo();
  await waitFor(() => expect(confirm(dialog)).toBeEnabled());
  fireEvent.click(confirm(dialog));

  await waitFor(() => expect(onUndone).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each([
  ["when it is done", { undoneByEntryId: "undo" }, []],
  [
    "when only its undo is still on the page",
    null,
    [{ undoOfEntryId: "entry1" }],
  ],
])("reads the record again once, %s", async (_when, own, others) => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let rows: HistoryEntry[] = [{ ...entry, undoing: true }];
    vi.mocked(api).mockImplementation(async () => ({
      entries: rows,
      total: 1,
    }));
    const onUndone = vi.fn();
    render(
      <HistorySection
        projectSlug="saltmere"
        targetModel="LoreArticle"
        targetId="tides"
        onUndone={onUndone}
      />,
    );
    await screen.findByText("(being undone)");

    rows = [
      ...others.map((fields) => ({ ...entry, id: "undo", ...fields })),
      ...(own ? [{ ...entry, ...own }] : []),
    ];
    await act(() => vi.advanceTimersByTimeAsync(3_000));

    await waitFor(() => expect(onUndone).toHaveBeenCalledTimes(1));
  } finally {
    vi.useRealTimers();
  }
});
