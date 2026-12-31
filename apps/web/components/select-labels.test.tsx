import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { CreateApiKeyDialog } from "./dialogs/create-api-key-dialog";
import { FieldInput } from "./fields/field-input";
import { SceneForm, sceneFormValues } from "./storyboard/scene-form";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(async () => []),
}));

describe("A closed dropdown", () => {
  it("shows the name of a scene's draft status", () => {
    render(
      <SceneForm
        projectSlug="galaxy"
        idPrefix="scene"
        values={{ ...sceneFormValues(), draftStatus: "drafting" }}
        onChange={vi.fn()}
        pickers={{
          plotlines: [],
          characters: [],
          castMembers: [],
          locations: [],
          timelineEvents: [],
          createEntity: vi.fn(),
          createPlotline: vi.fn(),
          createTimelineEvent: vi.fn(),
        }}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        submitLabel="Save"
        submitting={false}
        format="NOVEL"
      />,
    );

    expect(
      screen.getByRole("combobox", { name: "Draft status" }).textContent,
    ).toContain("Drafting");
  });

  it("says None for a custom field without a choice", () => {
    render(
      <CustomTypesValueProvider
        value={{
          types: [],
          error: null,
          reload: () => {},
          upsert: () => {},
          remove: () => {},
        }}
      >
        <FieldInput
          field={{
            key: "mood",
            label: "Mood",
            type: "select",
            options: ["Calm", "Angry"],
          }}
          value={null}
          onChange={vi.fn()}
        />
      </CustomTypesValueProvider>,
    );

    expect(
      screen.getByRole("combobox", { name: "Mood" }).textContent,
    ).toContain("None");
  });

  it("shows the name of an API key's permissions", () => {
    render(
      <CreateApiKeyDialog
        open
        onOpenChange={vi.fn()}
        projectSlug="galaxy"
        onCreated={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("combobox", { name: "Permissions" }).textContent,
    ).toContain("Read & Write");
  });
});
