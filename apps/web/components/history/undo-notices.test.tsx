import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
