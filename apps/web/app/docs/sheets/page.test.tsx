import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { neighbours } from "@/components/docs/nav";
import SheetsDocsPage, { metadata } from "./page";

describe("the sheets guide", () => {
  it("covers each part of sheets under its own heading", () => {
    render(<SheetsDocsPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Sheets and formulas" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual([
      "Open the designer",
      "Add and arrange fields",
      "Formulas",
      "Tables",
      "Fill in a sheet",
      "Undo and change history",
      "On the public wiki",
      "The 5e campaign template",
      "Read-only worlds",
      "From an AI client",
    ]);
  });

  it("sits in the docs navigation between the worlds and relationships guides", () => {
    expect(neighbours("/docs/sheets")).toEqual({
      prev: expect.objectContaining({ href: "/docs/worlds" }),
      next: expect.objectContaining({ href: "/docs/relationships" }),
    });
  });

  it("has its own page title", () => {
    expect(metadata.title).toBe("Sheets and formulas");
  });
});
