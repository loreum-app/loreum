import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CalendarReview, Project, WorldKind } from "@loreum/types";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { api, ApiError } from "@/lib/api";
import { hundredDays, hundredDaysConfig } from "@/lib/calendar-test-fixtures";
import { ProjectProvider } from "@/lib/project-context";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { CalendarEditor } from "./calendar-editor";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const nothing: CalendarReview = {
  digest: null,
  dates: { total: 0, items: [] },
  endsBeforeStart: { total: 0, items: [] },
  overlaps: { total: 0, items: [] },
  readers: { total: 0, items: [] },
  plainDates: { total: 0, items: [] },
};
/** The world's calendar as the author opened it. */
const opened: TimelineConfig = {
  ...hundredDaysConfig,
  calendarVersion: "opened",
};
const event = (label: string) => ({ kind: "event" as const, id: label, label });

const standardWorld: TimelineConfig = {
  ...hundredDaysConfig,
  timelineMode: "standard",
  timelineStart: null,
  timelineEnd: null,
  timelineLabelSuffix: null,
  timelineCalendar: null,
  calendarVersion: "standard",
};

interface Sent {
  timelineMode?: string;
  timelineCalendar: TimelineConfig["timelineCalendar"];
  calendarVersion?: string;
  dateChanges?: { from: string; to: string | null }[];
  acceptedPreview?: string;
}

/** Answers the editor's requests and keeps what it saves. */
function serve(config: TimelineConfig, reviews: CalendarReview[]) {
  const saves: Sent[] = [];
  const answers = [...reviews];
  vi.mocked(api).mockImplementation(async (path, init) => {
    if (!init?.method) return config;
    if (path.endsWith("/calendar-preview")) return answers.shift();
    const sent = JSON.parse(String(init.body)) as Sent;
    saves.push(sent);
    return { ...config, ...sent };
  });
  return saves;
}

/** Puts the editor in an open world of the given type. */
const inWorld =
  (kind: WorldKind) =>
  ({ children }: { children: ReactNode }) => (
    <ProjectProvider
      value={{ project: { kind } as Project, setProject: () => {} }}
    >
      {children}
    </ProjectProvider>
  );

function renderEditor(config: TimelineConfig, kind: WorldKind = "TABLETOP") {
  const onSaved = vi.fn();
  // The page keeps the saved settings and passes them back.
  function Page() {
    const [current, setCurrent] = useState(config);
    return (
      <CalendarEditor
        projectId="p1"
        projectSlug="emberfall"
        config={current}
        onSaved={(saved) => {
          onSaved(saved);
          setCurrent(saved);
        }}
      />
    );
  }
  const { unmount } = render(<Page />, { wrapper: inWorld(kind) });
  return { onSaved, unmount };
}

const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const type = (name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(api).mockReset();
});

describe("making a first calendar", () => {
  it("makes one from three answers and moves the world off the real calendar by itself", async () => {
    const saves = serve(standardWorld, [nothing]);
    const { onSaved } = renderEditor(standardWorld);
    type("Months in a year", "2");
    type("Days in a month", "40");
    expect(screen.getByText("80 days")).toBeVisible();
    type("Name of month 1", "Thaw");
    click("Save calendar");

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saves).toHaveLength(1);
    expect(saves[0]!.timelineMode).toBe("custom");
    expect(
      saves[0]!.timelineCalendar!.parts.map(({ id, name, days }) => [
        id,
        name,
        days,
      ]),
    ).toEqual([
      ["m13", "Thaw", 40],
      ["m14", "Month 2", 40],
    ]);
  });

  it("keeps the real months as a first calendar when the page is opened again", () => {
    serve(standardWorld, []);
    const page = renderEditor(standardWorld);
    click("Use January to December");
    expect(screen.getByLabelText("Name of month 1")).toHaveValue("January");
    page.unmount();

    renderEditor(standardWorld);
    expect(screen.getByLabelText("Name of month 1")).toHaveValue("January");
  });

  it("keeps the months' names and own lengths while the number of months is typed", () => {
    renderEditor(standardWorld);
    type("Name of month 2", "Thaw");
    type("Days of Thaw", "12");
    // Going from 12 to 10 passes over 1.
    type("Months in a year", "1");
    type("Months in a year", "10");
    type("Days in a month", "20");

    expect(
      screen
        .getAllByLabelText(/^Name of month/)
        .map((field) => (field as HTMLInputElement).value),
    ).toEqual([
      "Month 1",
      "Thaw",
      ...[3, 4, 5, 6, 7, 8, 9, 10].map((number) => `Month ${number}`),
    ]);
    expect(screen.getByLabelText("Days of Thaw")).toHaveValue(12);
    expect(screen.getByLabelText("Days of Month 10")).toHaveValue(20);
  });

  it("asks for a number that a calendar can have, and keeps the months", () => {
    renderEditor(standardWorld);
    type("Months in a year", "0");
    expect(screen.getByText("Choose 1 to 60.")).toBeVisible();
    expect(screen.getAllByLabelText(/^Name of month/)).toHaveLength(12);
    fireEvent.blur(screen.getByLabelText("Months in a year"));
    expect(screen.getByLabelText("Months in a year")).toHaveValue(12);
  });

  it("can be saved without changing anything first", async () => {
    const saves = serve(standardWorld, [nothing]);
    renderEditor(standardWorld);
    expect(
      screen.queryByRole("button", { name: "Start over" }),
    ).not.toBeInTheDocument();
    click("Save calendar");
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]!.timelineCalendar!.parts).toHaveLength(12);
  });
});

describe("changing a calendar", () => {
  it("shows a sample date in the calendar as it is typed", () => {
    renderEditor(hundredDaysConfig);
    const sample = screen.getByLabelText("Try a date");
    fireEvent.change(sample, { target: { value: "1 Highsun 1182" } });
    expect(sample).toHaveAccessibleDescription(
      "1 Highsun 1182 AR · Plowday · Selda: full moon",
    );
    type("Name of month 2", "Goldsun");
    expect(sample).toHaveAccessibleDescription(
      "1 Goldsun 1182 AR · Plowday · Selda: full moon",
    );
  });

  it("asks where the dates of a removed month go, and shows what changes before saving", async () => {
    const saves = serve(hundredDaysConfig, [
      {
        ...nothing,
        digest: "abc",
        dates: {
          total: 1,
          items: [
            {
              record: event("The gate falls"),
              before: "35 Frostfall 1182 AR",
              after: "Highsun 1182 AR",
            },
          ],
        },
        readers: {
          total: 1,
          items: [
            {
              record: event("The traitor"),
              part: "record",
              audience: "public",
              change: "shown",
            },
          ],
        },
      },
    ]);
    const { onSaved } = renderEditor(hundredDaysConfig);
    click("Remove Frostfall");
    type("Frostfall", "m2");
    // Winter started in Frostfall.
    click("Remove Winter");
    click("Save calendar");

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("1 date changes");
    expect(dialog).toHaveTextContent(
      "Event: The gate falls35 Frostfall 1182 AR →becomes Highsun 1182 AR",
    );
    expect(dialog).toHaveTextContent(
      "Readers of the public wiki will start to seeEvent: The traitor",
    );
    expect(saves).toEqual([]);

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save calendar" }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saves[0]).toMatchObject({
      dateChanges: [{ from: "m4", to: "m2" }],
      acceptedPreview: "abc",
    });
  });

  it("names the periods that stand in the way, and offers no way to save", async () => {
    const saves = serve(hundredDaysConfig, [
      {
        ...nothing,
        endsBeforeStart: {
          total: 1,
          items: [
            { record: { kind: "era", id: "e", label: "The Long Night" } },
          ],
        },
      },
    ]);
    renderEditor(hundredDaysConfig);
    click("Move Thaw later");
    click("Save calendar");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "1 period would end before it startsEra: The Long Night",
    );
    expect(
      within(dialog).queryByRole("button", { name: "Save calendar" }),
    ).toBeNull();
    expect(saves).toEqual([]);
  });

  it("shows the new list when dates changed after the author read the first one", async () => {
    const first = {
      ...nothing,
      digest: "one",
      dates: {
        total: 1,
        items: [{ record: event("Siege"), before: "a", after: "b" }],
      },
    };
    const second = {
      ...first,
      digest: "two",
      dates: {
        total: 1,
        items: [{ record: event("Rescue"), before: "c", after: "d" }],
      },
    };
    vi.mocked(api).mockImplementation(async (path, init) => {
      if (!init?.method) return hundredDaysConfig;
      if (path.endsWith("/calendar-preview")) return first;
      throw new ApiError(409, { review: second }, "Not saved");
    });
    renderEditor(hundredDaysConfig);
    type("Days of Thaw", "20");
    click("Save calendar");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save calendar" }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Please check again",
    );
    expect(dialog).toHaveTextContent("Rescue");
    expect(dialog).not.toHaveTextContent("Siege");
  });

  it("says which end readers will start to see", async () => {
    serve(opened, [
      {
        ...nothing,
        digest: "abc",
        readers: {
          total: 1,
          items: [
            {
              record: event("The siege"),
              part: "end",
              audience: "public",
              change: "shown",
            },
          ],
        },
      },
    ]);
    renderEditor(opened);
    type("Days of Thaw", "20");
    click("Save calendar");

    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "Readers of the public wiki will start to seeWhen this ends: Event: The siege",
    );
  });

  it.each([
    ["TABLETOP", "Your players will no longer see"],
    ["STORY", "Your readers will no longer see"],
  ] as const)(
    "calls the people a %s world is shown to by their name there",
    async (kind, title) => {
      serve(opened, [
        {
          ...nothing,
          digest: "abc",
          readers: {
            total: 1,
            items: [
              {
                record: event("The siege"),
                part: "record",
                audience: "players",
                change: "hidden",
              },
            ],
          },
        },
      ]);
      renderEditor(opened, kind);
      type("Days of Thaw", "20");
      click("Save calendar");

      expect(await screen.findByRole("dialog")).toHaveTextContent(
        `${title}Event: The siege`,
      );
    },
  );

  it.each(["/calendar-preview", "/timeline-config"])(
    "keeps the draft when someone else's calendar makes the API refuse %s",
    async (refusedPath) => {
      const theirs: TimelineConfig = {
        ...opened,
        timelineCalendar: { ...hundredDays, nextId: 9 },
        calendarVersion: "theirs",
      };
      const versions: (string | undefined)[] = [];
      vi.mocked(api).mockImplementation(async (path, init) => {
        if (!init?.method) return theirs;
        versions.push((JSON.parse(String(init.body)) as Sent).calendarVersion);
        if (path.endsWith(refusedPath)) {
          throw new ApiError(409, { error: "calendar_changed" }, "Not saved");
        }
        return nothing;
      });
      function Page() {
        const [config, setConfig] = useState(opened);
        return (
          <>
            <UnsavedChangesDialog />
            <CalendarEditor
              projectId="p1"
              projectSlug="emberfall"
              config={config}
              onSaved={setConfig}
            />
          </>
        );
      }
      render(<Page />, { wrapper: inWorld("TABLETOP") });
      type("Name of month 1", "Melt");
      click("Save calendar");

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Someone else changed this calendar",
      );
      expect(new Set(versions)).toEqual(new Set(["opened"]));
      expect(screen.getByLabelText("Name of month 1")).toHaveValue("Melt");
      expect(
        screen.getByRole("button", { name: "Save calendar" }),
      ).toBeDisabled();

      click("Discard changes");
      fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
      await waitFor(() =>
        expect(screen.getByLabelText("Name of month 1")).toHaveValue("Thaw"),
      );
      type("Name of month 1", "Melt");
      click("Save calendar");
      await waitFor(() => expect(versions.at(-1)).toBe("theirs"));
    },
  );

  it("says what is wrong and doesn't save while a month has no name", () => {
    renderEditor(hundredDaysConfig);
    type("Name of month 1", "");
    expect(
      screen.getByText(/^Month 1 needs a name of at most/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save calendar" }),
    ).toBeDisabled();
  });
});

describe("removing a calendar", () => {
  it("asks first, also when no date changes", async () => {
    const saves = serve(opened, [nothing]);
    renderEditor(opened);
    click("Remove calendar");
    const dialog = await screen.findByRole("dialog", {
      name: "Remove this calendar?",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove calendar" }),
    );
    await waitFor(() =>
      expect(saves).toEqual([
        { timelineCalendar: null, calendarVersion: "opened" },
      ]),
    );
    expect(await screen.findByText("Start your calendar")).toBeInTheDocument();
  });
});
