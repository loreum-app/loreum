import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ImportRecord,
  ImportReview,
  ImportTable,
  WorldImport,
} from "@loreum/types";
import { ApiError, api } from "@/lib/api";
import ImportDetailPage from "./page";

const router = { push: vi.fn(), replace: vi.fn() };
const user = { id: "u1" };

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ importId: "i1" }),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user, loading: false }),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));
const mockedApi = vi.mocked(api);

const record = (given: Partial<ImportRecord>): ImportRecord => ({
  key: "n1",
  name: "Mara",
  kind: "CHARACTER",
  group: "People",
  place: { file: "People/Mara.md" },
  secret: false,
  secretTexts: 0,
  pictures: 0,
  clash: null,
  action: "create",
  saved: false,
  ...given,
});

const review = (given: Partial<ImportReview> = {}): ImportReview => ({
  records: [
    record({}),
    record({
      key: "n2",
      name: "Tam",
      clash: "world",
      action: "skip",
      place: { file: "People/Tam.md" },
    }),
  ],
  counts: [{ kind: "CHARACTER", create: 1, update: 0 }],
  skipped: 1,
  audience: "members",
  open: 1,
  newTypes: [],
  warnings: [],
  moreWarnings: 0,
  pictures: { count: 0, bytes: 0, fit: true },
  refusal: null,
  history: {
    entries: 1,
    limit: 25_000,
    losesEarlier: false,
    canUndoAll: true,
  },
  ...given,
});

const imported = (given: Partial<WorldImport> = {}): WorldImport => ({
  id: "i1",
  state: "READY",
  source: "MARKDOWN",
  files: [{ name: "vault.zip", byteSize: 100 }],
  world: { slug: "saltmere", name: "Saltmere" },
  newWorldName: null,
  progress: { done: 0, total: 0, secondsLeft: null },
  error: null,
  choices: {},
  tables: [],
  review: given.state && given.state !== "READY" ? null : review(),
  result: null,
  createdAt: "2026-12-24T00:00:00.000Z",
  expiresAt: "2026-12-31T00:00:00.000Z",
  ...given,
});

/** What the API has; each request answers with it. */
let stored: WorldImport;
let sent: { path: string; body: unknown }[];

beforeEach(() => {
  vi.clearAllMocks();
  window.scrollTo = vi.fn() as typeof window.scrollTo;
  vi.useRealTimers();
  stored = imported();
  sent = [];
  mockedApi.mockImplementation(async (path, options) => {
    if (path.endsWith("/entity-types")) return [{ name: "Ships" }] as never;
    if (options?.method) {
      const body = options.body ? JSON.parse(options.body as string) : null;
      sent.push({ path: `${options.method} ${path}`, body });
      if (path.endsWith("/choices")) stored = { ...stored, choices: body };
    }
    return stored as never;
  });
});

describe("the review", () => {
  it("names what will be saved, and saves only after the button is pressed", async () => {
    render(<ImportDetailPage />);
    const counts = await screen.findByRole("table");
    expect(
      within(counts).getByRole("row", { name: "Characters 1 0" }),
    ).toBeInTheDocument();
    expect(sent).toEqual([]);

    stored = imported({
      state: "SAVING",
      progress: { done: 0, total: 1, secondsLeft: null },
    });
    fireEvent.click(screen.getByRole("button", { name: "Import 1 record" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Importing: 0 of 1",
    );
    expect(sent.map(({ path }) => path)).toEqual(["POST /me/imports/i1/save"]);
  });

  it("says beside the button how many records everyone will read, only for a world they can open", async () => {
    const { unmount } = render(<ImportDetailPage />);
    await screen.findByRole("button", { name: "Import 1 record" });
    expect(screen.queryByText(/can be read by everyone/)).toBeNull();
    unmount();
    stored = imported({ review: review({ audience: "public", open: 1_200 }) });
    render(<ImportDetailPage />);
    const save = await screen.findByRole("button", { name: "Import 1 record" });
    expect(save.parentElement).toHaveTextContent(
      "1,200 of these records can be read by everyone, because the world is public.",
    );
  });

  it("imports everything hidden with one switch, which then decides for each record", async () => {
    render(<ImportDetailPage />);
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Import everything hidden" }),
    );
    await waitFor(() => expect(sent[0]!.body).toEqual({ allSecret: true }));
    await waitFor(() =>
      expect(
        screen.getByRole("checkbox", { name: "Hidden: Mara" }),
      ).toHaveAttribute("aria-disabled", "true"),
    );
  });

  it("changes every record that clashes with the world at once", async () => {
    render(<ImportDetailPage />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Update the existing records",
      }),
    );
    await waitFor(() =>
      expect(sent).toEqual([
        {
          path: "PUT /me/imports/i1/choices",
          body: { records: { n2: { action: "update" } } },
        },
      ]),
    );
  });

  it("changes one record of a folder to an organization, and keeps that when the folder changes", async () => {
    render(<ImportDetailPage />);
    const typeOfTam = await screen.findByRole("button", {
      name: "Type of Tam",
    });
    expect(typeOfTam).toHaveTextContent("Character");
    fireEvent.click(typeOfTam);
    fireEvent.click(
      await screen.findByRole("button", { name: "Organization" }),
    );
    await waitFor(() =>
      expect(sent.map(({ body }) => body)).toEqual([
        { records: { n2: { kind: "ORGANIZATION" } } },
      ]),
    );

    fireEvent.click(screen.getByLabelText(/^People/));
    fireEvent.click(await screen.findByRole("button", { name: "Location" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.body).toEqual({
      records: { n2: { kind: "ORGANIZATION" } },
      groups: { People: { kind: "LOCATION" } },
    });
    expect(
      screen.getByRole("button", { name: "Type of Tam" }),
    ).toHaveTextContent("Organization");
  });

  it("keeps the choices made while an earlier one is sent", async () => {
    render(<ImportDetailPage />);
    const mara = await screen.findByRole("checkbox", { name: "Hidden: Mara" });
    fireEvent.click(mara);
    fireEvent.click(screen.getByRole("checkbox", { name: "Hidden: Tam" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.body).toEqual({
      records: { n1: { secret: true }, n2: { secret: true } },
    });
  });

  it("shows why a choice was refused and goes back to what the API has", async () => {
    render(<ImportDetailPage />);
    const hide = await screen.findByRole("checkbox", { name: "Hidden: Mara" });
    mockedApi.mockRejectedValueOnce(new ApiError(400, {}, "Not possible."));
    fireEvent.click(hide);
    expect(await screen.findByRole("alert")).toHaveTextContent("Not possible.");
    expect(
      screen.getByRole("checkbox", { name: "Hidden: Mara" }),
    ).not.toBeChecked();
  });

  it("can't be saved while the pictures don't fit, until they are left out", async () => {
    stored = imported({
      review: review({ pictures: { count: 2, bytes: 5_000, fit: false } }),
    });
    render(<ImportDetailPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "doesn't have enough image storage",
    );
    expect(
      screen.getByRole("button", { name: "Import 1 record" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Import the pictures/ }),
    );
    await waitFor(() => expect(sent[0]!.body).toEqual({ pictures: false }));
  });

  it("shows a refused save beside the button, until something changes", async () => {
    render(<ImportDetailPage />);
    const button = await screen.findByRole("button", {
      name: "Import 1 record",
    });
    mockedApi.mockRejectedValueOnce(new ApiError(409, {}, "One at a time."));
    fireEvent.click(button);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("One at a time.");
    expect(button.parentElement).toContainElement(alert);
    expect(button).toBeEnabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "Hidden: Mara" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("can't be saved while the plan has no room for the world", async () => {
    stored = imported({
      review: review({ refusal: "Your plan allows 1 project." }),
    });
    render(<ImportDetailPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your plan allows 1 project.",
    );
    expect(
      screen.getByRole("button", { name: "Import 1 record" }),
    ).toBeDisabled();
  });

  it("says what the plan's history limit means only when it matters", async () => {
    const { unmount } = render(<ImportDetailPage />);
    await screen.findByText("What will be imported");
    expect(screen.queryByText(/to the world's history/)).toBeNull();
    unmount();

    stored = imported({
      review: review({
        history: {
          entries: 1_500,
          limit: 2_000,
          losesEarlier: true,
          canUndoAll: false,
        },
      }),
    });
    render(<ImportDetailPage />);
    expect(
      await screen.findByText(
        /adds about 1,500 changes to the world's history/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Importing removes the oldest changes from the history/),
    ).toBeInTheDocument();
    expect(screen.getByText(/too large to undo completely/)).toHaveTextContent(
      "the last 2,000 changes on this world's plan",
    );
  });

  const spreadsheet = (given: Partial<ImportTable> = {}) =>
    imported({
      source: "SPREADSHEET",
      tables: [
        {
          id: "t0",
          file: "people.csv",
          sheet: null,
          rowCount: 1,
          kind: "CHARACTER",
          columns: [
            { index: 0, heading: "Name", samples: ["Mara"], use: "name" },
            { index: 1, heading: "Plans", samples: ["Flee"], use: "field" },
          ],
          ...given,
        },
      ],
    });

  /** The menu for the Plans column, as its groups with their options. */
  const placesForPlans = async () => {
    fireEvent.click(
      await screen.findByRole("combobox", { name: "Where Plans goes" }),
    );
    const menu = await screen.findByRole("listbox");
    return within(menu)
      .getAllByRole("group")
      .map((group) => ({
        group: document.getElementById(group.getAttribute("aria-labelledby")!)!
          .textContent,
        options: within(group)
          .getAllByRole("option")
          .map((option) => option.getAttribute("aria-label")),
      }));
  };

  it("groups the places a character's column can go, and names the field by the heading", async () => {
    stored = spreadsheet();
    render(<ImportDetailPage />);
    expect(await placesForPlans()).toEqual([
      {
        group: "Part of the record",
        options: [
          "Name",
          "Summary",
          "Description",
          "Backstory",
          "Tags",
          "Other names",
        ],
      },
      { group: "Only authors see", options: ["Notes", "Secrets"] },
      {
        group: "Other",
        options: [
          'Field "Plans"',
          "Marks hidden records (yes/no)",
          "Don't import",
        ],
      },
    ]);
  });

  it("offers a category and no other names for lore articles", async () => {
    stored = spreadsheet({ kind: "ARTICLE" });
    render(<ImportDetailPage />);
    expect((await placesForPlans())[0]).toEqual({
      group: "Part of the record",
      options: [
        "Name",
        "Summary",
        "Description",
        "Backstory",
        "Tags",
        "Category",
      ],
    });
  });

  it("says that a category isn't imported for a character", async () => {
    stored = spreadsheet({
      columns: [
        { index: 0, heading: "Name", samples: ["Mara"], use: "name" },
        { index: 1, heading: "Category", samples: ["Crew"], use: "category" },
      ],
    });
    render(<ImportDetailPage />);
    const menu = await screen.findByRole("combobox", {
      name: "Where Category goes",
    });
    expect(menu).toHaveTextContent("Category");
    expect(menu).toHaveAccessibleDescription(
      "Only lore articles have a category, so this column isn't imported.",
    );
  });

  it("matches the columns of a spreadsheet only when they are applied", async () => {
    stored = spreadsheet();
    render(<ImportDetailPage />);
    fireEvent.click(
      await screen.findByRole("combobox", { name: "Where Plans goes" }),
    );
    const secrets = await screen.findByRole("option", { name: "Secrets" });
    fireEvent.pointerDown(secrets);
    fireEvent.click(secrets);
    expect(sent).toEqual([]);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Apply changes",
      }),
    );
    await waitFor(() =>
      expect(sent[0]!.body).toEqual({
        tables: { t0: { columns: { "1": "secrets" } } },
      }),
    );
  });
});

it("looks again while the files are being read", async () => {
  vi.useFakeTimers();
  stored = imported({ state: "READING" });
  render(<ImportDetailPage />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByRole("status")).toHaveTextContent("Reading the files");
  stored = imported();
  await act(() => vi.advanceTimersByTimeAsync(2_000));
  expect(screen.getByText("What will be imported")).toBeInTheDocument();
});

it("says about how long saving still takes", async () => {
  stored = imported({
    state: "SAVING",
    progress: { done: 200, total: 1_400, secondsLeft: 170 },
  });
  render(<ImportDetailPage />);
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Importing: 200 of 1,400, about 3 minutes left",
  );
});

describe("the result", () => {
  const result = {
    created: 150,
    updated: 0,
    pictures: 0,
    parts: [
      { historyEntryId: "h1", records: 100, undo: "possible" as const },
      { historyEntryId: "h2", records: 50, undo: "possible" as const },
    ],
    warnings: [],
    moreWarnings: 0,
  };

  const undoImport = async () => {
    fireEvent.click(
      await screen.findByRole("button", { name: "Undo this import" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  };

  it("shows which part is being undone, and that the import is undone", async () => {
    stored = imported({ state: "DONE", result });
    render(<ImportDetailPage />);
    await screen.findByRole("button", { name: "Undo this import" });
    stored = imported({
      state: "UNDOING",
      result,
      progress: { done: 1, total: 3, secondsLeft: 40 },
    });
    await undoImport();

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Undoing part 2 of 3, less than a minute left",
    );
    expect(screen.getByText(/You can leave this page/)).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "1",
    );
    expect(sent.map(({ path }) => path)).toEqual(["POST /me/imports/i1/undo"]);

    stored = imported({
      state: "DONE",
      result: {
        ...result,
        created: 0,
        parts: result.parts.map((part) => ({ ...part, undo: "done" })),
      },
    });
    expect(
      await screen.findByText("The import was undone", {}, { timeout: 4_000 }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Undo this import" }),
    ).toBeNull();
  });

  it("says in the dialog why an undo can't start", async () => {
    stored = imported({ state: "DONE", result });
    render(<ImportDetailPage />);
    await screen.findByRole("button", { name: "Undo this import" });
    mockedApi.mockRejectedValueOnce(new ApiError(409, {}, "One at a time."));
    await undoImport();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "One at a time.",
    );
  });

  it("offers the rest after an undo that stopped partway, and says why", async () => {
    stored = imported({
      state: "DONE",
      error: "Tam was changed. Loreum undid 1 of 2 parts of this import.",
      result: {
        ...result,
        parts: [result.parts[0]!, { ...result.parts[1]!, undo: "done" }],
      },
    });
    render(<ImportDetailPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loreum undid 1 of 2 parts",
    );
    expect(
      screen.getByRole("button", { name: "Undo this import" }),
    ).toBeInTheDocument();
  });

  it("says before an undo how many records it can't reach", async () => {
    stored = imported({
      state: "DONE",
      result: {
        ...result,
        parts: [{ ...result.parts[0]!, undo: "beyond" }, result.parts[1]!],
      },
    });
    render(<ImportDetailPage />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Undo this import" }),
    );
    expect(
      await screen.findByText(/100 records can't be undone, because/),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.path).toBe("POST /me/imports/i1/undo");
    expect(screen.queryByText("The import was undone")).toBeNull();
  });

  it("offers no undo when the history doesn't go back that far", async () => {
    stored = imported({
      state: "DONE",
      result: {
        ...result,
        parts: result.parts.map((part) => ({ ...part, undo: "expired" })),
      },
    });
    render(<ImportDetailPage />);
    await screen.findByText("The import is done");
    expect(
      screen.queryByRole("button", { name: "Undo this import" }),
    ).toBeNull();
  });

  it("counts only what is still to be saved after saving stopped", async () => {
    stored = imported({
      review: review({
        records: [
          record({ secret: true, secretTexts: 2, saved: true }),
          record({ key: "n2", name: "Tam", secret: true, secretTexts: 1 }),
        ],
      }),
      result: { ...result, created: 1, parts: [result.parts[0]!] },
    });
    render(<ImportDetailPage />);
    expect(
      await screen.findByText(/^1 hidden record and 1 secret text\./),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Press Import to add the remaining records to Saltmere/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nothing is added to/)).toBeNull();
  });

  it("says that a part is saved when saving stopped", async () => {
    stored = imported({
      result: { ...result, created: 100, parts: [result.parts[0]!] },
      error: "Tam (People/Tam.md) couldn't be saved.",
    });
    render(<ImportDetailPage />);
    expect(
      await screen.findByText("Part of the import is done"),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("couldn't be saved");
    expect(
      screen.getByText(/Press Import below to add the rest/),
    ).toBeInTheDocument();
  });
});
