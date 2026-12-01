import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FieldDefinition } from "@loreum/types";
import { api } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { EntityFieldSchemaDialog } from "./entity-field-schema-dialog";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const noTypes = {
  types: [],
  error: null,
  reload: () => {},
  upsert: () => {},
  remove: () => {},
};

function serveSchema(schema: FieldDefinition[]) {
  vi.mocked(api).mockImplementation(async (_path, init) =>
    init?.method === "PUT" ? {} : schema,
  );
}

async function renderDialog() {
  render(
    <CustomTypesValueProvider value={noTypes}>
      <EntityFieldSchemaDialog
        open
        onOpenChange={() => {}}
        projectSlug="reach"
        target={{ kind: "builtIn", entityType: "CHARACTER" }}
        entityTypeLabel="Characters"
      />
    </CustomTypesValueProvider>,
  );
  await screen.findByRole("textbox", { name: "Name" });
}

/** The field schema the dialog sent with its PUT. */
function savedSchema(): FieldDefinition[] {
  const put = vi
    .mocked(api)
    .mock.calls.find(([, init]) => init?.method === "PUT");
  return JSON.parse(String(put?.[1]?.body)).fieldSchema;
}

beforeEach(() => {
  vi.mocked(api).mockReset();
});

describe("EntityFieldSchemaDialog", () => {
  it("edits a select field's options one per input and saves them in order", async () => {
    serveSchema([
      {
        key: "armor",
        label: "Armor",
        type: "select",
        options: ["Light", "Heavy"],
      },
    ]);
    await renderDialog();

    const first = screen.getByRole("textbox", { name: "Option 1 of Armor" });
    expect(first).toHaveValue("Light");
    fireEvent.keyDown(first, { key: "Enter" });
    const added = screen.getByRole("textbox", { name: "Option 2 of Armor" });
    expect(added).toHaveValue("");
    expect(added).toHaveFocus();
    fireEvent.change(added, { target: { value: "Medium" } });
    fireEvent.click(screen.getByRole("button", { name: "Add option" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Option 4 of Armor" }),
      { target: { value: "Powered" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove option Heavy" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savedSchema()).toEqual([
        {
          key: "armor",
          label: "Armor",
          type: "select",
          options: ["Light", "Medium", "Powered"],
        },
      ]),
    );
  });

  it("refuses an option listed twice", async () => {
    serveSchema([
      { key: "armor", label: "Armor", type: "select", options: ["Light"] },
    ]);
    await renderDialog();

    fireEvent.click(screen.getByRole("button", { name: "Add option" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Option 2 of Armor" }),
      { target: { value: "Light" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      'Armor" has the option "Light" twice.',
    );
    expect(
      vi.mocked(api).mock.calls.some(([, init]) => init?.method === "PUT"),
    ).toBe(false);
  });

  it("saves a description and keeps a field's stored section", async () => {
    serveSchema([
      { key: "shields", label: "Shields", type: "number", section: "Defense" },
    ]);
    await renderDialog();

    fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "Measured at full charge" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savedSchema()).toEqual([
        {
          key: "shields",
          label: "Shields",
          type: "number",
          description: "Measured at full charge",
          section: "Defense",
        },
      ]),
    );
  });
});
