import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FieldDefinition, Project } from "@loreum/types";
import { api } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import type { FieldValues } from "@/lib/field-values";
import { ProjectProvider } from "@/lib/project-context";
import { SectionEditButton, useSectionEdit } from "./section-edit";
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
    creditKind: "NONE",
    creditName: null,
    creditUrl: null,
    grandfathered: false,
    readOnlySince,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

/**
 * A record's custom fields as a page builds them: the summary's Edit button
 * in the rail and the sheet in the main column, sharing one edit state.
 */
function RecordFields({ stored }: { stored: FieldValues }) {
  const section = useSectionEdit<FieldValues>({
    draftKey: "project-1/entity-1/custom-fields",
    initial: stored,
    onSave: async () => {},
  });
  return (
    <>
      <aside aria-label="Summary">
        <SectionEditButton section={section} label="summary" />
        {section.editing && (
          <div {...section.formProps}>
            <label htmlFor="rank">Rank</label>
            <input
              id="rank"
              value={String(section.values.rank ?? "")}
              onChange={(e) =>
                section.setValues({ ...section.values, rank: e.target.value })
              }
            />
          </div>
        )}
      </aside>
      <main>
        <SheetSection
          title="Character sheet"
          section={section}
          projectSlug="reach"
          schema={schema}
          stored={stored}
          values={section.values}
          onValuesChange={section.setValues}
          idPrefix="custom-field"
          ownsForm={false}
        />
      </main>
    </>
  );
}

function renderFields(
  stored: FieldValues,
  { readOnly = false }: { readOnly?: boolean } = {},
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
        <RecordFields stored={stored} />
      </CustomTypesValueProvider>
    </ProjectProvider>,
  );
}

const main = () => screen.getByRole("main");

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(api).mockReset();
});

describe("SheetSection", () => {
  it("shows a blank sheet as one line with a button to fill it in", () => {
    renderFields({ rank: "Captain" });

    expect(main()).toHaveTextContent(/^No sheet yetFill in the sheet$/);
    expect(
      screen.queryByRole("heading", { name: "Character sheet" }),
    ).not.toBeInTheDocument();
  });

  it("shows every sheet field, under its section, once one has a value", () => {
    renderFields({ strength: 16 });

    expect(
      screen.getByRole("heading", { name: "Character sheet" }),
    ).toBeInTheDocument();
    expect(main()).not.toHaveTextContent("No sheet yet");
    expect(main()).toHaveTextContent("Ability scores");
    expect(main()).toHaveTextContent("Strength");
    expect(main()).toHaveTextContent("Combat");
    expect(main()).toHaveTextContent("Speed");
  });

  it("shows nothing for a blank sheet in a read-only world", () => {
    renderFields({}, { readOnly: true });

    expect(main()).toBeEmptyDOMElement();
  });

  it("opens the sheet form with every field from the blank sheet's button", () => {
    renderFields({});

    fireEvent.click(screen.getByRole("button", { name: "Fill in the sheet" }));

    expect(
      screen.getByRole("spinbutton", { name: /Strength/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("spinbutton", { name: /Speed/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("opens the full sheet form when the summary's edit opens", () => {
    renderFields({});

    fireEvent.click(screen.getByRole("button", { name: "Edit summary" }));

    expect(main()).not.toHaveTextContent("No sheet yet");
    expect(
      screen.getByRole("spinbutton", { name: /Strength/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("spinbutton", { name: /Speed/ }),
    ).toBeInTheDocument();
  });
  it("puts focus in the sheet when the blank sheet's button opens the form", () => {
    renderFields({});

    fireEvent.click(screen.getByRole("button", { name: "Fill in the sheet" }));

    expect(screen.getByRole("spinbutton", { name: /Strength/ })).toHaveFocus();
  });

  it("puts focus in the sheet when the sheet's Edit button opens the form", () => {
    renderFields({ strength: 16 });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit character sheet" }),
    );

    expect(screen.getByRole("spinbutton", { name: /Strength/ })).toHaveFocus();
  });

  it("puts focus in the rail when the summary's Edit button opens the form", () => {
    renderFields({ strength: 16 });

    fireEvent.click(screen.getByRole("button", { name: "Edit summary" }));

    expect(screen.getByRole("textbox", { name: "Rank" })).toHaveFocus();
  });

  it("closes the shared form on Escape in an unchanged sheet field", () => {
    renderFields({ strength: 16 });
    fireEvent.click(
      screen.getByRole("button", { name: "Edit character sheet" }),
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
      screen.queryByRole("textbox", { name: "Rank" }),
    ).not.toBeInTheDocument();
  });
});
