import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  HistoryEntry,
  MyWorldMembership,
  Project,
  ProjectSummaryResponse,
  WorldProblem,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { BuiltInTypeColorsValueProvider } from "@/lib/built-in-type-colors-context";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { MembershipProvider } from "@/lib/members";
import { ProjectProvider } from "@/lib/project-context";
import { AuthorDashboard } from "./author-dashboard";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => "/projects/reach",
  useParams: () => ({ slug: "reach" }),
}));

/** Whether the server has importing turned on. */
const imports = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/use-imports-available", () => ({
  useImportsAvailable: () => imports.on,
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "dana" } }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const REACH: Project = {
  id: "project-1",
  name: "Reach",
  slug: "reach",
  description: null,
  visibility: "PRIVATE",
  ownerId: "dana",
  usePronouns: false,
  kind: "VIDEO_GAME",
  playersSeePartySheets: true,
  playersSeeNpcSheets: false,
  playersSeeStoryboard: false,
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const SUMMARY: ProjectSummaryResponse = {
  name: "Reach",
  slug: "reach",
  description: null,
  counts: {
    entities: { CHARACTER: 24, LOCATION: 18, ITEM: 22 },
    entityTypes: [
      {
        id: "type-1",
        slug: "weapons",
        name: "Weapons",
        icon: null,
        color: null,
        count: 21,
      },
    ],
    untypedItems: 1,
    relationships: 41,
    loreArticles: 29,
    timelineEvents: 63,
    eras: 2,
    plotlines: 3,
    works: 2,
    tags: 5,
    quests: 12,
    maps: 3,
  },
  writing: {
    words: 48210,
    scenes: 35,
    scenesByDraftStatus: { outline: 0, drafting: 14, revising: 12, final: 9 },
  },
  attention: { charactersWithoutDescription: 6, questsWithoutGiver: 0 },
};

const EMPTY: ProjectSummaryResponse = {
  ...SUMMARY,
  counts: {
    entities: {},
    entityTypes: [{ ...SUMMARY.counts.entityTypes[0]!, count: 0 }],
    untypedItems: 0,
    relationships: 0,
    loreArticles: 0,
    timelineEvents: 0,
    eras: 0,
    plotlines: 0,
    works: 0,
    tags: 0,
    quests: 0,
    maps: 0,
  },
};

const problem = (key: string, dismissed: boolean) =>
  ({ key, dismissed }) as WorldProblem;

const RENAMED = {
  id: "entry-1",
  createdAt: "2026-12-01T10:00:00.000Z",
  lastChangedAt: null,
  operation: "UPDATE",
  targetModel: "Entity",
  targetId: "e1",
  undoneByEntryId: null,
  afterData: { type: "CHARACTER", slug: "mara-venn" },
  record: { kind: "character", name: "Mara Venn" },
  summary: "Edited description",
  changes: [],
  contributors: [],
  import: null,
} as unknown as HistoryEntry;

/** What the API answers, by path; an Error is a refusal. */
let answers: Record<string, unknown>;

beforeEach(() => {
  push.mockReset();
  imports.on = true;
  answers = {
    "/projects/reach/summary": SUMMARY,
    "/projects/reach/history": { entries: [RENAMED], total: 1 },
    "/projects/reach/consistency": {
      problems: [problem("a", false), problem("b", true)],
      entityCount: 0,
      eventCount: 0,
      cutShort: false,
    },
    "/projects/reach/quests": [],
  };
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation((async (path: string) => {
    const answer = answers[path.split("?")[0]!];
    if (answer === undefined) throw new Error(`unexpected request ${path}`);
    if (answer instanceof Error) throw answer;
    return answer;
  }) as unknown as typeof api);
});

function membership(
  role: MyWorldMembership["role"],
  extra: Partial<MyWorldMembership> = {},
): MyWorldMembership {
  return {
    world: {
      slug: "reach",
      name: "Reach",
      description: null,
      kind: "VIDEO_GAME",
      theme: "loreum",
      ownerName: "Dana",
    },
    role,
    isAdmin: role === "OWNER",
    status: "ACTIVE",
    characters: [],
    viewingAs: null,
    abilities: { comment: true, partyNotes: true, connectAi: true },
    ...extra,
  };
}

function renderDashboard({
  member = membership("OWNER"),
  project = REACH,
}: { member?: MyWorldMembership | null; project?: Project } = {}) {
  return render(
    <MembershipProvider value={member}>
      <ProjectProvider
        value={{
          project,
          setProject: vi.fn(),
          viewerReadOnly: member?.status === "READ_ONLY",
        }}
      >
        <CustomTypesValueProvider
          value={{
            types: [],
            error: null,
            reload: vi.fn(),
            upsert: vi.fn(),
            remove: vi.fn(),
          }}
        >
          <BuiltInTypeColorsValueProvider
            value={{ colors: null, error: null, setColor: vi.fn() }}
          >
            <AuthorDashboard />
          </BuiltInTypeColorsValueProvider>
        </CustomTypesValueProvider>
      </ProjectProvider>
    </MembershipProvider>,
  );
}

/** Each link inside an element, by its words, with where it leads. */
function linksIn(element: HTMLElement): [string, string | null][] {
  return within(element)
    .queryAllByRole("link")
    .map((link) => [link.textContent!, link.getAttribute("href")]);
}

/** The part of the page under a heading. */
async function part(title: string): Promise<HTMLElement> {
  const heading = await screen.findByRole("heading", { name: title });
  return heading.closest("section")!;
}

/** The names of the links, then the buttons, beside the page's title. */
function actions(): string[] {
  const header = screen.getByRole("heading", { level: 1 }).closest("header")!;
  return within(header)
    .queryAllByRole("link")
    .concat(within(header).queryAllByRole("button"))
    .map((element) => element.textContent!.trim());
}

describe("the Dashboard's figures", () => {
  it("counts each kind of record, custom types included, and links to its list", async () => {
    renderDashboard();

    const tiles = await screen.findByRole("list", {
      name: "Records in this world",
    });
    await within(tiles).findByText("Quests");
    expect(linksIn(tiles)).toEqual([
      ["Characters24", "/projects/reach/entities/characters"],
      ["Locations18", "/projects/reach/entities/locations"],
      ["Organizations0", "/projects/reach/entities/organizations"],
      ["Weapons21", "/projects/reach/entities/weapons"],
      ["Untyped items1", "/projects/reach/entities/items"],
      ["Relationships41", "/projects/reach/relationships"],
      ["Timeline events63", "/projects/reach/timeline"],
      ["Maps3", "/projects/reach/maps"],
      ["Lore articles29", "/projects/reach/lore"],
      ["Quests12", "/projects/reach/quests"],
    ]);
  });

  it("leaves quests out of a story, which has none", async () => {
    renderDashboard({ project: { ...REACH, kind: "STORY" } });

    const tiles = await screen.findByRole("list", {
      name: "Records in this world",
    });
    expect(within(tiles).queryByText("Quests")).toBeNull();
  });

  it("says how many scenes have each draft status that is used", async () => {
    renderDashboard();

    const writing = await part("Writing");
    expect(writing).toHaveTextContent("48,210words");
    expect(
      within(writing).getByRole("img", {
        name: "Scenes by draft status: 9 final, 12 revising, 14 drafting",
      }),
    ).toBeInTheDocument();
    expect(within(writing).queryByText(/Outline/)).toBeNull();
  });

  it("says why the figures didn't load and loads them again on Retry", async () => {
    answers["/projects/reach/summary"] = new ApiError(500, null, "Try later");
    renderDashboard();

    expect(await screen.findByText("Try later")).toBeInTheDocument();
    expect(await screen.findByText("Mara Venn")).toBeInTheDocument();
    answers["/projects/reach/summary"] = SUMMARY;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Characters")).toBeInTheDocument();
    expect(screen.queryByText("Try later")).toBeNull();
  });
});

describe("the Dashboard's recent changes", () => {
  it("lists the last five and links each to its record", async () => {
    renderDashboard();

    const recent = await part("Recent changes");
    const row = await within(recent).findByRole("link", { name: /Mara Venn/ });
    expect(row).toHaveTextContent("Character · Edited description");
    expect(row).toHaveAttribute(
      "href",
      "/projects/reach/entities/characters/mara-venn",
    );
    expect(api).toHaveBeenCalledWith(
      "/projects/reach/history?limit=5&offset=0",
    );
  });
});

/** Counting unlinked names takes the API seconds, so the row has no number. */
const UNLINKED_ROW = [
  "Unlinked namesNames in your writing that could link to a recordReview",
  "/projects/reach/unlinked",
];

describe("what needs attention", () => {
  it("links each problem to the place to fix it and leaves out the rest", async () => {
    renderDashboard();

    const attention = await part("Needs attention");
    await waitFor(() =>
      expect(within(attention).queryByRole("status")).toBeNull(),
    );
    expect(linksIn(attention)).toEqual([
      // The problem that an author dismissed isn't counted.
      [
        "1 consistency problemDates and facts that disagreeReview",
        "/projects/reach/consistency",
      ],
      [
        "6 characters without a descriptionShow",
        "/projects/reach/entities/characters?missing=description",
      ],
      UNLINKED_ROW,
    ]);
  });

  it("says that nothing needs attention when every count is zero", async () => {
    answers["/projects/reach/summary"] = {
      ...SUMMARY,
      attention: { charactersWithoutDescription: 0, questsWithoutGiver: 0 },
    };
    answers["/projects/reach/consistency"] = { problems: [], cutShort: false };
    renderDashboard();

    const attention = await part("Needs attention");
    expect(
      await within(attention).findByText("Nothing needs attention."),
    ).toBeInTheDocument();
    expect(linksIn(attention)).toEqual([UNLINKED_ROW]);
  });

  it("says that there are more problems than the check returned", async () => {
    answers["/projects/reach/consistency"] = {
      problems: Array.from({ length: 500 }, (_, n) =>
        problem(String(n), false),
      ),
      cutShort: true,
    };
    renderDashboard();

    expect(
      await screen.findByRole("link", { name: /^500\+ consistency problems/ }),
    ).toBeInTheDocument();
  });

  it("links to the consistency page without a number when the check is refused", async () => {
    answers["/projects/reach/summary"] = {
      ...SUMMARY,
      attention: { charactersWithoutDescription: 0, questsWithoutGiver: 0 },
    };
    answers["/projects/reach/consistency"] = new ApiError(
      429,
      null,
      "Too many requests",
    );
    renderDashboard();

    expect(
      await screen.findByRole("link", { name: /^Consistency problems/ }),
    ).toHaveAttribute("href", "/projects/reach/consistency");
    expect(screen.queryByText("Too many requests")).toBeNull();
    expect(screen.queryByText("Nothing needs attention.")).toBeNull();
  });

  it("calls its check off when the person leaves the page", async () => {
    let signal: AbortSignal | null | undefined;
    const answer = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(((path: string, init?: RequestInit) => {
      if (path !== "/projects/reach/consistency") return answer(path, init);
      signal = init?.signal;
      return new Promise(() => {});
    }) as unknown as typeof api);
    const { unmount } = renderDashboard();
    await waitFor(() => expect(signal?.aborted).toBe(false));

    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("checks the world once, though its figures load again", async () => {
    answers["/projects/reach/summary"] = new ApiError(500, null, "Try later");
    renderDashboard();
    await screen.findByRole("link", { name: /^1 consistency problem/ });
    answers["/projects/reach/summary"] = SUMMARY;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("link", { name: /^6 characters/ });

    expect(
      vi
        .mocked(api)
        .mock.calls.filter(([path]) => path === "/projects/reach/consistency"),
    ).toHaveLength(1);
  });
});

describe("the Dashboard's buttons", () => {
  it("gives the owner every action, and the wiki only once others can open it", async () => {
    renderDashboard();
    await part("Writing");
    expect(actions()).toEqual(["Import files", "Export", "Invite", "New"]);
    expect(screen.getByRole("link", { name: "Import files" })).toHaveAttribute(
      "href",
      "/import?world=reach",
    );
    expect(screen.getByRole("link", { name: "Export" })).toHaveAttribute(
      "href",
      "/projects/reach/settings/export",
    );
    expect(screen.getByRole("link", { name: "Invite" })).toHaveAttribute(
      "href",
      "/projects/reach/members?invite=1",
    );
    cleanup();

    renderDashboard({ project: { ...REACH, visibility: "UNLISTED" } });
    expect(screen.getByRole("link", { name: "Public wiki" })).toHaveAttribute(
      "href",
      "/worlds/reach",
    );
  });

  it("leaves what needs admin rights out for an author without them", async () => {
    renderDashboard({ member: membership("AUTHOR") });
    await part("Writing");

    expect(actions()).toEqual(["Import files", "New"]);
    expect(
      screen.getByRole("combobox", { name: "Who can see this world" }),
    ).toBeDisabled();
  });

  it("offers no invite while the world has no members", async () => {
    renderDashboard({ member: null });
    await part("Writing");

    expect(actions()).toEqual(["Import files", "Export", "New"]);
  });

  it("offers the owner of a read-only world only the export, and nothing to fix", async () => {
    renderDashboard({
      project: { ...REACH, readOnlySince: "2026-02-01T00:00:00.000Z" },
    });
    await part("Recent changes");

    expect(actions()).toEqual(["Export"]);
    expect(
      screen.getByRole("combobox", { name: "Who can see this world" }),
    ).toBeDisabled();
    expect(screen.queryByText("Needs attention")).toBeNull();
  });

  it("creates a record from the New menu and opens it", async () => {
    // The forms load when one is first opened, which takes longer than a
    // query waits.
    await import("./create-record-dialog");
    renderDashboard();
    await part("Writing");
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Location" }));
    fireEvent.change(await screen.findByLabelText("Name"), {
      target: { value: "Port Ansel" },
    });
    answers["/projects/reach/entities"] = {
      id: "e9",
      type: "LOCATION",
      name: "Port Ansel",
      slug: "port-ansel",
    };
    fireEvent.click(screen.getByRole("button", { name: /^Create/ }));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "/projects/reach/entities/locations/port-ansel",
      ),
    );
  }, 30_000);
});

describe("the Dashboard while the server has importing turned off", () => {
  it("offers no import beside the title", async () => {
    imports.on = false;
    renderDashboard();
    await part("Writing");

    expect(actions()).toEqual(["Export", "Invite", "New"]);
  });

  it("offers no import to start a world with", async () => {
    imports.on = false;
    answers["/projects/reach/summary"] = EMPTY;
    renderDashboard();

    expect(linksIn(await part("Add your first records"))).toEqual([]);
  });
});

describe("the Dashboard of a world without records", () => {
  it("offers ways to start in place of the figures", async () => {
    answers["/projects/reach/summary"] = EMPTY;
    renderDashboard();

    const start = await part("Add your first records");
    expect(
      within(start)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual([
      expect.stringMatching(/^Add a character/),
      expect.stringMatching(/^Add a location/),
      expect.stringMatching(/^Start a work/),
    ]);
    expect(
      within(start).getByRole("link", { name: /^Import files/ }),
    ).toHaveAttribute("href", "/import?world=reach");
    expect(
      screen.queryByRole("list", { name: "Records in this world" }),
    ).toBeNull();
    expect(screen.queryByText("Needs attention")).toBeNull();
  });

  it("offers nothing to someone who can only read it", async () => {
    answers["/projects/reach/summary"] = EMPTY;
    renderDashboard({ member: membership("AUTHOR", { status: "READ_ONLY" }) });

    expect(
      await screen.findByText("This world has no records yet."),
    ).toBeInTheDocument();
    expect(actions()).toEqual([]);
  });
});
