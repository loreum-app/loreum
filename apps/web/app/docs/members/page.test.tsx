import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { neighbours } from "@/components/docs/nav";
import MembersDocsPage, { metadata } from "./page";

describe("the members guide", () => {
  it("covers each part of working with members under its own heading", () => {
    render(<MembersDocsPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Members and players" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual([
      "World types",
      "Roles and admin rights",
      "Invite people",
      "The Members page",
      "Emails about a world",
      "Game setup",
      "Assign characters",
      "What players see",
      "What players edit",
      "Secrets",
      "Who knows a secret",
      "Secret sections",
      "View as a player",
      "Comments",
      "Notes",
      "AI apps and API keys",
      "Plan limits",
    ]);
  });

  it("says who knows a secret can be set while a record is being created", () => {
    render(<MembersDocsPage />);

    expect(document.body).not.toHaveTextContent("Once a record is saved");
    expect(document.body).toHaveTextContent(
      /You can name them while you create the record/,
    );
  });

  it("opens the Sharing & safety section, before the writing together guide", () => {
    expect(neighbours("/docs/members")).toEqual({
      prev: expect.objectContaining({ href: "/docs/style-guide" }),
      next: expect.objectContaining({ href: "/docs/writing-together" }),
    });
  });

  it("has its own page title", () => {
    expect(metadata.title).toBe("Members and players");
  });
});
