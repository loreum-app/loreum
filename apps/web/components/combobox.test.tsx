import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Combobox, type ComboboxOption } from "@loreum/ui/combobox";

// The shared picker lives in @loreum/ui, which has no test runner of its own.

const LOCATIONS: ComboboxOption[] = [
  { value: "harbor", label: "Harbor" },
  { value: "the-archive", label: "The Archive", sublabel: "Year 20 AR" },
];

function renderCombobox(
  props: Partial<React.ComponentProps<typeof Combobox>> = {},
) {
  const onValueChange = vi.fn();
  render(
    <Combobox
      options={LOCATIONS}
      value=""
      onValueChange={onValueChange}
      placeholder="Link a location..."
      searchPlaceholder="Search locations..."
      {...props}
    />,
  );
  return { onValueChange };
}

/** Opens the picker and returns its popup, which the trigger's label would otherwise shadow. */
function openPopup(triggerName: string) {
  fireEvent.click(screen.getByRole("button", { name: triggerName }));
  return within(screen.getByRole("dialog"));
}

describe("Combobox", () => {
  it("is named by its visible label and the chosen value", () => {
    render(
      <>
        <label htmlFor="place">Location</label>
        <Combobox
          id="place"
          options={LOCATIONS}
          value="harbor"
          onValueChange={vi.fn()}
        />
      </>,
    );
    expect(screen.getByRole("button")).toHaveAccessibleName("Location Harbor");
    expect(screen.getByLabelText("Location")).toBe(screen.getByRole("button"));
  });

  it("is named by its aria-label and the placeholder while nothing is chosen", () => {
    renderCombobox({ "aria-label": "Location" });
    expect(screen.getByRole("button")).toHaveAccessibleName(
      "Location Link a location...",
    );
  });

  it("says its value once when nothing labels it", () => {
    renderCombobox({ value: "harbor" });
    expect(screen.getByRole("button")).toHaveAccessibleName("Harbor");
  });

  it("clears the selection from the clear row while a value is selected", () => {
    const { onValueChange } = renderCombobox({ value: "harbor" });
    openPopup("Harbor");

    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));

    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith("");
  });

  it("offers no clear row when nothing is selected", () => {
    renderCombobox();
    openPopup("Link a location...");

    expect(
      screen.queryByRole("button", { name: "Clear selection" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the selection when the selected option is chosen again", () => {
    const { onValueChange } = renderCombobox({ value: "harbor" });
    const popup = openPopup("Harbor");

    fireEvent.click(popup.getByRole("button", { name: "Harbor" }));

    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith("harbor");
  });

  it("shows the create row before anything is typed and creates with an empty name", () => {
    const onCreate = vi.fn();
    renderCombobox({ onCreate, createLabel: "New location" });
    openPopup("Link a location...");

    fireEvent.click(screen.getByRole("button", { name: "New location" }));

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenCalledWith("");
  });

  it("names the typed search text in the create row and creates with it trimmed", () => {
    const onCreate = vi.fn();
    renderCombobox({ onCreate, createLabel: "New location" });
    openPopup("Link a location...");

    fireEvent.change(
      screen.getByRole("textbox", { name: "Search locations..." }),
      {
        target: { value: "  Sunken Crown " },
      },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "New location “Sunken Crown”" }),
    );

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenCalledWith("Sunken Crown");
  });

  it("keeps the create row when the search matches nothing", () => {
    renderCombobox({ onCreate: vi.fn(), createLabel: "New location" });
    openPopup("Link a location...");

    fireEvent.change(
      screen.getByRole("textbox", { name: "Search locations..." }),
      {
        target: { value: "Nowhere" },
      },
    );

    expect(screen.getByText("No results found.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "New location “Nowhere”" }),
    ).toBeInTheDocument();
  });

  it("offers no create row when the caller cannot create", () => {
    renderCombobox();
    openPopup("Link a location...");

    expect(
      screen.queryByRole("button", { name: /^New/ }),
    ).not.toBeInTheDocument();
  });

  it("moves focus from the search box through the rows with the arrow keys", () => {
    renderCombobox({
      value: "harbor",
      onCreate: vi.fn(),
      createLabel: "New location",
    });
    const popup = openPopup("Harbor");
    const search = popup.getByRole("textbox", { name: "Search locations..." });

    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(
      screen.getByRole("button", { name: "Clear selection" }),
    ).toHaveFocus();

    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(popup.getByRole("button", { name: "Harbor" })).toHaveFocus();

    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(search).toHaveFocus();
  });

  it("opens with the selected label in the search field when asked to", () => {
    renderCombobox({ value: "the-archive", searchFromValue: true });
    const popup = openPopup("The Archive");

    expect(
      popup.getByRole("textbox", { name: "Search locations..." }),
    ).toHaveValue("The Archive");
  });

  it("opens with an empty search field by default", () => {
    renderCombobox({ value: "the-archive" });
    const popup = openPopup("The Archive");

    expect(
      popup.getByRole("textbox", { name: "Search locations..." }),
    ).toHaveValue("");
  });

  it("limits the search field to the given length", () => {
    renderCombobox({ maxLength: 100 });
    const popup = openPopup("Link a location...");

    expect(
      popup.getByRole("textbox", { name: "Search locations..." }),
    ).toHaveAttribute("maxLength", "100");
  });

  it("creates with the trimmed search text on Enter when asked to", () => {
    const onCreate = vi.fn();
    renderCombobox({ onCreate, createLabel: "Use", createOnEnter: true });
    const popup = openPopup("Link a location...");
    const search = popup.getByRole("textbox", { name: "Search locations..." });

    fireEvent.change(search, { target: { value: "  Sunken Crown " } });
    fireEvent.keyDown(search, { key: "Enter" });

    expect(onCreate.mock.calls).toEqual([["Sunken Crown"]]);
  });

  it("does nothing on Enter in the search field by default", () => {
    const onCreate = vi.fn();
    const { onValueChange } = renderCombobox({ onCreate, createLabel: "Use" });
    const popup = openPopup("Link a location...");
    const search = popup.getByRole("textbox", { name: "Search locations..." });

    fireEvent.change(search, { target: { value: "Sunken Crown" } });
    fireEvent.keyDown(search, { key: "Enter" });

    expect(onCreate).not.toHaveBeenCalled();
    expect(onValueChange).not.toHaveBeenCalled();
    expect(search).toBeInTheDocument();
  });
});

describe("Pressing Enter in the search field", () => {
  const search = (text: string) => {
    const field = screen.getByLabelText("Search locations...");
    fireEvent.change(field, { target: { value: text } });
    fireEvent.keyDown(field, { key: "Enter" });
  };

  it("chooses the first match and closes the list", async () => {
    const { onValueChange } = renderCombobox();
    openPopup("Link a location...");

    search("arch");

    expect(onValueChange.mock.calls).toEqual([["the-archive"]]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("chooses the option with exactly that name before one that contains it", () => {
    const { onValueChange } = renderCombobox({
      options: [{ value: "old-harbor", label: "Old Harbor" }, ...LOCATIONS],
    });
    openPopup("Link a location...");

    search("harbor");

    expect(onValueChange.mock.calls).toEqual([["harbor"]]);
  });

  it("chooses nothing when nothing is typed or nothing matches", () => {
    const { onValueChange } = renderCombobox();
    openPopup("Link a location...");

    search("");
    search("moon");

    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("still creates where Enter creates, though an option matches", () => {
    const onCreate = vi.fn();
    const { onValueChange } = renderCombobox({ onCreate, createOnEnter: true });
    openPopup("Link a location...");

    search("Harbor");

    expect(onCreate.mock.calls).toEqual([["Harbor"]]);
    expect(onValueChange).not.toHaveBeenCalled();
  });
});
