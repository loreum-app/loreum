import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import WorldError from "./error";
import WorldNotFound from "./not-found";
import ArticleError from "./(article)/error";
import ArticleNotFound from "./(article)/not-found";
import RelationshipsError from "./relationships/error";
import RelationshipsNotFound from "./relationships/not-found";

vi.mock("next/navigation", () => ({
  usePathname: () => "/worlds/star-wars/relationships",
}));

describe("wiki error and not-found states", () => {
  // Without their own boundaries, article errors would use the world's
  // boundary, outside the article grid, and lose the wiki nav.
  it("gives article pages the world's error and not-found states inside the article grid", () => {
    expect(ArticleError).toBe(WorldError);
    expect(ArticleNotFound).toBe(WorldNotFound);
  });

  it("shows the relationships page's error with a way to try again", () => {
    const reset = vi.fn();
    render(<RelationshipsError error={new Error("boom")} reset={reset} />);

    expect(
      screen.getByRole("heading", { name: "This page couldn't load" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("leads from the relationships page's not-found state back to the world", () => {
    render(<RelationshipsNotFound />);

    expect(
      screen.getByRole("heading", { name: "This page isn't in the wiki" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to the world overview" }),
    ).toHaveAttribute("href", "/worlds/star-wars");
  });
});
