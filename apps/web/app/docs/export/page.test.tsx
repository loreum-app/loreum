import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { docPages } from "@/components/docs/nav";
import ExportDocsPage from "./page";

describe("the export guide", () => {
  it("is in the docs navigation", () => {
    expect(docPages.map((page) => page.href)).toContain("/docs/export");
  });

  it("has the section that the Export settings link to", () => {
    render(<ExportDocsPage />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Game data" }),
    ).toHaveAttribute("id", "game-data");
  });
});
