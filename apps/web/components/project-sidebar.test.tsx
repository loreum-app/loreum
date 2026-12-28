import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MyWorldMembership, Project } from "@loreum/types";
import { SidebarProvider } from "@loreum/ui/sidebar";
import { api, ApiError } from "@/lib/api";
import { BuiltInTypeColorsValueProvider } from "@/lib/built-in-type-colors-context";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { MembershipProvider } from "@/lib/members";
import { ProjectProvider } from "@/lib/project-context";
import { ProjectSidebar } from "./project-sidebar";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/projects/saltmere",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const SALTMERE: Project = {
  id: "project-1",
  name: "Saltmere",
  slug: "saltmere",
  description: null,
  visibility: "PRIVATE",
  ownerId: "dana",
  usePronouns: false,
  kind: "TABLETOP",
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

function membership(
  role: MyWorldMembership["role"],
  viewingAs: MyWorldMembership["viewingAs"] = null,
): MyWorldMembership {
  return {
    world: {
      slug: "saltmere",
      name: "Saltmere",
      description: null,
      kind: "TABLETOP",
      theme: "loreum",
      ownerName: "Dana",
    },
    role,
    isAdmin: role === "OWNER",
    status: "ACTIVE",
    characters: [],
    viewingAs,
    abilities: {
      comment: true,
      partyNotes: true,
      connectAi: role !== "PLAYER",
    },
  };
}

beforeEach(() => {
  // The sidebar asks whether the viewport is a phone's.
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  vi.mocked(api).mockReset();
  vi.mocked(api).mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderSidebar(member: MyWorldMembership, project = SALTMERE) {
  render(
    <MembershipProvider value={member}>
      <ProjectProvider value={{ project, setProject: vi.fn() }}>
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
            <SidebarProvider>
              <ProjectSidebar projectSlug="saltmere" projectName="Saltmere" />
            </SidebarProvider>
          </BuiltInTypeColorsValueProvider>
        </CustomTypesValueProvider>
      </ProjectProvider>
    </MembershipProvider>,
  );
}

/** The sidebar's links and buttons, by name, in page order. */
function navigation(): string[] {
  return screen
    .getAllByRole("link")
    .concat(screen.queryAllByRole("button", { name: "Add new type" }))
    .map((element) => element.textContent!.trim());
}

describe("ProjectSidebar", () => {
  it("shows an author every section and the type controls", () => {
    renderSidebar(membership("OWNER"));

    expect(navigation()).toEqual([
      "WorldSaltmere",
      "Characters",
      "Locations",
      "Organizations",
      "Relationships",
      "Timeline",
      "Maps",
      "Lore",
      "Storyboard",
      "History",
      "World bible",
      "Unlinked names",
      "Style Guide",
      "Consistency",
      "Settings",
      "Notes",
      "Members",
      "Game setup",
      "Add new type",
    ]);
  });

  it("shows a player only the sections players can read", () => {
    renderSidebar(membership("PLAYER"));

    expect(navigation()).toEqual([
      "WorldSaltmerePlayer",
      "Characters",
      "Locations",
      "Organizations",
      "Relationships",
      "Timeline",
      "Maps",
      "Lore",
      "History",
      "World bible",
      "Notes",
      "Members",
    ]);
  });

  it("shows a player the storyboard while the world lets players see it", () => {
    const open = { ...SALTMERE, playersSeeStoryboard: true };
    renderSidebar(membership("PLAYER"), open);
    expect(navigation()).toEqual([
      "WorldSaltmerePlayer",
      "Characters",
      "Locations",
      "Organizations",
      "Relationships",
      "Timeline",
      "Maps",
      "Lore",
      "Storyboard",
      "History",
      "World bible",
      "Notes",
      "Members",
    ]);
    cleanup();

    renderSidebar(
      membership("PLAYER", { memberId: "member-mira", name: "Mira" }),
      open,
    );
    expect(screen.getByRole("link", { name: "Storyboard" })).toHaveAttribute(
      "href",
      "/projects/saltmere/storyboard",
    );
  });

  it("says that a player is a player, and nothing to the owner", () => {
    renderSidebar(membership("PLAYER"));
    expect(screen.getByText("Player")).toBeInTheDocument();
    cleanup();
    renderSidebar(membership("OWNER"));
    expect(screen.queryByText("Player")).not.toBeInTheDocument();
  });

  it("shows an author viewing the world as a player what the player sees", () => {
    renderSidebar(
      membership("PLAYER", { memberId: "member-mira", name: "Mira" }),
    );

    expect(screen.queryByRole("link", { name: "Storyboard" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add new type" })).toBeNull();
  });

  it("shows Quests once the server answers that it has them", async () => {
    renderSidebar(membership("PLAYER"));

    expect(await screen.findByRole("link", { name: "Quests" })).toHaveAttribute(
      "href",
      "/projects/saltmere/quests",
    );
  });

  it("leaves Quests out when the server answers that it has none", async () => {
    vi.mocked(api).mockImplementation(async (path) => {
      if (path.endsWith("/quests")) throw new ApiError(404, null, "Not found");
      return [] as never;
    });
    renderSidebar(membership("OWNER"));

    await vi.waitFor(() =>
      expect(api).toHaveBeenCalledWith("/projects/saltmere/quests"),
    );
    await act(async () => undefined);
    expect(screen.queryByRole("link", { name: "Quests" })).toBeNull();
  });

  it("doesn't ask for quests in a story world", () => {
    renderSidebar(membership("OWNER"), { ...SALTMERE, kind: "STORY" });

    expect(api).not.toHaveBeenCalledWith("/projects/saltmere/quests");
  });
});
