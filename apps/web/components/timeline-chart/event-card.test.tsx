import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import type { Editor } from "@tiptap/core";
import type { EventDeletionImpact, TimelineEvent } from "@loreum/types";
import { api, apiWithHistoryEntry, ApiError } from "@/lib/api";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import {
  chartCalendar,
  type ChartCalendar,
} from "@/lib/timeline-chart/calendar";
import { EventCard, type CardEditState } from "./event-card";
import { useTimelineEditor, type EventUpdate } from "./use-timeline-editor";

vi.mock("@/lib/api", async (importOriginal) => {
  const request = vi.fn();
  return {
    ...(await importOriginal<typeof import("@/lib/api")>()),
    api: request,
    send: request,
    apiWithHistoryEntry: vi.fn(),
  };
});

/** Years counted from zero, labelled "Year 120". */
const CALENDAR: ChartCalendar = {
  mode: "custom",
  labels: {
    timelineLabelPrefix: "Year ",
    timelineLabelSuffix: null,
    timelineBeforeZeroPrefix: null,
    timelineBeforeZeroSuffix: null,
    timelineZeroSide: "after",
  },
};

const FOUNDING: TimelineEvent = {
  secret: false,
  id: "event-1",
  projectId: "project-1",
  name: "Founding of Saltmere",
  description: "Fishers settle the river mouth.",
  date: "Year 100",
  dateValue: 100,
  endDate: null,
  endDateValue: null,
  sortOrder: 1,
  periodStart: null,
  periodEnd: null,
  significance: "major",
  eraId: null,
  era: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  entities: [],
};

type Save = (update: EventUpdate) => Promise<void>;

function renderCard({
  event = FOUNDING,
  placement = { start: 100, end: null },
  calendar = CALENDAR,
  save = vi.fn<Save>(async () => {}),
  remove = vi.fn<() => void>(),
  startInEditMode = false,
  onEditStateChange = vi.fn<(state: CardEditState | null) => void>(),
}: {
  event?: TimelineEvent;
  placement?: { start: number; end: number | null };
  calendar?: ChartCalendar;
  save?: ReturnType<typeof vi.fn<Save>>;
  remove?: () => void;
  startInEditMode?: boolean;
  onEditStateChange?: (state: CardEditState | null) => void;
} = {}) {
  render(
    <>
      <EventCard
        event={event}
        placement={placement}
        calendar={calendar}
        eras={[]}
        projectSlug="reach"
        previous={null}
        next={null}
        onSelect={() => {}}
        onClose={() => {}}
        editing={{
          draftKey: "project-1/event-1/timeline-card",
          save,
          remove,
          startInEditMode,
          onEditStateChange,
        }}
      />
      <UnsavedChangesDialog />
    </>,
  );
  return { save };
}

async function descriptionEditor() {
  const box = await screen.findByRole("textbox", { name: "Description" });
  const editor = (box as HTMLElement & { editor?: Editor }).editor;
  if (!editor) throw new Error("The editor has not mounted");
  return editor;
}

const nameInput = () => screen.getByRole("textbox", { name: "Name" });

function openEditor() {
  fireEvent.click(screen.getByRole("button", { name: "Edit event" }));
}

async function clickSave() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  });
}

beforeEach(() => {
  window.localStorage.clear();
  // The Involved picker lists two characters; reference lookups while the
  // editor renders find nothing.
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async (path: string) =>
    path.endsWith("/entities")
      ? [
          { id: "ilsa", name: "Ilsa", slug: "ilsa", type: "CHARACTER" },
          { id: "oren", name: "Oren", slug: "oren", type: "CHARACTER" },
        ]
      : {},
  );
  vi.mocked(apiWithHistoryEntry).mockReset();
});

describe("EventCard", () => {
  it("shows the event's details as text with an Edit button", () => {
    renderCard();

    expect(
      screen.getByRole("heading", { name: "Founding of Saltmere" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Year 100")).toBeInTheDocument();
    expect(
      screen.getByText("Fishers settle the river mouth."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit event" })).toBeVisible();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows each involved entity by the name that applies then, with its age", () => {
    renderCard({
      event: {
        ...FOUNDING,
        entities: [
          {
            entityId: "e1",
            role: null,
            entity: {
              id: "e1",
              name: "Anakin Skywalker",
              slug: "anakin-skywalker",
              type: "CHARACTER",
              displayName: "Darth Vader",
              age: {
                kind: "character",
                years: 22,
                ended: false,
                endDate: null,
              },
            },
          },
        ],
      },
    });

    const chips = screen.getByText("Involved").nextElementSibling!;
    expect([...chips.children].map((chip) => chip.textContent)).toEqual([
      "Darth Vader (Anakin Skywalker) · age 22",
    ]);
  });

  it("links the lore articles about the event", () => {
    renderCard({
      event: {
        ...FOUNDING,
        loreArticles: [
          {
            id: "lore-1",
            title: "The River Charter",
            slug: "the-river-charter",
          },
        ],
      },
    });

    expect(
      screen.getByRole("link", { name: "The River Charter" }),
    ).toHaveAttribute("href", "/projects/reach/lore/the-river-charter");
  });

  it("sends nothing while you type the name and description", async () => {
    const { save } = renderCard();
    openEditor();

    fireEvent.change(nameInput(), { target: { value: "Saltmere founded" } });
    const editor = await descriptionEditor();
    act(() => {
      editor.commands.setContent("Fishers and salt panners settle.");
    });

    expect(save).not.toHaveBeenCalled();
    expect(apiWithHistoryEntry).not.toHaveBeenCalled();
  });

  it("sends every changed field in one update on Save", async () => {
    const { save } = renderCard();
    openEditor();

    fireEvent.change(nameInput(), { target: { value: "Saltmere founded" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Date/ }), {
      target: { value: "120" },
    });
    const editor = await descriptionEditor();
    act(() => {
      editor.commands.setContent("Fishers and salt panners settle.");
    });
    await clickSave();

    expect(save.mock.calls).toEqual([
      [
        {
          name: "Saltmere founded",
          description: "Fishers and salt panners settle.",
          date: "Year 120",
          dateValue: 120,
          endDate: null,
          endDateValue: null,
        },
      ],
    ]);
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
  });

  it("sends the entities picked under Involved as the event's new list", async () => {
    const { save } = renderCard();
    openEditor();

    fireEvent.click(screen.getByRole("button", { name: /^Involved/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Oren/ }));
    await clickSave();

    expect(save.mock.calls).toEqual([[{ entitySlugs: ["oren"] }]]);
  });

  it("sends nothing on Cancel and shows the stored values again", () => {
    const { save } = renderCard();
    openEditor();
    fireEvent.change(nameInput(), { target: { value: "Saltmere founded" } });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(save).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "Founding of Saltmere" }),
    ).toBeInTheDocument();
    openEditor();
    expect(nameInput()).toHaveValue("Founding of Saltmere");
  });

  it("keeps Save disabled until something changes", () => {
    renderCard();
    openEditor();

    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.change(nameInput(), { target: { value: "Saltmere founded" } });
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("disables Save and says why when the name is empty", () => {
    renderCard();
    openEditor();

    fireEvent.change(nameInput(), { target: { value: "  " } });

    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name.");
  });

  it("disables Save and says why when a span ends before it starts", () => {
    renderCard();
    openEditor();

    fireEvent.click(screen.getByRole("button", { name: "Span" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: /End/ }), {
      target: { value: "90" },
    });

    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The end must come after the start.",
    );
  });

  it("keeps the form open with the error when the save fails", async () => {
    const save = vi.fn<Save>(async () => {
      throw new ApiError(400, {}, "Name is too long");
    });
    renderCard({ save });
    openEditor();
    fireEvent.change(nameInput(), { target: { value: "Saltmere founded" } });

    await clickSave();

    expect(screen.getByRole("alert")).toHaveTextContent("Name is too long");
    expect(nameInput()).toHaveValue("Saltmere founded");
  });

  it("asks before Escape discards unsaved changes, and keeps them on Stay", async () => {
    const { save } = renderCard();
    openEditor();
    fireEvent.change(nameInput(), { target: { value: "Saltmere founded" } });

    fireEvent.keyDown(nameInput(), { key: "Escape" });
    const dialog = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Stay" }));
    });

    expect(nameInput()).toHaveValue("Saltmere founded");
    expect(save).not.toHaveBeenCalled();
  });

  it("leaves edit mode without saving when Escape's question is answered Discard", async () => {
    const { save } = renderCard();
    openEditor();
    fireEvent.change(nameInput(), { target: { value: "Saltmere founded" } });

    fireEvent.keyDown(nameInput(), { key: "Escape" });
    const dialog = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
    });

    expect(
      screen.getByRole("heading", { name: "Founding of Saltmere" }),
    ).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it("opens a new event in edit mode with its name selected", () => {
    renderCard({ startInEditMode: true });

    const input = nameInput() as HTMLInputElement;
    expect(input).toHaveFocus();
    expect([input.selectionStart, input.selectionEnd]).toEqual([
      0,
      "Founding of Saltmere".length,
    ]);
  });

  it("tells the chart when it has unsaved changes", () => {
    const onEditStateChange = vi.fn<(state: CardEditState | null) => void>();
    renderCard({ onEditStateChange });

    openEditor();
    expect(onEditStateChange).toHaveBeenLastCalledWith({
      dirty: false,
      discard: expect.any(Function),
    });

    fireEvent.change(nameInput(), { target: { value: "Saltmere founded" } });
    expect(onEditStateChange).toHaveBeenLastCalledWith({
      dirty: true,
      discard: expect.any(Function),
    });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onEditStateChange).toHaveBeenLastCalledWith(null);
  });
});

describe("deleting from the EventCard", () => {
  const NOTHING: EventDeletionImpact = {
    mapRegions: [],
    relationships: [],
    names: [],
    statuses: [],
    loreArticles: [],
    scenes: [],
    plotPoints: [],
  };

  /** Clicks Delete on a card whose check answers with `impact`. */
  async function clickDelete(impact: () => Promise<unknown>) {
    vi.mocked(api).mockImplementation(async (path: string) =>
      path === "/projects/reach/timeline/event-1/deletion-impact"
        ? impact()
        : [],
    );
    const remove = vi.fn();
    renderCard({ remove });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    return remove;
  }

  it("deletes at once when it would show nobody anything new", async () => {
    const remove = await clickDelete(async () => NOTHING);

    expect(remove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks first when someone would start to see something, and deletes nothing on Cancel", async () => {
    const remove = await clickDelete(async () => ({
      ...NOTHING,
      loreArticles: [
        { id: "l1", title: "The End", slug: "the-end", seenBy: "public" },
      ],
    }));

    const dialog = within(
      screen.getByRole("dialog", { name: 'Delete "Founding of Saltmere"?' }),
    );
    expect(
      dialog.getByRole("list", { name: "Readers of your public wiki" }),
    ).toHaveTextContent("Lore article: The End");
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it("asks when it couldn't check what the delete would show, and deletes if the writer still wants to", async () => {
    const remove = await clickDelete(async () => {
      throw new Error("offline");
    });

    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("alert")).toHaveTextContent(
      "Loreum couldn't check what this would show",
    );
    expect(remove).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Delete anyway" }));
    });
    expect(remove).toHaveBeenCalledTimes(1);
  });
});

/** The card wired to the chart's editor, with its Undo button. */
function EditorHarness() {
  const [events, setEvents] = useState([FOUNDING]);
  const replace = (saved: TimelineEvent) =>
    setEvents((prev) => prev.map((e) => (e.id === saved.id ? saved : e)));
  const editing = useTimelineEditor({
    projectId: "project-1",
    projectSlug: "reach",
    calendar: CALENDAR,
    events,
    eras: [],
    onSaved: replace,
    onCreated: () => {},
    onDeleted: () => {},
    onEraShifted: () => {},
    onReload: async () => {},
  });
  const event = events[0]!;
  return (
    <>
      <EventCard
        event={event}
        placement={{ start: event.dateValue ?? 0, end: null }}
        calendar={CALENDAR}
        eras={[]}
        projectSlug="reach"
        previous={null}
        next={null}
        onSelect={() => {}}
        onClose={() => {}}
        editing={{
          draftKey: "project-1/event-1/timeline-card",
          save: (update) => editing.save(event.id, update),
          remove: () => {},
          startInEditMode: false,
          onEditStateChange: () => {},
        }}
      />
      <button disabled={!editing.canUndo} onClick={editing.undo}>
        Undo
      </button>
      {editing.notice && <p role="status">{editing.notice.message}</p>}
    </>
  );
}

/** A standard calendar, where the date fields are typed date pickers. */
const STANDARD: ChartCalendar = {
  mode: "standard",
  labels: CALENDAR.labels,
};

/** Local midnight of a day, as the date fields read it. */
function day(year: number, month: number, date: number): number {
  const value = new Date(0);
  value.setFullYear(year, month - 1, date);
  value.setHours(0, 0, 0, 0);
  return value.getTime();
}

/** A span from 1 to 10 June 1492. */
const VOYAGE: TimelineEvent = {
  ...FOUNDING,
  name: "The voyage",
  date: "1492-06-01",
  dateValue: null,
  endDate: "1492-06-10",
  endDateValue: null,
};

function renderVoyage(save = vi.fn<Save>(async () => {})) {
  return renderCard({
    event: VOYAGE,
    placement: { start: day(1492, 6, 1), end: day(1492, 6, 10) },
    calendar: STANDARD,
    save,
  });
}

const endInput = () => screen.getByRole("textbox", { name: "End" });

describe("EventCard with a secret section in the description", () => {
  const text = "Settled.\n\n<!-- loreum:section feast1 -->";
  const event = {
    ...FOUNDING,
    description: text,
    sections: [
      {
        id: "feast1",
        field: "description",
        body: "By smugglers.",
        grantCount: 0,
      },
    ],
  };

  it("shows the section tinted among the event's details", () => {
    renderCard({ event });
    expect(
      screen.getByRole("group", { name: "Secret section" }),
    ).toHaveTextContent("SecretBy smugglers.");
    expect(document.body).not.toHaveTextContent("loreum:section");
  });

  it("leaves the description out of a save that changes only the name", async () => {
    const { save } = renderCard({ event });
    openEditor();
    fireEvent.change(nameInput(), { target: { value: "Saltmere founded" } });
    await clickSave();
    expect(save.mock.calls).toEqual([[{ name: "Saltmere founded" }]]);
  });

  it("names a section the author deleted, so the server deletes it", async () => {
    const { save } = renderCard({ event });
    openEditor();
    const editor = await descriptionEditor();
    act(() => {
      editor.commands.setContent("<p>Settled.</p>");
    });
    await clickSave();
    expect(save.mock.calls).toEqual([
      [
        {
          description: "Settled.",
          sections: [
            { id: "feast1", field: "description", body: "By smugglers." },
          ],
        },
      ],
    ]);
  });

  it("sends the text and the section when only the section changed", async () => {
    const { save } = renderCard({ event });
    openEditor();
    const editor = await descriptionEditor();
    act(() => {
      const end = editor.state.doc.content.size;
      let at = end;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "By smugglers.") at = pos;
      });
      editor.commands.insertContentAt(at, "Founded ");
    });
    await clickSave();
    expect(save.mock.calls).toEqual([
      [
        {
          description: text,
          sections: [
            {
              id: "feast1",
              field: "description",
              body: "Founded By smugglers.",
            },
          ],
        },
      ],
    ]);
  });
});

describe("EventCard in a standard calendar", () => {
  it("saves a typed end date on Ctrl+S while the field still has focus", async () => {
    const { save } = renderVoyage();
    openEditor();

    fireEvent.change(endInput(), { target: { value: "20 June 1492" } });
    await act(async () => {
      fireEvent.keyDown(endInput(), { key: "s", ctrlKey: true });
    });

    expect(save.mock.calls).toEqual([
      [{ date: "1492-06-01", endDate: "1492-06-20" }],
    ]);
  });

  it("asks before Escape discards a typed date", async () => {
    const { save } = renderVoyage();
    openEditor();

    fireEvent.change(endInput(), { target: { value: "20 June 1492" } });
    fireEvent.keyDown(endInput(), { key: "Escape" });

    const dialog = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Stay" }));
    });

    expect(endInput()).toHaveValue("20 June 1492");
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses to save an end date that is not a date, and names the field", async () => {
    const { save } = renderVoyage();
    openEditor();

    fireEvent.change(endInput(), { target: { value: "31 June 1492" } });
    await act(async () => {
      fireEvent.keyDown(endInput(), { key: "s", ctrlKey: true });
    });

    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The end date isn't a date. Type a date like 2 March 1492, March 1492, or 1492.",
    );
    expect(endInput()).toHaveValue("31 June 1492");
  });
});

describe("EventCard with the timeline editor", () => {
  it("records one Save as one history entry and one undo step", async () => {
    vi.mocked(apiWithHistoryEntry).mockImplementation(async (_path, init) => ({
      data: { ...FOUNDING, ...JSON.parse(String(init?.body)) },
      historyEntryId: "history-1",
    }));
    render(<EditorHarness />);
    openEditor();
    fireEvent.change(nameInput(), { target: { value: "Saltmere founded" } });
    const editor = await descriptionEditor();
    act(() => {
      editor.commands.setContent("Fishers and salt panners settle.");
    });

    await clickSave();

    expect(vi.mocked(apiWithHistoryEntry).mock.calls).toEqual([
      [
        "/projects/reach/timeline/event-1",
        {
          method: "PATCH",
          body: JSON.stringify({
            name: "Saltmere founded",
            description: "Fishers and salt panners settle.",
          }),
        },
      ],
    ]);
    const undo = screen.getByRole("button", { name: "Undo" });
    expect(undo).toBeEnabled();

    vi.mocked(api).mockClear();
    vi.mocked(api).mockResolvedValueOnce({ notices: ["Shared with nobody."] });
    await act(async () => {
      fireEvent.click(undo);
    });

    expect(vi.mocked(api).mock.calls).toEqual([
      ["/projects/reach/history/history-1/undo", { method: "POST" }],
    ]);
    expect(undo).toBeDisabled();
    expect(screen.getByText("Undone. Shared with nobody.")).toBeInTheDocument();
  });
});

const yavin: TimelineEvent = {
  secret: false,
  id: "yavin",
  projectId: "galaxy",
  name: "Battle of Yavin",
  description: null,
  date: "0019-09-01",
  dateValue: null,
  endDate: null,
  endDateValue: null,
  sortOrder: 0,
  periodStart: null,
  periodEnd: null,
  significance: "major",
  createdAt: "2026-12-03T00:00:00.000Z",
  era: null,
  entities: [
    {
      entityId: "anakin",
      role: null,
      entity: {
        id: "anakin",
        name: "Anakin Skywalker",
        slug: "anakin-skywalker",
        type: "CHARACTER",
        displayName: "Darth Vader",
      },
    },
    {
      entityId: "leia",
      role: null,
      entity: {
        id: "leia",
        name: "Leia Organa",
        slug: "leia-organa",
        type: "CHARACTER",
        displayName: null,
      },
    },
  ],
};

describe("EventCard involved entities", () => {
  it("lists an involved entity by the name it goes by at the event, with its main name beside it", () => {
    render(
      <EventCard
        event={yavin}
        placement={null}
        calendar={chartCalendar({
          timelineMode: "standard",
          timelineStart: null,
          timelineEnd: null,
          timelineLabelPrefix: null,
          timelineLabelSuffix: null,
          timelineBeforeZeroPrefix: null,
          timelineBeforeZeroSuffix: null,
          timelineZeroSide: "after",
        })}
        eras={[]}
        projectSlug="galaxy"
        previous={null}
        next={null}
        onSelect={() => {}}
        onClose={() => {}}
      />,
    );

    const chips = screen.getByText("Involved").nextElementSibling!;
    expect([...chips.children].map((chip) => chip.textContent)).toEqual([
      "Darth Vader (Anakin Skywalker)",
      "Leia Organa",
    ]);
    // Without editing, as in a read-only world, nothing can change them.
    expect(
      screen.queryByRole("button", { name: "Edit event" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Remove/ }),
    ).not.toBeInTheDocument();
  });
});

describe("EventCard status changes", () => {
  it("lists each status an entity takes on at the event, with secret ones marked", () => {
    const endor: TimelineEvent = {
      ...FOUNDING,
      name: "Battle of Endor",
      statusChanges: [
        {
          id: "change-1",
          status: "Deceased",
          secret: false,
          entity: {
            id: "anakin",
            name: "Anakin Skywalker",
            slug: "anakin-skywalker",
            type: "CHARACTER",
          },
        },
        {
          id: "change-2",
          status: "Presumed Dead",
          secret: true,
          entity: {
            id: "palpatine",
            name: "Sheev Palpatine",
            slug: "sheev-palpatine",
            type: "CHARACTER",
          },
        },
      ],
    };
    render(
      <EventCard
        event={endor}
        placement={{ start: 100, end: null }}
        calendar={CALENDAR}
        eras={[]}
        projectSlug="galaxy"
        previous={null}
        next={null}
        onSelect={() => {}}
        onClose={() => {}}
      />,
    );

    const list = screen.getByText("Status changes").nextElementSibling!;
    expect([...list.children].map((item) => item.textContent)).toEqual([
      "Anakin Skywalker: Deceased",
      "Sheev Palpatine: Presumed DeadSecret",
    ]);
  });

  it("shows no status changes heading when nothing changes at the event", () => {
    render(
      <EventCard
        event={FOUNDING}
        placement={{ start: 100, end: null }}
        calendar={CALENDAR}
        eras={[]}
        projectSlug="galaxy"
        previous={null}
        next={null}
        onSelect={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.queryByText("Status changes")).toBeNull();
  });
});
