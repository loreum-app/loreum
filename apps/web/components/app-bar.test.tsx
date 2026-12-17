import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { applyProjectTheme } from "@/lib/themes/runtime";
import {
  installMatchMedia,
  installThemeRuntime,
  resetThemeDom,
} from "@/lib/themes/test-support";
import { AppBar } from "./app-bar";

const navigation = vi.hoisted(() => ({ pathname: "/projects/ashen" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
}));

vi.mock("./user-menu", () => ({ UserMenu: () => null }));

const MODE_SWITCH = { name: /Switch to (light|dark) theme/ };

beforeEach(() => {
  navigation.pathname = "/projects/ashen";
  resetThemeDom();
  installMatchMedia(false);
  installThemeRuntime("/projects/ashen");
});

describe("AppBar", () => {
  it("hides the light/dark switch inside a world whose theme fixes the mode", () => {
    applyProjectTheme("console", "ashen");
    render(<AppBar />);
    expect(screen.queryByRole("button", MODE_SWITCH)).toBeNull();
  });

  it("offers the light/dark switch inside a Flat world", () => {
    localStorage.setItem("loreum-theme", "dark");
    applyProjectTheme("flat", "ashen");
    render(<AppBar />);
    expect(
      screen.getByRole("button", { name: "Switch to light theme" }),
    ).toBeInTheDocument();
  });

  it("removes the light/dark switch when a Fantasy world opens after the bar has rendered", async () => {
    localStorage.setItem("loreum-theme", "light");
    window.__loreumTheme.clearProjectTheme();
    render(<AppBar />);
    expect(
      screen.getByRole("button", { name: "Switch to dark theme" }),
    ).toBeInTheDocument();
    await act(async () => applyProjectTheme("fantasy", "ashen"));
    expect(screen.queryByRole("button", MODE_SWITCH)).toBeNull();
  });

  it("links to the Discord invite in a new tab from the Resources menu", () => {
    navigation.pathname = "/docs";
    render(<AppBar />);
    fireEvent.click(screen.getByRole("button", { name: "Resources" }));
    const discord = screen.getByRole("link", { name: /^Discord/ });
    expect(discord).toHaveAttribute("href", "https://discord.gg/A2s5gZ8rcz");
    expect(discord).toHaveAttribute("target", "_blank");
    expect(discord).toHaveAttribute("rel", "noopener noreferrer");
  });
});
