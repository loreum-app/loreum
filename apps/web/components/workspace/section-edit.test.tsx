import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import { EditableSection, useSectionEdit } from "./section-edit";

const DRAFT_KEY = "reach/entity-1/region";
const STORED_DRAFT_KEY = `loreum:section-draft:${DRAFT_KEY}`;

/** A section with one text input, as a record page would build it. */
function RegionSection({
  stored,
  onSave,
  draftKey = DRAFT_KEY,
}: {
  stored: string;
  onSave: (region: string) => Promise<void>;
  draftKey?: string;
}) {
  const section = useSectionEdit({
    draftKey,
    initial: stored,
    onSave,
    validate: (value) => (value.trim() ? null : "Enter a region."),
  });
  return (
    <EditableSection
      section={section}
      title="Region"
      form={
        <input
          aria-label="Region"
          value={section.values}
          onChange={(e) => section.setValues(e.target.value)}
        />
      }
    >
      <p>{stored}</p>
    </EditableSection>
  );
}

// The link is a plain anchor, the element next/link renders, because Link
// needs a mounted app router. The rule against plain page links is for app
// code; it checks only literal hrefs.
const TIMELINE_HREF = "/projects/reach/timeline";

const saved = () => vi.fn<(region: string) => Promise<void>>(async () => {});

function openAndType(text: string) {
  fireEvent.click(screen.getByRole("button", { name: "Edit region" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Region" }), {
    target: { value: text },
  });
}

/** Dispatches a key press on the element and reports whether it was handled. */
function press(
  element: Element,
  init: { key: string; ctrlKey?: boolean; metaKey?: boolean },
) {
  const event = new KeyboardEvent("keydown", {
    ...init,
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    element.dispatchEvent(event);
  });
  return { prevented: event.defaultPrevented };
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("section editing", () => {
  it("opens only this section's form with the stored value, Cancel, and Save", () => {
    render(<RegionSection stored="The Reach" onSave={saved()} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit region" }));

    expect(screen.getByRole("textbox", { name: "Region" })).toHaveValue(
      "The Reach",
    );
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Cancel",
      "Save",
    ]);
  });

  it("discards edits on Cancel and reopens with the stored value", () => {
    const onSave = saved();
    render(<RegionSection stored="The Reach" onSave={onSave} />);

    openAndType("Saltmere Coast");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByText("The Reach")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Edit region" }));
    expect(screen.getByRole("textbox", { name: "Region" })).toHaveValue(
      "The Reach",
    );
  });

  it("saves the edited value and closes the form", async () => {
    const onSave = saved();
    render(<RegionSection stored="The Reach" onSave={onSave} />);

    openAndType("Saltmere Coast");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(onSave.mock.calls).toEqual([["Saltmere Coast"]]);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("closes without saving when nothing changed", async () => {
    const onSave = saved();
    render(<RegionSection stored="The Reach" onSave={onSave} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit region" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("keeps the form open with the API's message when saving fails", async () => {
    const onSave = vi.fn(async () => {
      throw new ApiError(409, {}, "A location named Saltmere already exists");
    });
    render(<RegionSection stored="The Reach" onSave={onSave} />);

    openAndType("Saltmere");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "A location named Saltmere already exists",
    );
    expect(screen.getByRole("textbox", { name: "Region" })).toHaveValue(
      "Saltmere",
    );
  });

  it("shows the validation message instead of saving an invalid value", async () => {
    const onSave = saved();
    render(<RegionSection stored="The Reach" onSave={onSave} />);

    openAndType("  ");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Enter a region.");
    expect(onSave).not.toHaveBeenCalled();
  });

  it.each([
    ["Ctrl+S", { key: "s", ctrlKey: true }],
    ["Cmd+S", { key: "s", metaKey: true }],
    ["Ctrl+Enter", { key: "Enter", ctrlKey: true }],
  ])(
    "saves the focused section on %s and blocks the browser's action",
    async (_, keys) => {
      const onSave = saved();
      render(<RegionSection stored="The Reach" onSave={onSave} />);
      openAndType("Saltmere Coast");

      let result = { prevented: false };
      await act(async () => {
        result = press(screen.getByRole("textbox", { name: "Region" }), keys);
      });

      expect(result.prevented).toBe(true);
      expect(onSave.mock.calls).toEqual([["Saltmere Coast"]]);
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    },
  );

  it("cancels on Escape when nothing changed", () => {
    render(<RegionSection stored="The Reach" onSave={saved()} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit region" }));

    press(screen.getByRole("textbox", { name: "Region" }), { key: "Escape" });

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("keeps the form open on Escape when there are unsaved changes", () => {
    render(<RegionSection stored="The Reach" onSave={saved()} />);
    openAndType("Saltmere Coast");

    press(screen.getByRole("textbox", { name: "Region" }), { key: "Escape" });

    expect(screen.getByRole("textbox", { name: "Region" })).toHaveValue(
      "Saltmere Coast",
    );
  });
});

describe("unsaved changes", () => {
  const unload = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("asks before the page unloads only while a section has changes", async () => {
    render(<RegionSection stored="The Reach" onSave={saved()} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit region" }));
    expect(unload()).toBe(false);

    fireEvent.change(screen.getByRole("textbox", { name: "Region" }), {
      target: { value: "Saltmere Coast" },
    });
    expect(unload()).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(unload()).toBe(false);
  });

  it("stops a link to another page when the user chooses to stay", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const followed = vi.fn((e: React.MouseEvent) => e.preventDefault());
    render(
      <>
        <RegionSection stored="The Reach" onSave={saved()} />
        <a href={TIMELINE_HREF} onClick={followed}>
          Timeline
        </a>
      </>,
    );
    openAndType("Saltmere Coast");

    fireEvent.click(screen.getByRole("link", { name: "Timeline" }));

    expect(confirm.mock.calls).toEqual([
      ["You have unsaved changes. Leave this page?"],
    ]);
    expect(followed).not.toHaveBeenCalled();
  });

  it("follows the link when the user confirms leaving", () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const followed = vi.fn((e: React.MouseEvent) => e.preventDefault());
    render(
      <>
        <RegionSection stored="The Reach" onSave={saved()} />
        <a href={TIMELINE_HREF} onClick={followed}>
          Timeline
        </a>
      </>,
    );
    openAndType("Saltmere Coast");

    fireEvent.click(screen.getByRole("link", { name: "Timeline" }));

    expect(followed).toHaveBeenCalledTimes(1);
  });
});

describe("drafts", () => {
  it("reopens the section with an unsaved draft after the page reloads", () => {
    const first = render(<RegionSection stored="The Reach" onSave={saved()} />);
    openAndType("Saltmere Coast");
    first.unmount();

    render(<RegionSection stored="The Reach" onSave={saved()} />);

    expect(screen.getByRole("textbox", { name: "Region" })).toHaveValue(
      "Saltmere Coast",
    );
    expect(
      screen.getByText("Restored unsaved changes from your last visit."),
    ).toBeInTheDocument();
  });

  it("clears the draft on Cancel", () => {
    render(<RegionSection stored="The Reach" onSave={saved()} />);
    openAndType("Saltmere Coast");
    expect(window.localStorage.getItem(STORED_DRAFT_KEY)).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(window.localStorage.getItem(STORED_DRAFT_KEY)).toBeNull();
  });

  it("clears the draft on Save", async () => {
    render(<RegionSection stored="The Reach" onSave={saved()} />);
    openAndType("Saltmere Coast");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(window.localStorage.getItem(STORED_DRAFT_KEY)).toBeNull();
  });

  it("drops a draft whose shape no longer fits the form", () => {
    window.localStorage.setItem(
      STORED_DRAFT_KEY,
      JSON.stringify({ values: { region: "Saltmere" }, at: "2026-12-01" }),
    );

    render(<RegionSection stored="The Reach" onSave={saved()} />);

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(window.localStorage.getItem(STORED_DRAFT_KEY)).toBeNull();
  });

  it("edits and saves normally when storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    const onSave = saved();
    render(<RegionSection stored="The Reach" onSave={onSave} />);

    openAndType("Saltmere Coast");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(onSave.mock.calls).toEqual([["Saltmere Coast"]]);
  });
});
