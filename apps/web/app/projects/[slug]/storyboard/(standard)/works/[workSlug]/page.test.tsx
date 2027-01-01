import {
  act,
  fireEvent,
  render as renderInDocument,
  screen,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import type { Project, WorldKind } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import WorkDetailPage from "./page";

const router = { replace: vi.fn(), push: vi.fn() };
/** The page's address; renaming the work moves to a new one. */
const route = { slug: "reach", workSlug: "the-drowned-bell" };

/** The params object Next returns, new only when the address changes. */
let params = { ...route };

vi.mock("next/navigation", () => ({
  useParams: () => {
    if (params.workSlug !== route.workSlug) params = { ...route };
    return params;
  },
  useRouter: () => router,
  usePathname: () => "/projects/reach/storyboard/works/the-drowned-bell",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const WORK_URL = "/projects/reach/storyboard/works/the-drowned-bell";
const RENAMED_URL = "/projects/reach/storyboard/works/the-sunken-bell";

const work = {
  id: "work-1",
  title: "The Drowned Bell",
  slug: "the-drowned-bell",
  synopsis: "A bell rings under the bay.",
  status: "drafting",
  format: "NOVEL",
  chronologicalOrder: 1,
  releaseOrder: 1,
  publishManuscript: false,
  chapters: [
    { id: "chapter-1", title: "Low Water", sequenceNumber: 1, notes: null },
  ],
};

const project: Project = {
  id: "project-1",
  name: "Reach",
  slug: "reach",
  description: null,
  visibility: "PRIVATE",
  ownerId: "user-1",
  usePronouns: false,
  kind: "STORY",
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

/** Only a game's world has quests. */
let worldKind: WorldKind = "STORY";

/** Renders inside the project layout, which provides the project. */
function render(ui: React.ReactElement) {
  return renderInDocument(ui, {
    wrapper: ({ children }) => (
      <ProjectProvider
        value={{
          project: { ...project, kind: worldKind },
          setProject: () => {},
        }}
      >
        {children}
      </ProjectProvider>
    ),
  });
}

/** The API as the page sees it; a PATCH answers with the merged record. */
function serve(url: string, init?: RequestInit): Promise<unknown> {
  if (init?.method === "PATCH") {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    const slug =
      typeof body.title === "string" && body.title !== work.title
        ? "the-sunken-bell"
        : work.slug;
    return Promise.resolve({ ...work, ...body, slug });
  }
  if (url === WORK_URL) return Promise.resolve(work);
  if (url === RENAMED_URL) {
    return Promise.resolve({
      ...work,
      title: "The Sunken Bell",
      slug: "the-sunken-bell",
    });
  }
  if (url.includes("/history?")) {
    return Promise.resolve({ entries: [], total: 0 });
  }
  if (
    url.includes("/scenes?workId=") ||
    url.endsWith("/entities") ||
    url.endsWith("/timeline") ||
    url.endsWith("/plotlines")
  ) {
    return Promise.resolve([]);
  }
  // Reference lookups while the editor renders find nothing.
  return Promise.resolve({});
}

/** Each PATCH the page sent, as its URL and parsed body. */
function patches() {
  return vi
    .mocked(api)
    .mock.calls.filter(([, init]) => init?.method === "PATCH")
    .map(([url, init]) => [url, JSON.parse(String(init?.body))]);
}

/**
 * Renders and waits for the page to load. The page requests the work, then
 * renders it; the async act waits for the mocked request and every render it
 * causes, so the test doesn't poll against a one-second timeout that a busy
 * worker can outlast.
 */
async function renderLoaded(ui: React.ReactElement) {
  let rendered!: ReturnType<typeof render>;
  await act(async () => {
    rendered = render(ui);
  });
  return rendered;
}

async function renderPage() {
  render(<WorkDetailPage />);
  await screen.findByRole("heading", { level: 1, name: "The Drowned Bell" });
}

beforeEach(() => {
  window.localStorage.clear();
  route.workSlug = "the-drowned-bell";
  worldKind = "STORY";
  router.replace.mockReset();
  router.push.mockReset();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(serve as typeof api);
});

describe("quests in the outline", () => {
  const part = (chapterId: string) => ({
    chapterId,
    title: "A part",
    workTitle: "A work",
    workSlug: "a-work",
  });
  const quests = [
    {
      id: "q1",
      name: "First Berth",
      slug: "first-berth",
      part: part("chapter-1"),
    },
    { id: "q2", name: "Elsewhere", slug: "elsewhere", part: part("chapter-9") },
    { id: "q3", name: "Unplaced", slug: "unplaced", part: null },
  ];

  /** Serves the page with `answer` for the world's quests. */
  function serveQuests(answer: () => Promise<unknown>) {
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) =>
      url === "/projects/reach/quests"
        ? answer()
        : serve(url, init)) as typeof api);
  }

  const questLinks = () =>
    screen
      .queryAllByRole("link")
      .filter((link) => link.getAttribute("href")?.includes("/quests/"))
      .map((link) => [link.textContent, link.getAttribute("href")]);

  it("shows each part's quests as links to them", async () => {
    worldKind = "VIDEO_GAME";
    serveQuests(async () => quests);
    await renderPage();

    await screen.findByRole("link", { name: "First Berth" });
    expect(questLinks()).toEqual([
      ["First Berth", "/projects/reach/quests/first-berth"],
    ]);
  });

  it("shows none, and no error, while quests are turned off", async () => {
    worldKind = "VIDEO_GAME";
    serveQuests(() => Promise.reject(new ApiError(404, null, "Not found")));
    await renderPage();

    expect(questLinks()).toEqual([]);
    expect(screen.queryByText("Quests")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("asks for no quests in a story world", async () => {
    await renderPage();

    expect(
      vi.mocked(api).mock.calls.filter(([url]) => url.endsWith("/quests")),
    ).toEqual([]);
  });
});

describe("work page", () => {
  it("offers an Edit button per section and none for the whole page", async () => {
    await renderPage();

    expect(
      screen
        .getAllByRole("button", { name: /^Edit/ })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Edit title", "Edit details", "Edit synopsis"]);
    expect(
      screen.getByRole("link", { name: "Read manuscript" }),
    ).toHaveAttribute("href", `${WORK_URL}/manuscript`);
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save changes" }),
    ).not.toBeInTheDocument();
  });

  it("saves a new title alone and moves to the renamed work's address", async () => {
    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: " The Sunken Bell  " },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(patches()).toEqual([[WORK_URL, { title: "The Sunken Bell" }]]);
    expect(router.replace.mock.calls).toEqual([
      ["/projects/reach/storyboard/works/the-sunken-bell"],
    ]);
  });

  it("does not save an empty title", async () => {
    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: "   " },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(patches()).toEqual([]);
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a title.");
  });

  it("saves the synopsis alone", async () => {
    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Edit synopsis" }));
    const box = await screen.findByRole("textbox", { name: "Synopsis" });
    const editor = (box as HTMLElement & { editor?: Editor }).editor;
    if (!editor) throw new Error("The editor has not mounted");
    act(() => {
      editor.commands.setContent("A bell rings under the bay at low tide.");
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(patches()).toEqual([
      [WORK_URL, { synopsis: "A bell rings under the bay at low tide." }],
    ]);
  });

  it("saves the status from the Details panel alone", async () => {
    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
    const status = screen.getByRole("combobox", { name: "Status" });
    expect(status).toHaveTextContent("Drafting");
    fireEvent.click(status);
    // A mouse click on an option starts with a pointerdown on it; the select
    // ignores clicks without one, which a menu opening under the cursor sends.
    const revision = await screen.findByRole("option", { name: "Revision" });
    fireEvent.pointerDown(revision);
    fireEvent.click(revision);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(patches()).toEqual([[WORK_URL, { status: "revision" }]]);
    expect(screen.getByText("Revision")).toBeInTheDocument();
  });

  it("saves the format from the Details panel alone and renames the work's parts", async () => {
    await renderPage();
    expect(
      screen.getByRole("heading", { name: /^Chapters/ }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
    const format = screen.getByRole("combobox", { name: "Format" });
    expect(format).toHaveTextContent("Novel");
    fireEvent.click(format);
    const season = await screen.findByRole("option", { name: "TV season" });
    fireEvent.pointerDown(season);
    fireEvent.click(season);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(patches()).toEqual([[WORK_URL, { format: "TV_SEASON" }]]);
    expect(screen.getByText("TV season")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /^Episodes/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Actions for Episode 1: Low Water" }),
    ).toBeInTheDocument();
  });

  it("publishes the manuscript as soon as the button is pressed", async () => {
    await renderPage();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Publish manuscript" }),
      );
    });

    expect(patches()).toEqual([[WORK_URL, { publishManuscript: true }]]);
    expect(screen.getByText("Manuscript published")).toBeInTheDocument();
  });
});

describe("a game's outline", () => {
  const serveGame = (chapters: typeof work.chapters) =>
    vi
      .mocked(api)
      .mockImplementation(((url: string, init?: RequestInit) =>
        url === WORK_URL && !init?.method
          ? Promise.resolve({ ...work, format: "GAME", chapters })
          : serve(url, init)) as typeof api);

  it("calls the parts missions, and never chapters", async () => {
    serveGame([
      ...work.chapters,
      { id: "chapter-2", title: "High Tide", sequenceNumber: 2, notes: null },
    ]);
    await renderPage();

    expect(screen.getByRole("list", { name: "Missions" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Reorder Mission 1: Low Water" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add mission" }));
    expect(
      screen.getByRole("textbox", { name: "New mission title" }),
    ).toHaveAttribute("placeholder", "Mission title");
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Mission 2: High Tide" }),
    );
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent),
    ).toEqual([
      "Move up",
      "Move down",
      "Read mission",
      "Edit mission",
      "Delete mission",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete mission" }));
    expect(
      await screen.findByText(
        "This removes the empty mission. You can restore it from the project history.",
      ),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/chapter/i);
  });

  it("announces a mission picked up from the keyboard by its name", async () => {
    serveGame(work.chapters);
    await renderPage();

    const handle = screen.getByRole("button", {
      name: "Reorder Mission 1: Low Water",
    });
    await act(async () => {
      fireEvent.keyDown(handle, { key: " ", code: "Space" });
    });

    expect(await screen.findByText(/mission 1, Low Water/)).toBeInTheDocument();
  });

  it("asks for the first mission when there are none", async () => {
    serveGame([]);
    await renderPage();

    expect(screen.getByText("No missions yet")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Add the first mission, then add scenes to it and write them here.",
      ),
    ).toBeInTheDocument();
  });
});

describe("chapter form", () => {
  beforeEach(() => {
    const twoChapters = {
      ...work,
      chapters: [
        ...work.chapters,
        { id: "chapter-2", title: "High Tide", sequenceNumber: 2, notes: null },
      ],
    };
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) =>
      url === WORK_URL && !init?.method
        ? Promise.resolve(twoChapters)
        : serve(url, init)) as typeof api);
  });

  /**
   * Opens a chapter's form from its row menu. The async acts wait for the
   * menu and any question about unsaved edits to open, where findByRole
   * would poll against a one-second timeout. The menu button is found by its
   * label, since a role query by name computes the accessible name of every
   * button on the page.
   */
  async function editChapter(title: string) {
    await act(async () => {
      fireEvent.click(
        screen.getByLabelText(`Actions for ${title}`, { selector: "button" }),
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Edit chapter" }));
    });
  }

  async function answer(choice: "Stay" | "Discard") {
    const dialog = screen.getByRole("dialog", { name: "Discard changes?" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: choice }));
    });
  }

  it("asks before opening another chapter over unsaved edits", async () => {
    await renderAt("The Drowned Bell");

    await editChapter("Chapter 1: Low Water");
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Slack Water" },
    });

    await editChapter("Chapter 2: High Tide");
    await answer("Stay");
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
      "Slack Water",
    );

    await editChapter("Chapter 2: High Tide");
    await answer("Discard");
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
      "High Tide",
    );
  });

  /** The page, and the app's dialog, as the address shows them. */
  async function renderAt(title: string) {
    const view = await renderLoaded(
      <>
        <WorkDetailPage />
        <UnsavedChangesDialog />
      </>,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: title }),
    ).toBeInTheDocument();
    return view;
  }

  it("keeps an unsaved chapter edit through renaming the work, and reopens it at the new address", async () => {
    const first = await renderAt("The Drowned Bell");
    await editChapter("Chapter 1: Low Water");
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Slack Water" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    const workTitle = screen.getByDisplayValue("The Drowned Bell");
    fireEvent.change(workTitle, { target: { value: "The Sunken Bell" } });
    await act(async () => {
      fireEvent.keyDown(workTitle, { key: "s", ctrlKey: true });
    });
    expect(router.replace.mock.calls).toEqual([[RENAMED_URL]]);

    // The new address mounts a new page.
    first.unmount();
    route.workSlug = "the-sunken-bell";
    await renderAt("The Sunken Bell");

    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
      "Slack Water",
    );
    expect(
      screen.getByText("Restored unsaved changes from your last visit."),
    ).toBeInTheDocument();
  });

  it("leaves an open, unchanged chapter form open when the work loads again at its new address", async () => {
    const view = await renderAt("The Drowned Bell");
    await editChapter("Chapter 1: Low Water");

    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    const workTitle = screen.getByDisplayValue("The Drowned Bell");
    fireEvent.change(workTitle, { target: { value: "The Sunken Bell" } });
    await act(async () => {
      fireEvent.keyDown(workTitle, { key: "s", ctrlKey: true });
    });
    // The same page loads the work again for the new address.
    route.workSlug = "the-sunken-bell";
    view.rerender(
      <>
        <WorkDetailPage />
        <UnsavedChangesDialog />
      </>,
    );
    await screen.findByRole("heading", { level: 1, name: "The Sunken Bell" });

    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
      "Low Water",
    );
  });

  it("reopens an unsaved new scene after a reload", async () => {
    const first = await renderAt("The Drowned Bell");
    // The first chapter's button.
    fireEvent.click(screen.getAllByRole("button", { name: "Add scene" })[0]!);
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "The bell under the bay" },
    });

    first.unmount();
    await renderAt("The Drowned Bell");

    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
      "The bell under the bay",
    );
    expect(
      screen.getByText("Restored unsaved changes from your last visit."),
    ).toBeInTheDocument();
  });

  it("forgets the chapter edit once it is saved", async () => {
    const first = await renderAt("The Drowned Bell");
    await editChapter("Chapter 1: Low Water");
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Slack Water" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    first.unmount();
    await renderAt("The Drowned Bell");

    expect(
      screen.queryByRole("textbox", { name: "Title" }),
    ).not.toBeInTheDocument();
  });

  it("forgets the chapter edit when it is cancelled", async () => {
    const first = await renderAt("The Drowned Bell");
    await editChapter("Chapter 1: Low Water");
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Slack Water" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    first.unmount();
    await renderAt("The Drowned Bell");

    expect(
      screen.queryByRole("textbox", { name: "Title" }),
    ).not.toBeInTheDocument();
  });
});

describe("deleting", () => {
  const twoChapters = {
    ...work,
    chapters: [
      ...work.chapters,
      { id: "chapter-2", title: "High Tide", sequenceNumber: 2, notes: null },
    ],
  };
  const outlineScene = (id: string, chapterId: string, title: string) => ({
    id,
    chapterId,
    title,
    sequenceNumber: 1,
    description: null,
    styleNotes: null,
    wordCount: 0,
    draftStatus: "DRAFT",
    plotline: null,
    characters: [],
    location: null,
    locations: [],
    plotlines: [],
    timelineEvent: null,
  });

  beforeEach(() => {
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) => {
      if (url === WORK_URL && !init?.method) {
        return Promise.resolve(twoChapters);
      }
      if (url.includes("/scenes?workId=")) {
        return Promise.resolve([
          outlineScene("scene-1", "chapter-1", "The Bell"),
          outlineScene("scene-2", "chapter-2", "The Flood"),
        ]);
      }
      return serve(url, init);
    }) as typeof api);
  });

  /** Unsaved manuscript text of these scenes, as the writing view keeps it. */
  function keepManuscripts(...sceneIds: string[]) {
    for (const sceneId of sceneIds) {
      window.localStorage.setItem(
        `loreum:scene-draft:${sceneId}`,
        JSON.stringify({
          text: "Unsaved",
          baseHash: "h",
          at: "2026-01-01T00:00:00.000Z",
          projectId: "project-1",
        }),
      );
    }
  }

  const storedKeys = () => Object.keys({ ...window.localStorage }).sort();

  async function confirm(label: string) {
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: label }));
    });
  }

  it("removes a deleted scene's kept manuscript text", async () => {
    keepManuscripts("scene-1", "scene-2");
    await renderPage();

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for scene The Bell" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete scene" }),
    );
    await confirm("Delete scene");

    expect(storedKeys()).toEqual(["loreum:scene-draft:scene-2"]);
  });

  it("removes the draft of an open outline form for a scene of a deleted chapter", async () => {
    await renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for scene The Bell" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Edit outline" }),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "The Bell Tolls" },
    });
    expect(storedKeys()).toEqual([
      "loreum:section-draft:project-1/work-1/scene-form",
    ]);

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Chapter 1: Low Water" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete chapter" }),
    );
    await confirm("Delete chapter");

    expect(storedKeys()).toEqual([]);
    expect(
      screen.queryByRole("textbox", { name: "Title" }),
    ).not.toBeInTheDocument();
  });

  it("removes the kept text of a deleted chapter's scenes and the draft of a scene being added to it", async () => {
    keepManuscripts("scene-1", "scene-2");
    await renderPage();
    // The first chapter's button.
    fireEvent.click(screen.getAllByRole("button", { name: "Add scene" })[0]!);
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "The bell under the bay" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Chapter 1: Low Water" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete chapter" }),
    );
    await confirm("Delete chapter");

    expect(storedKeys()).toEqual(["loreum:scene-draft:scene-2"]);
  });

  it("removes every draft of a deleted work and its scenes", async () => {
    keepManuscripts("scene-1", "scene-2");
    window.localStorage.setItem(
      "loreum:section-draft:project-1/work-1/synopsis",
      JSON.stringify({ values: "Unsaved synopsis" }),
    );
    window.localStorage.setItem(
      "loreum:section-draft:project-1/work-2/synopsis",
      JSON.stringify({ values: "Another work's synopsis" }),
    );
    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await confirm("Delete work");

    expect(router.push.mock.calls).toEqual([
      ["/projects/reach/storyboard/works"],
    ]);
    expect(storedKeys()).toEqual([
      "loreum:section-draft:project-1/work-2/synopsis",
    ]);
  });

  it("reopens a new chapter title kept by an earlier version under the project's key", async () => {
    window.localStorage.setItem(
      "loreum:section-draft:work-1/new-chapter",
      JSON.stringify({ values: "Slack Water" }),
    );

    await renderPage();

    expect(screen.getByDisplayValue("Slack Water")).toBeInTheDocument();
    expect(storedKeys()).toEqual([
      "loreum:section-draft:project-1/work-1/new-chapter",
    ]);
  });
});
