import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { MyWorldMembership } from "@loreum/types";
import { ApiError } from "@/lib/api";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { ProjectWorkspaceLayout } from "./project-workspace-layout";

const { router, auth, answers } = vi.hoisted(() => ({
  router: { push: vi.fn() },
  auth: {
    user: { id: "user-1" } as { id: string } | null,
    loading: false,
    failed: false,
    refresh: vi.fn(),
  },
  answers: {
    world: null as unknown,
    membership: null as unknown,
    ownWorlds: [] as { id: string; slug: string }[],
    sharedWorlds: [] as { id: string; slug: string }[],
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/projects/ashen",
}));
vi.mock("@/lib/use-route-params", () => {
  const params = { slug: "ashen" };
  return { useRouteParams: () => params };
});
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: async (path: string) => {
    if (path === "/projects") return answers.ownWorlds;
    if (path === "/memberships") return answers.sharedWorlds;
    const answer = path.endsWith("/members/me")
      ? answers.membership
      : answers.world;
    if (answer instanceof Error) throw answer;
    return answer;
  },
}));
// The loaded workspace's own parts are not under test.
vi.mock("@/components/project-sidebar", () => ({ ProjectSidebar: () => null }));
vi.mock("@/components/search/workspace-search", () => ({
  WorkspaceSearch: () => null,
}));
vi.mock("@/components/bottom-nav", () => ({ BottomNav: () => null }));
vi.mock("@/components/project-breadcrumbs", () => ({
  ProjectBreadcrumbs: () => null,
}));
vi.mock("@/lib/custom-types-context", () => ({
  CustomTypesProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));
vi.mock("@/lib/built-in-type-colors-context", () => ({
  BuiltInTypeColorsProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));
vi.mock("@/lib/themes/project-theme-scope", () => ({
  // The real one hides the whole page until it knows the theme.
  ProjectThemeScope: ({ theme }: { theme: string | null }) =>
    theme === null ? <p>Page hidden</p> : null,
}));

const world = {
  id: "p1",
  slug: "ashen",
  name: "Ashen",
  theme: "loreum",
  kind: "TABLETOP",
  readOnlySince: null,
};
const collaborationOff = new ApiError(404, "", "Not found");

function renderWorkspace() {
  render(
    <ProjectWorkspaceLayout>
      <p>The world&apos;s page</p>
    </ProjectWorkspaceLayout>,
  );
}

beforeEach(() => {
  // jsdom has no media queries; the sidebar asks for the phone layout.
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  router.push.mockClear();
  auth.refresh.mockClear();
  Object.assign(auth, {
    user: { id: "user-1" },
    loading: false,
    failed: false,
  });
  answers.world = world;
  answers.membership = collaborationOff;
  answers.ownWorlds = [];
  answers.sharedWorlds = [];
});

describe("opening a world", () => {
  it("stays on the page when the world can't be loaded, and opens it on Retry", async () => {
    answers.world = new TypeError("Failed to fetch");
    renderWorkspace();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load this world.",
    );
    expect(screen.queryByText("Page hidden")).toBeNull();
    expect(router.push).not.toHaveBeenCalled();

    answers.world = world;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("The world's page")).toBeInTheDocument();
  });

  it("goes back to the players' present when the API refuses the event it is viewed at", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    sessionStorage.setItem("loreum:view-as:ashen", "member-mira");
    sessionStorage.setItem("loreum:view-as-at:ashen", "deleted-event");
    answers.world = new ApiError(404, "", "Not found");
    answers.membership = new ApiError(404, "", "Not found");
    renderWorkspace();

    await waitFor(() =>
      expect(assign.mock.calls).toEqual([["/projects/ashen"]]),
    );
    expect(sessionStorage.getItem("loreum:view-as-at:ashen")).toBeNull();
    expect(sessionStorage.getItem("loreum:view-as:ashen")).toBe("member-mira");
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it("does not open the world without knowing the reader's role in it", async () => {
    answers.membership = new ApiError(503, "", "Down");
    renderWorkspace();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load this world.",
    );
    expect(screen.queryByText("The world's page")).toBeNull();
  });

  it("goes back to the worlds list when the world doesn't exist for this account", async () => {
    answers.world = new ApiError(404, "", "Not found");
    renderWorkspace();

    await waitFor(() =>
      expect(router.push.mock.calls).toEqual([["/projects"]]),
    );
  });

  it("asks a signed-out visitor to sign in", async () => {
    auth.user = null;
    renderWorkspace();

    await waitFor(() =>
      expect(router.push.mock.calls).toEqual([["/auth/signin"]]),
    );
  });

  it("says Loreum can't be reached, without leaving the page, when the sign-in check fails", () => {
    Object.assign(auth, { user: null, loading: true, failed: true });
    renderWorkspace();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't reach Loreum.",
    );
    expect(screen.queryByText("Page hidden")).toBeNull();
    expect(router.push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(auth.refresh).toHaveBeenCalledTimes(1);
  });
});

describe("when someone's access changes while they have the world open", () => {
  const author: MyWorldMembership = {
    world: {
      slug: "ashen",
      name: "Ashen",
      description: null,
      kind: "TABLETOP",
      theme: "loreum",
      ownerName: "Robin",
    },
    role: "AUTHOR",
    isAdmin: false,
    status: "ACTIVE",
    characters: [],
    viewingAs: null,
    abilities: { comment: true, partyNotes: true, connectAi: true },
  };
  const notFound = new ApiError(404, "", "Not found");

  /** Someone with a text they haven't saved. */
  function Writing() {
    useUnsavedChangesGuard(true);
    return null;
  }

  async function open(writing = false) {
    answers.membership = author;
    render(
      <ProjectWorkspaceLayout>
        <p>The world&apos;s page</p>
        {writing && <Writing />}
      </ProjectWorkspaceLayout>,
    );
    await screen.findByText("The world's page");
  }

  /** As when they return to the tab. */
  const lookAgain = () => fireEvent(document, new Event("visibilitychange"));

  it("keeps the page and says so when they were removed from the world", async () => {
    await open(true);
    answers.world = notFound;
    answers.membership = notFound;
    lookAgain();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You can't open this world any more. Copy anything you haven't saved before you leave.",
    );
    expect(screen.getByRole("button", { name: "Your worlds" })).toBeVisible();
    expect(screen.getByText("The world's page")).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("leads to the world's new address after someone changed it", async () => {
    await open();
    answers.world = notFound;
    answers.membership = notFound;
    answers.sharedWorlds = [{ id: "p1", slug: "ashen-coast" }];
    const assign = vi.fn();
    vi.stubGlobal("location", {
      ...window.location,
      pathname: "/projects/ashen/lore/tides",
      search: "",
      assign,
    });
    lookAgain();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This world has a new address.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Open it there" }));
    expect(assign.mock.calls).toEqual([["/projects/ashen-coast/lore/tides"]]);
    vi.unstubAllGlobals();
  });

  it("asks them to reload after they stopped being an author", async () => {
    await open(true);
    answers.membership = { ...author, role: "PLAYER" };
    lookAgain();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "What you can do in this world changed. Copy anything you haven't saved, then reload the page.",
    );
  });

  it("names the owner whose plan made the world read-only", async () => {
    answers.world = { ...world, readOnlySince: "2027-01-01T00:00:00.000Z" };
    await open();

    expect(screen.getByText(/Robin/)).toBeVisible();
    expect(screen.queryByText(/your plan/i)).toBeNull();
  });

  it("lets them edit again at once when the owner's plan covers the world again", async () => {
    answers.world = { ...world, readOnlySince: "2027-01-01T00:00:00.000Z" };
    await open();
    expect(screen.getByText(/Robin/)).toBeVisible();

    answers.world = world;
    lookAgain();
    await waitFor(() => expect(screen.queryByText(/Robin/)).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("changes nothing while the API can't be reached", async () => {
    await open();
    answers.world = new TypeError("Failed to fetch");
    answers.membership = new TypeError("Failed to fetch");
    await act(async () => lookAgain());

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("The world's page")).toBeInTheDocument();
  });
});
