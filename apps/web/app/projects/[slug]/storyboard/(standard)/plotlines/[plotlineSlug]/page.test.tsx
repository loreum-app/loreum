import {
  act,
  cleanup,
  fireEvent,
  render as renderInDocument,
  screen,
  within,
} from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import type { Project } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import PlotlineDetailPage from "./page";

const router = { replace: vi.fn(), push: vi.fn() };
/** The page's address; renaming the plotline moves to a new one. */
const route = { slug: "reach", plotlineSlug: "the-tide-debt" };

vi.mock("next/navigation", () => ({
  useParams: () => route,
  useRouter: () => router,
  usePathname: () => "/projects/reach/storyboard/plotlines/the-tide-debt",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const PLOTLINE_URL = "/projects/reach/storyboard/plotlines/the-tide-debt";
const RENAMED_URL = "/projects/reach/storyboard/plotlines/the-salt-debt";

const plotline = {
  id: "plotline-1",
  name: "The Tide Debt",
  slug: "the-tide-debt",
  description: "Mara owes the sea a life.",
  thematicStatement: "Every debt is paid.",
  sortOrder: 0,
  parentPlotline: null,
  childPlotlines: [],
  structureName: null,
  plotPoints: [],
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

/** Renders inside the project layout, which provides the project. */
function render(ui: React.ReactElement) {
  return renderInDocument(ui, {
    wrapper: ({ children }) => (
      <ProjectProvider value={{ project, setProject: () => {} }}>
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
      typeof body.name === "string" && body.name !== plotline.name
        ? "the-salt-debt"
        : plotline.slug;
    return Promise.resolve({ ...plotline, ...body, slug });
  }
  if (url === PLOTLINE_URL) return Promise.resolve(plotline);
  if (url.includes("/history?")) {
    return Promise.resolve({ entries: [], total: 0 });
  }
  if (url.endsWith("/entities") || url.endsWith("/timeline")) {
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

async function editorFor(label: string) {
  const box = await screen.findByRole("textbox", { name: label });
  const editor = (box as HTMLElement & { editor?: Editor }).editor;
  if (!editor) throw new Error("The editor has not mounted");
  return editor;
}

/**
 * Renders the page and waits for it to load. The page requests the plotline,
 * then renders it; the async act waits for the mocked request and every
 * render it causes, so the test doesn't poll against a one-second timeout
 * that the first render of the page with its plot points can outlast in a
 * busy worker.
 */
async function renderLoaded(ui: React.ReactElement) {
  let rendered!: ReturnType<typeof render>;
  await act(async () => {
    rendered = render(ui);
  });
  return rendered;
}

async function renderPage() {
  await renderLoaded(<PlotlineDetailPage />);
  expect(
    screen.getByRole("heading", { level: 1, name: "The Tide Debt" }),
  ).toBeInTheDocument();
}

beforeEach(() => {
  window.localStorage.clear();
  route.plotlineSlug = "the-tide-debt";
  router.replace.mockReset();
  router.push.mockReset();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(serve as typeof api);
});

describe("plotline page", () => {
  it("offers an Edit button per section and none for the whole page", async () => {
    await renderPage();

    expect(
      screen
        .getAllByRole("button", { name: /^Edit/ })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Edit name", "Edit description", "Edit thematic statement"]);
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save changes" }),
    ).not.toBeInTheDocument();
  });

  it("saves a new name alone and moves to the renamed plotline's address", async () => {
    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Edit name" }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "  The Salt Debt " },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(patches()).toEqual([[PLOTLINE_URL, { name: "The Salt Debt" }]]);
    expect(router.replace.mock.calls).toEqual([
      ["/projects/reach/storyboard/plotlines/the-salt-debt"],
    ]);
  });

  it("saves the description alone", async () => {
    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Edit description" }));
    const editor = await editorFor("Description");
    act(() => {
      editor.commands.setContent("Mara owes the sea her brother's life.");
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(patches()).toEqual([
      [PLOTLINE_URL, { description: "Mara owes the sea her brother's life." }],
    ]);
    expect(
      screen.getByText("Mara owes the sea her brother's life."),
    ).toBeInTheDocument();
  });

  it("saves an emptied thematic statement alone, as null", async () => {
    await renderPage();

    fireEvent.click(
      screen.getByRole("button", { name: "Edit thematic statement" }),
    );
    const editor = await editorFor("Thematic statement");
    act(() => {
      editor.commands.clearContent(true);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(patches()).toEqual([[PLOTLINE_URL, { thematicStatement: null }]]);
    expect(screen.getByText("No thematic statement yet.")).toBeInTheDocument();
  });
});

describe("plot point form", () => {
  const point = (id: string, title: string) => ({
    id,
    sequenceNumber: 1,
    title,
    description: null,
    label: null,
    guidance: null,
    targetPosition: null,
    scene: null,
    scenePlace: null,
    timelineEvent: null,
    entities: [],
    location: null,
  });

  /** Serves the plotline with two plot points. */
  function servePlotPoints() {
    const withPoints = {
      ...plotline,
      plotPoints: [
        point("point-1", "The debt is called"),
        point("point-2", "Mara pays"),
      ],
    };
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) => {
      if (init?.method) return serve(url, init);
      if (url === PLOTLINE_URL) return Promise.resolve(withPoints);
      if (url === RENAMED_URL) {
        return Promise.resolve({
          ...withPoints,
          name: "The Salt Debt",
          slug: "the-salt-debt",
        });
      }
      return serve(url, init);
    }) as typeof api);
  }

  beforeEach(servePlotPoints);

  // The first plot point form in a test file runs the code of the row menu,
  // the form, and its pickers for the first time. On a loaded machine, the
  // first test here took 4.5 s of its 5 s limit, and the same test run again
  // took 2.4 s. Opening a form once here pays that one-time cost before any
  // test's timer starts.
  beforeAll(async () => {
    servePlotPoints();
    await renderLoaded(<PlotlineDetailPage />);
    await editPoint("The debt is called");
    cleanup();
    window.localStorage.clear();
  });

  /**
   * Opens a plot point's form from its row menu. The async acts wait for the
   * menu and any question about unsaved edits to open, where findByRole
   * would poll against a one-second timeout. The menu button is found by its
   * label: a role query by name computes the accessible name of every button
   * on the page, which took up to half a second with the whole suite running.
   */
  async function editPoint(title: string) {
    await act(async () => {
      fireEvent.click(
        screen.getByLabelText(`Actions for plot point ${title}`, {
          selector: "button",
        }),
      );
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("menuitem", { name: "Edit plot point" }),
      );
    });
  }

  async function answer(choice: "Stay" | "Discard") {
    const dialog = screen.getByRole("dialog", { name: "Discard changes?" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: choice }));
    });
  }

  it("asks before opening another plot point over unsaved edits", async () => {
    await renderLoaded(
      <>
        <PlotlineDetailPage />
        <UnsavedChangesDialog />
      </>,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "The Tide Debt" }),
    ).toBeInTheDocument();

    await editPoint("The debt is called");
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "The debt comes due" },
    });

    await editPoint("Mara pays");
    await answer("Stay");
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
      "The debt comes due",
    );

    await editPoint("Mara pays");
    await answer("Discard");
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
      "Mara pays",
    );
  });

  it("keeps an unsaved plot point edit through renaming the plotline, and reopens it at the new address", async () => {
    const first = await renderLoaded(
      <>
        <PlotlineDetailPage />
        <UnsavedChangesDialog />
      </>,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "The Tide Debt" }),
    ).toBeInTheDocument();
    await editPoint("The debt is called");
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "The debt comes due" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit name" }));
    const name = screen.getByDisplayValue("The Tide Debt");
    fireEvent.change(name, { target: { value: "The Salt Debt" } });
    await act(async () => {
      fireEvent.keyDown(name, { key: "s", ctrlKey: true });
    });
    expect(router.replace.mock.calls).toEqual([
      ["/projects/reach/storyboard/plotlines/the-salt-debt"],
    ]);

    // The new address mounts a new page.
    first.unmount();
    route.plotlineSlug = "the-salt-debt";
    await renderLoaded(<PlotlineDetailPage />);
    expect(
      screen.getByRole("heading", { level: 1, name: "The Salt Debt" }),
    ).toBeInTheDocument();

    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
      "The debt comes due",
    );
    expect(
      screen.getByText("Restored unsaved changes from your last visit."),
    ).toBeInTheDocument();
  });
});

describe("plotline drafts", () => {
  const storedKeys = () => Object.keys({ ...window.localStorage }).sort();

  it("removes every draft of the plotline when it is deleted", async () => {
    window.localStorage.setItem(
      "loreum:section-draft:project-1/plotline-1/description",
      JSON.stringify({ values: "Unsaved description" }),
    );
    window.localStorage.setItem(
      "loreum:section-draft:project-1/plotline-1/plot-point-form",
      JSON.stringify({
        values: {
          id: null,
          values: { title: "Unsaved point" },
        },
      }),
    );
    window.localStorage.setItem(
      "loreum:section-draft:project-1/plotline-2/description",
      JSON.stringify({ values: "Another plotline" }),
    );
    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Delete plotline" }),
      );
    });

    expect(router.push.mock.calls).toEqual([
      ["/projects/reach/storyboard/plotlines"],
    ]);
    expect(storedKeys()).toEqual([
      "loreum:section-draft:project-1/plotline-2/description",
    ]);
  });

  it("keeps an open plot point form under the project's key", async () => {
    await renderPage();

    fireEvent.click(
      screen.getAllByRole("button", { name: /Add plot point/ })[0]!,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "The sea calls the debt" },
    });

    expect(storedKeys()).toEqual([
      "loreum:section-draft:project-1/plotline-1/plot-point-form",
    ]);
  });

  it("reopens a plot point form kept by an earlier version under the project's key", async () => {
    await renderPage();
    fireEvent.click(
      screen.getAllByRole("button", { name: /Add plot point/ })[0]!,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "The sea calls the debt" },
    });
    const kept = window.localStorage.getItem(
      "loreum:section-draft:project-1/plotline-1/plot-point-form",
    )!;
    cleanup();
    window.localStorage.clear();
    window.localStorage.setItem(
      "loreum:section-draft:plotline-1/plot-point-form",
      kept,
    );

    await renderPage();

    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
      "The sea calls the debt",
    );
    expect(storedKeys()).toEqual([
      "loreum:section-draft:project-1/plotline-1/plot-point-form",
    ]);
  });
});

describe("a plotline started from a structure", () => {
  const lowTide = { id: "work-1", title: "Low Tide", slug: "low-tide" };
  const ebb = { id: "work-2", title: "Ebb", slug: "ebb" };
  const beat = (
    id: string,
    title: string,
    fields: Record<string, unknown> = {},
  ) => ({
    id,
    sequenceNumber: 1,
    title,
    description: null,
    label: title,
    guidance: `What ${title} is for.`,
    targetPosition: 0.5,
    scene: null,
    scenePlace: null,
    timelineEvent: null,
    entities: [],
    location: null,
    ...fields,
  });
  const inScene = (position: number, work = lowTide) => ({
    scene: { id: "scene-1", title: "The bell" },
    scenePlace: { position, countedIn: "words", work },
  });

  /** Opens the page on a plotline with these plot points. */
  async function open(
    plotPoints: ReturnType<typeof beat>[],
    answer: (url: string, init?: RequestInit) => unknown = () => undefined,
  ) {
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) => {
      const answered = answer(url, init);
      if (answered !== undefined) return Promise.resolve(answered);
      if (url.endsWith("/works")) return Promise.resolve([lowTide]);
      if (url.includes("/scenes?workId=work-1")) {
        return Promise.resolve([
          { id: "scene-1", title: "The bell", sequenceNumber: 1 },
          { id: "scene-2", title: null, sequenceNumber: 2 },
        ]);
      }
      return url === PLOTLINE_URL && !init?.method
        ? Promise.resolve({ ...plotline, structureName: "Heist", plotPoints })
        : serve(url, init);
    }) as typeof api);
    await renderPage();
  }

  const press = (name: string) =>
    act(async () => {
      fireEvent.click(screen.getByRole("button", { name }));
    });

  it("says how many plot points are written, and offers to write the others", async () => {
    await open([
      beat("p-1", "Opening", { description: "The bell is gone." }),
      beat("p-2", "Catalyst", inScene(0.62)),
      beat("p-3", "Midpoint", { description: "  " }),
    ]);

    expect(
      screen.getByText("3 plot points, started from Heist"),
    ).toBeInTheDocument();
    expect(screen.getByText("2 of 3 written")).toBeInTheDocument();
    expect(
      screen
        .getAllByRole("button", { name: /^(Edit|Write this:) (Op|Ca|Mi)/ })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Edit Opening", "Edit Catalyst", "Write this: Midpoint"]);
  });

  it("remembers in this browser that the guidance was hidden", async () => {
    await open([beat("p-1", "Opening")]);
    expect(screen.getByText("What Opening is for.")).toBeInTheDocument();
    await press("Hide guidance");
    expect(screen.queryByText("What Opening is for.")).toBeNull();

    cleanup();
    await renderPage();
    expect(screen.queryByText("What Opening is for.")).toBeNull();
    await press("Show guidance");
    expect(screen.getByText("What Opening is for.")).toBeInTheDocument();
  });

  it("compares a scene's place with the usual one", async () => {
    await open([beat("p-1", "Midpoint", inScene(0.62)), beat("p-2", "Finale")]);

    expect(
      screen.getByText("Usually around 50%. Yours is at 62%."),
    ).toBeInTheDocument();
    expect(screen.getByText("Usually around 50%.")).toBeInTheDocument();
    expect(
      screen.getByText("Yours is counted in words in Low Tide."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Scene: The bell" }),
    ).toHaveAttribute(
      "href",
      "/projects/reach/storyboard/works/low-tide/scenes/scene-1",
    );
  });

  it("names each scene's work when they come from several, and compares one work at a time", async () => {
    await open([
      beat("p-1", "Opening", inScene(0.1)),
      beat("p-2", "Midpoint", inScene(0.62, ebb)),
    ]);

    expect(
      screen.getByText("Usually around 50%. Yours is at 10% of Low Tide."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Usually around 50%. Yours is at 62% of Ebb."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Work to compare" }),
    ).toHaveTextContent("Low Tide");
    const strip = screen.getByRole("img", { name: /usually falls/ });
    expect(
      [...strip.querySelectorAll("title")].map((title) => title.textContent),
    ).toEqual(["Opening: 10%", "Opening: 50%", "Midpoint: 50%"]);
  });

  it("saves a scene, guidance, and usual position with a plot point", async () => {
    await open([beat("p-1", "Midpoint")], (url, init) =>
      init?.method === "PATCH"
        ? beat("p-1", "Midpoint", { ...inScene(0.4), targetPosition: 0.45 })
        : undefined,
    );
    await press("Write this: Midpoint");
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveFocus();

    await act(async () => {
      fireEvent.click(screen.getByLabelText("Scene"));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /The bell/ }));
    });
    await press("Guidance and usual position");
    fireEvent.change(screen.getByLabelText("Guidance"), {
      target: { value: "Turn the story." },
    });
    const position = screen.getByLabelText("Usual position (%)");
    fireEvent.change(position, { target: { value: "450" } });
    expect(
      screen.getByText("Enter a percentage from 0 to 100."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save plot point" }),
    ).toBeDisabled();
    fireEvent.change(position, { target: { value: "45" } });
    await press("Save plot point");

    expect(patches()).toEqual([
      [
        "/projects/reach/storyboard/points/p-1",
        {
          title: "Midpoint",
          description: null,
          label: "Midpoint",
          entitySlugs: [],
          locationSlug: null,
          timelineEventId: null,
          sceneId: "scene-1",
          guidance: "Turn the story.",
          targetPosition: 0.45,
        },
      ],
    ]);
    expect(screen.getByText("1 of 1 written")).toBeInTheDocument();
    expect(
      screen.getByText("Usually around 45%. Yours is at 40%."),
    ).toBeInTheDocument();
  });

  it("saves the plotline as a structure and opens New plotline with it picked", async () => {
    const taken = new ApiError(409, null, "A structure already has that name.");
    let refuse = true;
    await open([beat("p-1", "Midpoint")], (url, init) =>
      init?.method === "POST"
        ? refuse
          ? Promise.reject(taken)
          : { id: "structure-9", name: "Debt" }
        : undefined,
    );
    await press("Save as a structure");
    const dialog = screen.getByRole("dialog", { name: "Save as a structure" });
    const name = within(dialog).getByLabelText("Name");
    expect(name).toHaveValue("The Tide Debt structure");

    await press("Save structure");
    expect(within(dialog).getByRole("alert")).toHaveTextContent(taken.message);
    expect(router.push).not.toHaveBeenCalled();

    refuse = false;
    fireEvent.change(name, { target: { value: " Debt " } });
    await press("Save structure");
    expect(vi.mocked(api).mock.lastCall).toEqual([
      "/projects/reach/storyboard/structures",
      {
        method: "POST",
        body: JSON.stringify({ name: "Debt", plotlineSlug: "the-tide-debt" }),
      },
    ]);
    expect(router.push.mock.calls).toEqual([
      ["/projects/reach/storyboard/new-plotline?structure=structure-9"],
    ]);
  });
});
