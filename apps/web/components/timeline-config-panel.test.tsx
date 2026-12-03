import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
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
});
