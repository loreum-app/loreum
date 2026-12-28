import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiError } from "@/lib/api";
import { ProjectWorkspaceLayout } from "./project-workspace-layout";

const { router, auth, answers } = vi.hoisted(() => ({
  router: { push: vi.fn() },
  auth: {
    user: { id: "user-1" } as { id: string } | null,
    loading: false,
    failed: false,
    refresh: vi.fn(),
  },
  answers: { world: null as unknown, membership: null as unknown },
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
