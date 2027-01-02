import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Era, TimelineEvent } from "@loreum/types";
import { api } from "@/lib/api";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { TimelineChart } from "./timeline-chart";
import type { TimelineEditing } from "./use-timeline-editor";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const CONFIG: TimelineConfig = {
  timelineMode: "custom",
  timelineStart: null,
  timelineEnd: null,
  timelineLabelPrefix: "Year ",
  timelineLabelSuffix: null,
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: null,
  timelineZeroSide: "after",
};

function timelineEvent(
  id: string,
  name: string,
  dateValue: number,
): TimelineEvent {
  return {
    secret: false,
    id,
    projectId: "project-1",
    name,
    description: null,
    date: `Year ${dateValue}`,
    dateValue,
    endDate: null,
    endDateValue: null,
    sortOrder: dateValue,
    periodStart: null,
    periodEnd: null,
    significance: "moderate",
    eraId: null,
    era: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    entities: [],
  };
}

const EVENTS = [
  timelineEvent("event-1", "Founding of Saltmere", 100),
  timelineEvent("event-2", "The Long Flood", 140),
];

function editingStub(): TimelineEditing {
  return {
    projectId: "project-1",
    create: vi.fn(async () => null),
    update: vi.fn(),
    save: vi.fn(async () => {}),
    remove: vi.fn(),
    shiftEra: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    saving: false,
    canUndo: false,
    canRedo: false,
    notice: null,
    dismissNotice: vi.fn(),
  };
}

beforeAll(() => {
  // jsdom has no layout or media queries; the chart needs a width to draw.
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollTo ??= () => {};
  // Without a canvas the chart estimates text widths from their length.
  HTMLCanvasElement.prototype.getContext = () => null;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => 800,
  });
});

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(api).mockReset();
  // The card's Involved picker finds no entities; other lookups find nothing.
  vi.mocked(api).mockImplementation(async (path: string) =>
    path.endsWith("/entities") ? [] : {},
  );
});

/*
 * The chart's controls are found by their labels. A role query by name
 * computes the accessible name of every button in the chart, reading the
 * computed style of each part. One took 40 to 240 ms in jsdom and up to
 * 350 ms on a loaded machine, and the test made six of them within its 5 s
 * limit.
 */
const searchField = () =>
  screen.getByLabelText("Find an event or character", {
    selector: 'input[type="search"]',
  });
const editButton = () =>
  screen.getByLabelText("Edit event", { selector: "button" });
const nameField = () => screen.getByLabelText("Name", { selector: "input" });
const nextEventButton = (name: string) =>
  screen.getByLabelText(`Next event: ${name}`, { selector: "button" });

/** Opens an event's card through the chart's search. */
function openEvent(name: string) {
  const search = searchField();
  fireEvent.change(search, { target: { value: name } });
  fireEvent.keyDown(search, { key: "Enter" });
}

/**
 * Moves to the next event, which asks first when the card has unsaved
 * changes, and returns the question. The dialog names itself after its title
 * mounts; the async act waits for that, where a findByRole would poll against
 * a one-second timeout.
 */
async function askToLeaveFor(name: string): Promise<HTMLElement> {
  await act(async () => {
    fireEvent.click(nextEventButton(name));
  });
  return screen.getByRole("dialog", { name: "Discard changes?" });
}

describe("TimelineChart with an event card in edit mode", () => {
  it("asks before the next event replaces unsaved changes, and switches only on Discard", async () => {
    const editing = editingStub();
    render(
      <>
        <TimelineChart
          events={EVENTS}
          eras={[]}
          config={CONFIG}
          projectSlug="reach"
          editing={editing}
        />
        <UnsavedChangesDialog />
      </>,
    );
    openEvent("Founding");
    fireEvent.click(editButton());
    fireEvent.change(nameField(), { target: { value: "Saltmere founded" } });

    let dialog = await askToLeaveFor("The Long Flood");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Stay" }));
    });
    expect(nameField()).toHaveValue("Saltmere founded");

    dialog = await askToLeaveFor("The Long Flood");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
    });

    expect(
      screen.getByRole("heading", { name: "The Long Flood" }),
    ).toBeInTheDocument();
    expect(editing.save).not.toHaveBeenCalled();
    expect(editing.update).not.toHaveBeenCalled();
  });

  it("closes the card without asking when nothing changed", () => {
    render(
      <>
        <TimelineChart
          events={EVENTS}
          eras={[]}
          config={CONFIG}
          projectSlug="reach"
          editing={editingStub()}
        />
        <UnsavedChangesDialog />
      </>,
    );
    openEvent("Founding");
    fireEvent.click(editButton());

    fireEvent.click(screen.getByRole("button", { name: "Close details" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("complementary", { name: "Event details" }),
    ).not.toBeInTheDocument();
  });
});

describe("an era that starts before the first year the chart can draw", () => {
  const era: Era = {
    id: "era-1",
    name: "Before Writing",
    slug: "before-writing",
    description: null,
    color: null,
    startDate: -300_000,
    endDate: -3500,
    sortOrder: 0,
    secret: false,
  };

  it("is shown with its own years, and its name opens it", () => {
    const onEraOpen = vi.fn();
    render(
      <TimelineChart
        events={[]}
        eras={[era]}
        config={{ ...CONFIG, timelineMode: "standard" }}
        projectSlug="saltmere"
        editing={editingStub()}
        onEraOpen={onEraOpen}
      />,
    );

    expect(screen.getByText("-300000 to -3500 · 0 events")).toBeVisible();
    fireEvent.click(
      screen.getByText("Before Writing", { selector: "button, button *" }),
    );
    expect(onEraOpen).toHaveBeenCalledWith("era-1");
  });
});
