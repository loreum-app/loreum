import { beforeEach, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { RestorePreviewSummary, WorldRestore } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import RestorePage from "@/app/projects/[slug]/(narrow)/history/restore/[id]/page";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));
vi.mock("@/lib/use-route-params", () => ({
  useRouteParams: () => ({ slug: "saltmere", id: "restore1" }),
  useDecodedPathname: () => "/projects/saltmere/history/restore/restore1",
}));

const PATH = "/projects/saltmere/restores/restore1";
const tides = { kind: "lore article", name: "Tides" };
const dana = { id: "dana", name: "Dana" };

const summary = (
  overrides: Partial<RestorePreviewSummary> = {},
): RestorePreviewSummary => ({
  seen: "12/0",
  counts: [
    { heading: "back", kind: "character", count: 3 },
    { heading: "changed", kind: "lore article", count: 1 },
  ],
  flagged: { unshared: 0, readable: 0, lostPictures: 0 },
  readers: null,
  losesPlayer: [],
  sittings: [],
  exposures: [],
  unsavedTexts: [],
  people: [],
  writing: [],
  becomesPrivate: false,
  alsoReadable: [],
  unexplained: [],
  taken: [],
  ...overrides,
});

const restore = (overrides: Partial<WorldRestore> = {}): WorldRestore => ({
  id: "restore1",
  status: "ready",
  at: "2026-12-01T15:04:00.000Z",
  before: "Deleted character Mira",
  undoes: null,
  person: dana,
  startedAt: "2026-12-02T10:00:00.000Z",
  expiresAt: "2026-12-03T10:00:00.000Z",
  message: null,
  preview: summary(),
  ...overrides,
});

let stored: WorldRestore;
const requests = vi.fn<(method: string, body: unknown) => WorldRestore>();

beforeEach(() => {
  requests.mockReset();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async (path, init) => {
    if (path.startsWith(`${PATH}/records`)) return { records: [], total: 0 };
    if (!init?.method) return stored;
    stored = requests(
      `${init.method} ${path.slice(PATH.length)}`.trim(),
      init.body && JSON.parse(init.body as string),
    );
    return stored;
  });
});

async function open(overrides: Partial<WorldRestore> = {}) {
  stored = restore(overrides);
  render(<RestorePage />);
  await screen.findByRole("heading", {
    level: 1,
    name: /^(Restore|Undo the restore) to/,
  });
}
const button = () => screen.getByRole("button", { name: "Restore this world" });

it("confirms the preview that the author saw", async () => {
  await open();
  requests.mockReturnValue(restore({ status: "done", preview: null }));

  fireEvent.click(button());
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("This changes 4 records.");
  expect(requests).not.toHaveBeenCalled();
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Restore this world" }),
  );

  await waitFor(() =>
    expect(requests).toHaveBeenCalledWith("POST /apply", { seen: "12/0" }),
  );
  expect(await screen.findByText(/^Your world is back to/)).toBeVisible();
});

it("says that nothing would change, and has nothing to confirm", async () => {
  await open({ preview: summary({ counts: [] }) });

  expect(
    screen.getByText("Nothing would change, so there is nothing to restore."),
  ).toBeVisible();
  expect(button()).toBeDisabled();
  expect(
    screen.queryByRole("heading", { name: "Every record" }),
  ).not.toBeInTheDocument();
});

it("waits for a decision about words that are secret now", async () => {
  const exposure = {
    key: "LoreArticle:tides",
    record: tides,
    passages: ["The king murdered his brother."],
    more: 0,
    comesBack: false,
    choice: null,
  };
  await open({ preview: summary({ exposures: [exposure] }) });
  expect(button()).toBeDisabled();
  expect(
    screen.getByText("The king murdered his brother."),
  ).toBeInTheDocument();
  requests.mockReturnValue(
    restore({
      preview: summary({ exposures: [{ ...exposure, choice: "keep" }] }),
    }),
  );

  fireEvent.click(
    screen.getByRole("radio", { name: "Keep the name and texts it has now" }),
  );

  await waitFor(() => expect(button()).toBeEnabled());
  expect(requests).toHaveBeenCalledWith("PATCH", {
    texts: { "LoreArticle:tides": "keep" },
  });
});

it("can't be confirmed while the history doesn't explain a record", async () => {
  await open({ preview: summary({ unexplained: [tides] }) });

  expect(button()).toBeDisabled();
  expect(screen.getByText("Tides (lore article)")).toBeInTheDocument();
});

it("can't be confirmed while a part of a record can't come back", async () => {
  await open({ preview: summary({ taken: [tides] }) });

  expect(button()).toBeDisabled();
  expect(screen.getByText("Tides (lore article)")).toBeInTheDocument();
});

it("offers to bring a record back without its secret words", async () => {
  const exposure = {
    key: "LoreArticle:tides",
    record: tides,
    passages: ["The king murdered his brother."],
    more: 3,
    comesBack: true,
    choice: null,
  };
  await open({ preview: summary({ exposures: [exposure] }) });

  expect(screen.getByText("And 3 more.")).toBeInTheDocument();
  expect(
    screen
      .getAllByRole("radio")
      .map((radio) => radio.parentElement!.textContent),
  ).toEqual([
    "Bring it back without showing the words",
    "Bring it back and show the words",
  ]);
});

it("warns about readers, players, shared secrets and other authors", async () => {
  await open({
    preview: summary({
      flagged: { unshared: 1, readable: 2, lostPictures: 1 },
      readers: "public",
      losesPlayer: [{ character: "Kael", players: ["Vela", "Ravi"] }],
      unsavedTexts: [tides],
      people: [{ person: dana, records: 4 }],
      writing: [{ id: "ravi", name: "Ravi" }],
      becomesPrivate: true,
      alsoReadable: ["Plans"],
    }),
  });

  const section = screen.getByRole("region", { name: "Before you restore" });
  expect(
    within(section)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual([
    "2 records come back where anyone can see them.",
    "Your readers can't open these now, and could afterwards: Plans.",
    "Secrets of 1 record will be shared with nobody until you share them again.",
    "The world becomes private, because your story cutoff can mean another day in the earlier calendar. Set the cutoff again before you publish the world.",
    "Kael goes away, and Vela and Ravi lose this character.",
    "Words that couldn't be saved are lost in Tides (lore article).",
    "Pictures of 1 record don't come back, because their files are gone.",
    "This takes back changes by Dana (4 records).",
    "Ravi has changed something in the last minutes.",
    "Sharing, comments, notes, members and settings stay as they are.",
  ]);
});

it("lists only the records that readers can see while that is switched on", async () => {
  await open({
    preview: summary({
      flagged: { unshared: 0, readable: 2, lostPictures: 0 },
      readers: "players",
    }),
  });
  const toggle = screen.getByRole("button", { name: "Readers can see it (2)" });
  const lastRead = () =>
    vi
      .mocked(api)
      .mock.calls.map(([path]) => path)
      .filter((path) => path.startsWith(`${PATH}/records`))
      .at(-1);

  fireEvent.click(toggle);
  await waitFor(() => expect(lastRead()).toBe(`${PATH}/records?flag=readable`));
  expect(toggle).toHaveAttribute("aria-pressed", "true");

  fireEvent.click(toggle);
  await waitFor(() => expect(lastRead()).toBe(`${PATH}/records?`));
  expect(toggle).toHaveAttribute("aria-pressed", "false");
});

it("says that it undoes a restore, from the title to the end", async () => {
  const undo = { undoes: "2026-11-20T09:00:00.000Z" };
  await open(undo);
  expect(
    screen.getByText("Your world goes back to how it was before that restore."),
  ).toBeVisible();
  expect(screen.queryByText(/^The next change/)).not.toBeInTheDocument();
  requests.mockReturnValue(restore({ ...undo, status: "done", preview: null }));

  fireEvent.click(screen.getByRole("button", { name: "Undo the restore" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Undo the restore?",
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Undo the restore" }),
  );

  expect(await screen.findByText(/^The restore is undone/)).toBeVisible();
});

it("names whose pictures are lost when nothing else would change", async () => {
  await open({
    preview: summary({
      counts: [],
      flagged: { unshared: 0, readable: 0, lostPictures: 1 },
    }),
  });

  const section = screen.getByRole("region", { name: "What changes" });
  expect(section).toHaveTextContent(
    "Nothing would change, so there is nothing to restore. Pictures of 1 record can't come back, because their files are gone.",
  );
  expect(button()).toBeDisabled();
  expect(
    screen.getByRole("region", { name: "Every record" }),
  ).toBeInTheDocument();
});

it("says why a restore has to be confirmed again", async () => {
  await open({ message: "The world was changed after this preview was made." });

  expect(screen.getByRole("alert")).toHaveTextContent(
    "The world was changed after this preview was made.",
  );
  expect(button()).toBeEnabled();
});

it("keeps asking while a job works on the restore", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    await open({ status: "applying", preview: null });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nobody can change it until this is done.",
    );

    stored = restore({ status: "failed", preview: null, message: "Failed." });
    await vi.advanceTimersByTimeAsync(2_000);

    expect(await screen.findByRole("alert")).toHaveTextContent("Failed.");
  } finally {
    vi.useRealTimers();
  }
});

it("shows what the server says when the restore can't start", async () => {
  await open();
  requests.mockImplementation(() => {
    throw new ApiError(429, null, "A world can be restored 5 times a day.");
  });

  fireEvent.click(button());
  fireEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", {
      name: "Restore this world",
    }),
  );

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "A world can be restored 5 times a day.",
  );
});
