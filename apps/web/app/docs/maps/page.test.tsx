import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { neighbours } from "@/components/docs/nav";
import MapsDocsPage, { metadata } from "./page";

describe("the maps guide", () => {
  it("covers each part of maps under its own heading", () => {
    render(<MapsDocsPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Maps and journeys" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual([
      "Create a map",
      "Pin your locations",
      "Move through time",
      "What the map shows at a moment",
      "Draw routes",
      "Record a journey",
      "Waypoints",
      "Scale and distances",
      "Layers",
      "Regions",
      "Choose what the map shows",
      "Undo and change history",
      "Read-only worlds",
      "On the public wiki",
      "From an AI client",
    ]);
  });

  it("sits in the docs navigation between the timeline and lore guides", () => {
    expect(neighbours("/docs/maps")).toEqual({
      prev: expect.objectContaining({ href: "/docs/timeline" }),
      next: expect.objectContaining({ href: "/docs/lore" }),
    });
  });

  it("has its own page title", () => {
    expect(metadata.title).toBe("Maps and journeys");
  });
});
