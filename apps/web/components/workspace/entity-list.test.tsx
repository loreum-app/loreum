import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Users } from "lucide-react";
import { EntityList, type EntityRowData } from "./entity-list";

function row(
  id: string,
  name: string,
  slug: string,
  names: EntityRowData["names"],
): EntityRowData {
  return {
    id,
    href: `/projects/galaxy/entities/characters/${slug}`,
    name,
    names,
    summary: null,
    imageUrl: `https://example.com/${slug}.png`,
    imageCrop: null,
    facts: [],
    secret: false,
  };
}

const rows = [
  row("e1", "Anakin Skywalker", "anakin-skywalker", [
    { name: "Darth Vader", secret: false },
    { name: "Ani", secret: true },
  ]),
  row("e2", "Leia Organa", "leia-organa", []),
];

/** Each row's link target, image, and text per line. */
function listed() {
  return screen.getAllByRole("link").map((link) => ({
    href: link.getAttribute("href"),
    image: link.querySelector("img")?.getAttribute("src"),
    lines: [...link.querySelectorAll(":scope > div > p")].map(
      (line) => line.textContent,
    ),
  }));
}

describe("EntityList", () => {
  it("shows other names after the main name and as rows of their own, with secret ones marked", () => {
    render(<EntityList rows={rows} icon={Users} noun="characters" />);

    expect(listed()).toEqual([
      {
        href: "/projects/galaxy/entities/characters/anakin-skywalker",
        image: "https://example.com/anakin-skywalker.png",
        lines: ["Anakin Skywalkeraka Darth Vader, Ani(secret)"],
      },
      {
        href: "/projects/galaxy/entities/characters/anakin-skywalker",
        image: "https://example.com/anakin-skywalker.png",
        lines: ["Ani(secret)", "See Anakin Skywalker"],
      },
      {
        href: "/projects/galaxy/entities/characters/anakin-skywalker",
        image: "https://example.com/anakin-skywalker.png",
        lines: ["Darth Vader", "See Anakin Skywalker"],
      },
      {
        href: "/projects/galaxy/entities/characters/leia-organa",
        image: "https://example.com/leia-organa.png",
        lines: ["Leia Organa"],
      },
    ]);
    expect(screen.getAllByTitle("Secret name")).toHaveLength(2);
  });

  it("finds an entity and its other name's row by the other name", () => {
    render(<EntityList rows={rows} icon={Users} noun="characters" />);

    fireEvent.change(screen.getByLabelText("Filter characters"), {
      target: { value: "vader" },
    });

    expect(listed().map((entry) => entry.lines)).toEqual([
      ["Anakin Skywalkeraka Darth Vader, Ani(secret)"],
      ["Darth Vader", "See Anakin Skywalker"],
    ]);
  });
});
