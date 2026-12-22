import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Project } from "@loreum/types";
import ProjectsPage from "./page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "user-1" }, loading: false }),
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
      return [
        world("Saltmarsh", null),
        world("Northwind", "2026-12-10T00:00:00.000Z"),
      ];
    }
    throw new Error(`unexpected ${path}`);
  },
}));

describe("ProjectsPage", () => {
  it("marks only the read-only worlds as read-only", async () => {
    render(<ProjectsPage />);

    const northwind = await screen.findByRole("link", { name: /Northwind/ });
    const saltmarsh = screen.getByRole("link", { name: /Saltmarsh/ });
    expect(northwind.textContent).toBe("NorthwindRead-only");
    expect(saltmarsh.textContent).toBe("Saltmarsh");
  });
});
