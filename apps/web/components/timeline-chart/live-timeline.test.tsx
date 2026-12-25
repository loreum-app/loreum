import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, TimelineEvent } from "@loreum/types";
import { api, apiWithHistoryEntry, ApiError } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { TimelineChart } from "./timeline-chart";
import { useTimelineEditor } from "./use-timeline-editor";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
  apiWithHistoryEntry: vi.fn(),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "dana" } }),
}));

vi.mock(
  "@/lib/live/live-connection",
  () => import("@/lib/testing/live-connection"),
);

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
const CALENDAR = chartCalendar(CONFIG);

const FOUNDING: TimelineEvent = {
  secret: false,
  id: "event-1",
  projectId: "project-1",
  name: "Founding of Saltmere",
  description: null,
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

const project = {
  id: "project-1",
  slug: "reach",
  readOnlySince: null,
  liveUpdates: true,
} as Project;

/** The event as the server has it, or null once it is deleted. */
let stored: TimelineEvent | null;
/** False while no request reaches the server. */
let reachable = true;

function sent() {
  return vi
    .mocked(apiWithHistoryEntry)
    .mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
}

/** The chart over what the server has, with a button that loads it again. */
function Timeline() {
  const [events, setEvents] = useState(stored ? [stored] : []);
  const reload = async () => {
    if (reachable) setEvents(stored ? [stored] : []);
  };
  const editing = useTimelineEditor({
    projectId: "project-1",
    projectSlug: "reach",
    calendar: CALENDAR,
    events,
    eras: [],
    onSaved: (saved) => setEvents([saved]),
    onCreated: () => {},
    onDeleted: () => {},
    onEraShifted: () => {},
    onReload: reload,
  });
  return (
    <>
      <TimelineChart
        events={events}
        eras={[]}
        config={CONFIG}
        projectSlug="reach"
        editing={editing}
      />
      <button onClick={() => void reload()}>Load again</button>
    </>
  );
}

function renderTimeline() {
  render(
    <ProjectProvider value={{ project, setProject: () => {} }}>
      <Timeline />
    </ProjectProvider>,
  );
}

const nameField = () => screen.getByRole("textbox", { name: "Name" });

async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

/** Opens the event's card from the search and types another name. */
async function rename(name: string) {
  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "Saltmere" } });
  await act(async () => {
    fireEvent.keyDown(search, { key: "Enter" });
  });
  await click("Edit event");
  fireEvent.change(nameField(), { target: { value: name } });
}

beforeAll(() => {
  // Without a canvas the chart estimates text widths from their length.
  HTMLCanvasElement.prototype.getContext = () => null;
  // jsdom has no layout or media queries.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  Element.prototype.scrollTo = () => {};
});

beforeEach(() => {
  window.localStorage.clear();
  stored = FOUNDING;
  reachable = true;
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation((async (path: string) =>
    path.includes("/history?") ? { entries: [], total: 0 } : []) as typeof api);
  vi.mocked(apiWithHistoryEntry).mockReset();
  vi.mocked(apiWithHistoryEntry).mockImplementation((async (
    _path: string,
    init: RequestInit,
  ) => {
    if (!reachable) throw new TypeError("Failed to fetch");
    const { expected, ...change } = JSON.parse(String(init.body)) as Record<
      string,
      unknown
    > & { expected: Record<string, unknown> };
    const record = stored as unknown as Record<string, unknown>;
    if (Object.entries(expected).some(([key, value]) => record[key] !== value))
      throw new ApiError(409, { error: "changed_meanwhile" }, "Changed");
    stored = { ...stored!, ...change };
    return { data: stored, historyEntryId: "history-1" };
  }) as unknown as typeof apiWithHistoryEntry);
});

describe("an event's card while a co-author changes the event", () => {
  it("saves a new name over the co-author's new significance", async () => {
    renderTimeline();
    await rename("Saltmere founded");
    stored = { ...FOUNDING, significance: "critical" };

    await click("Save");

    expect(sent()).toEqual([
      {
        name: "Saltmere founded",
        expected: { name: "Founding of Saltmere" },
      },
    ]);
    expect(stored).toEqual({
      ...FOUNDING,
      name: "Saltmere founded",
      significance: "critical",
    });
  });

  it("sends the name again on the next Save after a connection failed", async () => {
    renderTimeline();
    await rename("Saltmere founded");
    reachable = false;
    await click("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save");
    reachable = true;

    await click("Save");

    expect(stored?.name).toBe("Saltmere founded");
  });

  it("asks which name to keep when both changed it", async () => {
    renderTimeline();
    await rename("Saltmere founded");
    stored = { ...FOUNDING, name: "The first salt pan" };

    await click("Save");

    const conflict = screen.getByRole("group", { name: "Name" });
    expect(conflict).toHaveTextContent("Saltmere founded");
    expect(conflict).toHaveTextContent("The first salt pan");
    expect(stored.name).toBe("The first salt pan");

    await click("Keep yours: Name");
    await click("Save");

    expect(stored.name).toBe("Saltmere founded");
  });

  it("keeps the card and its typed words when the event is deleted, and says so on Save", async () => {
    renderTimeline();
    await rename("Saltmere founded");
    stored = null;

    await click("Load again");
    expect(nameField()).toHaveValue("Saltmere founded");
    await click("Save");

    expect(nameField()).toHaveValue("Saltmere founded");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Someone deleted this event.",
    );
  });
});
