import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RecentCommentView } from "@loreum/types";
import { api } from "@/lib/api";
import { RecentCommentsSection } from "./recent-comments-section";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);

const QUESTION: RecentCommentView = {
  id: "c1",
  author: { userId: "mira", name: "Mira", avatarUrl: null, role: "PLAYER" },
  audience: "AUTHORS",
  body: "Does **[[Kael]]** know [[Duke Orrin|the duke]]?",
  deleted: false,
  resolved: false,
  createdAt: "2026-12-18T10:00:00.000Z",
  editedAt: null,
  canEdit: true,
  canDelete: true,
  canResolve: true,
  target: {
    model: "Entity",
    id: "kael",
    name: "Kael",
    slug: "kael",
    entityType: "CHARACTER",
  },
  parentId: null,
};

describe("RecentCommentsSection", () => {
  beforeEach(() => {
    mockedApi.mockReset();
  });

  it("shows a GM-only comment as plain words with its badge and a link to the record", async () => {
    mockedApi.mockResolvedValue([QUESTION]);
    render(<RecentCommentsSection projectSlug="saltmere" kind="TABLETOP" />);

    expect(
      await screen.findByText("Does Kael know the duke?"),
    ).toBeInTheDocument();
    expect(screen.getByText("To the GM only")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Kael" })).toHaveAttribute(
      "href",
      "/projects/saltmere/entities/characters/kael",
    );
    expect(mockedApi).toHaveBeenCalledWith(
      "/projects/saltmere/comments/recent?limit=10",
    );
  });

  it.each([
    ["STORY", "To the authors only"],
    ["VIDEO_GAME", "To the designers only"],
  ] as const)(
    "names who reads a private comment in a %s world",
    async (kind, label) => {
      mockedApi.mockResolvedValue([QUESTION]);
      render(<RecentCommentsSection projectSlug="saltmere" kind={kind} />);

      expect(await screen.findByText(label)).toBeInTheDocument();
    },
  );

  it("says when nobody has commented", async () => {
    mockedApi.mockResolvedValue([]);
    render(<RecentCommentsSection projectSlug="saltmere" kind="TABLETOP" />);

    expect(
      await screen.findByText("Nobody has commented yet."),
    ).toBeInTheDocument();
  });
});
