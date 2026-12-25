import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ItemType, ItemTypeWithCount } from "@loreum/types";
import { api } from "@/lib/api";
import {
  CustomTypesProvider,
  upsertCustomType,
  useCustomTypes,
  type CustomTypesValue,
} from "./custom-types-context";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);

function itemType(
  overrides: Partial<ItemType> & Pick<ItemType, "id">,
): ItemType {
  return {
    projectId: "p1",
    name: "Starships",
    slug: "starships",
    description: null,
    icon: "rocket",
    color: "#0ea5e9",
    fieldSchema: [],
    showSheetOnWiki: true,
    actsAsCharacter: false,
    readyMade: null,
    createdAt: "2026-11-30T00:00:00.000Z",
    updatedAt: "2026-11-30T00:00:00.000Z",
    ...overrides,
  };
}

const STARSHIPS: ItemTypeWithCount = {
  ...itemType({ id: "t1" }),
  _count: { items: 4 },
};
const RELICS: ItemTypeWithCount = {
  ...itemType({
    id: "t2",
    name: "Relics",
    slug: "relics",
    icon: null,
    color: null,
  }),
  _count: { items: 0 },
};

describe("upsertCustomType", () => {
  it("replaces a renamed type found by its previous slug, keeping its entity count", () => {
    const renamed = itemType({
      id: "t1",
      name: "Vessels",
      slug: "vessels",
      icon: "ship",
    });

    expect(upsertCustomType([RELICS, STARSHIPS], renamed, "starships")).toEqual(
      [RELICS, { ...renamed, _count: { items: 4 } }],
    );
  });

  it("adds a new type in name order with no entities", () => {
    const weapons = itemType({
      id: "t3",
      name: "Weapons",
      slug: "weapons",
    });

    expect(upsertCustomType([RELICS, STARSHIPS], weapons)).toEqual([
      RELICS,
      STARSHIPS,
      { ...weapons, _count: { items: 0 } },
    ]);
  });
});

/** Shows each type's name, icon, and color, as the sidebar would. */
function TypeLabels({ onValue }: { onValue: (v: CustomTypesValue) => void }) {
  const value = useCustomTypes();
  onValue(value);
  return (
    <ul>
      {(value.types ?? []).map((t) => (
        <li
          key={t.id}
        >{`${t.name}:${t.icon ?? "none"}:${t.color ?? "none"}`}</li>
      ))}
    </ul>
  );
}

describe("CustomTypesProvider", () => {
  beforeEach(() => {
    mockedApi.mockReset();
  });

  it("shows an edited icon and color to every reader without loading again", async () => {
    mockedApi.mockResolvedValueOnce([STARSHIPS, RELICS]);
    let shared: CustomTypesValue | null = null;
    render(
      <CustomTypesProvider projectSlug="ashen-reach">
        <TypeLabels onValue={(v) => (shared = v)} />
      </CustomTypesProvider>,
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole("listitem").map((li) => li.textContent),
      ).toEqual(["Relics:none:none", "Starships:rocket:#0ea5e9"]),
    );

    act(() => {
      shared!.upsert({ ...RELICS, icon: "crown", color: "#eab308" });
    });

    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(
      ["Relics:crown:#eab308", "Starships:rocket:#0ea5e9"],
    );
    expect(mockedApi).toHaveBeenCalledTimes(1);
    expect(mockedApi).toHaveBeenCalledWith(
      "/projects/ashen-reach/entity-types",
    );
  });

  it("drops a deleted type", async () => {
    mockedApi.mockResolvedValueOnce([STARSHIPS, RELICS]);
    let shared: CustomTypesValue | null = null;
    render(
      <CustomTypesProvider projectSlug="ashen-reach">
        <TypeLabels onValue={(v) => (shared = v)} />
      </CustomTypesProvider>,
    );
    await waitFor(() =>
      expect(screen.getAllByRole("listitem")).toHaveLength(2),
    );

    act(() => {
      shared!.remove("relics");
    });

    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(
      ["Starships:rocket:#0ea5e9"],
    );
  });
});
