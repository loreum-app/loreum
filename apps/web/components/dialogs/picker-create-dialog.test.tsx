import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Entity } from "@loreum/types";
import { Combobox, type ComboboxOption } from "@loreum/ui/combobox";
import { api } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { usePickerCreate } from "./picker-create-dialog";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);

const SUNKEN_CROWN: Entity = {
  secret: false,
  id: "e9",
  projectId: "p1",
  type: "LOCATION",
  name: "Sunken Crown",
  slug: "sunken-crown",
  kind: null,
  summary: null,
  description: null,
  backstory: null,
  secrets: null,
  notes: null,
  imageUrl: null,
  imageCrop: null,
  icon: null,
  createdAt: "2026-11-30T00:00:00.000Z",
  updatedAt: "2026-11-30T00:00:00.000Z",
};

/** A location picker wired the way the storyboard forms wire theirs. */
function LocationPicker() {
  const [options, setOptions] = useState<ComboboxOption[]>([
    { value: "harbor", label: "Harbor" },
  ]);
  const [value, setValue] = useState("");
  const { openCreate, dialog } = usePickerCreate("ashen-reach");
  return (
    <>
      <Combobox
        options={options}
        value={value}
        onValueChange={setValue}
        placeholder="Link a location..."
        searchPlaceholder="Search locations..."
        createLabel="New location"
        onCreate={(name) =>
          openCreate({
            kind: "entity",
            entityType: "LOCATION",
            name,
            onCreated: (entity) => {
              setOptions((prev) => [
                ...prev,
                { value: entity.slug, label: entity.name },
              ]);
              setValue(entity.slug);
            },
          })
        }
      />
      {dialog}
    </>
  );
}

/** The project layout's shared custom types, with none defined. */
function renderInProject(ui: React.ReactElement) {
  return render(
    <CustomTypesValueProvider
      value={{
        types: [],
        error: null,
        reload: vi.fn(),
        upsert: vi.fn(),
        remove: vi.fn(),
      }}
    >
      {ui}
    </CustomTypesValueProvider>,
  );
}

describe("usePickerCreate", () => {
  // The first create dialog in a test file runs the code of the picker, the
  // dialog, its fields, and its editor for the first time. On a loaded
  // machine, the first test took 4.3 s of its 5 s limit, and the same test
  // run again took 1.3 s. Opening the dialog once here pays that one-time
  // cost before any test's timer starts.
  beforeAll(async () => {
    renderInProject(<LocationPicker />);
    fireEvent.click(screen.getByRole("button", { name: "Link a location..." }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "New location" }));
    });
    cleanup();
  });

  beforeEach(() => {
    mockedApi.mockReset();
  });

  it("opens the create dialog with the typed name and selects the created location", async () => {
    mockedApi.mockResolvedValueOnce(SUNKEN_CROWN);
    renderInProject(<LocationPicker />);

    fireEvent.click(screen.getByRole("button", { name: "Link a location..." }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search locations..." }),
      {
        target: { value: "Sunken Crown" },
      },
    );
    // The async acts wait for the dialog's mount and the mocked request, and
    // every render they cause, so the test doesn't poll against one-second
    // timeouts that the first render of the dialog in a busy worker can
    // outlast.
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "New location “Sunken Crown”" }),
      );
    });

    expect(screen.getByRole("dialog")).toHaveTextContent("New location");
    expect(screen.getByLabelText("Name")).toHaveValue("Sunken Crown");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
    });

    expect(
      screen.getByRole("button", { name: "Sunken Crown" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(mockedApi).toHaveBeenCalledTimes(1);
    const [path, init] = mockedApi.mock.calls[0]!;
    expect(path).toBe("/projects/ashen-reach/entities");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({
      type: "LOCATION",
      name: "Sunken Crown",
      secret: false,
      location: {},
    });
  });

  it("leaves the selection empty when the create dialog is dismissed", async () => {
    renderInProject(<LocationPicker />);

    fireEvent.click(screen.getByRole("button", { name: "Link a location..." }));
    fireEvent.click(screen.getByRole("button", { name: "New location" }));
    expect(await screen.findByLabelText("Name")).toHaveValue("");

    fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Escape" });

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: "Link a location..." }),
    ).toBeInTheDocument();
    expect(mockedApi).not.toHaveBeenCalled();
  });
});
