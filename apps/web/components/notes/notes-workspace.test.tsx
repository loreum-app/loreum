import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { MyWorldMembership } from "@loreum/types";
import { NotesWorkspace } from "./notes-workspace";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/projects/saltmere/notes",
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const membership = {
  world: { slug: "saltmere", kind: "STORY" },
  role: "OWNER",
  viewingAs: null,
} as unknown as MyWorldMembership;

describe("NotesWorkspace", () => {
  beforeEach(() => api.mockReset());

  it("lists 50 notes, and 50 more each time you ask, until all are shown", async () => {
    const all = Array.from({ length: 120 }, (_, n) => ({
      id: `n${n}`,
      title: `Note ${n}`,
      author: { name: "Mira" },
      audience: "PRIVATE",
      isSessionNote: false,
      sessionDate: null,
      event: null,
    }));
    api.mockImplementation(async (path: string) => {
      const query = new URL(path, "http://api").searchParams;
      const offset = Number(query.get("offset"));
      return {
        notes: all.slice(offset, offset + Number(query.get("limit"))),
        total: all.length,
        canWrite: true,
        canWriteParty: true,
      };
    });
    render(<NotesWorkspace membership={membership} />);

    expect(await screen.findByText("Note 49")).toBeInTheDocument();
    expect(screen.queryByText("Note 50")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Note 99")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Note 119")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
});
