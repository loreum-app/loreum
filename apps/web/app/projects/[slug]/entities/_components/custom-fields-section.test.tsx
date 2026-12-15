import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FieldDefinition, Project } from "@loreum/types";
import { api } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import type { FieldValues } from "@/lib/field-values";
import { ProjectProvider } from "@/lib/project-context";
import { CustomFieldsSection } from "./custom-fields-section";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const SCHEMA: FieldDefinition[] = [
  { key: "rank", label: "Rank", type: "text" },
  { key: "ship", label: "Ship", type: "text" },
];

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
          entityTypeLabel="Characters"
          customFields={{ rank: "Bosun", ship: "Gull" }}
          kind={null}
          onKindChange={async () => {}}
          draftKey="reach/entity-1/custom-fields"
          onSave={onSave}
        />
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
            entityTypeLabel="Characters"
            customFields={{
              homeworld: "Naboo",
              model: "R2",
              number: "CT-7567",
            }}
            kind="Droid"
            onKindChange={onKindChange}
            draftKey="reach/entity-2/custom-fields"
            onSave={async () => {}}
          />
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
            entityTypeLabel="Characters"
            customFields={{
              rank: "Bosun",
              features: "Second Wind.\nAction Surge.",
            }}
            kind={null}
            onKindChange={async () => {}}
            draftKey="reach/entity-3/custom-fields"
            onSave={async () => {}}
          />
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
              entityTypeLabel="Characters"
              customFields={{ rank: "Bosun" }}
              kind="Droid"
              onKindChange={async () => {}}
              draftKey="reach/entity-4/custom-fields"
              onSave={async () => {}}
            />
          </CustomTypesValueProvider>
        </ProjectProvider>,
      );
    });

    expect(screen.getByText("Bosun")).toBeInTheDocument();
    expect(screen.getByText("Droid")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
