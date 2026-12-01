import { describe, it, expect } from "vitest";
import { BoxIcon, RocketIcon, SwordsIcon } from "lucide-react";
import {
  ENTITY_TYPE_ICON_GROUPS,
  entityTypeIcon,
  isEntityTypeIconName,
} from "./entity-type-icons";

describe("entityTypeIcon", () => {
  it("returns the icon for a name in the set", () => {
    expect(entityTypeIcon("rocket")).toBe(RocketIcon);
    expect(entityTypeIcon("swords")).toBe(SwordsIcon);
  });

  it("falls back to the box for names outside the set, emoji, and no icon", () => {
    expect(entityTypeIcon("Rocket")).toBe(BoxIcon);
    expect(entityTypeIcon("🚀")).toBe(BoxIcon);
    expect(entityTypeIcon("")).toBe(BoxIcon);
    expect(entityTypeIcon(null)).toBe(BoxIcon);
    expect(isEntityTypeIconName("🚀")).toBe(false);
  });
});

describe("ENTITY_TYPE_ICON_GROUPS", () => {
  it("offers each icon name once, in kebab case", () => {
    const names = ENTITY_TYPE_ICON_GROUPS.flatMap((g) =>
      g.icons.map(([name]) => name),
    );

    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((n) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(n))).toEqual(
      [],
    );
  });

  it("never offers two names that draw the same icon", () => {
    const icons = ENTITY_TYPE_ICON_GROUPS.flatMap((g) =>
      g.icons.map(([, icon]) => icon),
    );

    expect(new Set(icons).size).toBe(icons.length);
  });
});
