import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Project, SharedWorld } from "@loreum/types";
import { ApiError } from "@/lib/api";
import ProjectsPage from "./page";

const { user, refresh, worldsFailure } = vi.hoisted(() => ({
  user: { id: "user-1" },
  refresh: vi.fn(),
  worldsFailure: { current: null as Error | null },
}));

const router = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

/** Null while collaboration is off. */
const shared = vi.hoisted(() => ({ worlds: null as unknown[] | null }));

/** Whether the server has importing turned on. */
const imports = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/use-imports-available", () => ({
  useImportsAvailable: () => imports.on,
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user, loading: false, refresh }),
}));

function world(name: string, readOnlySince: string | null): Project {
  return {
    id: `id-${name}`,
    name,
    slug: name.toLowerCase(),
    description: null,
    visibility: "PRIVATE",
    theme: "loreum",
    ownerId: "user-1",
    usePronouns: false,
    kind: "STORY",
    playersSeePartySheets: true,
    playersSeeNpcSheets: false,
    playersSeeStoryboard: false,
    creditKind: "NONE",
    creditName: null,
    creditUrl: null,
    grandfathered: false,
    readOnlySince,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: async (path: string) => {
    if (path === "/projects") {
      if (worldsFailure.current) throw worldsFailure.current;
      return [
        world("Saltmarsh", null),
        world("Northwind", "2026-12-10T00:00:00.000Z"),
      ];
    }
    // As the API answers while collaboration is off.
    if (path === "/memberships" && shared.worlds) return shared.worlds;
    if (path === "/memberships") throw new ApiError(404, "", "Not found");
    throw new Error(`unexpected ${path}`);
  },
}));

beforeEach(() => {
  imports.on = true;
  shared.worlds = null;
  worldsFailure.current = null;
  refresh.mockClear();
});

describe("ProjectsPage", () => {
  it("says the worlds couldn't be loaded, never that there are none, and loads them on Retry", async () => {
    worldsFailure.current = new TypeError("Failed to fetch");
    render(<ProjectsPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load your worlds.",
    );
    expect(screen.queryByText("No worlds yet")).toBeNull();

    worldsFailure.current = null;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("link", { name: /Saltmarsh/ }),
    ).toBeInTheDocument();
  });

  it("links to the import only while the server has it turned on", async () => {
    const { unmount } = render(<ProjectsPage />);
    expect(await screen.findByRole("link", { name: "Import" })).toHaveAttribute(
      "href",
      "/import",
    );
    unmount();

    imports.on = false;
    render(<ProjectsPage />);
    await screen.findByRole("link", { name: "New world" });
    expect(screen.queryByRole("link", { name: "Import" })).toBeNull();
  });

  it("checks the sign-in again when the session has ended", async () => {
    worldsFailure.current = new ApiError(401, "", "Unauthorized");
    render(<ProjectsPage />);

    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("No worlds yet")).toBeNull();
  });

  it("marks only the read-only worlds as read-only", async () => {
    render(<ProjectsPage />);

    const northwind = await screen.findByRole("link", { name: /Northwind/ });
    const saltmarsh = screen.getByRole("link", { name: /Saltmarsh/ });
    expect(northwind.textContent).toBe("NorthwindRead-only");
    expect(saltmarsh.textContent).toBe("Saltmarsh");
  });

  it("says whose each shared world is and which can't be edited", async () => {
    const world: SharedWorld = {
      id: "ember",
      slug: "ember",
      name: "Ember",
      description: null,
      kind: "STORY",
      theme: "loreum",
      ownerName: "Robin Vale",
      role: "AUTHOR",
      isAdmin: false,
      status: "ACTIVE",
      worldReadOnly: false,
    };
    shared.worlds = [
      world,
      { ...world, id: "dusk", slug: "dusk", name: "Dusk", worldReadOnly: true },
      { ...world, id: "tarn", slug: "tarn", name: "Tarn", status: "READ_ONLY" },
    ] satisfies SharedWorld[];
    render(<ProjectsPage />);

    await screen.findByRole("link", { name: /Ember/ });
    expect(
      ["Ember", "Dusk", "Tarn"].map(
        (name) =>
          screen.getByRole("link", { name: new RegExp(name) }).textContent,
      ),
    ).toEqual([
      "EmberAuthorRobin Vale's world",
      "DuskRead-onlyAuthorRobin Vale's world",
      "TarnRead-onlyAuthorRobin Vale's world",
    ]);
  });
});
