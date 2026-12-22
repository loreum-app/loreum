import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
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

describe("PlayerHome", () => {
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
