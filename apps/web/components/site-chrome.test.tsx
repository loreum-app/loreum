import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SiteChrome } from "./site-chrome";

const navigation = vi.hoisted(() => ({ pathname: "/" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
}));

afterEach(() => {
  cleanup();
  document.body.className = "";
});

describe("SiteChrome", () => {
  it("locks page scrolling and hides the footer inside a world's workspace", () => {
    navigation.pathname = "/projects/ashen/characters";
    render(<SiteChrome />);

    expect(document.body.classList.contains("workspace-shell")).toBe(true);
    expect(screen.queryByRole("contentinfo")).toBeNull();
  });

  it("lets the new-world page scroll like an ordinary page, with the footer", () => {
    navigation.pathname = "/projects/new";
    render(<SiteChrome />);

    expect(document.body.classList.contains("workspace-shell")).toBe(false);
    expect(screen.getByRole("contentinfo")).toBeTruthy();
  });

  it("lets the world list scroll like an ordinary page", () => {
    navigation.pathname = "/projects";
    render(<SiteChrome />);

    expect(document.body.classList.contains("workspace-shell")).toBe(false);
  });
});
