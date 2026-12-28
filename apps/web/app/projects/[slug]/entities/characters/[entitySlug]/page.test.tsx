import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MyWorldMembership, Project } from "@loreum/types";
import { api } from "@/lib/api";
import { BuiltInTypeColorsValueProvider } from "@/lib/built-in-type-colors-context";
import { ProjectProvider } from "@/lib/project-context";
import { MembershipProvider } from "@/lib/members";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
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

const noComments = {
  target: {
    model: "Entity",
    id: mara.id,
    name: mara.name,
    slug: mara.slug,
    entityType: "CHARACTER",
  },
  threads: [],
  canComment: true,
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
    if (url.includes("/comments?")) return Promise.resolve(noComments);
    return Promise.resolve([]);
  }) as typeof api);
});

function renderPage(membership: MyWorldMembership | null = null) {
  return render(
    <MembershipProvider value={membership}>
      <ProjectProvider value={{ project, setProject: () => {} }}>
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
            value={{ colors: null, error: null, setColor: () => {} }}
          >
            <CharacterPage />
          </BuiltInTypeColorsValueProvider>
        </CustomTypesValueProvider>
      </ProjectProvider>
    </MembershipProvider>,
  );
}

function player(
  characters: MyWorldMembership["characters"],
  viewingAs: MyWorldMembership["viewingAs"] = null,
): MyWorldMembership {
  return {
    world: {
      slug: "reach",
      name: "Reach",
      description: null,
      kind: "TABLETOP",
      theme: "loreum",
      ownerName: "Dana",
    },
    role: "PLAYER",
    isAdmin: false,
    status: "ACTIVE",
    characters,
    viewingAs,
    abilities: { comment: true, partyNotes: true, connectAi: false },
  };
}

const MARA = { id: "entity-1", slug: "mara-vell", name: "Mara Vell" };

/** The names of the page's edit and delete buttons, in page order. */
function editControls(): string[] {
  return screen
    .queryAllByRole("button", { name: /^(Edit|Delete)\b/ })
    .map((button) => button.getAttribute("aria-label") ?? button.textContent!);
}

describe("character page for a player", () => {
  it("lets the player edit only the parts of their own character the API accepts from them", async () => {
    vi.mocked(api).mockImplementation(((url: string) => {
      if (url === ENTITY_URL) return Promise.resolve(mara);
      if (url.endsWith("/entity-schemas/CHARACTER")) {
        return Promise.resolve([{ key: "rank", label: "Rank", type: "text" }]);
      }
      if (url.includes("/history?")) {
        return Promise.resolve({ entries: [], total: 0 });
      }
      if (url.includes("/comments?")) return Promise.resolve(noComments);
      return Promise.resolve([]);
    }) as typeof api);
    renderPage(player([MARA]));
    await screen.findByRole("heading", { level: 1, name: "Mara Vell" });
    await screen.findByText("No values yet.");

    expect(editControls()).toEqual([
      "Edit name and summary",
      "Edit other names",
      "Edit images",
      "Edit custom fields",
      "Edit description",
      "Edit backstory",
      "Edit secrets",
    ]);
    expect(
      screen.queryByRole("link", { name: "Edit fields and sheet" }),
    ).toBeNull();
  });

  it("has no Notes section for a player, which an author has", async () => {
    const headings = () =>
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent)
        .filter((title) => title === "Secrets" || title === "Notes");

    const asPlayer = renderPage(player([MARA]));
    await screen.findByRole("heading", { level: 1, name: "Mara Vell" });
    const forPlayer = headings();
    asPlayer.unmount();
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Mara Vell" });

    expect({ forPlayer, forAuthor: headings() }).toEqual({
      forPlayer: ["Secrets"],
      forAuthor: ["Secrets", "Notes"],
    });
  });

  it("shows no edit controls on another player's character", async () => {
    renderPage(player([{ id: "entity-2", slug: "orrin", name: "Orrin" }]));
    await screen.findByRole("heading", { level: 1, name: "Mara Vell" });

    expect(editControls()).toEqual([]);
  });

  it("shows an author viewing the world as the player the player's edit controls", async () => {
    renderPage(player([MARA], { memberId: "member-mira", name: "Mira" }));
    await screen.findByRole("heading", { level: 1, name: "Mara Vell" });

    expect(editControls()).toEqual([
      "Edit name and summary",
      "Edit other names",
      "Edit images",
      "Edit description",
      "Edit backstory",
      "Edit secrets",
    ]);
  });
});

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
