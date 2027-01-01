import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ItemTypeWithCount } from "@loreum/types";
import { WorldProvider } from "@/components/quests/test-world";
import { BuiltInTypeColorsValueProvider } from "@/lib/built-in-type-colors-context";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import CustomFieldsPage from "./page";

const WEAPONS = {
  id: "type-1",
  slug: "weapons",
  name: "Weapons",
  icon: null,
  color: null,
} as ItemTypeWithCount;

function show(role: "AUTHOR" | "PLAYER") {
  render(
    <WorldProvider role={role}>
      <CustomTypesValueProvider
        value={{
          types: [WEAPONS],
          error: null,
          reload: vi.fn(),
          upsert: vi.fn(),
          remove: vi.fn(),
        }}
      >
        <BuiltInTypeColorsValueProvider
          value={{ colors: null, error: null, setColor: vi.fn() }}
        >
          <CustomFieldsPage />
        </BuiltInTypeColorsValueProvider>
      </CustomTypesValueProvider>
    </WorldProvider>,
  );
}

it("leads an author to the designer of every type", () => {
  show("AUTHOR");

  expect(
    screen
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]),
  ).toEqual([
    ["Characters", "/projects/reach/fields/characters"],
    ["Locations", "/projects/reach/fields/locations"],
    ["Organizations", "/projects/reach/fields/organizations"],
    ["Weapons", "/projects/reach/fields/weapons"],
  ]);
});

it("tells a player that only authors design fields", () => {
  show("PLAYER");

  expect(
    screen.getByText("Only authors can design fields and sheets."),
  ).toBeInTheDocument();
  expect(screen.queryAllByRole("link")).toEqual([]);
});
