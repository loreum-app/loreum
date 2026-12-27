import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import type { Project } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import {
  editedRecords,
  joinedRooms,
  showPeople,
  tellChanged,
} from "@/lib/testing/live-connection";
import { HeaderSlotProvider } from "@/components/live/live-record";
import WorkDetailPage from "./page";

const PARAMS = { slug: "reach", workSlug: "the-drowned-bell" };

vi.mock("next/navigation", () => ({
  useParams: () => PARAMS,
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  usePathname: () => "/projects/reach/storyboard/works/the-drowned-bell",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "dana" } }),
}));

vi.mock(
  "@/lib/live/live-connection",
  () => import("@/lib/testing/live-connection"),
);

const WORK_URL = "/projects/reach/storyboard/works/the-drowned-bell";
const CHAPTER_URL = "/projects/reach/storyboard/chapters/chapter-1";

interface Chapter {
  id: string;
  title: string;
  sequenceNumber: number;
  notes: string | null;
}

const LOW_WATER: Chapter = {
  id: "chapter-1",
  title: "Low Water",
  sequenceNumber: 1,
  notes: null,
};

const storedWork = () => ({
  id: "work-1",
  title: "The Drowned Bell",
  slug: "the-drowned-bell",
  synopsis: "A bell rings under the bay.",
  status: "drafting",
  format: "NOVEL",
  chronologicalOrder: 1,
  releaseOrder: 1,
  publishManuscript: false,
  chapters: [{ ...LOW_WATER }],
});

/** What the server has now. A test changes it as a co-author would. */
let stored: ReturnType<typeof storedWork>;

const project = {
  id: "project-1",
  name: "Reach",
  slug: "reach",
  kind: "STORY",
  readOnlySince: null,
  liveUpdates: true,
} as Project;

/** Saves over the expected values only, as the API does. */
function patch(record: Record<string, unknown>, init: RequestInit) {
  const { expected, ...body } = JSON.parse(String(init.body)) as Record<
    string,
    unknown
  > & { expected?: Record<string, unknown> };
  const fields = Object.entries(expected ?? {})
    .filter(([key, value]) => record[key] !== value)
    .map(([key]) => key);
  if (fields.length > 0)
    throw new ApiError(
      409,
      { error: "changed_meanwhile", fields },
      "Changed meanwhile",
    );
  return Object.assign(record, body);
}

async function serve(url: string, init?: RequestInit): Promise<unknown> {
  if (init?.method === "PATCH")
    return structuredClone(
      patch(url === CHAPTER_URL ? { ...stored.chapters[0]! } : stored, init),
    );
  if (url === WORK_URL) return structuredClone(stored);
  if (url.includes("/history?")) return { entries: [], total: 0 };
  return [];
}

function patches() {
  return vi
    .mocked(api)
    .mock.calls.filter(([, init]) => init?.method === "PATCH")
    .map(([url, init]) => [url, JSON.parse(String(init?.body))]);
}

async function renderPage(world: Project = project) {
  await act(async () => {
    render(
      <ProjectProvider value={{ project: world, setProject: () => {} }}>
        <HeaderSlotProvider>
          {(slot) => (
            <>
              <header>{slot}</header>
              <WorkDetailPage />
            </>
          )}
        </HeaderSlotProvider>
      </ProjectProvider>,
    );
  });
  expect(
    screen.getByRole("heading", { level: 1, name: stored.title }),
  ).toBeInTheDocument();
}

/** A co-author saves, and the server tells this page. */
async function changeElsewhere(change: () => void) {
  change();
  await act(async () => tellChanged());
}

async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

async function editChapter() {
  await act(async () => {
    fireEvent.click(
      screen.getByLabelText("Actions for Chapter 1: Low Water", {
        selector: "button",
      }),
    );
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit chapter" }));
  });
}

const titleField = () => screen.getByRole("textbox", { name: "Title" });

async function typeSynopsis(words: string) {
  await click("Edit synopsis");
  const box = await screen.findByRole("textbox", { name: "Synopsis" });
  const { editor } = box as HTMLElement & { editor?: Editor };
  act(() => {
    editor!.commands.setContent(words);
  });
}

beforeEach(() => {
  window.localStorage.clear();
  stored = storedWork();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(serve as typeof api);
});

describe("a work that a co-author changes while it is open", () => {
  it("shows the saved change without a reload", async () => {
    await renderPage();
    await waitFor(() => expect(joinedRooms()).toHaveLength(1));

    await changeElsewhere(() => {
      stored.title = "The Sunken Bell";
      stored.synopsis = "The bell stopped.";
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "The Sunken Bell" }),
    ).toBeInTheDocument();
    expect(screen.getByText("The bell stopped.")).toBeInTheDocument();
  });

  it("keeps the open chapter form when the page shows a saved change", async () => {
    await renderPage();
    await waitFor(() => expect(joinedRooms()).toHaveLength(1));
    await editChapter();
    fireEvent.change(titleField(), { target: { value: "Slack Water" } });

    await changeElsewhere(() => {
      stored.synopsis = "The bell stopped.";
      stored.chapters[0]!.title = "Neap Tide";
    });

    expect(screen.getByText("The bell stopped.")).toBeInTheDocument();
    expect(titleField()).toHaveValue("Slack Water");
  });

  it("asks which synopsis to keep when both changed it, and saves nothing until then", async () => {
    await renderPage();
    await waitFor(() => expect(joinedRooms()).toHaveLength(1));
    await typeSynopsis("The bell rings at low tide.");
    // Saved a moment ago: this page hasn't heard of it.
    stored.synopsis = "The bell stopped.";

    await click("Save");

    const conflict = screen.getByRole("group", { name: "Synopsis" });
    expect(conflict).toHaveTextContent("The bell rings at low tide.");
    expect(conflict).toHaveTextContent("The bell stopped.");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(stored.synopsis).toBe("The bell stopped.");

    await click("Keep yours: Synopsis");
    await click("Save");

    expect(stored.synopsis).toBe("The bell rings at low tide.");
    expect(patches().at(-1)).toEqual([
      WORK_URL,
      {
        synopsis: "The bell rings at low tide.",
        expected: { synopsis: "The bell stopped." },
      },
    ]);
  });

  it("saves a chapter's new title together with the notes a co-author wrote", async () => {
    await renderPage();
    await waitFor(() => expect(joinedRooms()).toHaveLength(1));
    await editChapter();
    fireEvent.change(titleField(), { target: { value: "Slack Water" } });
    stored.chapters[0]!.notes = "Ends at the weir.";

    await click("Save");

    expect(patches().at(-1)).toEqual([
      CHAPTER_URL,
      {
        title: "Slack Water",
        notes: "Ends at the weir.",
        expected: { title: "Low Water", notes: "Ends at the weir." },
      },
    ]);
    expect(
      screen.queryByRole("textbox", { name: "Title" }),
    ).not.toBeInTheDocument();
  });

  it("shows what was typed for a chapter that a co-author deletes", async () => {
    await renderPage();
    await waitFor(() => expect(joinedRooms()).toHaveLength(1));
    await editChapter();
    fireEvent.change(titleField(), { target: { value: "Slack Water" } });

    await changeElsewhere(() => {
      stored.chapters = [];
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Someone deleted the chapter you were editing. Copy the words you need.",
    );
    expect(screen.getByText("Slack Water")).toBeInTheDocument();
  });

  it("tells the others that a form is open, and shows who else is here", async () => {
    await renderPage();
    await waitFor(() => expect(joinedRooms()).toHaveLength(1));

    await click("Edit synopsis");
    act(() =>
      showPeople([
        {
          connectionId: "1",
          userId: "ravi",
          name: "Ravi",
          avatarUrl: null,
          mode: "edit",
          editing: true,
        },
      ]),
    );

    expect(editedRecords()).toEqual([{ model: "Work", id: "work-1" }]);
    expect(
      within(screen.getByRole("list", { name: "Ravi is editing" }))
        .getAllByRole("listitem")
        .map((person) => person.title),
    ).toEqual(["Ravi, editing"]);
  });
});

describe("a work while live updates are turned off", () => {
  it("joins nothing, and saves without a check", async () => {
    await renderPage({ ...project, liveUpdates: undefined });
    await typeSynopsis("The bell rings at low tide.");
    stored.synopsis = "The bell stopped.";

    await click("Save");

    expect(joinedRooms()).toEqual([]);
    expect(patches()).toEqual([
      [WORK_URL, { synopsis: "The bell rings at low tide." }],
    ]);
    expect(within(document.body).queryByRole("alert")).toBeNull();
  });
});
