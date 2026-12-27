import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import { writeDraft } from "@/lib/drafts";
import { fetchHistory } from "@/lib/history";
import { LiveParts } from "@/lib/live/live-page";
import { labelled } from "@/lib/live/use-meanwhile";
import { ProjectProvider } from "@/lib/project-context";
import type { MyWorldMembership } from "@loreum/types";
import { MembershipProvider } from "@/lib/membership-context";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { EditableSection, useSectionEdit } from "./section-edit";

vi.mock("@/lib/history", () => ({ fetchHistory: vi.fn() }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "dana" } }),
}));

// Section drafts are keyed by the project's id, the record's id, and the section.
const DRAFT_KEY = "project-1/entity-1/region";
const STORED_DRAFT_KEY = `loreum:section-draft:${DRAFT_KEY}`;

/** A section with one text input, as a record page would build it. */
function RegionSection({
  stored,
  onSave,
  draftKey = DRAFT_KEY,
}: {
  stored: string;
  onSave: (region: string) => Promise<void | false>;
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

  it("keeps the form open without a message when the save is withdrawn", async () => {
    const onSave = vi.fn(async (): Promise<false> => false);
    render(<RegionSection stored="The Reach" onSave={onSave} />);

    openAndType("Saltmere");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(onSave.mock.calls).toEqual([["Saltmere"]]);
    expect(screen.getByRole("textbox", { name: "Region" })).toHaveValue(
      "Saltmere",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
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

  it("asks in the app's dialog before a link leaves, and follows it on Discard without keeping a draft", async () => {
    const followed = vi.fn((e: React.MouseEvent) => e.preventDefault());
    render(
      <>
        <RegionSection stored="The Reach" onSave={saved()} />
        <a href={TIMELINE_HREF} onClick={followed}>
          Timeline
        </a>
        <UnsavedChangesDialog />
      </>,
    );
    openAndType("Saltmere Coast");

    fireEvent.click(screen.getByRole("link", { name: "Timeline" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    expect(followed).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
    });

    expect(followed).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(STORED_DRAFT_KEY)).toBeNull();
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

  it("leaves the author's own draft alone while they view the world as a player", () => {
    const mine = JSON.stringify({ values: "My draft", at: "2026-12-01" });
    window.localStorage.setItem(STORED_DRAFT_KEY, mine);
    const preview = {
      viewingAs: { memberId: "member-mira", name: "Mira" },
    } as MyWorldMembership;
    render(
      <MembershipProvider value={preview}>
        <RegionSection stored="The Reach" onSave={saved()} />
      </MembershipProvider>,
    );
    expect(screen.queryByRole("textbox", { name: "Region" })).toBeNull();

    openAndType("Typed as Mira");
    expect(window.localStorage.getItem(STORED_DRAFT_KEY)).toBe(mine);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(window.localStorage.getItem(STORED_DRAFT_KEY)).toBe(mine);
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

  it("reopens with a draft that 0.5.0 stored under the project's slug, and moves it to the id-based key", () => {
    const slugKeyed = "loreum:section-draft:reach/entity-1/region";
    const draft = JSON.stringify({
      values: "Saltmere Coast",
      at: "2026-12-03T00:00:00.000Z",
    });
    window.localStorage.setItem(slugKeyed, draft);

    render(<RegionSection stored="The Reach" onSave={saved()} />);

    expect(screen.getByRole("textbox", { name: "Region" })).toHaveValue(
      "Saltmere Coast",
    );
    expect(
      screen.getByText("Restored unsaved changes from your last visit."),
    ).toBeInTheDocument();
    expect(window.localStorage.getItem(slugKeyed)).toBeNull();
    expect(
      JSON.parse(window.localStorage.getItem(STORED_DRAFT_KEY) ?? "null"),
    ).toMatchObject({ values: "Saltmere Coast" });
  });

  it("leaves a slug-keyed draft of another record or section where it is", () => {
    const otherRecord = "loreum:section-draft:reach/entity-2/region";
    const otherSection = "loreum:section-draft:reach/entity-1/climate";
    const draft = JSON.stringify({
      values: "Saltmere Coast",
      at: "2026-12-03",
    });
    window.localStorage.setItem(otherRecord, draft);
    window.localStorage.setItem(otherSection, draft);

    render(<RegionSection stored="The Reach" onSave={saved()} />);

    expect(
      screen.queryByRole("textbox", { name: "Region" }),
    ).not.toBeInTheDocument();
    expect(window.localStorage.getItem(otherRecord)).toBe(draft);
    expect(window.localStorage.getItem(otherSection)).toBe(draft);
  });

  it("keeps its own id-keyed draft over a slug-keyed one", () => {
    const slugKeyed = "loreum:section-draft:reach/entity-1/region";
    window.localStorage.setItem(
      slugKeyed,
      JSON.stringify({ values: "Old Coast", at: "2026-12-01" }),
    );
    window.localStorage.setItem(
      STORED_DRAFT_KEY,
      JSON.stringify({ values: "Saltmere Coast", at: "2026-12-03" }),
    );

    render(<RegionSection stored="The Reach" onSave={saved()} />);

    expect(screen.getByRole("textbox", { name: "Region" })).toHaveValue(
      "Saltmere Coast",
    );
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

describe("a section whose record someone else changed meanwhile", () => {
  interface Facts {
    region: string;
    climate: string;
  }
  type Save = (facts: Facts) => Promise<void>;

  /** A page that shows `stored`, which the test changes as others save. */
  function FactsPage({ stored, onSave }: { stored: Facts; onSave: Save }) {
    return (
      <LiveParts
        live
        model="Entity"
        id="entity-1"
        beginEditing={() => () => {}}
      >
        <FactsSection stored={stored} onSave={onSave} />
      </LiveParts>
    );
  }

  function FactsSection({ stored, onSave }: { stored: Facts; onSave: Save }) {
    const section = useSectionEdit({
      draftKey: DRAFT_KEY,
      initial: stored,
      onSave,
      meanwhile: labelled({ region: "Region", climate: "Climate" }),
    });
    const input = (key: keyof Facts) => (
      <input
        aria-label={key}
        value={section.values[key]}
        onChange={(e) =>
          section.setValues((current) => ({
            ...current,
            [key]: e.target.value,
          }))
        }
      />
    );
    return (
      <EditableSection
        section={section}
        title="Facts"
        form={
          <>
            {input("region")}
            {input("climate")}
          </>
        }
      >
        <p>{`${stored.region}, ${stored.climate}`}</p>
      </EditableSection>
    );
  }

  const page = (stored: Facts, onSave: Save) => (
    <ProjectProvider
      value={{
        project: { slug: "reach", readOnlySince: null } as never,
        setProject: () => {},
      }}
    >
      <FactsPage stored={stored} onSave={onSave} />
    </ProjectProvider>
  );
  const type = (field: keyof Facts, text: string) =>
    fireEvent.change(screen.getByRole("textbox", { name: field }), {
      target: { value: text },
    });
  const pressSave = () =>
    act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

  const opened = { region: "North", climate: "Cold" };

  beforeEach(() => {
    vi.mocked(fetchHistory).mockResolvedValue({
      entries: [{ contributors: [{ id: "ravi", name: "Ravi" }] }] as never,
      total: 1,
    });
  });

  it("keeps their change of a field that was left alone", async () => {
    const onSave = vi.fn<Save>(async () => {});
    const { rerender } = render(page(opened, onSave));
    fireEvent.click(screen.getByRole("button", { name: "Edit facts" }));
    type("region", "East");

    rerender(page({ region: "North", climate: "Wet" }, onSave));
    expect(screen.getByRole("textbox", { name: "region" })).toHaveValue("East");
    await pressSave();

    expect(onSave.mock.calls).toEqual([[{ region: "East", climate: "Wet" }]]);
  });

  it("shows both values of a field both changed, and saves the chosen one", async () => {
    const onSave = vi.fn<Save>(async () => {});
    const { rerender } = render(page(opened, onSave));
    fireEvent.click(screen.getByRole("button", { name: "Edit facts" }));
    type("region", "East");
    type("climate", "Dry");
    rerender(page({ region: "South", climate: "Wet" }, onSave));

    await pressSave();

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Ravi changed this too since you opened it. Choose what to keep, then save.",
    );
    const region = screen.getByRole("group", { name: "Region" });
    expect(region).toHaveTextContent("YoursEastKeep yoursFrom RaviSouth");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Keep yours: Region" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Use theirs: Climate" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    await pressSave();

    expect(onSave.mock.calls).toEqual([[{ region: "East", climate: "Wet" }]]);
  });

  it("merges again when the record changed just before the save arrived", async () => {
    let show: (stored: Facts) => void = () => {};
    const onSave = vi
      .fn<Save>(async () => {})
      .mockImplementationOnce(async () => {
        // The page loads the record again before it passes the refusal on.
        show({ region: "North", climate: "Wet" });
        throw new ApiError(409, { error: "changed_meanwhile" }, "Changed");
      });
    const { rerender } = render(page(opened, onSave));
    show = (stored) => rerender(page(stored, onSave));
    fireEvent.click(screen.getByRole("button", { name: "Edit facts" }));
    type("region", "East");

    await pressSave();

    expect(onSave.mock.calls).toEqual([
      [{ region: "East", climate: "Cold" }],
      [{ region: "East", climate: "Wet" }],
    ]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("gives up with the reason when the record keeps changing", async () => {
    const onSave = vi.fn<Save>(async () => {
      throw new ApiError(409, { error: "changed_meanwhile" }, "Changed again.");
    });
    render(page(opened, onSave));
    fireEvent.click(screen.getByRole("button", { name: "Edit facts" }));
    type("region", "East");

    await pressSave();

    expect(onSave).toHaveBeenCalledTimes(4);
    expect(screen.getByRole("alert")).toHaveTextContent("Changed again.");
    expect(screen.getByRole("textbox", { name: "region" })).toHaveValue("East");
  });

  it("compares a kept draft with the values it was typed over", async () => {
    const onSave = vi.fn<Save>(async () => {});
    const first = render(page(opened, onSave));
    fireEvent.click(screen.getByRole("button", { name: "Edit facts" }));
    type("region", "East");
    first.unmount();

    render(page({ region: "South", climate: "Wet" }, onSave));
    await pressSave();

    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getAllByRole("group").map((group) => group.ariaLabel),
    ).toEqual(["Region"]);
  });
});

describe("one section open at a time", () => {
  /** A section on the same page as the others, with its own draft. */
  function NamedSection({
    title,
    onSave = async () => {},
  }: {
    title: string;
    onSave?: () => Promise<void>;
  }) {
    const section = useSectionEdit({
      draftKey: draftKeyOf(title),
      initial: "As stored",
      onSave,
    });
    return (
      <EditableSection
        section={section}
        title={title}
        form={
          <input
            aria-label={title}
            value={section.values}
            onChange={(e) => section.setValues(e.target.value)}
          />
        }
      >
        <p>As stored</p>
      </EditableSection>
    );
  }

  const draftKeyOf = (title: string) =>
    `project-1/entity-1/${title.toLowerCase()}`;

  const Page = ({ children }: { children: React.ReactNode }) => (
    <LiveParts
      live={false}
      model="Entity"
      id="entity-1"
      beginEditing={() => () => {}}
    >
      {children}
    </LiveParts>
  );

  const edit = (title: string) =>
    fireEvent.click(
      screen.getByRole("button", { name: `Edit ${title.toLowerCase()}` }),
    );
  const input = (title: string) => screen.getByRole("textbox", { name: title });
  const openSections = () =>
    screen
      .queryAllByRole("textbox")
      .map((box) => box.getAttribute("aria-label"));

  it("closes the open section when another opens, and puts the focus in the new one", () => {
    render(
      <Page>
        <NamedSection title="Region" />
        <NamedSection title="Climate" />
      </Page>,
    );

    edit("Region");
    edit("Climate");
    expect(openSections()).toEqual(["Climate"]);
    expect(input("Climate")).toHaveFocus();

    edit("Region");
    expect(openSections()).toEqual(["Region"]);
    expect(input("Region")).toHaveFocus();
  });

  it("keeps a section with unsaved changes open", () => {
    render(
      <Page>
        <NamedSection title="Region" />
        <NamedSection title="Climate" />
      </Page>,
    );
    edit("Region");
    fireEvent.change(input("Region"), { target: { value: "Saltmere" } });

    edit("Climate");

    expect(openSections()).toEqual(["Region", "Climate"]);
    expect(input("Region")).toHaveValue("Saltmere");
    expect(input("Climate")).toHaveFocus();
  });

  it("keeps a section open while it saves", async () => {
    let finishSave!: () => void;
    render(
      <Page>
        <NamedSection
          title="Region"
          onSave={() => new Promise((resolve) => (finishSave = resolve))}
        />
        <NamedSection title="Climate" />
      </Page>,
    );
    edit("Region");
    fireEvent.change(input("Region"), { target: { value: "Saltmere" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    edit("Climate");

    expect(openSections()).toEqual(["Region", "Climate"]);
    await act(async () => finishSave());
    expect(openSections()).toEqual(["Climate"]);
  });

  it("keeps a draft restored on load open", () => {
    writeDraft(draftKeyOf("Region"), "Saltmere");
    render(
      <Page>
        <NamedSection title="Region" />
        <NamedSection title="Climate" />
      </Page>,
    );

    edit("Climate");

    expect(openSections()).toEqual(["Region", "Climate"]);
    expect(input("Region")).toHaveValue("Saltmere");
  });

  it("leaves the sections behind a dialog open", () => {
    render(
      <Page>
        <NamedSection title="Region" />
        <Page>
          <NamedSection title="Climate" />
        </Page>
      </Page>,
    );

    edit("Region");
    edit("Climate");

    expect(openSections()).toEqual(["Region", "Climate"]);
  });
});
