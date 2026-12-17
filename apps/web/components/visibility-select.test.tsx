import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { VisibilitySelect } from "./visibility-select";

describe("VisibilitySelect", () => {
  it("shows each visibility by its name in the closed select", () => {
    const shown = (["PRIVATE", "PUBLIC", "UNLISTED"] as const).map((value) => {
      const { unmount } = render(
        <VisibilitySelect id="visibility" value={value} onChange={vi.fn()} />,
      );
      // The value slot alone, without the trigger's chevron.
      const text = screen
        .getByRole("combobox")
        .querySelector('[data-slot="select-value"]')?.textContent;
      unmount();
      return text;
    });

    expect(shown).toEqual(["Private", "Public", "Unlisted"]);
  });
});
