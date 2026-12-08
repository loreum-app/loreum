import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useTheme } from "./use-theme";
import { applyProjectTheme, clearProjectTheme } from "@/lib/themes/runtime";
import {
  installMatchMedia,
  installThemeRuntime,
  resetThemeDom,
  themeSnapshot,
} from "@/lib/themes/test-support";

function ThemeReadout() {
  const { theme, toggleTheme, modeLocked } = useTheme();
  return (
    <button onClick={toggleTheme}>
      {theme} {modeLocked ? "locked" : "free"}
    </button>
  );
}

beforeEach(() => {
  resetThemeDom();
  installMatchMedia(false);
  installThemeRuntime("/");
});

describe("useTheme", () => {
  it("reports the mode as locked when a Fantasy world opens in light mode after mount", async () => {
    localStorage.setItem("loreum-theme", "light");
    render(<ThemeReadout />);
    expect(screen.getByRole("button")).toHaveTextContent("light free");
    await act(async () => applyProjectTheme("fantasy", "ashen"));
    expect(screen.getByRole("button")).toHaveTextContent("light locked");
    await act(async () => clearProjectTheme());
    expect(screen.getByRole("button")).toHaveTextContent("light free");
  });

  it("stores the person's choice when they toggle outside a world", async () => {
    render(<ThemeReadout />);
    await act(async () => fireEvent.click(screen.getByRole("button")));
    expect(screen.getByRole("button")).toHaveTextContent("dark free");
    expect(localStorage.getItem("loreum-theme")).toBe("dark");
  });

  it("installs the runtime and shows the person's mode on a page the browser rendered without the inline script", () => {
    // Next renders a world's not-found page in the browser, and React does
    // not run the <script> it creates.
    delete (window as Partial<Window>).__loreumTheme;
    window.history.replaceState(null, "", "/worlds/nope");
    installMatchMedia(true);
    render(<ThemeReadout />);
    expect(screen.getByRole("button")).toHaveTextContent("dark free");
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: false,
      dark: true,
    });
  });
});
