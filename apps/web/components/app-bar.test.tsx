import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { applyProjectTheme } from "@/lib/themes/runtime";
import {
  installMatchMedia,
  installThemeRuntime,
  resetThemeDom,
} from "@/lib/themes/test-support";
import { AppBar } from "./app-bar";

vi.mock("next/navigation", () => ({
  usePathname: () => "/projects/ashen",
}));

vi.mock("./user-menu", () => ({ UserMenu: () => null }));

const MODE_SWITCH = { name: /Switch to (light|dark) theme/ };

beforeEach(() => {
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
});
