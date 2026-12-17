import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TemplatesPage from "./page";

let user: { id: string } | null = null;

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user, loading: false }),
}));

beforeEach(() => {
  user = null;
});

function links(name: string) {
  return screen
    .getAllByRole("link", { name })
    .map((link) => link.getAttribute("href"));
}

describe("TemplatesPage", () => {
  it("offers each available template, and no coming-soon one, straight to the new-world page for a signed-in member", () => {
    user = { id: "u1" };

    render(<TemplatesPage />);

    expect(links("Create world with this template")).toEqual([
      "/projects/new?template=5e-campaign",
      "/projects/new?template=fantasy-novel",
    ]);
    expect(links("Create a world")).toEqual(["/projects/new"]);
  });

  it("sends a visitor to sign up first, returning to the new-world page with the template", () => {
    render(<TemplatesPage />);

    expect(links("Create world with this template")).toEqual([
      "/auth/signup?return_to=%2Fprojects%2Fnew%3Ftemplate%3D5e-campaign",
      "/auth/signup?return_to=%2Fprojects%2Fnew%3Ftemplate%3Dfantasy-novel",
    ]);
    expect(links("Create a world")).toEqual([
      "/auth/signup?return_to=%2Fprojects%2Fnew",
    ]);
  });
});
