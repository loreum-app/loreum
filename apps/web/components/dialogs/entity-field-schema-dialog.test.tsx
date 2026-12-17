import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FieldDefinition } from "@loreum/types";
import { api } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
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

function serveSchema(schema: FieldDefinition[], kinds: string[] = []) {
  vi.mocked(api).mockImplementation(async (path, init) =>
    init?.method === "PUT" ? {} : path.endsWith("/kinds") ? kinds : schema,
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
  await screen.findAllByRole("textbox", { name: "Name" });
}

/** The field schema the dialog sent with its PUT. */
function savedSchema(): FieldDefinition[] {
  const put = vi
    .mocked(api)
    .mock.calls.find(
      ([path, init]) => init?.method === "PUT" && !path.endsWith("/kinds"),
    );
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

/** Opens a select and picks one of its options. */
async function choose(trigger: HTMLElement, option: string) {
  fireEvent.click(trigger);
  await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "true"));
  const listbox = document.getElementById(
    trigger.getAttribute("aria-controls")!,
  )!;
  const item = within(listbox).getByRole("option", { name: option });
  fireEvent.pointerDown(item);
  fireEvent.click(item);
  await waitFor(() => expect(trigger).toHaveTextContent(option));
}

describe("EntityFieldSchemaDialog placement", () => {
  it("moves a field to the sheet and another back to the summary, storing only the sheet", async () => {
    serveSchema([
      { key: "rank", label: "Rank", type: "text" },
      { key: "might", label: "Might", type: "number", placement: "sheet" },
    ]);
    await renderDialog();
    const [rankShowIn, mightShowIn] = screen.getAllByRole("combobox", {
      name: "Show in",
    });
    expect(rankShowIn).toHaveTextContent("Summary");
    expect(mightShowIn).toHaveTextContent("Sheet");

    await choose(rankShowIn!, "Sheet");
    await choose(mightShowIn!, "Summary");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savedSchema()).toEqual([
        { key: "rank", label: "Rank", type: "text", placement: "sheet" },
        { key: "might", label: "Might", type: "number" },
      ]),
    );
  });
});

describe("EntityFieldSchemaDialog ability scores", () => {
  it("saves a number field shown as an ability score", async () => {
    serveSchema([{ key: "strength", label: "Strength", type: "number" }]);
    await renderDialog();

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Ability score: show its modifier, as in 16 (+3)",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savedSchema()).toEqual([
        {
          key: "strength",
          label: "Strength",
          type: "number",
          abilityModifier: true,
        },
      ]),
    );
  });

  it("saves a bonus shown with its sign, turning off the ability score option", async () => {
    serveSchema([
      {
        key: "initiative_bonus",
        label: "Initiative bonus",
        type: "number",
        abilityModifier: true,
      },
    ]);
    await renderDialog();

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Bonus: show its sign, as in +3 or -1",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savedSchema()).toEqual([
        {
          key: "initiative_bonus",
          label: "Initiative bonus",
          type: "number",
          signed: true,
        },
      ]),
    );
  });
});

describe("closing EntityFieldSchemaDialog", () => {
  async function renderClosable() {
    serveSchema([{ key: "rank", label: "Rank", type: "text" }]);
    const onOpenChange = vi.fn();
    render(
      <CustomTypesValueProvider value={noTypes}>
        <EntityFieldSchemaDialog
          open
          onOpenChange={onOpenChange}
          projectSlug="reach"
          target={{ kind: "builtIn", entityType: "CHARACTER" }}
          entityTypeLabel="Characters"
        />
        <UnsavedChangesDialog />
      </CustomTypesValueProvider>,
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Custom fields for Characters",
    });
    await screen.findByRole("textbox", { name: "Name" });
    const close = () =>
      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    return { onOpenChange, close };
  }

  async function answer(choice: "Stay" | "Discard") {
    const question = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    await act(async () => {
      fireEvent.click(within(question).getByRole("button", { name: choice }));
    });
  }

  it("closes without asking when the loaded fields are unchanged", async () => {
    const { onOpenChange, close } = await renderClosable();

    close();

    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(
      screen.queryByRole("dialog", { name: "Discard changes?" }),
    ).not.toBeInTheDocument();
  });

  it("asks before closing with an added field, and closes only on Discard", async () => {
    const { onOpenChange, close } = await renderClosable();
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));

    close();
    await answer("Stay");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(
      screen
        .getAllByRole<HTMLInputElement>("textbox", { name: "Name" })
        .map((input) => input.value),
    ).toEqual(["Rank", ""]);

    close();
    await answer("Discard");
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  it("saves added and removed kinds with the fields in one request", async () => {
    serveSchema([{ key: "model", label: "Model", type: "text" }], ["Clone"]);
    await renderDialog();

    fireEvent.change(screen.getByRole("textbox", { name: "Kinds" }), {
      target: { value: "Droid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove kind Clone" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    const puts = vi
      .mocked(api)
      .mock.calls.filter(([, init]) => init?.method === "PUT")
      .map(([path, init]) => [path, JSON.parse(String(init?.body))]);
    expect(puts).toEqual([
      [
        "/projects/reach/entity-schemas/CHARACTER",
        {
          fieldSchema: [{ key: "model", label: "Model", type: "text" }],
          kinds: ["Droid"],
        },
      ],
    ]);
  });
});

describe("EntityFieldSchemaDialog sections", () => {
  /** Opens a field's Section picker and returns its popup. */
  async function openSection(trigger: HTMLElement) {
    fireEvent.click(trigger);
    return screen.findByRole("textbox", {
      name: "Search or type a section...",
    });
  }

  it("puts a field in a new section typed into its Section box", async () => {
    serveSchema([{ key: "might", label: "Might", type: "number" }]);
    await renderDialog();

    const search = await openSection(
      screen.getByRole("button", { name: "Section" }),
    );
    fireEvent.change(search, { target: { value: " Combat " } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(screen.getByRole("button", { name: "Section" })).toHaveTextContent(
      "Combat",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savedSchema()).toEqual([
        { key: "might", label: "Might", type: "number", section: "Combat" },
      ]),
    );
  });

  it("suggests the sections the type's fields already use, spelled as stored", async () => {
    serveSchema([
      { key: "might", label: "Might", type: "number", section: "Combat" },
      { key: "wits", label: "Wits", type: "number", section: "Mind" },
      { key: "rank", label: "Rank", type: "text" },
    ]);
    await renderDialog();

    const rankSection = screen.getAllByRole("button", { name: "Section" })[2]!;
    expect(rankSection).toHaveTextContent("No section");
    const search = await openSection(rankSection);
    const popup = search.closest<HTMLElement>("[data-open]")!;
    expect(
      within(popup)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Combat", "Mind"]);

    // Typing a suggestion in another case uses the suggestion's spelling.
    fireEvent.change(search, { target: { value: "combat" } });
    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savedSchema()).toEqual([
        { key: "might", label: "Might", type: "number", section: "Combat" },
        { key: "wits", label: "Wits", type: "number", section: "Mind" },
        { key: "rank", label: "Rank", type: "text", section: "Combat" },
      ]),
    );
  });

  it("takes a field out of its section when the section is cleared", async () => {
    serveSchema([
      { key: "might", label: "Might", type: "number", section: "Combat" },
    ]);
    await renderDialog();

    await openSection(screen.getByRole("button", { name: "Section" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear section" }));
    expect(screen.getByRole("button", { name: "Section" })).toHaveTextContent(
      "No section",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savedSchema()).toEqual([
        { key: "might", label: "Might", type: "number" },
      ]),
    );
  });
});
