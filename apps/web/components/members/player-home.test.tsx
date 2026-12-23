import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { MyWorldMembership } from "@loreum/types";
import { PlayerHome } from "./player-home";

function playerIn(
  kind: MyWorldMembership["world"]["kind"],
  characters: MyWorldMembership["characters"],
): MyWorldMembership {
  return {
    world: {
      slug: "saltmere",
      name: "Saltmere",
      description: "A drowned coast.",
      kind,
      theme: "loreum",
      ownerName: "Dana",
    },
    role: "PLAYER",
    isAdmin: false,
    status: "ACTIVE",
    characters,
    viewingAs: null,
    abilities: { comment: true, partyNotes: true, connectAi: false },
  };
}

const { answer } = vi.hoisted(() => ({
  answer: (path: string): unknown =>
    path.includes("/notes")
      ? { notes: [], canWrite: true, canWriteParty: true }
      : [],
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(async (path: string) => answer(path)),
}));

describe("PlayerHome", () => {
  it("tells an author viewing as the player that private notes are hidden, without saying whether there are any", async () => {
    render(
      <PlayerHome
        membership={{
          ...playerIn("TABLETOP", []),
          viewingAs: { memberId: "member-mira", name: "Mira" },
        }}
      />,
    );

    expect(
      await screen.findByText("No notes shared with the party or the GM."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Private notes are hidden. Only Mira can see whether they have any.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("You haven't written any notes yet.")).toBeNull();
  });

  it("doesn't mention hidden notes to the player", async () => {
    render(<PlayerHome membership={playerIn("TABLETOP", [])} />);

    expect(
      await screen.findByText("You haven't written any notes yet."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Private notes are hidden/)).toBeNull();
  });

  it("lists the player's characters as links to their pages", () => {
    render(
      <PlayerHome
        membership={playerIn("TABLETOP", [
          { id: "kael", slug: "kael", name: "Kael" },
          { id: "orrin", slug: "orrin-vash", name: "Orrin Vash" },
        ])}
      />,
    );

    const section = screen.getByRole("region", { name: "My characters" });
    expect(
      within(section)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Kael", "/projects/saltmere/entities/characters/kael"],
      ["Orrin Vash", "/projects/saltmere/entities/characters/orrin-vash"],
    ]);
  });

  it("introduces the world by name and description", () => {
    render(<PlayerHome membership={playerIn("TABLETOP", [])} />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Saltmere" }),
    ).toBeInTheDocument();
    expect(screen.getByText("A drowned coast.")).toBeInTheDocument();
    expect(screen.getByText(/You're a Player in/)).toBeInTheDocument();
  });

  it("says when the GM hasn't assigned a character yet", () => {
    render(<PlayerHome membership={playerIn("TABLETOP", [])} />);

    expect(
      within(screen.getByRole("region", { name: "My characters" })).getByText(
        "Dana hasn't assigned you a character yet.",
      ),
    ).toBeInTheDocument();
  });

  it("leaves out My characters for a story's Reader without characters", () => {
    render(<PlayerHome membership={playerIn("STORY", [])} />);

    expect(screen.queryByRole("region", { name: "My characters" })).toBeNull();
  });
});
