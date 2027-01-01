import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MyWorldMembership, Project } from "@loreum/types";
import { SidebarProvider, useSidebar } from "@loreum/ui/sidebar";
import { api, ApiError } from "@/lib/api";
import { BuiltInTypeColorsValueProvider } from "@/lib/built-in-type-colors-context";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { MembershipProvider } from "@/lib/members";
import { ProjectProvider } from "@/lib/project-context";
import { ProjectSidebar } from "./project-sidebar";

const address = vi.hoisted(() => ({ path: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => address.path,
}));

// Without a membership, the world's owner has the owner's access.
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

function stubViewport({ phone }: { phone: boolean }) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: phone,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

beforeEach(() => {
  address.path = "/projects/saltmere";
  stubViewport({ phone: false });
  imports.on = true;
  vi.mocked(api).mockReset();
  vi.mocked(api).mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The phone's sidebar is closed until its button is pressed. */
function OpenOnPhone() {
  const { isMobile, setOpenMobile } = useSidebar();
  useEffect(() => {
    if (isMobile) setOpenMobile(true);
  }, [isMobile, setOpenMobile]);
  return null;
}

function renderSidebar(member: MyWorldMembership | null, project = SALTMERE) {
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
              <OpenOnPhone />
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
    .concat(screen.queryAllByRole("button", { name: /^(Tools|Add new type)$/ }))
    .map((element) => element.textContent!.trim());
}

describe("ProjectSidebar", () => {
  it("shows an author every section and the type controls", () => {
    renderSidebar(membership("OWNER"));

    expect(navigation()).toEqual([
      "Dashboard",
      "Entities",
      "Characters",
      "Locations",
      "Organizations",
      "Relationships",
      "Timeline",
      "Maps",
      "Lore",
      "Storyboard",
      "Notes",
      "Settings",
      "Add new type",
      "Tools",
    ]);
  });

  it("opens the Entities page from the group's heading, and the arrow only hides the types", async () => {
    address.path = "/projects/saltmere/entities";
    renderSidebar(membership("OWNER"));

    const heading = screen.getByRole("link", { name: "Entities" });
    expect(heading).toHaveAttribute("href", "/projects/saltmere/entities");
    expect(heading).toHaveAttribute("aria-current", "page");
    const arrow = screen.getByRole("button", { name: "Entity types" });
    expect(arrow).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(arrow);

    expect(arrow).toHaveAttribute("aria-expanded", "false");
    await vi.waitFor(() =>
      expect(screen.queryByRole("link", { name: "Characters" })).toBeNull(),
    );
    expect(screen.getByRole("link", { name: "Entities" })).toBeVisible();
  });

  it("adds a type in a dialog", async () => {
    vi.mocked(api).mockImplementation(async (path) =>
      path.endsWith("/ready-made-types")
        ? { types: [], speciesAsText: { characters: 0, names: [], skipped: 0 } }
        : [],
    );
    renderSidebar(membership("OWNER"));

    fireEvent.click(screen.getByRole("button", { name: "Add new type" }));

    expect(
      await screen.findByRole("dialog", { name: "Add a type" }),
    ).toBeVisible();
  });

  it("shows a player only the sections players can read", () => {
    renderSidebar(membership("PLAYER"));

    expect(navigation()).toEqual([
      "Dashboard",
      "Entities",
      "Characters",
      "Locations",
      "Organizations",
      "Relationships",
      "Timeline",
      "Maps",
      "Lore",
      "Notes",
      "Members",
      "Tools",
    ]);
  });

  it("shows a player the storyboard while the world lets players see it", () => {
    const open = { ...SALTMERE, playersSeeStoryboard: true };
    renderSidebar(membership("PLAYER"), open);
    expect(navigation()).toEqual([
      "Dashboard",
      "Entities",
      "Characters",
      "Locations",
      "Organizations",
      "Relationships",
      "Timeline",
      "Maps",
      "Lore",
      "Storyboard",
      "Notes",
      "Members",
      "Tools",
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

  /** Opens Tools and reads its entries, in order. */
  async function openTools(): Promise<Record<string, string | null>> {
    fireEvent.click(screen.getByRole("button", { name: "Tools" }));
    const menu = await screen.findByRole("menu", { name: "Tools" });
    return Object.fromEntries(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => [item.textContent!, item.getAttribute("href")]),
    );
  }

  const AUTHOR_PAGES = {
    "World bible": "/projects/saltmere/world-bible",
    "Unlinked names": "/projects/saltmere/unlinked",
    Consistency: "/projects/saltmere/consistency",
    "Style Guide": "/projects/saltmere/style-guide",
    History: "/projects/saltmere/history",
  };

  it("lists an author's tools under Tools", async () => {
    renderSidebar(membership("AUTHOR"));

    expect(await openTools()).toEqual({
      "Import files": "/import?world=saltmere",
      ...AUTHOR_PAGES,
    });
  });

  it("offers a player only the tools players can use", async () => {
    renderSidebar(membership("PLAYER"));

    expect(await openTools()).toEqual({
      "World bible": "/projects/saltmere/world-bible",
      History: "/projects/saltmere/history",
    });
  });

  it("doesn't offer Import files in a read-only world", async () => {
    renderSidebar(membership("OWNER"), {
      ...SALTMERE,
      readOnlySince: "2026-02-01T00:00:00.000Z",
    });

    expect(await openTools()).toEqual(AUTHOR_PAGES);
  });

  it("doesn't offer Import files while the server has importing turned off", async () => {
    imports.on = false;
    renderSidebar(membership("OWNER"));

    expect(await openTools()).toEqual(AUTHOR_PAGES);
  });

  it("gives the owner every tool while the world has no members", async () => {
    renderSidebar(null);

    expect(screen.queryByRole("link", { name: "Notes" })).toBeNull();
    expect(screen.getByRole("link", { name: "Settings" })).toBeInTheDocument();
    expect(await openTools()).toEqual({
      "Import files": "/import?world=saltmere",
      ...AUTHOR_PAGES,
    });
  });

  it("highlights Tools and the open page of its menu", async () => {
    address.path = "/projects/saltmere/history";
    renderSidebar(membership("OWNER"));

    expect(screen.getByRole("button", { name: "Tools" })).toHaveAttribute(
      "data-active",
    );
    expect(screen.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute(
      "aria-current",
    );
    await openTools();
    expect(
      screen
        .getAllByRole("menuitem")
        .filter((item) => item.getAttribute("aria-current") === "page")
        .map((item) => item.textContent),
    ).toEqual(["History"]);
  });

  it("opens Tools inside the menu on a phone", async () => {
    stubViewport({ phone: true });
    renderSidebar(membership("PLAYER"));
    const tools = await screen.findByRole("button", { name: "Tools" });
    expect(tools).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "History" })).toBeNull();

    fireEvent.click(tools);

    expect(tools).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "World bible" })).toHaveAttribute(
      "href",
      "/projects/saltmere/world-bible",
    );
    expect(screen.getByRole("link", { name: "History" })).toHaveAttribute(
      "href",
      "/projects/saltmere/history",
    );
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
