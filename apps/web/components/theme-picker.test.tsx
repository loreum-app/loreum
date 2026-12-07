import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ThemePicker } from "./theme-picker";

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
