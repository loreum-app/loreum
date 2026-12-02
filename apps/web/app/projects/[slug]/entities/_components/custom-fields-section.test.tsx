import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FieldDefinition } from "@loreum/types";
import { api } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import type { FieldValues } from "@/lib/field-values";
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
  vi.mocked(api).mockResolvedValue(SCHEMA);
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
});
