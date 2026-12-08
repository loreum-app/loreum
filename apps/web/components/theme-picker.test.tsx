import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectTheme } from "@loreum/types";
import { ProjectThemeScope } from "@/lib/themes/project-theme-scope";
import {
  installMatchMedia,
  installThemeRuntime,
  resetThemeDom,
} from "@/lib/themes/test-support";
import { ThemePicker } from "./theme-picker";

beforeEach(() => {
  resetThemeDom();
  installMatchMedia(false);
  installThemeRuntime("/projects/ashen/settings");
});

function themeRadio(label: string) {
  return screen.getByRole("radio", { name: new RegExp(`^${label}`) });
}

describe("ThemePicker", () => {
  it("marks the chosen theme as checked", () => {
    render(<ThemePicker value="flat" onChange={() => {}} />);

    expect(
      ["Loreum", "Flat", "Fantasy", "Console"].map((label) =>
        themeRadio(label).getAttribute("aria-checked"),
      ),
    ).toEqual(["false", "true", "false", "false"]);
    expect(screen.getAllByRole("radio")).toEqual(
      ["Loreum", "Flat", "Fantasy", "Console"].map(themeRadio),
    );
  });

  it("moves the choice with the arrow keys", () => {
    const onChange = vi.fn();
    render(<ThemePicker value="flat" onChange={onChange} />);

    fireEvent.keyDown(themeRadio("Flat"), { key: "ArrowRight" });

    expect(onChange.mock.calls).toEqual([["fantasy"]]);
  });

  it.each<[ProjectTheme, string, ProjectTheme]>([
    ["console", "ArrowRight", "loreum"],
    ["console", "ArrowDown", "loreum"],
    ["loreum", "ArrowLeft", "console"],
    ["loreum", "ArrowUp", "console"],
    ["fantasy", "ArrowLeft", "flat"],
    ["fantasy", "ArrowUp", "flat"],
    ["flat", "ArrowDown", "fantasy"],
  ])("from %s, %s chooses %s", (from, key, to) => {
    const onChange = vi.fn();
    render(<ThemePicker value={from} onChange={onChange} />);

    fireEvent.keyDown(screen.getByRole("radio", { checked: true }), { key });

    expect(onChange.mock.calls).toEqual([[to]]);
  });

  it("ignores arrow keys and clicks while disabled", () => {
    const onChange = vi.fn();
    render(<ThemePicker value="flat" onChange={onChange} disabled />);

    fireEvent.keyDown(themeRadio("Flat"), { key: "ArrowRight" });
    fireEvent.keyDown(themeRadio("Flat"), { key: "ArrowLeft" });
    fireEvent.click(themeRadio("Console"));

    expect(onChange).not.toHaveBeenCalled();
  });

  it("lets only the checked theme take focus with Tab", () => {
    render(<ThemePicker value="console" onChange={() => {}} />);

    expect(
      ["Loreum", "Flat", "Fantasy", "Console"].map((label) =>
        themeRadio(label).getAttribute("tabindex"),
      ),
    ).toEqual(["-1", "-1", "-1", "0"]);
  });

  it("says which themes keep one mode", () => {
    render(<ThemePicker value="loreum" onChange={() => {}} />);

    expect(themeRadio("Fantasy")).toHaveAccessibleDescription(
      "Parchment and ink with a serif display face. Always light.",
    );
    expect(themeRadio("Console")).toHaveAccessibleDescription(
      "A sci-fi tactical display, mint on near-black. Always dark.",
    );
  });
});

/** Each preview's theme and the mode it renders in, in picker order. */
function previewModes(container: HTMLElement) {
  return [
    ...container.querySelectorAll<HTMLElement>("[data-project-theme]"),
  ].map((preview) => [
    preview.dataset.projectTheme,
    preview.dataset.previewMode,
  ]);
}

describe("ThemePicker previews", () => {
  it("shows a light-mode person Loreum and Flat in light, even inside a Console workspace", () => {
    localStorage.setItem("loreum-theme", "light");
    const { container } = render(
      <>
        <ProjectThemeScope slug="ashen" theme="console" />
        <ThemePicker value="console" onChange={() => {}} />
      </>,
    );

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(previewModes(container)).toEqual([
      ["loreum", "light"],
      ["flat", "light"],
      ["fantasy", "light"],
      ["console", "dark"],
    ]);
  });

  it("shows a dark-mode person Loreum and Flat in dark, even inside a Fantasy workspace", () => {
    localStorage.setItem("loreum-theme", "dark");
    const { container } = render(
      <>
        <ProjectThemeScope slug="ashen" theme="fantasy" />
        <ThemePicker value="fantasy" onChange={() => {}} />
      </>,
    );

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(previewModes(container)).toEqual([
      ["loreum", "dark"],
      ["flat", "dark"],
      ["fantasy", "light"],
      ["console", "dark"],
    ]);
  });

  it("follows the system mode when the person has not chosen one", () => {
    installMatchMedia(true);
    resetThemeDom();
    installThemeRuntime("/projects/ashen/settings");
    const { container } = render(
      <>
        <ProjectThemeScope slug="ashen" theme="fantasy" />
        <ThemePicker value="fantasy" onChange={() => {}} />
      </>,
    );

    expect(previewModes(container)[0]).toEqual(["loreum", "dark"]);
  });
});
