import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { EntityStatusChange, TimelineEvent } from "@loreum/types";
import { StatusSection } from "./status-section";

function event(id: string, name: string, date: string): TimelineEvent {
  return {
    secret: false,
    id,
    projectId: "galaxy",
    name,
    description: null,
    date,
    sortOrder: 0,
    periodStart: null,
    periodEnd: null,
    significance: "major",
    createdAt: "2026-12-03T00:00:00.000Z",
    entities: [],
  };
}

const EVENTS = [
  event("birth", "Birth of Anakin", "41 BBY"),
  event("endor", "Battle of Endor", "4 ABY"),
];

const alive: EntityStatusChange = {
  id: "s1",
  status: "Alive",
  secret: false,
  eventId: "birth",
  eventName: "Birth of Anakin",
  eventDate: "41 BBY",
  eventDateWritten: null,
  needsEvent: false,
};

const orphaned: EntityStatusChange = {
  id: "s2",
  status: "Deceased",
  secret: true,
  eventId: null,
  eventName: null,
  eventDate: "4 ABY",
  eventDateWritten: null,
  needsEvent: true,
};

beforeEach(() => {
  // The editor loads the timeline's events and the label suggestions.
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        url.endsWith("/status-labels")
          ? ["Alive", "Deceased"]
          : url.includes("/knowledge/")
            ? { secret: true, grants: [] }
            : EVENTS,
      ),
    ),
  );
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderSection(
  props: Partial<React.ComponentProps<typeof StatusSection>> = {},
) {
  const onSave = vi.fn(async () => {});
  render(
    <StatusSection
      projectSlug="galaxy"
      statuses={[alive, orphaned]}
      draftKey="galaxy/anakin/statuses"
      onSave={onSave}
      {...props}
    />,
  );
  return { onSave };
}

/** Opens a picker and chooses an option once it has loaded. */
async function choose(trigger: HTMLElement, option: RegExp) {
  fireEvent.click(trigger);
  fireEvent.click(
    await within(screen.getByRole("dialog")).findByRole("button", {
      name: option,
    }),
  );
}

describe("StatusSection", () => {
  it("lists each status with its event and date, and flags one whose event was deleted", () => {
    renderSection();

    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual([
      "AliveBirth of Anakin 41 BBY",
      "DeceasedSecret4 ABY. Its event was deleted; choose a new one.",
    ]);
  });

  it("saves a new status at the event chosen in the event picker", async () => {
    const { onSave } = renderSection({ statuses: [alive] });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit status changes" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add status" }));
    const rows = screen.getAllByRole("listitem");
    const added = within(rows[1]!);
    await choose(added.getByRole("button", { name: "Status" }), /^Deceased$/);
    await choose(
      added.getByRole("button", { name: "Takes effect at" }),
      /Battle of Endor/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith([
        { id: "s1", status: "Alive", secret: false, eventId: "birth" },
        { status: "Deceased", secret: false, eventId: "endor" },
      ]),
    );
  });

  it("keeps a status whose event was deleted by sending its id", async () => {
    const { onSave } = renderSection();

    fireEvent.click(
      screen.getByRole("button", { name: "Edit status changes" }),
    );
    fireEvent.click(document.getElementById("status-s1-secret")!);
    fireEvent.click(screen.getByRole("radio", { name: "Secret" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith([
        { id: "s1", status: "Alive", secret: true, eventId: "birth" },
        { id: "s2", status: "Deceased", secret: true },
      ]),
    );
  });

  it("asks for an event before saving a status without one", async () => {
    const { onSave } = renderSection({ statuses: [] });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit status changes" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add status" }));
    await choose(screen.getByRole("button", { name: "Status" }), /^Alive$/);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choose the event where each status takes effect.",
    );
    expect(onSave).not.toHaveBeenCalled();
  });

  it("offers to connect the old status to an event, opening a new row with its label", () => {
    renderSection({ statuses: [], oldStatus: "Deceased" });

    fireEvent.click(
      screen.getByRole("button", { name: "Connect to an event" }),
    );

    expect(screen.getByRole("button", { name: "Status" })).toHaveTextContent(
      "Deceased",
    );
    expect(
      screen.getByRole("button", { name: "Takes effect at" }),
    ).toHaveTextContent("Choose an event");
  });

  it("shows no old status prompt once a status with the same label exists", () => {
    renderSection({ statuses: [alive], oldStatus: "alive" });

    expect(screen.queryByText(/Old status/)).toBeNull();
  });

  describe("order at one event", () => {
    const order66 = {
      eventId: "order66",
      eventName: "Order 66",
      eventDate: "19 BBY",
      eventDateWritten: null,
      secret: false,
      needsEvent: false,
    };
    const purged: EntityStatusChange = {
      ...order66,
      id: "p",
      status: "Purged",
    };
    const hiding: EntityStatusChange = {
      ...order66,
      id: "h",
      status: "In Hiding",
    };

    it("saves two changes at the same event in their new order after a move", async () => {
      const { onSave } = renderSection({ statuses: [alive, purged, hiding] });

      fireEvent.click(
        screen.getByRole("button", { name: "Edit status changes" }),
      );
      fireEvent.click(
        screen.getByRole("button", {
          name: "Move status In Hiding earlier at this event",
        }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() =>
        expect(onSave).toHaveBeenCalledWith([
          { id: "s1", status: "Alive", secret: false, eventId: "birth" },
          { id: "h", status: "In Hiding", secret: false, eventId: "order66" },
          { id: "p", status: "Purged", secret: false, eventId: "order66" },
        ]),
      );
    });

    it("offers moves only for changes that share an event, and not past the ends", () => {
      renderSection({ statuses: [alive, purged, hiding] });

      fireEvent.click(
        screen.getByRole("button", { name: "Edit status changes" }),
      );

      expect(
        screen
          .getAllByRole("button", { name: /^Move status/ })
          .map((button) => [
            button.getAttribute("aria-label"),
            (button as HTMLButtonElement).disabled,
          ]),
      ).toEqual([
        ["Move status Purged earlier at this event", true],
        ["Move status Purged later at this event", false],
        ["Move status In Hiding earlier at this event", false],
        ["Move status In Hiding later at this event", true],
      ]);
    });
  });
});
