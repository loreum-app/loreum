import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Era, Project, TimelineEvent } from "@loreum/types";
import { api } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import type { TimelineConfig } from "@/lib/timeline-dates";
import TimelinePage from "./page";

let address = "";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(address),
  useParams: () => ({ slug: "reach" }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/projects/reach/timeline",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const config: TimelineConfig = {
  timelineMode: "custom",
  timelineStart: 0,
  timelineEnd: 100,
  timelineLabelPrefix: "Year ",
  timelineLabelSuffix: null,
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: null,
  timelineZeroSide: "after",
};

const bellRings: TimelineEvent = {
  secret: false,
  id: "event-1",
  projectId: "project-1",
  name: "The bell rings",
  description: null,
  date: "Year 40",
  dateValue: 40,
  sortOrder: 0,
  periodStart: null,
  periodEnd: null,
  significance: "major",
  eraId: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  entities: [],
};

function serve(timeline: { events: TimelineEvent[]; eras: Era[] }) {
  vi.mocked(api).mockImplementation(((url: string) => {
    if (url.endsWith("/timeline")) return Promise.resolve(timeline.events);
    if (url.endsWith("/timeline/eras")) return Promise.resolve(timeline.eras);
    if (url.endsWith("/timeline-config")) return Promise.resolve(config);
    return Promise.resolve([]);
  }) as typeof api);
}

const project: Project = {
  id: "project-1",
  name: "Reach",
  slug: "reach",
  description: null,
  visibility: "PRIVATE",
  ownerId: "user-1",
  usePronouns: false,
  kind: "STORY",
  playersSeePartySheets: true,
  playersSeeNpcSheets: false,
  playersSeeStoryboard: false,
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** The timeline page inside its project layout. */
function renderPage(world: Project = project) {
  return render(
    <ProjectProvider value={{ project: world, setProject: () => {} }}>
      <TimelinePage />
    </ProjectProvider>,
  );
}

const drownedAge: Era = {
  secret: false,
  id: "era-1",
  name: "Drowned age",
  slug: "drowned-age",
  description: null,
  color: null,
  startDate: 30,
  endDate: 50,
  sortOrder: 0,
};

it("leads to the calendar before the world has any events", async () => {
  serve({ events: [], eras: [] });
  renderPage();

  expect(await screen.findByText("No timeline events yet")).toBeVisible();
  expect(screen.getByRole("link", { name: "Calendar" })).toHaveAttribute(
    "href",
    "/projects/reach/timeline/calendar",
  );
});

describe("a link to one record on the timeline", () => {
  beforeEach(() => {
    address = "";
    Element.prototype.scrollIntoView = () => {};
    return () => {
      address = "";
    };
  });

  it("opens the event's card on the chart, also in a world that can't be edited", async () => {
    address = "event=event-1";
    serve({ events: [bellRings], eras: [] });
    renderPage({ ...project, readOnlySince: "2026-02-01T00:00:00.000Z" });

    expect(
      await screen.findByRole("heading", { name: "The bell rings" }),
    ).toBeInTheDocument();
  });

  it("shows the era in the list, scrolled into view", async () => {
    const scrolledTo: string[] = [];
    Element.prototype.scrollIntoView = function () {
      scrolledTo.push(this.getAttribute("aria-labelledby") ?? "");
    };
    address = "era=era-1";
    serve({ events: [bellRings], eras: [drownedAge] });
    renderPage();

    expect(
      await screen.findByRole("region", { name: "Drowned age" }),
    ).toBeInTheDocument();
    expect(scrolledTo).toEqual(["era-era-1"]);
  });
});

/** The chart's outermost element, which covers the window in full window. */
function chartRoot() {
  return document.querySelector<HTMLElement>("[data-slot='timeline-chart']")!;
}

beforeAll(() => {
  // jsdom has no layout, media queries, or canvas text measurement.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollTo ??= () => {};
  HTMLCanvasElement.prototype.getContext = (() =>
    null) as unknown as HTMLCanvasElement["getContext"];
});

beforeEach(() => {
  vi.mocked(api).mockReset();
});

describe("timeline page", () => {
  it("opens in the Gantt view", async () => {
    serve({ events: [bellRings], eras: [] });
    renderPage();

    expect(
      await screen.findByRole("searchbox", {
        name: "Find an event or character",
      }),
    ).toBeInTheDocument();
    const views = screen.getByRole("group", { name: "Timeline view" });
    expect(
      within(views).getByRole("button", { name: "Gantt" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(within(views).getByRole("button", { name: "List" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("shows the empty state with ways to add the first event and era", async () => {
    serve({ events: [], eras: [] });
    renderPage();

    expect(
      await screen.findByText("No timeline events yet"),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New event" })).toHaveLength(
      2,
    );
    expect(screen.getAllByRole("button", { name: "New era" })).toHaveLength(2);
    expect(
      screen.queryByRole("searchbox", { name: "Find an event or character" }),
    ).not.toBeInTheDocument();
  });
});

describe("timeline chart full window", () => {
  async function enterFullWindow() {
    serve({ events: [bellRings], eras: [] });
    renderPage();
    await screen.findByRole("searchbox", {
      name: "Find an event or character",
    });
    const toggle = screen.getByRole("button", { name: "Full window" });
    toggle.focus();
    fireEvent.click(toggle);
    return toggle;
  }

  it("hides the page around the chart and restores it on exit", async () => {
    const toggle = await enterFullWindow();
    const header = screen.getByText("Chronology");

    expect(chartRoot()).toHaveAttribute("data-full-window", "true");
    expect(chartRoot()).toHaveClass("fixed", "inset-0");
    expect(toggle).toHaveAccessibleName("Exit full window");
    expect(header.closest("[inert]")).not.toBeNull();
    expect(document.documentElement.style.overflow).toBe("hidden");

    fireEvent.click(toggle);

    expect(chartRoot()).not.toHaveAttribute("data-full-window");
    expect(toggle).toHaveAccessibleName("Full window");
    expect(header.closest("[inert]")).toBeNull();
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("closes the event card on the first Escape and leaves full window on the next", async () => {
    const toggle = await enterFullWindow();
    const search = screen.getByRole("searchbox", {
      name: "Find an event or character",
    });
    fireEvent.change(search, { target: { value: "bell" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(
      screen.getByRole("complementary", { name: "Event details" }),
    ).toBeInTheDocument();

    fireEvent.keyDown(search, { key: "Escape" });

    expect(
      screen.queryByRole("complementary", { name: "Event details" }),
    ).not.toBeInTheDocument();
    expect(chartRoot()).toHaveAttribute("data-full-window", "true");

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(chartRoot()).not.toHaveAttribute("data-full-window");
    expect(toggle).toHaveFocus();
  });

  it("offers a New event button inside full window", async () => {
    await enterFullWindow();
    // The page header's button is hidden behind the chart, so the only one
    // in reach is the chart's own.
    expect(screen.getByRole("button", { name: "New event" })).toBeVisible();
    expect(
      within(chartRoot()).getByRole("button", { name: "New event" }),
    ).toBeInTheDocument();
  });
});

describe("timeline list view", () => {
  it("lists the status changes at each event, with secret ones marked", async () => {
    const endor: TimelineEvent = {
      ...bellRings,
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
    serve({ events: [endor], eras: [] });
    renderPage();

    const views = await screen.findByRole("group", { name: "Timeline view" });
    fireEvent.click(within(views).getByRole("button", { name: "List" }));

    const row = (
      await screen.findByRole("button", { name: "Battle of Endor" })
    ).closest("li")!;
    expect(
      within(row)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Anakin Skywalker: Deceased",
      "Sheev Palpatine: Presumed DeadSecret",
    ]);
  });
});

describe("timeline list view in a read-only world", () => {
  it("shows who is involved in each event without opening the event's form", async () => {
    const council: TimelineEvent = {
      ...bellRings,
      name: "The council meets",
      entities: [
        {
          entityId: "ilsa",
          role: null,
          entity: { id: "ilsa", name: "Ilsa", slug: "ilsa", type: "CHARACTER" },
        },
      ],
    };
    serve({ events: [council], eras: [] });
    renderPage({ ...project, readOnlySince: "2026-12-01T00:00:00.000Z" });

    const views = await screen.findByRole("group", { name: "Timeline view" });
    fireEvent.click(within(views).getByRole("button", { name: "List" }));

    const name = await screen.findByText("The council meets");
    expect(name.tagName).toBe("SPAN");
    expect(within(name.closest("li")!).getByText("Ilsa")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "The council meets" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "New event" }),
    ).not.toBeInTheDocument();
  });
});
