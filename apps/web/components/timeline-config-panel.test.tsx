import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { countDrafts, writeDraft } from "@/lib/drafts";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { TimelineConfigPanel } from "./timeline-config-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const STANDARD: TimelineConfig = {
  timelineMode: "standard",
  timelineStart: 2040,
  timelineEnd: 2100,
  timelineLabelPrefix: null,
  timelineLabelSuffix: null,
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: null,
  timelineZeroSide: "after",
};

function unload(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function renderPanel(config: TimelineConfig = STANDARD) {
  const onSaved = vi.fn();
  render(
    <>
      <TimelineConfigPanel
        projectId="project-1"
        projectSlug="reach"
        config={config}
        onSaved={onSaved}
      />
      <UnsavedChangesDialog />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  return { onSaved };
}

function earliestYear() {
  return screen.getByRole("spinbutton", { name: "Earliest year" });
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  window.localStorage.clear();
});

describe("settings that someone else saves while the form is open", () => {
  const panel = (config: TimelineConfig) => (
    <TimelineConfigPanel
      projectId="project-1"
      projectSlug="reach"
      config={config}
      onSaved={() => {}}
    />
  );

  it("show in the fields the person left alone, and the typed ones stay", () => {
    const { rerender } = render(panel(STANDARD));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.change(earliestYear(), { target: { value: "1990" } });

    rerender(panel({ ...STANDARD, timelineStart: 2000, timelineEnd: 2200 }));

    expect(earliestYear()).toHaveValue(1990);
    expect(screen.getByRole("spinbutton", { name: "Latest year" })).toHaveValue(
      2200,
    );
  });
});

describe("TimelineConfigPanel", () => {
  it("lets the page unload while the open settings are unchanged", () => {
    renderPanel();

    expect(unload()).toBe(false);
  });

  it("asks before leaving with changed settings, and Cancel puts the saved settings back", () => {
    renderPanel();
    fireEvent.change(earliestYear(), { target: { value: "1990" } });
    expect(unload()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(unload()).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(earliestYear()).toHaveValue(2040);
  });

  it("does not count a calendar switched back to the saved one as a change", () => {
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Custom timeline" }));
    expect(unload()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Standard calendar" }));

    expect(unload()).toBe(false);
  });

  it("stops asking once the settings are saved", async () => {
    const saved: TimelineConfig = { ...STANDARD, timelineStart: 1990 };
    vi.mocked(api).mockResolvedValue(saved);
    const { onSaved } = renderPanel();
    fireEvent.change(earliestYear(), { target: { value: "1990" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(onSaved.mock.calls).toEqual([[saved]]);
    expect(unload()).toBe(false);
  });

  it("reopens with its unsaved settings after a reload", () => {
    const { unmount } = render(
      <TimelineConfigPanel
        projectId="project-1"
        projectSlug="reach"
        config={STANDARD}
        onSaved={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.change(earliestYear(), { target: { value: "1990" } });
    unmount();

    render(
      <TimelineConfigPanel
        projectId="project-1"
        projectSlug="reach"
        config={STANDARD}
        onSaved={vi.fn()}
      />,
    );

    expect(earliestYear()).toHaveValue(1990);
    expect(
      screen.getByText("Restored unsaved changes from your last visit."),
    ).toBeInTheDocument();
  });

  it("drops the restored note once the settings are changed back to the saved ones", () => {
    const { unmount } = render(
      <TimelineConfigPanel
        projectId="project-1"
        projectSlug="reach"
        config={STANDARD}
        onSaved={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.change(earliestYear(), { target: { value: "1990" } });
    unmount();
    render(
      <TimelineConfigPanel
        projectId="project-1"
        projectSlug="reach"
        config={STANDARD}
        onSaved={vi.fn()}
      />,
    );

    fireEvent.change(earliestYear(), { target: { value: "2040" } });
    fireEvent.change(earliestYear(), { target: { value: "1995" } });

    expect(earliestYear()).toHaveValue(1995);
    expect(
      screen.queryByText("Restored unsaved changes from your last visit."),
    ).not.toBeInTheDocument();
  });

  it("opens with the saved settings after Cancel and a reload", () => {
    const { unmount } = render(
      <TimelineConfigPanel
        projectId="project-1"
        projectSlug="reach"
        config={STANDARD}
        onSaved={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.change(earliestYear(), { target: { value: "1990" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    unmount();

    render(
      <TimelineConfigPanel
        projectId="project-1"
        projectSlug="reach"
        config={STANDARD}
        onSaved={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    expect(earliestYear()).toHaveValue(2040);
  });
  it("saves year 0 on the before side and previews both labels", async () => {
    const starWars: TimelineConfig = {
      ...STANDARD,
      timelineMode: "custom",
      timelineStart: -35,
      timelineEnd: 36,
      timelineLabelSuffix: " ABY",
      timelineBeforeZeroSuffix: " BBY",
    };
    vi.mocked(api).mockResolvedValue({
      ...starWars,
      timelineZeroSide: "before",
    });
    renderPanel(starWars);

    const yearZero = screen.getByRole("combobox", { name: "Year 0" });
    expect(yearZero).toHaveTextContent("After zero (0 ABY)");
    fireEvent.click(yearZero);
    const before = await screen.findByRole("option", {
      name: "Before zero (0 BBY)",
    });
    fireEvent.pointerDown(before);
    fireEvent.click(before);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(vi.mocked(api).mock.calls).toEqual([
      [
        "/projects/reach/timeline-config",
        {
          method: "PUT",
          body: JSON.stringify({
            timelineMode: "custom",
            timelineStart: -35,
            timelineEnd: 36,
            timelineLabelPrefix: null,
            timelineLabelSuffix: " ABY",
            timelineBeforeZeroPrefix: null,
            timelineBeforeZeroSuffix: " BBY",
            timelineZeroSide: "before",
            publicUntil: null,
            mapRange: null,
          }),
        },
      ],
    ]);
  });

  it("saves the range the relationship map opens at", async () => {
    vi.mocked(api).mockResolvedValue({
      ...STANDARD,
      mapRangeStart: 2050,
      mapRangeEnd: 2070,
    });
    renderPanel();

    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Relationship map opens from" }),
      { target: { value: "2050" } },
    );
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Relationship map opens to" }),
      { target: { value: "2070" } },
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(vi.mocked(api).mock.calls).toEqual([
      [
        "/projects/reach/timeline-config",
        {
          method: "PUT",
          body: JSON.stringify({
            timelineMode: "standard",
            timelineStart: 2040,
            timelineEnd: 2100,
            timelineLabelPrefix: null,
            timelineLabelSuffix: null,
            timelineBeforeZeroPrefix: null,
            timelineBeforeZeroSuffix: null,
            timelineZeroSide: "after",
            publicUntil: null,
            mapRange: { start: 2050, end: 2070 },
          }),
        },
      ],
    ]);
  });

  it("won't save a relationship map range that ends before it starts", () => {
    renderPanel();
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Relationship map opens from" }),
      { target: { value: "2070" } },
    );
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Relationship map opens to" }),
      { target: { value: "2050" } },
    );

    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(
      screen.getByText(/The start must come before the end\./),
    ).toBeInTheDocument();
  });

  it("drops kept settings that save as the timeline already is", () => {
    // Labels apply only to a custom calendar, so a standard one saves none.
    writeDraft("project-1/timeline-config", {
      mode: "standard",
      start: "2040",
      end: "2100",
      prefix: "Year ",
      suffix: "",
      beforeZeroPrefix: "",
      beforeZeroSuffix: "",
      zeroSide: "after",
    });

    render(
      <TimelineConfigPanel
        projectId="project-1"
        projectSlug="reach"
        config={STANDARD}
        onSaved={vi.fn()}
      />,
    );

    expect(countDrafts()).toBe(0);
    expect(
      screen.queryByText("Restored unsaved changes from your last visit."),
    ).toBeNull();
  });

  it("saves the date up to which the public wiki shows the story, and clears it when emptied", async () => {
    vi.mocked(api).mockImplementation((async (
      _url: string,
      init?: RequestInit,
    ) => JSON.parse(String(init?.body))) as typeof api);
    renderPanel();

    fireEvent.change(
      screen.getByLabelText("Public wiki shows the story up to"),
      { target: { value: "2077-06-01" } },
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    const sent = () =>
      JSON.parse(String(vi.mocked(api).mock.calls.at(-1)?.[1]?.body))
        .publicUntil;

    expect(sent()).toEqual({ date: "2077-06-01" });

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.change(
      screen.getByLabelText("Public wiki shows the story up to"),
      { target: { value: "" } },
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(sent()).toBeNull();
  });
});
