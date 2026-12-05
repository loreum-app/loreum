import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TimelineEvent } from "@loreum/types";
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
  vi.mocked(api).mockResolvedValue({});
});

/** Opens an event's card through the chart's search. */
function openEvent(name: string) {
  const search = screen.getByRole("searchbox", {
    name: "Find an event or character",
  });
  fireEvent.change(search, { target: { value: name } });
  fireEvent.keyDown(search, { key: "Enter" });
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
    fireEvent.click(screen.getByRole("button", { name: "Edit event" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Saltmere founded" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Next event: The Long Flood" }),
    );
    let dialog = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Stay" }));
    });
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(
      "Saltmere founded",
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Next event: The Long Flood" }),
    );
    dialog = await screen.findByRole("dialog", { name: "Discard changes?" });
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
    fireEvent.click(screen.getByRole("button", { name: "Edit event" }));

    fireEvent.click(screen.getByRole("button", { name: "Close details" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("complementary", { name: "Event details" }),
    ).not.toBeInTheDocument();
  });
});
