import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@loreum/types";
import { api } from "@/lib/api";
import { BuiltInTypeColorsValueProvider } from "@/lib/built-in-type-colors-context";
import { ProjectProvider } from "@/lib/project-context";
import CharacterPage from "./page";

const router = { replace: vi.fn(), push: vi.fn() };

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "reach", entitySlug: "mara-vell" }),
  useRouter: () => router,
  usePathname: () => "/projects/reach/entities/characters/mara-vell",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const ENTITY_URL = "/projects/reach/entities/mara-vell";

const mara = {
  id: "entity-1",
  name: "Mara Vell",
  slug: "mara-vell",
  type: "CHARACTER",
  summary: null,
  description: null,
  backstory: null,
  secrets: null,
  notes: null,
  imageUrl: null,
  gallery: [],
  names: [],
  formerSlugs: [],
  statuses: [],
  character: {
    status: null,
    species: null,
    age: null,
    gender: "Female",
    pronouns: null,
    role: null,
    voiceNotes: null,
  },
  sourceRelationships: [],
  targetRelationships: [],
  timelineEventEntities: [],
  loreArticleEntities: [],
  entityTags: [],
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
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

beforeEach(() => {
  window.localStorage.clear();
  router.push.mockReset();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(((url: string) => {
    if (url === ENTITY_URL) return Promise.resolve(mara);
    if (url.includes("/history?")) {
      return Promise.resolve({ entries: [], total: 0 });
    }
    return Promise.resolve([]);
  }) as typeof api);
});

function renderPage() {
  return render(
    <ProjectProvider value={{ project, setProject: () => {} }}>
      <BuiltInTypeColorsValueProvider
        value={{ colors: null, error: null, setColor: () => {} }}
      >
        <CharacterPage />
      </BuiltInTypeColorsValueProvider>
    </ProjectProvider>,
  );
}

describe("character page", () => {
  it("shows the character's gender in its own section", async () => {
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Mara Vell" });

    expect(
      screen.getByRole("button", { name: "Edit gender" }),
    ).toBeInTheDocument();
    const term = screen.getByText("Gender", { selector: "dt" });
    expect(term.nextElementSibling).toHaveTextContent("Female");
  });

  it("removes the character's drafts when it is deleted, and keeps other records' drafts", async () => {
    window.localStorage.setItem(
      "loreum:section-draft:project-1/entity-1/secrets",
      JSON.stringify({ values: "Unsaved secret" }),
    );
    window.localStorage.setItem(
      "loreum:section-draft:project-1/entity-2/secrets",
      JSON.stringify({ values: "Another character's secret" }),
    );
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Mara Vell" });

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Delete Mara Vell?",
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /^Delete/ }));
    });

    expect(router.push.mock.calls).toEqual([
      ["/projects/reach/entities/characters"],
    ]);
    expect(Object.keys({ ...window.localStorage })).toEqual([
      "loreum:section-draft:project-1/entity-2/secrets",
    ]);
  });
});
