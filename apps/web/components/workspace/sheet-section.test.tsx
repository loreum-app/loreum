import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CalculatedValues, FieldDefinition, Project } from "@loreum/types";
import { api } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import type { FieldValues } from "@/lib/field-values";
import { ProjectProvider } from "@/lib/project-context";
import { SheetSection } from "./sheet-section";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const schema: FieldDefinition[] = [
  { key: "rank", label: "Rank", type: "text" },
  {
    key: "strength",
    label: "Strength",
    type: "number",
    placement: "sheet",
    section: "Ability scores",
  },
  {
    key: "speed",
    label: "Speed",
    type: "number",
    unit: "ft",
    placement: "sheet",
    section: "Combat",
  },
  {
    key: "damage",
    label: "Damage",
    type: "number",
    placement: "sheet",
    section: "Combat",
  },
  {
    key: "cooldown",
    label: "Cooldown",
    type: "number",
    unit: "s",
    placement: "sheet",
    section: "Combat",
  },
  {
    key: "dps",
    label: "DPS",
    type: "calculated",
    formula: "damage / cooldown",
    decimals: 1,
    placement: "sheet",
    section: "Combat",
  },
];

function world(readOnlySince: string | null): Project {
  return {
    id: "project-1",
    name: "Reach",
    slug: "reach",
    description: null,
    visibility: "PRIVATE",
    theme: "loreum",
    ownerId: "user-1",
    usePronouns: false,
    kind: "STORY",
    playersSeePartySheets: true,
    playersSeeNpcSheets: false,
    playersSeeStoryboard: false,
    creditKind: "NONE",
    creditName: null,
    creditUrl: null,
    grandfathered: false,
    readOnlySince,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

function renderSheet(
  stored: FieldValues,
  {
    readOnly = false,
    onSave = async () => {},
    calculated,
    fields = schema,
    showBlank,
  }: {
    readOnly?: boolean;
    onSave?: (changes: FieldValues) => Promise<void>;
    calculated?: CalculatedValues;
    fields?: FieldDefinition[];
    showBlank?: boolean;
  } = {},
) {
  return render(
    <ProjectProvider
      value={{
        project: world(readOnly ? "2026-12-01T00:00:00.000Z" : null),
        setProject: () => {},
      }}
    >
      <CustomTypesValueProvider
        value={{
          types: [],
          error: null,
          reload: () => {},
          upsert: () => {},
          remove: () => {},
        }}
      >
        <main>
          <SheetSection
            title="Character sheet"
            projectSlug="reach"
            schema={fields}
            stored={stored}
            calculated={calculated}
            draftKey="project-1/entity-1/custom-fields/sheet"
            onSave={onSave}
            idPrefix="custom-field"
            showBlank={showBlank}
          />
        </main>
      </CustomTypesValueProvider>
    </ProjectProvider>,
  );
}

const main = () => screen.getByRole("main");

beforeAll(() => {
  // A wide screen, where a table is edited as rows of inputs.
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(api).mockReset();
});

describe("SheetSection", () => {
  it("shows a blank sheet as one line with a button to fill it in", () => {
    renderSheet({ rank: "Captain" });

    expect(main()).toHaveTextContent(/^No sheet yetFill in the sheet$/);
    expect(
      screen.queryByRole("heading", { name: "Character sheet" }),
    ).not.toBeInTheDocument();
  });

  it("shows every section with its own Edit button once a field has a value", () => {
    renderSheet({ strength: 16 });

    expect(
      screen.getByRole("heading", { name: "Character sheet" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent),
    ).toEqual(["Ability scores", "Combat"]);
    expect(
      screen.getAllByRole("button").map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Edit ability scores", "Edit combat"]);
  });

  it("shows a blank sheet's fields with Edit buttons where the record is mostly its sheet", () => {
    renderSheet({}, { showBlank: true });

    expect(main()).toHaveTextContent("Strength—Not filled in");
    expect(
      screen.getAllByRole("button").map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Edit ability scores", "Edit combat"]);
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  });

  it.each([false, true])(
    "shows nothing for a blank sheet in a read-only world (showBlank %s)",
    (showBlank) => {
      renderSheet({}, { readOnly: true, showBlank });

      expect(main()).toBeEmptyDOMElement();
    },
  );

  it("offers no Edit buttons on a filled sheet in a read-only world", () => {
    renderSheet({ strength: 16 }, { readOnly: true });

    expect(main()).toHaveTextContent("Strength16");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("opens the first section with focus in it from the blank sheet's button", () => {
    renderSheet({});

    fireEvent.click(screen.getByRole("button", { name: "Fill in the sheet" }));

    expect(screen.getByRole("spinbutton", { name: /Strength/ })).toHaveFocus();
    expect(
      screen.queryByRole("spinbutton", { name: /Speed/ }),
    ).not.toBeInTheDocument();
  });

  it("opens one section alone and sends only its changed values", async () => {
    const onSave = vi.fn<(changes: FieldValues) => Promise<void>>(
      async () => {},
    );
    renderSheet(
      { strength: 16, speed: 30, damage: 8, cooldown: 2 },
      { onSave, calculated: { dps: { value: 4, display: "4.0" } } },
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit combat" }));
    expect(
      screen.queryByRole("spinbutton", { name: /Strength/ }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("spinbutton", { name: /Cooldown/ }), {
      target: { value: "4" },
    });
    // The calculated value follows the typed cooldown before it is saved.
    expect(screen.getByRole("status", { name: "DPS" })).toHaveTextContent(
      "2.0",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(onSave.mock.calls).toEqual([[{ cooldown: 4 }]]);
  });

  it("closes a section on Escape in an unchanged field", () => {
    renderSheet({ strength: 16 });
    fireEvent.click(
      screen.getByRole("button", { name: "Edit ability scores" }),
    );

    act(() => {
      fireEvent.keyDown(screen.getByRole("spinbutton", { name: /Strength/ }), {
        key: "Escape",
      });
    });

    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit ability scores" }),
    ).toBeInTheDocument();
  });

  it("edits a table's rows, keeping their ids, and saves the whole table", async () => {
    const onSave = vi.fn<(changes: FieldValues) => Promise<void>>(
      async () => {},
    );
    const attacks: FieldDefinition = {
      key: "attacks",
      label: "Attacks",
      type: "table",
      placement: "sheet",
      section: "Offense",
      columns: [
        { key: "name", label: "Name", type: "text" },
        { key: "damage", label: "Damage", type: "number" },
        { key: "cooldown", label: "Cooldown", type: "number" },
        {
          key: "dps",
          label: "DPS",
          type: "calculated",
          formula: "damage / cooldown",
          decimals: 1,
        },
      ],
    };
    renderSheet(
      {
        attacks: [
          { id: "r1", cells: { name: "Psi blades", damage: 16, cooldown: 2 } },
          { id: "r2", cells: { name: "Charge", damage: 8, cooldown: 4 } },
        ],
      },
      { onSave, fields: [attacks] },
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit offense" }));
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Cooldown, Psi blades" }),
      { target: { value: "1" } },
    );
    expect(
      screen.getByRole("status", { name: "DPS, Psi blades" }),
    ).toHaveTextContent("16.0");
    fireEvent.click(screen.getByRole("button", { name: "Actions for Charge" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete row" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name, row 2" }), {
      target: { value: "Shove" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    const saved = onSave.mock.calls[0]![0].attacks as {
      id: string;
      cells: Record<string, unknown>;
    }[];
    expect(saved).toEqual([
      { id: "r1", cells: { name: "Psi blades", damage: 16, cooldown: 1 } },
      { id: expect.stringMatching(/^[a-z0-9]{6}$/), cells: { name: "Shove" } },
    ]);
    expect(saved[1]!.id).not.toBe("r2");
  });
});
