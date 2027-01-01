import "fake-indexeddb/auto";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import type { Project } from "@loreum/types";
import { api } from "@/lib/api";
import { readDraft } from "@/lib/manuscript-draft";
import { ProjectProvider } from "@/lib/project-context";
import {
  apiError,
  CoEditingServer,
  PageSocket,
} from "@/lib/testing/co-editing-server";
// Loaded before the first test, whose time the download would count against.
import "@/components/co-editing/text-together";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import WriteScenePage from "./page";

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "dana" } }),
}));

let params = {
  slug: "reach",
  workSlug: "the-drowned-bell",
  sceneId: "scene-1",
};

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => params,
  useRouter: () => router,
  usePathname: () =>
    "/projects/reach/storyboard/works/the-drowned-bell/scenes/scene-1",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const SAVED_TEXT = "The bell rang at low water.";

const scene = {
  id: "scene-1",
  title: "The Bell",
  description: null,
  draftStatus: "DRAFT",
  wordCount: 6,
  characters: [],
  locations: [],
  plotlines: [],
  content: SAVED_TEXT,
  contentHash: "hash-1",
  updatedAt: "2026-01-01T00:00:00.000Z",
  chapter: {
    id: "chapter-1",
    title: "Low Water",
    sequenceNumber: 1,
    work: {
      id: "work-1",
      title: "The Drowned Bell",
      slug: "the-drowned-bell",
      format: "TV_SEASON",
    },
  },
  previousScene: null,
  nextScene: null,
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

/** Gives the screen a width, and tells the page when it changes. */
function setWidth(px: number) {
  width = px;
  act(() => widthListeners.forEach((tell) => tell()));
}
let width = 1280;
const widthListeners = new Set<() => void>();

beforeEach(() => {
  width = 1280;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: width >= Number(/min-width: (\d+)px/.exec(query)?.[1]),
    addEventListener: (_: string, tell: () => void) => widthListeners.add(tell),
    removeEventListener: (_: string, tell: () => void) =>
      widthListeners.delete(tell),
  }));
  window.localStorage.clear();
  router.push.mockClear();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(((url: string) =>
    Promise.resolve(
      url === "/projects/reach/storyboard/scenes/scene-1" ? scene : {},
    )) as typeof api);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function renderManuscript(): Promise<Editor> {
  // The page requests the scene, then mounts the editor in an effect. The
  // async act waits for the mocked request and every render it causes, so
  // the test doesn't poll against a timeout that the first render of the
  // editor in a busy worker can outlast.
  await act(async () => {
    render(
      <ProjectProvider value={{ project, setProject: () => {} }}>
        <WriteScenePage />
      </ProjectProvider>,
    );
  });
  const box = screen.getByRole("textbox", {
    name: "Manuscript of The Bell",
  });
  const editor = (box as HTMLElement & { editor?: Editor }).editor;
  if (!editor) throw new Error("The editor has not mounted");
  return editor;
}

/** Types `text` and waits out the pause before the editor keeps it. */
function write(editor: Editor, text: string) {
  act(() => {
    editor.commands.setContent(text);
  });
  act(() => {
    vi.advanceTimersByTime(400);
  });
}

describe("writing a scene", () => {
  it("names the scene's part by the work's format", async () => {
    await renderManuscript();

    expect(screen.getByText("Episode 1 · Low Water")).toBeInTheDocument();
  });

  it("keeps unsaved text in this browser with the scene's project", async () => {
    const editor = await renderManuscript();
    vi.useFakeTimers();

    write(editor, "The bell rang at high water.");

    expect(readDraft("scene-1")).toEqual({
      text: "The bell rang at high water.",
      baseHash: "hash-1",
      at: expect.any(String),
      projectId: "project-1",
    });
  });

  it("forgets the kept text once the text is edited back to the saved text", async () => {
    const editor = await renderManuscript();
    vi.useFakeTimers();
    write(editor, "The bell rang at high water.");

    write(editor, SAVED_TEXT);

    expect(readDraft("scene-1")).toBeNull();
    expect(window.localStorage.length).toBe(0);
  });
});

describe("writing a scene together", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("saves the text without a Save button, and opens the scene's history", async () => {
    const server = new CoEditingServer(SAVED_TEXT);
    PageSocket.server = server;
    vi.stubGlobal("WebSocket", PageSocket);
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) => {
      if (url === "/projects/reach/storyboard/scenes/scene-1")
        return Promise.resolve(scene);
      if (url.endsWith("/collab/tickets")) return server.api(url, init);
      return Promise.resolve(
        url.includes("/history") ? { entries: [], total: 0 } : {},
      );
    }) as typeof api);
    render(
      <ProjectProvider
        value={{
          project: { ...project, coEditingEnabled: true },
          setProject: () => {},
        }}
      >
        <WriteScenePage />
      </ProjectProvider>,
    );
    await screen.findByText("Saved");
    const box = screen.getByRole("textbox", { name: "Manuscript of The Bell" });

    act(() => {
      (box as HTMLElement & { editor: Editor }).editor.commands.insertContentAt(
        1,
        "Then ",
      );
    });

    await waitFor(() => expect(server.text).toBe(`Then ${SAVED_TEXT}`));
    act(() => server.save());
    await screen.findByText("Saved");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});

describe("a scene read again while the page moves on", () => {
  afterEach(() => {
    params = { ...params, sceneId: "scene-1" };
    vi.unstubAllGlobals();
  });

  it("doesn't put its text into the next scene", async () => {
    const server = new CoEditingServer(SAVED_TEXT);
    server.ticketError = apiError(409, "too_complex");
    PageSocket.server = server;
    vi.stubGlobal("WebSocket", PageSocket);
    let answerLate = () => {};
    const reads = { "scene-1": 0, "scene-2": 0 };
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) => {
      if (url.endsWith("/collab/tickets")) return server.api(url, init);
      if (url.endsWith("/scenes/scene-2")) {
        reads["scene-2"] += 1;
        return Promise.resolve({
          ...scene,
          id: "scene-2",
          title: "Ebb",
          content: "Low water.",
        });
      }
      reads["scene-1"] += 1;
      return reads["scene-1"] === 1
        ? Promise.resolve(scene)
        : new Promise<unknown>((resolve) => {
            answerLate = () => resolve(scene);
          });
    }) as typeof api);
    const page = () => (
      <ProjectProvider
        value={{
          project: { ...project, coEditingEnabled: true },
          setProject: () => {},
        }}
      >
        <WriteScenePage />
      </ProjectProvider>
    );
    const { rerender } = render(page());
    // The text can't be written together, so its form reads the scene again.
    await waitFor(() => expect(reads["scene-1"]).toBe(2));

    params = { ...params, sceneId: "scene-2" };
    rerender(page());
    await screen.findByRole("heading", { name: "Ebb" });
    await waitFor(() => expect(reads["scene-2"]).toBe(2));
    const box = await screen.findByRole("textbox", {
      name: "Manuscript of Ebb",
    });
    await act(async () => answerLate());

    expect(box).toHaveTextContent("Low water.");
  });
});

describe("moving to the next scene", () => {
  const NEXT =
    "/projects/reach/storyboard/works/the-drowned-bell/scenes/scene-2";
  const withNext = { ...scene, nextScene: { id: "scene-2", title: "Ebb" } };
  const next = () =>
    fireEvent.click(screen.getByRole("button", { name: "Ebb" }));

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks first when the Markdown can't be saved, and goes on after Discard", async () => {
    const server = new CoEditingServer(SAVED_TEXT);
    PageSocket.server = server;
    vi.stubGlobal("WebSocket", PageSocket);
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) =>
      url.endsWith("/collab/tickets")
        ? server.api(url, init)
        : Promise.resolve(withNext)) as typeof api);
    render(
      <ProjectProvider
        value={{
          project: { ...project, coEditingEnabled: true },
          setProject: () => {},
        }}
      >
        <WriteScenePage />
        <UnsavedChangesDialog />
      </ProjectProvider>,
    );
    await screen.findByText("Saved");
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    fireEvent.change(document.querySelector("textarea.font-mono")!, {
      target: { value: `${"> ".repeat(400)}deep` },
    });
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    await screen.findByText(/because the text is too complex/);

    next();

    const discard = await screen.findByRole("button", { name: "Discard" });
    expect(router.push).not.toHaveBeenCalled();
    fireEvent.click(discard);
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(NEXT));
  });

  it("saves the text of the form, and asks nothing", async () => {
    vi.mocked(api).mockImplementation((() =>
      Promise.resolve(withNext)) as typeof api);
    render(<UnsavedChangesDialog />);
    const editor = await renderManuscript();
    act(() => {
      editor.commands.setContent("The bell rang at high water.");
    });

    next();

    await waitFor(() => expect(router.push).toHaveBeenCalledWith(NEXT));
    expect(api).toHaveBeenCalledWith(
      "/projects/reach/storyboard/scenes/scene-1",
      {
        method: "PATCH",
        body: JSON.stringify({
          content: "The bell rang at high water.",
          baseContentHash: "hash-1",
        }),
      },
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("scene outline", () => {
  it("links each cast member to the page for its type", async () => {
    vi.mocked(api).mockImplementation(((url: string) =>
      Promise.resolve(
        url === "/projects/reach/storyboard/scenes/scene-1"
          ? {
              ...scene,
              characters: [
                {
                  entityId: "e1",
                  role: null,
                  isPov: true,
                  entity: {
                    id: "e1",
                    name: "Mira",
                    slug: "mira",
                    type: "CHARACTER",
                    itemTypeSlug: null,
                  },
                },
                {
                  entityId: "e3",
                  role: null,
                  isPov: false,
                  entity: {
                    id: "e3",
                    name: "Tide Key",
                    slug: "tide-key",
                    type: "ITEM",
                    itemTypeSlug: "relics",
                  },
                },
              ],
            }
          : {},
      )) as typeof api);

    await renderManuscript();

    expect(screen.getByRole("link", { name: "Mira" })).toHaveAttribute(
      "href",
      "/projects/reach/entities/characters/mira",
    );
    expect(screen.getByRole("link", { name: "Tide Key" })).toHaveAttribute(
      "href",
      "/projects/reach/entities/relics/tide-key",
    );
  });

  const outlineButton = (name: "Show outline" | "Hide outline") =>
    screen.getByRole("button", { name });

  it("opens over the text as a drawer on a small screen, and gives the focus back", async () => {
    width = 390;
    const editor = await renderManuscript();
    expect(screen.queryByText("Outline")).toBeNull();

    fireEvent.click(outlineButton("Show outline"));

    const drawer = screen.getByRole("dialog", { name: "Outline" });
    expect(drawer).toHaveTextContent("Description");
    expect(editor.view.dom.isConnected).toBe(true);
    expect(editor.isDestroyed).toBe(false);

    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(outlineButton("Show outline")).toHaveFocus();
  });

  it("stays closed on a small screen though it is remembered as shown on wide ones, and the drawer changes nothing there", async () => {
    window.localStorage.setItem("loreum:writing-outline-hidden", "true");
    width = 390;
    await renderManuscript();

    fireEvent.click(outlineButton("Show outline"));
    expect(screen.getByRole("dialog", { name: "Outline" })).toBeVisible();

    expect(window.localStorage.getItem("loreum:writing-outline-hidden")).toBe(
      "true",
    );
  });

  it("moves beside the text, once, when the screen is turned, and keeps the editor", async () => {
    width = 800;
    const editor = await renderManuscript();
    fireEvent.click(outlineButton("Show outline"));

    setWidth(1280);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getAllByText("Description")).toHaveLength(1);
    expect(
      screen.getByRole("complementary", { name: "Scene outline" }),
    ).toBeVisible();
    expect(outlineButton("Hide outline")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    setWidth(800);

    expect(screen.queryByText("Outline")).toBeNull();
    expect(editor.isDestroyed).toBe(false);
  });

  it("is remembered as hidden on a wide screen", async () => {
    await renderManuscript();

    fireEvent.click(outlineButton("Hide outline"));

    expect(screen.queryByText("Outline")).toBeNull();
    expect(outlineButton("Show outline")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(window.localStorage.getItem("loreum:writing-outline-hidden")).toBe(
      "true",
    );
  });
});

describe("editing the outline from the scene", () => {
  /** Serves the scene, saves each PATCH over it, and returns what was sent. */
  function serveSaves() {
    const sent: Record<string, unknown>[] = [];
    vi.mocked(api).mockImplementation(((
      url: string,
      init?: { method?: string; body?: string },
    ) => {
      if (init?.method === "PATCH") {
        const update = JSON.parse(init.body ?? "{}");
        sent.push(update);
        return Promise.resolve({
          ...scene,
          title: update.title,
          description: update.description,
          content: "What the server has.",
        });
      }
      return Promise.resolve(
        url === "/projects/reach/storyboard/scenes/scene-1" ? scene : [],
      );
    }) as typeof api);
    return sent;
  }
  const press = (name: string) =>
    act(async () => {
      fireEvent.click(screen.getByRole("button", { name }));
    });
  const describeScene = (text: string) =>
    act(() => {
      const box = screen.getByLabelText<HTMLElement & { editor: Editor }>(
        "Description",
      );
      box.editor.commands.setContent(text);
    });
  /** Saves the form that is open in the outline. */
  const saveField = () =>
    act(async () => {
      fireEvent.click(
        within(
          screen.getByRole("complementary", { name: "Scene outline" }),
        ).getByRole("button", { name: "Save" }),
      );
    });
  const oldDraftKey = "loreum:section-draft:project-1/scene-1/outline";

  it("saves only the field that was edited, and leaves the unsaved text alone", async () => {
    const sent = serveSaves();
    const editor = await renderManuscript();
    act(() => {
      editor.commands.setContent("Unsaved words.");
    });

    await press("Add description");
    expect(screen.queryByLabelText("Title")).toBeNull();
    describeScene("Mira hears it.");
    await saveField();

    expect(sent).toEqual([{ description: "Mira hears it." }]);
    expect(screen.getByText("Mira hears it.")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Edit description" }),
    ).toHaveFocus();
    expect(editor.getText()).toBe("Unsaved words.");
  });

  it("renames the scene at its heading", async () => {
    const sent = serveSaves();
    await renderManuscript();

    await press("Edit title");
    const title = screen.getByLabelText("Title");
    fireEvent.change(title, { target: { value: "The Drowned Bell" } });
    await act(async () => {
      fireEvent.keyDown(title, { key: "s", ctrlKey: true });
    });

    expect(sent).toEqual([{ title: "The Drowned Bell" }]);
    expect(
      screen.getByRole("heading", { name: "The Drowned Bell" }),
    ).toBeVisible();
  });

  it("adds a character, marks them as the POV, and shows them after saving", async () => {
    const mira = {
      id: "e1",
      name: "Mira",
      slug: "mira",
      type: "CHARACTER",
      itemTypeSlug: null,
    };
    const sent: unknown[] = [];
    const novel = {
      ...scene,
      chapter: {
        ...scene.chapter,
        work: { ...scene.chapter.work, format: "NOVEL" },
      },
    };
    let stored: Record<string, unknown> = novel;
    vi.mocked(api).mockImplementation(((
      url: string,
      init?: { method?: string; body?: string },
    ) => {
      if (init?.method === "PATCH") {
        sent.push(JSON.parse(init.body ?? "{}"));
        stored = {
          ...novel,
          characters: [
            { entityId: "e1", role: null, isPov: true, entity: mira },
          ],
        };
        return Promise.resolve(stored);
      }
      if (url === "/projects/reach/entities") return Promise.resolve([mira]);
      return Promise.resolve(url.includes("/scenes/") ? stored : []);
    }) as typeof api);
    await renderManuscript();

    await press("Add characters");
    fireEvent.click(screen.getByLabelText("Characters"));
    const search = screen.getByLabelText("Search characters and items...");
    fireEvent.change(search, { target: { value: "mira" } });
    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "POV: Mira" }));
    await saveField();

    expect(sent).toEqual([{ povCharacterSlugs: ["mira"], characterSlugs: [] }]);
    expect(
      screen.getByRole("link", { name: "Mira" }).parentElement,
    ).toHaveTextContent("Mira POV");
  });

  it("closes an unchanged field when another is opened, and keeps a changed one", async () => {
    serveSaves();
    await renderManuscript();

    await press("Add description");
    await press("Add style notes");
    expect(screen.queryByLabelText("Description")).toBeNull();
    act(() => {
      screen
        .getByLabelText<HTMLElement & { editor: Editor }>("Style notes")
        .editor.commands.setContent("Present tense.");
    });
    await press("Add location");

    expect(screen.getByLabelText("Style notes")).toBeVisible();
    expect(screen.getByLabelText("Locations")).toBeVisible();
  });

  it("reopens the fields that a draft of the whole outline had changed", async () => {
    const opened = {
      title: "The Bell",
      description: "",
      draftStatus: "DRAFT",
      plotlineSlugs: [],
      povSlugs: [],
      locationSlugs: [],
      timelineEventId: "",
      characterSlugs: [],
      styleNotes: "",
    };
    window.localStorage.setItem(
      oldDraftKey,
      JSON.stringify({
        values: {
          ...opened,
          title: "The Drowned Bell",
          povSlugs: ["mira"],
        },
        opened,
      }),
    );
    serveSaves();
    await renderManuscript();

    expect(screen.getByLabelText("Title")).toHaveValue("The Drowned Bell");
    expect(screen.getByRole("button", { name: "POV: mira" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByLabelText("Description")).toBeNull();
    expect(window.localStorage.getItem(oldDraftKey)).toBeNull();
  });

  it("keeps what was typed in the drawer when it is closed and opened again", async () => {
    width = 390;
    serveSaves();
    await renderManuscript();
    fireEvent.click(screen.getByRole("button", { name: "Show outline" }));
    await press("Add description");
    describeScene("Mira hears it.");

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Show outline" }));

    expect(screen.getByLabelText("Description")).toHaveTextContent(
      "Mira hears it.",
    );
  });

  it("moves an open form beside the text, with its changes, when the screen is turned", async () => {
    width = 800;
    serveSaves();
    await renderManuscript();
    fireEvent.click(screen.getByRole("button", { name: "Show outline" }));
    await press("Add description");
    describeScene("Mira hears it.");

    setWidth(1280);

    expect(screen.getAllByLabelText("Description")).toHaveLength(1);
    expect(screen.getByLabelText("Description")).toHaveTextContent(
      "Mira hears it.",
    );
  });

  it("names what the scene has chosen when the lists of choices can't load", async () => {
    vi.mocked(api).mockImplementation(((url: string) =>
      url === "/projects/reach/storyboard/scenes/scene-1"
        ? Promise.resolve({
            ...scene,
            locations: [
              { id: "location-1", name: "The Reach", slug: "reach-island" },
            ],
          })
        : Promise.reject(new Error("offline"))) as typeof api);
    await renderManuscript();

    await press("Edit location");

    expect(
      screen.getByRole("button", { name: "Remove The Reach" }),
    ).toBeVisible();
  });

  it("loads the choices only once a form that needs them is open", async () => {
    serveSaves();
    await renderManuscript();
    await press("Add description");
    expect(api).not.toHaveBeenCalledWith("/projects/reach/entities");

    await press("Add characters");

    expect(api).toHaveBeenCalledWith("/projects/reach/entities");
  });
});

describe("cast suggestions", () => {
  const mira = {
    id: "e1",
    name: "Mira",
    slug: "mira",
    type: "CHARACTER",
    itemTypeSlug: null,
  };
  const oren = {
    id: "e2",
    name: "Oren",
    slug: "oren",
    type: "CHARACTER",
    itemTypeSlug: null,
  };
  const miraInCast = {
    entityId: "e1",
    role: null,
    isPov: false,
    entity: mira,
  };

  /** Serves the scene with `suggestions`, and each PATCH from `patch`. */
  function serve(
    suggestions: (typeof mira)[],
    patch: (body: Record<string, unknown>) => Promise<unknown>,
  ) {
    vi.mocked(api).mockImplementation(((
      url: string,
      init?: { method?: string; body?: string },
    ) => {
      if (init?.method === "PATCH") return patch(JSON.parse(init.body ?? "{}"));
      return Promise.resolve(
        url === "/projects/reach/storyboard/scenes/scene-1"
          ? { ...scene, castSuggestions: suggestions }
          : {},
      );
    }) as typeof api);
  }

  it("adds a character mentioned in the text to the cast without losing unsaved text", async () => {
    serve([mira], async () => ({
      ...scene,
      characters: [miraInCast],
      castSuggestions: [],
    }));
    const editor = await renderManuscript();
    act(() => {
      editor.commands.setContent("Unsaved words.");
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add Mira" }));
    });

    expect(api).toHaveBeenCalledWith(
      "/projects/reach/storyboard/scenes/scene-1",
      {
        method: "PATCH",
        body: JSON.stringify({ addCharacterSlugs: ["mira"] }),
      },
    );
    expect(screen.queryByRole("button", { name: "Add Mira" })).toBeNull();
    expect(screen.getByRole("link", { name: "Mira" })).toBeTruthy();
    expect(editor.getText()).toBe("Unsaved words.");
  });

  it("disables a suggestion's button while it is being added", async () => {
    let finish: (value: unknown) => void = () => {};
    serve([mira], () => new Promise((resolve) => (finish = resolve)));
    await renderManuscript();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add Mira" }));
    });

    const pending = screen.getByRole("button", { name: "Adding Mira..." });
    expect(pending).toBeDisabled();
    await act(async () => {
      finish({ ...scene, characters: [miraInCast], castSuggestions: [] });
    });
    expect(screen.queryByRole("button", { name: /Mira/ })).toBeNull();
  });

  it("shows the suggestions the saved text gives after a save", async () => {
    serve([mira], async () => ({
      ...scene,
      contentHash: "hash-2",
      castSuggestions: [oren],
    }));
    const editor = await renderManuscript();
    act(() => {
      editor.commands.setContent("[[Oren]] arrives.");
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(screen.getByRole("button", { name: "Add Oren" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add Mira" })).toBeNull();
  });
});
