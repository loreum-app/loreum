import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FieldDefinition, Project } from "@loreum/types";
import { api } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import type { FieldValues } from "@/lib/field-values";
import { ProjectProvider } from "@/lib/project-context";
import {
  CustomFieldsSection,
  type CustomFieldParts,
} from "./custom-fields-section";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const SCHEMA: FieldDefinition[] = [
  { key: "rank", label: "Rank", type: "text" },
  { key: "ship", label: "Ship", type: "text" },
];

/** The page layout: the rail's summary beside the main column's sheet. */
const page = ({ summary, sheet }: CustomFieldParts) => (
  <>
    <aside aria-label="Rail">{summary}</aside>
    <main>{sheet}</main>
  </>
);

const noTypes = {
  types: [],
  error: null,
  reload: () => {},
  upsert: () => {},
  remove: () => {},
};

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation((async (url: string) =>
    url.endsWith("/kinds") ? [] : SCHEMA) as typeof api);
});

describe("CustomFieldsSection", () => {
  it("saves only the custom fields the user changed", async () => {
    const onSave = vi.fn<(changes: FieldValues) => Promise<void>>(
      async () => {},
    );
    render(
      <CustomTypesValueProvider value={noTypes}>
        <CustomFieldsSection
          projectSlug="reach"
          entityType="CHARACTER"
          customFields={{ rank: "Bosun", ship: "Gull" }}
          kind={null}
          onKindChange={async () => {}}
          draftKey="reach/entity-1/custom-fields"
          onSave={onSave}
          sheetTitle="Character sheet"
        >
          {page}
        </CustomFieldsSection>
      </CustomTypesValueProvider>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Edit custom fields" }),
    );
    fireEvent.change(screen.getByLabelText("Rank"), {
      target: { value: "First mate" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(onSave.mock.calls).toEqual([[{ rank: "First mate" }]]);
  });

  it("shows only the fields of the entity's kind and keeps other kinds' values out of view", async () => {
    vi.mocked(api).mockImplementation((async (url: string) =>
      url.endsWith("/kinds")
        ? ["Droid", "Clone"]
        : [
            { key: "homeworld", label: "Homeworld", type: "text" },
            { key: "model", label: "Model", type: "text", kind: "Droid" },
            { key: "number", label: "Number", type: "text", kind: "Clone" },
          ]) as typeof api);
    const onKindChange = vi.fn<(kind: string | null) => Promise<void>>(
      async () => {},
    );

    await act(async () => {
      render(
        <CustomTypesValueProvider value={noTypes}>
          <CustomFieldsSection
            projectSlug="reach"
            entityType="CHARACTER"
            customFields={{
              homeworld: "Naboo",
              model: "R2",
              number: "CT-7567",
            }}
            kind="Droid"
            onKindChange={onKindChange}
            draftKey="reach/entity-2/custom-fields"
            onSave={async () => {}}
            sheetTitle="Character sheet"
          >
            {page}
          </CustomFieldsSection>
        </CustomTypesValueProvider>,
      );
    });

    expect(screen.getByText("Model")).toBeInTheDocument();
    expect(screen.queryByText("Number")).not.toBeInTheDocument();
    expect(screen.queryByText("CT-7567")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Kind"), {
      target: { value: "Clone" },
    });
    expect(onKindChange).toHaveBeenCalledWith("Clone");
  });

  it("shows long text under its label with its line breaks kept", async () => {
    vi.mocked(api).mockImplementation((async (url: string) =>
      url.endsWith("/kinds")
        ? []
        : [
            { key: "rank", label: "Rank", type: "text" },
            { key: "features", label: "Features and traits", type: "textarea" },
          ]) as typeof api);

    await act(async () => {
      render(
        <CustomTypesValueProvider value={noTypes}>
          <CustomFieldsSection
            projectSlug="reach"
            entityType="CHARACTER"
            customFields={{
              rank: "Bosun",
              features: "Second Wind.\nAction Surge.",
            }}
            kind={null}
            onKindChange={async () => {}}
            draftKey="reach/entity-3/custom-fields"
            onSave={async () => {}}
            sheetTitle="Character sheet"
          >
            {page}
          </CustomFieldsSection>
        </CustomTypesValueProvider>,
      );
    });

    const value = screen.getByText(/Second Wind/);
    expect(value.textContent).toBe("Second Wind.\nAction Surge.");
    expect(value.className).toContain("whitespace-pre-line");
    expect(value.className).not.toContain("text-right");
    expect(screen.getByText("Bosun").className).toContain("text-right");
  });

  it("offers no editing in a read-only world and shows the kind as text", async () => {
    vi.mocked(api).mockImplementation((async (url: string) =>
      url.endsWith("/kinds") ? ["Droid", "Clone"] : SCHEMA) as typeof api);
    const readOnlyWorld: Project = {
      id: "project-1",
      name: "Reach",
      slug: "reach",
      description: null,
      visibility: "PRIVATE",
      ownerId: "user-1",
      usePronouns: false,
      kind: "STORY",
      playersSeePartySheets: true,
      playersSeeNpcSheets: false,
      playersSeeStoryboard: false,
      theme: "loreum",
      creditKind: "NONE",
      creditName: null,
      creditUrl: null,
      grandfathered: false,
      readOnlySince: "2026-12-01T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await act(async () => {
      render(
        <ProjectProvider
          value={{ project: readOnlyWorld, setProject: () => {} }}
        >
          <CustomTypesValueProvider value={noTypes}>
            <CustomFieldsSection
              projectSlug="reach"
              entityType="CHARACTER"
              customFields={{ rank: "Bosun" }}
              kind="Droid"
              onKindChange={async () => {}}
              draftKey="reach/entity-4/custom-fields"
              onSave={async () => {}}
              sheetTitle="Character sheet"
            >
              {page}
            </CustomFieldsSection>
          </CustomTypesValueProvider>
        </ProjectProvider>,
      );
    });

    expect(screen.getByText("Bosun")).toBeInTheDocument();
    expect(screen.getByText("Droid")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  describe("with sheet fields", () => {
    const SHEET_SCHEMA: FieldDefinition[] = [
      { key: "rank", label: "Rank", type: "text" },
      {
        key: "strength",
        label: "Strength",
        type: "number",
        display: "box",
        section: "Ability scores",
        placement: "sheet",
      },
      {
        key: "armor_class",
        label: "Armor class",
        type: "number",
        section: "Combat",
        placement: "sheet",
      },
      {
        key: "actions",
        label: "Actions",
        type: "textarea",
        section: "Combat",
        placement: "sheet",
      },
    ];

    async function renderSheet(
      customFields: FieldValues,
      onSave: (changes: FieldValues) => Promise<void> = async () => {},
    ) {
      vi.mocked(api).mockImplementation((async (url: string) =>
        url.endsWith("/kinds") ? [] : SHEET_SCHEMA) as typeof api);
      await act(async () => {
        render(
          <CustomTypesValueProvider value={noTypes}>
            <CustomFieldsSection
              projectSlug="reach"
              entityType="CHARACTER"
              customFields={customFields}
              kind={null}
              onKindChange={async () => {}}
              draftKey="reach/entity-5/custom-fields"
              onSave={onSave}
              sheetTitle="Character sheet"
            >
              {page}
            </CustomFieldsSection>
          </CustomTypesValueProvider>,
        );
      });
      return {
        rail: within(screen.getByRole("complementary", { name: "Rail" })),
        main: within(screen.getByRole("main")),
      };
    }

    it("shows a blank sheet as one line, and its button opens the sheet's first section", async () => {
      const { rail, main } = await renderSheet({ rank: "Bosun" });

      expect(
        main.queryByRole("heading", { name: "Character sheet" }),
      ).not.toBeInTheDocument();
      expect(main.queryAllByRole("term")).toEqual([]);
      expect(main.getByText("No sheet yet")).toBeInTheDocument();
      expect(rail.getByText("Bosun")).toBeInTheDocument();
      expect(rail.queryByText("Strength")).not.toBeInTheDocument();

      fireEvent.click(main.getByRole("button", { name: "Fill in the sheet" }));

      expect(main.getByLabelText("Strength")).toBeInTheDocument();
      // Combat stays closed until its own Edit button opens it.
      expect(main.queryByLabelText("Actions")).not.toBeInTheDocument();
      expect(
        main.getByRole("button", { name: "Edit combat" }),
      ).toBeInTheDocument();
      expect(rail.queryByLabelText("Rank")).not.toBeInTheDocument();
    });

    it("shows every sheet field, empty ones as a dash, once one has a value", async () => {
      const { main } = await renderSheet({ rank: "Bosun", strength: 12 });

      expect(
        main.getByRole("heading", { name: "Character sheet" }),
      ).toBeInTheDocument();
      expect(main.getAllByRole("term").map((term) => term.textContent)).toEqual(
        ["Strength", "Armor class", "Actions"],
      );
      expect(main.getAllByText("Not filled in")).toHaveLength(2);
    });

    it("saves a sheet section's changes alone, apart from the summary's", async () => {
      const onSave = vi.fn<(changes: FieldValues) => Promise<void>>(
        async () => {},
      );
      const { rail, main } = await renderSheet(
        { rank: "Bosun", strength: 12, armor_class: 14 },
        onSave,
      );

      fireEvent.click(rail.getByRole("button", { name: "Edit custom fields" }));
      fireEvent.change(rail.getByLabelText("Rank"), {
        target: { value: "First mate" },
      });
      fireEvent.click(main.getByRole("button", { name: "Edit combat" }));
      fireEvent.change(main.getByLabelText("Armor class"), {
        target: { value: "16" },
      });
      await act(async () => {
        fireEvent.click(main.getByRole("button", { name: "Save" }));
      });
      await act(async () => {
        fireEvent.click(rail.getByRole("button", { name: "Save" }));
      });

      expect(onSave.mock.calls).toEqual([
        [{ armor_class: 16 }],
        [{ rank: "First mate" }],
      ]);
    });
  });
});
